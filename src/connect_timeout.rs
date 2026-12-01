//! Says how long a connect attempt waited when it gave up (#680): kube's
//! connect timeout ends with "client error (Connect): deadline has
//! elapsed", which does not say that the server never answered, nor after
//! how long.

use std::error::Error as StdError;
use std::time::Duration;

/// `message` (the readable error of a failed connect, see
/// [`crate::auth::describe_client_error`]) with " (timed out after 30 s)"
/// appended when `err` is the connect timeout running out. Any other error
/// (a read timeout, a refused connection) leaves it as it is.
pub fn with_connect_timeout(
    message: String,
    err: &(dyn StdError + 'static),
    timeout: Option<Duration>,
) -> String {
    match timeout {
        Some(t) if is_connect_timeout(err) => format!("{message} (timed out after {})", secs(t)),
        _ => message,
    }
}

/// Whether the chain is hyper's connect phase ending in a timeout.
fn is_connect_timeout(err: &(dyn StdError + 'static)) -> bool {
    let mut connect = false;
    let mut timed_out = false;
    let mut cur: Option<&(dyn StdError + 'static)> = Some(err);
    while let Some(e) = cur {
        if let Some(io) = e.downcast_ref::<std::io::Error>() {
            timed_out |= io.kind() == std::io::ErrorKind::TimedOut;
        }
        let text = e.to_string();
        // hyper-util's legacy client: "client error (Connect)".
        connect |= text.contains("(Connect)");
        timed_out |= text.contains("deadline has elapsed");
        cur = e.source();
    }
    connect && timed_out
}

/// `30 s`, `1.5 s`.
fn secs(d: Duration) -> String {
    let ms = d.as_millis();
    if ms.is_multiple_of(1000) {
        format!("{} s", ms / 1000)
    } else {
        format!("{:.1} s", d.as_secs_f64())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fmt;

    /// An error with a message and a source, like hyper's.
    #[derive(Debug)]
    struct Wrap(&'static str, Box<dyn StdError + Send + Sync + 'static>);
    impl fmt::Display for Wrap {
        fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str(self.0)
        }
    }
    impl StdError for Wrap {
        fn source(&self) -> Option<&(dyn StdError + 'static)> {
            Some(&*self.1)
        }
    }

    fn io(kind: std::io::ErrorKind, msg: &str) -> Box<dyn StdError + Send + Sync> {
        Box::new(std::io::Error::new(kind, msg.to_string()))
    }

    const MSG: &str = "Cannot reach the cluster for `eks` (https://10.0.0.1:443): client error (Connect): deadline has elapsed";

    #[test]
    fn a_connect_timeout_says_how_long_it_waited() {
        let err = Wrap(
            "client error (Connect)",
            io(std::io::ErrorKind::TimedOut, "deadline has elapsed"),
        );
        let out = with_connect_timeout(MSG.into(), &err, Some(Duration::from_secs(30)));
        assert_eq!(out, format!("{MSG} (timed out after 30 s)"));
        let out = with_connect_timeout(MSG.into(), &err, Some(Duration::from_millis(1500)));
        assert!(out.ends_with("(timed out after 1.5 s)"), "{out}");
    }

    #[test]
    fn other_errors_are_left_alone() {
        let refused = Wrap(
            "client error (Connect)",
            io(std::io::ErrorKind::ConnectionRefused, "Connection refused"),
        );
        let t = Some(Duration::from_secs(30));
        assert_eq!(with_connect_timeout("m".into(), &refused, t), "m");
        // A read timeout is not the connect phase.
        let read = Wrap(
            "error reading a body",
            io(std::io::ErrorKind::TimedOut, "deadline has elapsed"),
        );
        assert_eq!(with_connect_timeout("m".into(), &read, t), "m");
        // No timeout set: nothing to say.
        let err = Wrap(
            "client error (Connect)",
            io(std::io::ErrorKind::TimedOut, "deadline has elapsed"),
        );
        assert_eq!(with_connect_timeout("m".into(), &err, None), "m");
    }
}
