//! Removing a context from the kubeconfig file it comes from (#681): the
//! one place nauvi changes a kubeconfig file the user owns.
//!
//! [`plan_context_removal`] says what would go (the context, and its
//! cluster and user entries when no other context uses them) without
//! writing anything; [`remove_context`] does it, only if the plan made
//! then is still the one the user was asked about (its
//! [`ContextRemoval::fingerprint`] covers the file's text and every part
//! of the plan, the other files included).
//!
//! A file of the default kubeconfig (`KUBECONFIG=a:b`) is merged with the
//! others by kubectl: a context of one may use another's cluster or user
//! entries, and the same context name may be defined in several. Every
//! other file is read for that ([`other_files`]), all its contexts
//! counted, not only the ones kubectl shows.
//!
//! The file keeps its comments and formatting where it can: the entries'
//! lines are taken out of the text ([`text`]), and the result is checked
//! against the same change made to the parsed YAML. Only if they differ
//! (a layout the line edit does not know) is the file written from the
//! parsed YAML, which loses its comments; the plan says so beforehand.
//! How the file is written (atomically, with its owner and permissions,
//! through a symlink, under kubectl's lock) is in [`write`].

mod emit;
mod text;
mod write;

#[cfg(test)]
mod tests;

use anyhow::{anyhow, bail, Context as _, Result};
use serde::Serialize;
use serde_yaml::Value;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::path::{Path, PathBuf};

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
    /// Other files of the default kubeconfig that define a context of the
    /// same name: kubectl still has one after the removal (theirs).
    pub also_defined_in: Vec<String>,
    /// Other files of the default kubeconfig whose `current-context` names
    /// it. They are not changed: kubectl's current context then names a
    /// context that is gone, unless `also_defined_in` has one.
    pub current_in: Vec<String>,
    /// The rest of the file stays as it is, comments included. `false`:
    /// the file is written again from its parsed YAML, without comments.
    pub keeps_formatting: bool,
    /// The SHA-256 of the file's text and of everything above: the
    /// removal is made only while it is the same.
    pub fingerprint: String,
}

/// What the other files of the default kubeconfig say about a context.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct OtherFiles {
    /// Cluster names their contexts use: those entries are kept.
    pub clusters: HashSet<String>,
    /// User names their contexts use: those entries are kept.
    pub users: HashSet<String>,
    /// Those that define a context of the same name.
    pub also_defined_in: Vec<String>,
    /// Those whose `current-context` names it.
    pub current_in: Vec<String>,
}

/// Read `files` (the default kubeconfig's other files; ones that do not
/// exist are skipped, as kubectl skips them) for what they say about
/// context `context`. A file that cannot be read is an error: what it
/// uses is not known, so nothing is removed.
pub fn other_files(files: &[PathBuf], context: &str) -> Result<OtherFiles> {
    let mut out = OtherFiles::default();
    for file in files {
        let text = match std::fs::read_to_string(file) {
            Ok(t) => t,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(e) => bail!(
                "cannot read {}, another file of your kubeconfig, to see what it uses: {e}",
                file.display()
            ),
        };
        let doc: Value = serde_yaml::from_str(&text).with_context(|| {
            format!(
                "cannot read {}, another file of your kubeconfig, to see what it uses",
                file.display()
            )
        })?;
        let shown = file.display().to_string();
        for (name, cluster, user) in contexts_of(&doc) {
            out.clusters.insert(cluster);
            out.users.insert(user);
            if name == context && !out.also_defined_in.contains(&shown) {
                out.also_defined_in.push(shown.clone());
            }
        }
        if doc.get(CURRENT).and_then(Value::as_str) == Some(context) {
            out.current_in.push(shown);
        }
    }
    Ok(out)
}

/// What removing context `context` from `file` would change. Writes
/// nothing.
pub fn plan_context_removal(
    file: &Path,
    context: &str,
    others: &OtherFiles,
) -> Result<ContextRemoval> {
    let written = write::real_file(file)?;
    let text = write::read(&written, file)?;
    Ok(planned(file, &written, &text, context, others)?.0)
}

/// Remove context `context` from `file`, if what it changes is still what
/// `fingerprint` (from the plan the user was asked about) names. Else
/// nothing is written.
pub fn remove_context(
    file: &Path,
    context: &str,
    others: &OtherFiles,
    fingerprint: &str,
) -> Result<ContextRemoval> {
    let written = write::real_file(file)?;
    let _lock = write::Lock::take(file)?;
    let text = write::read(&written, file)?;
    let (plan, next) = planned(file, &written, &text, context, others)?;
    if plan.fingerprint != fingerprint {
        bail!(changed(file));
    }
    write::replace(&written, file, &sha256(&text), &next)?;
    Ok(plan)
}

/// The plan, with its fingerprint, and the file's new text.
fn planned(
    file: &Path,
    written: &Path,
    text: &str,
    context: &str,
    others: &OtherFiles,
) -> Result<(ContextRemoval, String)> {
    let (mut plan, next) = edit(text, context, others)
        .with_context(|| format!("cannot remove {context} from {}", file.display()))?;
    plan.file = file.display().to_string();
    plan.written = written.display().to_string();
    plan.fingerprint = fingerprint(&plan, text);
    Ok((plan, next))
}

/// The SHA-256 of `text`, in hex.
pub(crate) fn sha256(text: &str) -> String {
    Sha256::digest(text.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// What the user is asked about, as one hash: the file's text and every
/// field of the plan (each length-prefixed, so no two plans read alike).
fn fingerprint(plan: &ContextRemoval, text: &str) -> String {
    let mut parts: Vec<String> = vec![
        sha256(text),
        plan.file.clone(),
        plan.written.clone(),
        plan.context.clone(),
        plan.cluster.clone(),
        plan.user.clone(),
        plan.current.to_string(),
        plan.keeps_formatting.to_string(),
    ];
    parts.push(plan.also_defined_in.len().to_string());
    parts.extend(plan.also_defined_in.iter().cloned());
    parts.push(plan.current_in.len().to_string());
    parts.extend(plan.current_in.iter().cloned());
    let joined: String = parts.iter().map(|p| format!("{}:{p}", p.len())).collect();
    sha256(&joined)
}

fn changed(file: &Path) -> String {
    format!(
        "{} (or another file of your kubeconfig) changed since you were asked about it. Nothing was removed: ask again to see what removing it changes now.",
        file.display()
    )
}

const CONTEXTS: &str = "contexts";
const CLUSTERS: &str = "clusters";
const USERS: &str = "users";
const CURRENT: &str = "current-context";

/// `text` parsed, with YAML merge keys (`<<:`) applied as kubectl applies
/// them: every check and edit works on that.
///
/// serde_yaml merges on any key that reads as `<<`, but kubectl only on a
/// plain one: a quoted `"<<"` (or `!!str <<`, an escape) is a string key
/// to kubectl, and merging it would write what it holds (an `exec`, a
/// `cmd-path`) into the entry. So every `<<` key must be a plain `<<:` in
/// the text; otherwise the file is refused.
fn merged(text: &str) -> Result<Value> {
    let mut doc: Value = serde_yaml::from_str(text)?;
    if merge_keys(&doc) != plain_merge_keys(text) {
        bail!(
            "the file has a `<<` key that is not a plain merge key (quoted, tagged or escaped), \
             which kubectl and nauvi would read differently. Nothing was changed: edit the file by hand."
        );
    }
    doc.apply_merge()
        .context("a merge key (<<) in the file is not valid")?;
    Ok(doc)
}

/// How many mapping keys of `v` read as `<<` (aliases expanded).
fn merge_keys(v: &Value) -> usize {
    match v {
        Value::Mapping(m) => m
            .iter()
            .map(|(k, e)| usize::from(k.as_str() == Some("<<")) + merge_keys(k) + merge_keys(e))
            .sum(),
        Value::Sequence(list) => list.iter().map(merge_keys).sum(),
        Value::Tagged(t) => merge_keys(&t.value),
        _ => 0,
    }
}

/// How many plain `<<:` keys the text spells: `<<` with only blanks
/// between it and the start of a line, a `-`, `{` or `,` before it (no
/// tag, anchor or quote), then optional blanks and `:`.
fn plain_merge_keys(text: &str) -> usize {
    let b = text.as_bytes();
    let blank = |c: u8| c == b' ' || c == b'\t';
    (0..b.len().saturating_sub(1))
        .filter(|&i| {
            b[i] == b'<'
                && b[i + 1] == b'<'
                && b[..i]
                    .iter()
                    .rev()
                    .find(|&&c| !blank(c))
                    .is_none_or(|c| matches!(c, b'\n' | b'\r' | b'-' | b'{' | b','))
                && b[i + 2..]
                    .iter()
                    .find(|&&c| !blank(c))
                    .is_some_and(|&c| c == b':')
        })
        .count()
}

/// Each context of a parsed kubeconfig: `(name, cluster, user)`, with YAML
/// merge keys (`<<:`) applied as kubectl applies them.
fn contexts_of(doc: &Value) -> Vec<(String, String, String)> {
    let mut merged = doc.clone();
    if merged.apply_merge().is_err() {
        merged = doc.clone();
    }
    let field = |e: &Value, f: &str| {
        e.get("context")
            .and_then(|c| c.get(f))
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string()
    };
    match merged.get(CONTEXTS) {
        Some(Value::Sequence(list)) => list
            .iter()
            .filter_map(|e| {
                Some((
                    name_of(e)?.to_string(),
                    field(e, "cluster"),
                    field(e, "user"),
                ))
            })
            .collect(),
        _ => Vec::new(),
    }
}

/// The plan (without its file names and fingerprint) and the file's new text.
fn edit(text: &str, context: &str, others: &OtherFiles) -> Result<(ContextRemoval, String)> {
    let mut doc = merged(text).context("the file is not valid YAML")?;
    let contexts = contexts_of(&doc);
    let named = contexts.iter().filter(|(n, _, _)| n == context).count();
    if named > 1 {
        bail!(
            "the file has {named} contexts named {context}; kubectl uses only the first. \
             Remove the extra ones by hand: nauvi does not choose for you."
        );
    }
    let map = doc
        .as_mapping_mut()
        .ok_or_else(|| anyhow!("the file is not a kubeconfig"))?;
    let (_, cluster, user) = contexts
        .iter()
        .find(|(n, _, _)| n == context)
        .cloned()
        .ok_or_else(|| anyhow!("the file has no context named {context}"))?;
    let rest: Vec<&(String, String, String)> =
        contexts.iter().filter(|(n, _, _)| n != context).collect();
    let defined =
        |key: &str, name: &str| entries(map, key).iter().any(|e| name_of(e) == Some(name));
    // Removed too only if this file defines it and nothing else uses it.
    let cluster = if !cluster.is_empty()
        && defined(CLUSTERS, &cluster)
        && !rest.iter().any(|(_, c, _)| *c == cluster)
        && !others.clusters.contains(&cluster)
    {
        cluster
    } else {
        String::new()
    };
    let user = if !user.is_empty()
        && defined(USERS, &user)
        && !rest.iter().any(|(_, _, u)| *u == user)
        && !others.users.contains(&user)
    {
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
        .filter(|t| merged(t).ok().as_ref() == Some(&doc));
    let keeps_formatting = edited.is_some();
    let next = match edited {
        Some(t) => t,
        None => emit::to_yaml(&doc)?,
    };
    // Whichever way it was written: the new text must read back without
    // the context and the entries planned to go, and nothing else gone.
    let after = merged(&next).context("cannot write the kubeconfig")?;
    let left = contexts_of(&after);
    let still = |key: &str, name: &str| {
        !name.is_empty()
            && after
                .as_mapping()
                .is_some_and(|m| entries(m, key).iter().any(|e| name_of(e) == Some(name)))
    };
    if after != doc
        || left.iter().any(|(n, _, _)| n == context)
        || still(CLUSTERS, &cluster)
        || still(USERS, &user)
    {
        bail!("cannot remove it: the file would not read back as planned. Nothing was changed.");
    }
    let plan = ContextRemoval {
        file: String::new(),
        written: String::new(),
        context: context.to_string(),
        cluster,
        user,
        current,
        also_defined_in: others.also_defined_in.clone(),
        current_in: others.current_in.clone(),
        keeps_formatting,
        fingerprint: String::new(),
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
