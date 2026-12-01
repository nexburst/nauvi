//! Remove from kubeconfig (#681): the cluster tree's menu removes a
//! context from the file it comes from (`nauvi::kubeconfig_edit`). The UI
//! asks first, with [`cmd_plan_context_removal`]'s answer; the removal is
//! made only on the file as it was then.

use crate::catalog::announce;
use crate::state::AppState;
use nauvi::catalog::{default_kubeconfig_paths, Catalog};
use nauvi::kubeconfig_edit::{
    other_files, plan_context_removal, remove_context, ContextRemoval, OtherFiles,
};
use std::path::{Path, PathBuf};
use tauri::{Manager, State, Webview};

/// What removing context `name` (its id) from its kubeconfig file would
/// change. Writes nothing; refused (with the reason) where the removal
/// would be.
#[tauri::command]
#[specta::specta]
pub(crate) fn cmd_plan_context_removal(
    webview: Webview,
    state: State<'_, AppState>,
    name: String,
) -> Result<ContextRemoval, String> {
    refusal(&state, webview.label(), &name)?;
    let (file, context, others) =
        target(&state.sources.catalog(), &default_kubeconfig_paths(), &name)?;
    plan_context_removal(&file, &context, &others).map_err(|e| format!("{e:#}"))
}

/// Remove context `name` (its id) from its kubeconfig file, if the file is
/// still the one `fingerprint` (from the plan) names. Every window reloads
/// its contexts.
#[tauri::command]
#[specta::specta]
pub(crate) fn cmd_remove_context_from_kubeconfig(
    webview: Webview,
    state: State<'_, AppState>,
    name: String,
    fingerprint: String,
) -> Result<ContextRemoval, String> {
    refusal(&state, webview.label(), &name)?;
    let (file, context, others) =
        target(&state.sources.catalog(), &default_kubeconfig_paths(), &name)?;
    let done =
        remove_context(&file, &context, &others, &fingerprint).map_err(|e| format!("{e:#}"))?;
    tracing::info!(context = %name, file = %done.file, "removed a context from its kubeconfig");
    announce(webview.app_handle());
    Ok(done)
}

/// Why context `id` may not be removed now: a window still uses it.
fn refusal(state: &AppState, label: &str, id: &str) -> Result<(), String> {
    let windows: Vec<(String, bool)> = state
        .sessions_of(id)
        .into_iter()
        .filter(|(_, s)| !s.is_closed())
        .map(|(l, _)| {
            let shown = state.visible_id(&l) == id;
            (l, shown)
        })
        .collect();
    match why_not(label, id, &windows) {
        Some(why) => Err(why),
        None => Ok(()),
    }
}

/// Why `id` may not be removed from window `label`, given the windows
/// connected to it (and whether each shows it).
fn why_not(label: &str, id: &str, windows: &[(String, bool)]) -> Option<String> {
    if let Some((_, shown)) = windows.iter().find(|(l, _)| l == label) {
        return Some(if *shown {
            format!("{id} is shown in this window: switch to another cluster before removing it.")
        } else {
            format!("{id} is connected in this window: disconnect it before removing it.")
        });
    }
    (!windows.is_empty()).then(|| {
        format!("{id} is open in another nauvi window: close it there before removing it.")
    })
}

/// The file context `id` comes from, its name there, and what the other
/// files of the default kubeconfig (`defaults`) say about it: kubectl
/// merges them, so a context of one may use another's entries, or have
/// the same name. They are read whole, not through the catalog, which
/// shows only the first context of each name. An added file stands on
/// its own.
fn target(
    catalog: &Catalog,
    defaults: &[PathBuf],
    id: &str,
) -> Result<(PathBuf, String, OtherFiles), String> {
    let ctx = catalog
        .find(id)
        .ok_or_else(|| format!("{id} is no longer in any kubeconfig file."))?;
    let file = PathBuf::from(&ctx.file);
    let others = if ctx.source.is_empty() {
        let rest: Vec<PathBuf> = defaults
            .iter()
            .filter(|p| !same_file(p, &file))
            .cloned()
            .collect();
        other_files(&rest, &ctx.context).map_err(|e| format!("{e:#}"))?
    } else {
        OtherFiles::default()
    };
    Ok((file, ctx.context.clone(), others))
}

fn same_file(a: &Path, b: &Path) -> bool {
    let canonical = |p: &Path| std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    canonical(a) == canonical(b)
}

#[cfg(test)]
mod tests {
    use super::*;
    use nauvi::catalog::{load_catalog, CatalogInput};

    #[test]
    fn a_cluster_a_window_uses_is_refused() {
        assert_eq!(why_not("main", "a", &[]), None);
        let shown = why_not("main", "a", &[("main".into(), true)]).unwrap();
        assert!(shown.contains("shown in this window"), "{shown}");
        let connected = why_not("main", "a", &[("main".into(), false)]).unwrap();
        assert!(
            connected.contains("connected in this window"),
            "{connected}"
        );
        let other = why_not("main", "a", &[("cluster-1".into(), true)]).unwrap();
        assert!(other.contains("another nauvi window"), "{other}");
    }

    #[test]
    fn entries_of_other_default_files_are_in_use() {
        let dir = std::env::temp_dir().join(format!("nauvi-681-target-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = |n: &str, ctx: &str, cluster: &str, user: &str| {
            let p = dir.join(n);
            std::fs::write(
                &p,
                format!(
                    "apiVersion: v1\nkind: Config\nclusters: []\nusers: []\ncontexts:\n- name: {ctx}\n  context:\n    cluster: {cluster}\n    user: {user}\n"
                ),
            )
            .unwrap();
            p
        };
        let a = file("a", "ctx-a", "c1", "u1");
        let b = file("b", "ctx-b", "c2", "u2");
        // Shadowed by a's ctx-a, so the catalog does not list it: it still
        // uses c9 and u9, and defines ctx-a too.
        std::fs::write(
            &b,
            "apiVersion: v1\nkind: Config\ncontexts:\n- name: ctx-b\n  context:\n    cluster: c2\n    user: u2\n- name: ctx-a\n  context:\n    cluster: c9\n    user: u9\n",
        )
        .unwrap();
        let extra = file("extra", "ctx-x", "c3", "u3");
        let defaults = vec![a.clone(), b.clone()];
        let catalog = load_catalog(&CatalogInput {
            default_paths: defaults.clone(),
            extra: vec![extra.clone()],
            pasted_dir: None,
        });
        let (path, context, in_use) = target(&catalog, &defaults, "ctx-a").unwrap();
        assert_eq!((path, context.as_str()), (a, "ctx-a"));
        assert!(in_use.clusters.contains("c2") && in_use.users.contains("u2"));
        assert!(in_use.clusters.contains("c9") && in_use.users.contains("u9"));
        assert_eq!(in_use.also_defined_in, vec![b.display().to_string()]);
        // An added file stands on its own.
        assert!(!in_use.clusters.contains("c3"));
        let (_, _, alone) = target(&catalog, &defaults, "ctx-x").unwrap();
        assert!(alone.clusters.is_empty() && alone.users.is_empty());
        assert!(target(&catalog, &defaults, "gone")
            .unwrap_err()
            .contains("no longer"));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
