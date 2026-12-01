//! Writing a kubeconfig from its parsed YAML (when the line edit cannot
//! keep its layout), so that kubectl reads it back the same.
//!
//! serde_yaml writes YAML 1.2: it leaves `on`, `no`, `y`... unquoted, and
//! kubectl's reader (YAML 1.1) would take them for booleans. Such strings
//! are written quoted here. Merge keys (`<<:`) are applied first, as
//! kubectl applies them, so no `<<` key is written as a plain one. The
//! text is checked to read back as the same YAML before it is used.

use super::sha256;
use anyhow::{bail, Context as _, Result};
use serde_yaml::Value;

/// The strings YAML 1.1 reads as booleans.
const YAML_1_1_BOOLS: &[&str] = &[
    "y", "Y", "yes", "Yes", "YES", "n", "N", "no", "No", "NO", "true", "True", "TRUE", "false",
    "False", "FALSE", "on", "On", "ON", "off", "Off", "OFF",
];

/// `doc` as YAML text that YAML 1.1 and 1.2 readers both read as `doc`.
pub(super) fn to_yaml(doc: &Value) -> Result<String> {
    let mut want = doc.clone();
    want.apply_merge()
        .context("a merge key (<<) in the file is not valid")?;
    let plain = serde_yaml::to_string(&want).context("cannot write the kubeconfig")?;
    // A marker that is in no string of the file (it depends on all of it).
    let nonce = &sha256(&plain)[..16];
    let mut marked = want.clone();
    let mut words = Vec::new();
    mark(&mut marked, nonce, &mut words);
    let mut out = serde_yaml::to_string(&marked).context("cannot write the kubeconfig")?;
    for (i, word) in words.iter().enumerate() {
        out = out.replace(&marker(nonce, i), &format!("'{word}'"));
    }
    if serde_yaml::from_str::<Value>(&out).ok().as_ref() != Some(&want) {
        bail!("cannot write the kubeconfig: its YAML does not read back the same");
    }
    Ok(out)
}

/// A number YAML 1.1 reads with its underscores (`1_000`, `-1_0.5e3`);
/// YAML 1.2 reads it as a string, so serde_yaml leaves it unquoted.
fn underscore_number(s: &str) -> bool {
    let body = s.strip_prefix(['-', '+']).unwrap_or(s);
    let (mantissa, exp) = match body.find(['e', 'E']) {
        Some(i) => (&body[..i], Some(&body[i + 1..])),
        None => (body, None),
    };
    let (int, frac) = match mantissa.split_once('.') {
        Some((i, f)) => (i, Some(f)),
        None => (mantissa, None),
    };
    let digits = |p: &str| p.chars().all(|c| c.is_ascii_digit() || c == '_');
    s.contains('_')
        && int.starts_with(|c: char| c.is_ascii_digit())
        && digits(int)
        && frac.is_none_or(digits)
        && exp.is_none_or(|e| {
            let e = e.strip_prefix(['-', '+']).unwrap_or(e);
            !e.is_empty() && e.chars().all(|c| c.is_ascii_digit())
        })
}

fn marker(nonce: &str, i: usize) -> String {
    format!("nauvi-quote-{nonce}-{i}-")
}

/// Replace every YAML 1.1 boolean word in `v` (keys too) with a marker.
fn mark(v: &mut Value, nonce: &str, words: &mut Vec<String>) {
    match v {
        Value::String(s) if YAML_1_1_BOOLS.contains(&s.as_str()) || underscore_number(s) => {
            let word = std::mem::replace(s, marker(nonce, words.len()));
            words.push(word);
        }
        Value::Sequence(list) => list.iter_mut().for_each(|e| mark(e, nonce, words)),
        Value::Mapping(map) => {
            let old = std::mem::take(map);
            for (mut k, mut e) in old {
                mark(&mut k, nonce, words);
                mark(&mut e, nonce, words);
                map.insert(k, e);
            }
        }
        Value::Tagged(t) => mark(&mut t.value, nonce, words),
        _ => {}
    }
}
