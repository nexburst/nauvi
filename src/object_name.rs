//! Which names may go into a request's path.
//!
//! A name is one segment of the path, and nothing escapes it on the way: a
//! name with a `/` would ask the API server for something else than the
//! object of the kind it was given with. So a name that is not one plain
//! segment is refused before a request exists. [`crate::api`] checks every
//! request made through it; the few that build a path themselves call
//! [`check_name`] and [`check_namespace`].
//!
//! The API server has the same rule for names (`/`, `%`, `.` and `..` are
//! refused for every kind). Its stricter rules differ per kind (an RBAC name
//! may be `system:node`, a CRD's has dots), so they are left to it.

use std::fmt;

/// A name that cannot be used in a request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BadName(String);

impl fmt::Display for BadName {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for BadName {}

/// As the client's own errors, so that callers handle one type.
impl From<BadName> for kube::Error {
    fn from(e: BadName) -> Self {
        kube::Error::Service(Box::new(e))
    }
}

/// Whether `err` itself is a request refused for its name.
pub(crate) fn is_bad_name(err: &kube::Error) -> bool {
    matches!(err, kube::Error::Service(e) if e.is::<BadName>())
}

/// Check the name of an object.
pub fn check_name(name: &str) -> Result<(), BadName> {
    check("object", name)
}

/// Check the name of a namespace.
pub fn check_namespace(namespace: &str) -> Result<(), BadName> {
    check("namespace", namespace)
}

fn check(what: &str, name: &str) -> Result<(), BadName> {
    if name.is_empty() {
        return Err(BadName(format!("the {what} name is empty")));
    }
    // `{:?}` shows control characters escaped.
    let bad = |why: &str| {
        Err(BadName(format!(
            "{name:?} is not a valid {what} name: {why}"
        )))
    };
    if name == "." || name == ".." {
        return bad("it cannot be '.' or '..'");
    }
    match name.chars().find(|c| !allowed(*c)) {
        None => Ok(()),
        Some(' ') => bad("it cannot contain spaces"),
        Some(c) if c.is_control() => bad("it cannot contain control characters"),
        Some(c) => bad(&format!("it cannot contain '{c}'")),
    }
}

/// `/` and `%` are what the API server refuses in any name; the others
/// cannot be in a URL's path.
fn allowed(c: char) -> bool {
    !c.is_control() && !matches!(c, '/' | '%' | '?' | '#' | ' ' | '<' | '>' | '`')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_kubernetes_uses_are_allowed() {
        for name in [
            "web",
            "web-7d9f-abcde",
            "system:node",
            "system:controller:job-controller",
            "certificates.cert-manager.io",
            "v1.metrics.k8s.io",
            "kube-root-ca.crt",
            "sh.helm.release.v1.web.v3",
            "user@example.com",
            "CORP\\admins",
            "a..b",
            "...",
            "ip-10-0-0-1.eu-west-1.compute.internal",
        ] {
            assert_eq!(check_name(name), Ok(()), "{name}");
        }
        assert_eq!(check_namespace("kube-system"), Ok(()));
    }

    #[test]
    fn names_that_are_not_one_path_segment_are_refused() {
        for name in [
            "", ".", "..", "/", "a/b", "/a", "a/", "../a", "a%2Fb", "a%2fb", "%", "a?b", "a#b",
            "a b", "a\nb", "a\0", "a\u{7f}", "a\u{85}", "a<b", "a>b", "a`b",
        ] {
            assert!(check_name(name).is_err(), "{name:?}");
            assert!(check_namespace(name).is_err(), "{name:?}");
        }
    }

    #[test]
    fn the_message_says_what_is_wrong() {
        let name = |n| check_name(n).unwrap_err().to_string();
        assert_eq!(name(""), "the object name is empty");
        assert_eq!(
            name("a/b"),
            "\"a/b\" is not a valid object name: it cannot contain '/'"
        );
        assert_eq!(
            name(".."),
            "\"..\" is not a valid object name: it cannot be '.' or '..'"
        );
        assert_eq!(
            name("a\nb"),
            "\"a\\nb\" is not a valid object name: it cannot contain control characters"
        );
        assert_eq!(
            check_namespace("a%2Fb").unwrap_err().to_string(),
            "\"a%2Fb\" is not a valid namespace name: it cannot contain '%'"
        );
    }

    #[test]
    fn as_a_client_error_it_reads_the_same() {
        let e = kube::Error::from(check_name("a/b").unwrap_err());
        assert!(is_bad_name(&e));
        let plain = "\"a/b\" is not a valid object name: it cannot contain '/'";
        assert_eq!(crate::errors::chain_text(&e), plain);
        assert_eq!(
            crate::error_text(&anyhow::Error::from(e).context("reading it")),
            format!("reading it: {plain}")
        );
    }
}
