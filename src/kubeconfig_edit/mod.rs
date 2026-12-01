//! Removing a context from the kubeconfig file it comes from (#681): the
//! one place nauvi changes a kubeconfig file the user owns.
//!
//! [`plan_context_removal`] says what would go (the context, and its
//! cluster and user entries when no other context uses them) without
//! writing anything; [`remove_context`] does it, only if the file is still
//! the one the plan was made from (its [`ContextRemoval::fingerprint`]).
//!
//! The file keeps its comments and formatting where it can: the entries'
//! lines are taken out of the text ([`text`]), and the result is checked
//! against the same change made to the parsed YAML. Only if they differ
//! (a layout the line edit does not know) is the file written from the
//! parsed YAML, which loses its comments; the plan says so beforehand.
//! How the file is written (atomically, with its permissions, through a
//! symlink, under kubectl's lock) is in [`write`].

mod text;
mod write;

#[cfg(test)]
mod tests;

use anyhow::{anyhow, bail, Context as _, Result};
use serde::Serialize;
use serde_yaml::Value;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::path::Path;

/// What removing a context changes in its file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct ContextRemoval {
    /// The file the context comes from, as it is listed.
    pub file: String,
    /// The file written: `file`, or the file it links to when it is a
    /// symlink (the link itself stays).
    pub written: String,
    /// The context's name in the file.
    pub context: String,
    /// Its cluster entry, removed too because nothing else uses it (`""`:
    /// kept, or there is none in this file).
    pub cluster: String,
    /// Its user entry, removed too because nothing else uses it (`""`:
    /// kept, or there is none in this file).
    pub user: String,
    /// It is the file's `current-context`, which is cleared.
    pub current: bool,
    /// The rest of the file stays as it is, comments included. `false`:
    /// the file is written again from its parsed YAML, without comments.
    pub keeps_formatting: bool,
    /// The SHA-256 of the file the plan was made from.
    pub fingerprint: String,
}

/// Cluster and user names that contexts of other files use (the default
/// kubeconfig's files are merged, so a context of one may use another's
/// entries): those entries are kept.
#[derive(Debug, Clone, Default)]
pub struct InUse {
    pub clusters: HashSet<String>,
    pub users: HashSet<String>,
}

/// What removing context `context` from `file` would change. Writes
/// nothing.
pub fn plan_context_removal(file: &Path, context: &str, in_use: &InUse) -> Result<ContextRemoval> {
    let written = write::real_file(file)?;
    let text = write::read(&written, file)?;
    Ok(edit(&text, context, in_use)
        .with_context(|| format!("cannot remove {context} from {}", file.display()))?
        .0
        .with_files(file, &written))
}

/// Remove context `context` from `file`, if the file is still the one
/// `fingerprint` names (else nothing is written: it changed meanwhile).
pub fn remove_context(
    file: &Path,
    context: &str,
    in_use: &InUse,
    fingerprint: &str,
) -> Result<ContextRemoval> {
    let written = write::real_file(file)?;
    let _lock = write::Lock::take(file)?;
    let text = write::read(&written, file)?;
    if fingerprint_of(&text) != fingerprint {
        bail!(changed(file));
    }
    let (plan, next) = edit(&text, context, in_use)
        .with_context(|| format!("cannot remove {context} from {}", file.display()))?;
    write::replace(&written, file, fingerprint, &next)?;
    Ok(plan.with_files(file, &written))
}

/// The SHA-256 of a file's text, in hex.
pub fn fingerprint_of(text: &str) -> String {
    Sha256::digest(text.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn changed(file: &Path) -> String {
    format!(
        "{} changed since you were asked about it. Nothing was removed: ask again to see what removing it changes now.",
        file.display()
    )
}

impl ContextRemoval {
    fn with_files(mut self, file: &Path, written: &Path) -> Self {
        self.file = file.display().to_string();
        self.written = written.display().to_string();
        self
    }
}

const CONTEXTS: &str = "contexts";
const CLUSTERS: &str = "clusters";
const USERS: &str = "users";
const CURRENT: &str = "current-context";

/// The plan (without its file names) and the file's new text.
fn edit(text: &str, context: &str, in_use: &InUse) -> Result<(ContextRemoval, String)> {
    let mut doc: Value = serde_yaml::from_str(text).context("the file is not valid YAML")?;
    let map = doc
        .as_mapping_mut()
        .ok_or_else(|| anyhow!("the file is not a kubeconfig"))?;
    let contexts = entries(map, CONTEXTS);
    let entry = contexts
        .iter()
        .find(|e| name_of(e) == Some(context))
        .ok_or_else(|| anyhow!("the file has no context named {context}"))?;
    let field = |f: &str| {
        entry
            .get("context")
            .and_then(|c| c.get(f))
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string()
    };
    let (cluster, user) = (field("cluster"), field("user"));
    let others: Vec<&Value> = contexts
        .iter()
        .filter(|e| name_of(e) != Some(context))
        .collect();
    let used_by_others = |f: &str, name: &str| {
        others.iter().any(|e| {
            e.get("context")
                .and_then(|c| c.get(f))
                .and_then(Value::as_str)
                == Some(name)
        })
    };
    let defined =
        |key: &str, name: &str| entries(map, key).iter().any(|e| name_of(e) == Some(name));
    // Removed too only if this file defines it and nothing else uses it.
    let goes = |key: &str, field: &str, name: &str, others: &HashSet<String>| {
        !name.is_empty()
            && defined(key, name)
            && !used_by_others(field, name)
            && !others.contains(name)
    };
    let cluster = if goes(CLUSTERS, "cluster", &cluster, &in_use.clusters) {
        cluster
    } else {
        String::new()
    };
    let user = if goes(USERS, "user", &user, &in_use.users) {
        user
    } else {
        String::new()
    };
    let current = map.get(CURRENT).and_then(Value::as_str) == Some(context);

    let mut removals = vec![(CONTEXTS, context)];
    if !cluster.is_empty() {
        removals.push((CLUSTERS, cluster.as_str()));
    }
    if !user.is_empty() {
        removals.push((USERS, user.as_str()));
    }
    for (key, name) in &removals {
        if let Some(Value::Sequence(list)) = map.get_mut(*key) {
            list.retain(|e| name_of(e) != Some(name));
        }
    }
    if current {
        map.insert(CURRENT.into(), Value::String(String::new()));
    }

    let edited = text::remove_entries(text, &removals, current)
        .filter(|t| serde_yaml::from_str::<Value>(t).ok().as_ref() == Some(&doc));
    let keeps_formatting = edited.is_some();
    let next = match edited {
        Some(t) => t,
        None => serde_yaml::to_string(&doc).context("cannot write the kubeconfig")?,
    };
    let plan = ContextRemoval {
        file: String::new(),
        written: String::new(),
        context: context.to_string(),
        cluster,
        user,
        current,
        keeps_formatting,
        fingerprint: fingerprint_of(text),
    };
    Ok((plan, next))
}

/// The entries of list `key` (`[]` if there is none).
fn entries(map: &serde_yaml::Mapping, key: &str) -> Vec<Value> {
    match map.get(key) {
        Some(Value::Sequence(list)) => list.clone(),
        _ => Vec::new(),
    }
}

fn name_of(entry: &Value) -> Option<&str> {
    entry.get("name").and_then(Value::as_str)
}
