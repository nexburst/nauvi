//! Available tags (#539, #648): the newer tags of a container's image in
//! its registry, for the pod and workload panels and the lists' "Check for
//! updates". A registry is contacted only after a click, and only when the
//! user allowed it: for good in Settings ("Always allow registry look-ups", or
//! "Always allow" in the prompt), or for this run of the app, host by host
//! ("Allow", `cmd_registry_tags_allow`). The prompt names every host of
//! `cmd_registry_tags_plan` first. Answers are cached for ten minutes
//! (`TagCache`). See `nauvi::registry_tags` for the host checks and the
//! limits of a check.

use crate::settings::{Settings, SettingsStore};
use crate::state::{Cluster, WindowEmitter};
use nauvi::registry_tags::{
    check_images, image_host, plan_check, pod_template_owner, shown_registry, workload_images,
    ContainerImage, TagCache, TagCheckPlan, TagCheckResult, TagReport, WorkloadName,
};
use nauvi::resources::{self, ResourceRef};
use serde::Serialize;
use specta::Type;
use std::collections::HashSet;
use std::sync::{Arc, Mutex, OnceLock};
use tauri::{Manager, State, WebviewWindow};
use tauri_specta::Event;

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

/// Whether a check may run: always for a click; for an automatic one
/// (`auto`, "Check for updates when a list opens", #685) only while both
/// "Always allow registry look-ups" and that setting are on now. Each
/// window loads the settings once, so another window's list may still
/// think they are on: the backend has the last word.
fn may_check(settings: &Settings, auto: bool) -> bool {
    !auto || (settings.registry_tags && settings.tag_check_on_open)
}

/// What a check of `images` would ask (distinct images, capped) and which
/// of its hosts the user has not allowed yet. Asks nothing. With `auto`
/// set and automatic checks off, an empty plan.
#[tauri::command]
#[specta::specta]
pub(crate) fn cmd_registry_tags_plan(
    settings: State<'_, Arc<SettingsStore>>,
    images: Vec<String>,
    auto: bool,
) -> TagCheckPlan {
    plan_for(&settings.get(), &images, auto)
}

fn plan_for(settings: &Settings, images: &[String], auto: bool) -> TagCheckPlan {
    if !may_check(settings, auto) {
        return TagCheckPlan::default();
    }
    plan_check(images, allowed(settings.registry_tags))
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

/// One image of a check answered (#686), sent to the window that runs the
/// check: `done` of `total` are answered (failed ones too). `check_id` is
/// the caller's id of the check, so the answers of an earlier one are not
/// counted in the next.
#[derive(Debug, Clone, Serialize, Type, Event)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RegistryTagsProgress {
    check_id: String,
    done: u32,
    total: u32,
    result: TagCheckResult,
}

/// "Check for updates" on a list: the newer tags of each distinct image of
/// `images` (at most `MAX_IMAGES`, `CONCURRENCY` at a time). Hosts not
/// allowed are not asked; their rows say so. Each answer is also sent as a
/// `RegistryTagsProgress` event named `check_id` as it comes. With `auto`
/// set and automatic checks off (#685), nothing is asked and the answer
/// is empty.
#[tauri::command]
#[specta::specta]
pub(crate) async fn cmd_registry_tags_check(
    window: WebviewWindow,
    settings: State<'_, Arc<SettingsStore>>,
    images: Vec<String>,
    refresh: bool,
    check_id: String,
    auto: bool,
) -> Result<Vec<TagCheckResult>, String> {
    let current = settings.get();
    if !may_check(&current, auto) {
        tracing::info!("automatic tag check refused: it is turned off");
        return Ok(Vec::new());
    }
    let setting = current.registry_tags;
    let out = WindowEmitter::new(window.app_handle().clone(), window.label().to_string());
    let progress = |done: usize, total: usize, result: &TagCheckResult| {
        out.emit(RegistryTagsProgress {
            check_id: check_id.clone(),
            done: done as u32,
            total: total as u32,
            result: result.clone(),
        })
    };
    let out = check_images(cache(), &images, refresh, allowed(setting), progress).await;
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

#[cfg(test)]
mod tests {
    use super::*;

    fn settings(registry_tags: bool, tag_check_on_open: bool) -> Settings {
        Settings {
            registry_tags,
            tag_check_on_open,
            ..Settings::default()
        }
    }

    #[test]
    fn automatic_checks_are_refused_unless_both_settings_are_on() {
        let images = vec!["nginx:1.27".to_string(), "redis:7".to_string()];
        for (tags, on_open) in [(false, false), (false, true), (true, false)] {
            let s = settings(tags, on_open);
            assert!(!may_check(&s, true), "{tags} {on_open}");
            let plan = plan_for(&s, &images, true);
            assert!(plan.images.is_empty() && plan.hosts.is_empty());
            assert!(plan.needs_consent.is_empty() && plan.skipped == 0);
        }
        let s = settings(true, true);
        assert!(may_check(&s, true));
        assert_eq!(plan_for(&s, &images, true).images.len(), 2);
    }

    #[test]
    fn a_click_is_planned_whatever_the_automatic_setting() {
        let images = vec!["nginx:1.27".to_string()];
        let s = settings(true, false);
        assert!(may_check(&s, false));
        assert_eq!(plan_for(&s, &images, false).images.len(), 1);
        // Without look-ups allowed the plan names the host to ask about.
        let plan = plan_for(&settings(false, false), &images, false);
        assert_eq!(plan.images.len(), 1);
        assert!(!plan.needs_consent.is_empty());
    }
}
