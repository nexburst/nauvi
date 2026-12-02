//! Taking entries out of a kubeconfig's text line by line, so the rest of
//! the file (comments, order, quoting, blank lines) stays as it is.
//!
//! It knows the block layout kubectl writes and people edit: a top-level
//! `contexts:` (`clusters:`, `users:`) followed by `- ` items, indented or
//! not. Anything else (a flow list, a key written twice, an item it cannot
//! parse) gives `None`, and the caller writes the parsed YAML instead. The
//! caller also checks the result parses to the expected YAML, so a mistake
//! here never reaches the file.

use serde_yaml::Value;

/// `text` without the items of each `(list, name)` in `removals`, and with
/// `current-context: ""` if `clear_current`. A list left empty becomes
/// `list: []`.
pub(super) fn remove_entries(
    text: &str,
    removals: &[(&str, &str)],
    clear_current: bool,
) -> Option<String> {
    let lines: Vec<&str> = text.split_inclusive('\n').collect();
    let mut keep = vec![true; lines.len()];
    let mut replace: Vec<Option<String>> = vec![None; lines.len()];
    for (key, name) in removals {
        let start = top_key(&lines, key)?;
        if !rest_after_key(lines[start], key).is_empty() {
            return None;
        }
        let end = block_end(&lines, start + 1);
        let items = items(&lines, start + 1, end)?;
        let mut kept = 0;
        for (from, to) in items {
            if item_name(&lines[from..to])?.as_deref() == Some(*name) {
                keep[from..to].iter_mut().for_each(|k| *k = false);
            } else {
                kept += 1;
            }
        }
        if kept == 0 {
            replace[start] = Some(format!("{key}: []{}", eol(lines[start])));
        }
    }
    if clear_current {
        let at = top_key(&lines, "current-context")?;
        replace[at] = Some(format!("current-context: \"\"{}", eol(lines[at])));
    }
    let mut out = String::with_capacity(text.len());
    for (i, line) in lines.iter().enumerate() {
        if let Some(r) = &replace[i] {
            out.push_str(r);
        } else if keep[i] {
            out.push_str(line);
        }
    }
    Some(out)
}

/// The line ending of `line` (`""` on a last line without one).
fn eol(line: &str) -> &'static str {
    if line.ends_with("\r\n") {
        "\r\n"
    } else if line.ends_with('\n') {
        "\n"
    } else {
        ""
    }
}

/// The one line that starts top-level key `key` (`None`: none, or more
/// than one).
fn top_key(lines: &[&str], key: &str) -> Option<usize> {
    let mut found = lines
        .iter()
        .enumerate()
        .filter(|(_, l)| is_key_line(l, key))
        .map(|(i, _)| i);
    let first = found.next()?;
    found.next().is_none().then_some(first)
}

fn is_key_line(line: &str, key: &str) -> bool {
    line.strip_prefix(key)
        .is_some_and(|rest| rest.starts_with(':'))
}

/// What follows `key:` on its line, without a comment.
fn rest_after_key<'a>(line: &'a str, key: &str) -> &'a str {
    let rest = line[key.len() + 1..].trim();
    if rest.starts_with('#') {
        ""
    } else {
        rest
    }
}

fn indent(line: &str) -> usize {
    line.len() - line.trim_start_matches(' ').len()
}

/// A line with nothing but blanks or a comment.
fn is_filler(line: &str) -> bool {
    let t = line.trim();
    t.is_empty() || t.starts_with('#')
}

fn is_item(line: &str, at: usize) -> bool {
    indent(line) == at && {
        let t = line[at..].trim_end();
        t == "-" || t.starts_with("- ")
    }
}

/// Where the block that starts after line `from` ends: at the next
/// top-level line that is not an unindented `- ` item.
fn block_end(lines: &[&str], from: usize) -> usize {
    (from..lines.len())
        .find(|&i| {
            let l = lines[i];
            !is_filler(l) && indent(l) == 0 && !l.starts_with('\t') && !is_item(l, 0)
        })
        .unwrap_or(lines.len())
}

/// The items of the block `from..to`, each as its lines `(start, end)`,
/// without the blank and comment lines that follow it.
fn items(lines: &[&str], from: usize, to: usize) -> Option<Vec<(usize, usize)>> {
    let first = (from..to).find(|&i| !is_filler(lines[i]))?;
    let at = indent(lines[first]);
    if !is_item(lines[first], at) {
        return None;
    }
    let mut starts = Vec::new();
    for (i, &l) in lines.iter().enumerate().take(to).skip(first) {
        if is_filler(l) {
            continue;
        }
        if l.starts_with('\t') || indent(l) < at {
            return None;
        }
        if is_item(l, at) {
            starts.push(i);
        }
    }
    let mut out = Vec::new();
    for (n, &s) in starts.iter().enumerate() {
        let mut e = starts.get(n + 1).copied().unwrap_or(to);
        while e > s + 1 && is_filler(lines[e - 1]) {
            e -= 1;
        }
        out.push((s, e));
    }
    Some(out)
}

/// The `name` of the item in `lines` (`Some(None)`: it has none; `None`:
/// it does not parse).
fn item_name(lines: &[&str]) -> Option<Option<String>> {
    let at = indent(lines[0]);
    let mut text = String::new();
    for (i, l) in lines.iter().enumerate() {
        if i == 0 {
            text.push_str(&" ".repeat(at + 1));
            text.push_str(&l[at + 1..]);
        } else {
            text.push_str(l);
        }
    }
    let value: Value = serde_yaml::from_str(&text).ok()?;
    Some(
        value
            .get("name")
            .and_then(Value::as_str)
            .map(str::to_string),
    )
}
