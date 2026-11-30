//! Available tags (#539, #648): the newer tags of a container's image in
//! its registry, for the pod and workload panels and the lists' "Check for
//! updates". A registry is contacted only after a click, and only when the
//! user allowed it: for good in Settings ("Always allow registry look-ups", or
//! "Always allow" in the prompt), or for this run of the app, host by host
//! ("Allow", `cmd_registry_tags_allow`). The prompt names every host of
//! `cmd_registry_tags_plan` first. Answers are cached for ten minutes
//! (`TagCache`). See `nauvi::registry_tags` for the host checks and the
//! limits of a check.

use crate::settings::SettingsStore;
use crate::state::Cluster;
use nauvi::registry_tags::{
    check_images, image_host, plan_check, pod_template_owner, shown_registry, workload_images,
    ContainerImage, TagCache, TagCheckPlan, TagCheckResult, TagReport, WorkloadName,
};
use nauvi::resources::{self, ResourceRef};
use std::collections::HashSet;
use std::sync::{Arc, Mutex, OnceLock};
use tauri::State;

/// Hosts the user allowed for this run of the app ("Allow").
fn session_hosts() -> &'static Mutex<HashSet<String>> {
    static HOSTS: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    HOSTS.get_or_init(Default::default)
}

/// Whether a host may be asked: the setting is on, or it was allowed in
/// this run.
fn allowed(setting: bool) -> impl Fn(&str) -> bool {
    let hosts = session_hosts()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    move |h: &str| setting || hosts.contains(h)
}

/// One cache for every window and cluster: the registries are the same.
fn cache() -> &'static TagCache {
    static CACHE: OnceLock<TagCache> = OnceLock::new();
    CACHE.get_or_init(TagCache::default)
}

/// The newer tags of `image` and whether its tag was pushed again since
/// `image_id` (a container's `imageID`, `""` if unknown). `refresh` skips
/// the cache. Refused unless its registry is allowed.
#[tauri::command]
#[specta::specta]
pub(crate) async fn cmd_registry_tags(
    settings: State<'_, Arc<SettingsStore>>,
    image: String,
    image_id: String,
    refresh: bool,
) -> Result<TagReport, String> {
    if let Some(host) = image_host(&image) {
        if !allowed(settings.get().registry_tags)(&host) {
            return Err(format!(
                "Allow nauvi to ask {} for its tags first.",
                shown_registry(&host)
            ));
        }
    }
    let report = cache().report(&image, &image_id, refresh).await;
    match &report {
        Ok(r) => tracing::info!(
            "available tags of {:?}: {} tags, {:?}",
            r.image,
            r.tag_count,
            r.state
        ),
        // The image comes from the cluster: `{:?}` escapes control
        // characters, so it cannot forge lines in the app log.
        Err(e) => tracing::info!("available tags of {image:?}: {e:?}"),
    }
    report
}

/// The containers and images of a workload's pod template, for its panel
/// (from the cluster only: no registry is asked).
#[tauri::command]
#[specta::specta]
pub(crate) async fn cmd_workload_images(
    cluster: Cluster,
    resource: ResourceRef,
    namespace: String,
    name: String,
) -> Result<Vec<ContainerImage>, String> {
    let client = cluster.client().await?;
    let obj = resources::get_resource(&client, &resource, &namespace, &name)
        .await
        .map_err(|e| nauvi::error_text(&e))?;
    let value = serde_json::to_value(&obj).map_err(|e| e.to_string())?;
    Ok(workload_images(&value))
}

/// What a check of `images` would ask (distinct images, capped) and which
/// of its hosts the user has not allowed yet. Asks nothing.
#[tauri::command]
#[specta::specta]
pub(crate) fn cmd_registry_tags_plan(
    settings: State<'_, Arc<SettingsStore>>,
    images: Vec<String>,
) -> TagCheckPlan {
    plan_check(&images, allowed(settings.get().registry_tags))
}

/// "Allow" in the prompt: `hosts` may be asked until the app quits.
#[tauri::command]
#[specta::specta]
pub(crate) fn cmd_registry_tags_allow(hosts: Vec<String>) {
    let mut set = session_hosts().lock().unwrap_or_else(|e| e.into_inner());
    for h in hosts {
        let h = h.trim().to_ascii_lowercase();
        if !h.is_empty() {
            set.insert(h);
        }
    }
}

/// "Check for updates" on a list: the newer tags of each distinct image of
/// `images` (at most `MAX_IMAGES`, `CONCURRENCY` at a time). Hosts not
/// allowed are not asked; their rows say so.
#[tauri::command]
#[specta::specta]
pub(crate) async fn cmd_registry_tags_check(
    settings: State<'_, Arc<SettingsStore>>,
    images: Vec<String>,
    refresh: bool,
) -> Result<Vec<TagCheckResult>, String> {
    let setting = settings.get().registry_tags;
    let out = check_images(cache(), &images, refresh, allowed(setting)).await;
    let failed = out.iter().filter(|r| !r.error.is_empty()).count();
    tracing::info!(
        "checked {} images for newer tags, {failed} failed",
        out.len()
    );
    Ok(out)
}

/// "Use <tag>" in the pod panel: the object whose YAML sets the pod's
/// images (its Deployment, StatefulSet, DaemonSet, CronJob, or the pod).
#[tauri::command]
#[specta::specta]
pub(crate) async fn cmd_pod_template_owner(
    cluster: Cluster,
    namespace: String,
    pod: String,
) -> Result<WorkloadName, String> {
    let client = cluster.client().await?;
    pod_template_owner(&client, &namespace, &pod)
        .await
        .map_err(|e| nauvi::error_text(&e))
}
