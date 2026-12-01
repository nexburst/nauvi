//! A session's connect attempts (#680). Building a client logs in and makes
//! the first request, so a server that does not answer fails it only after
//! the connect timeout (30 s). Each failed attempt is counted, logged with
//! the context, the server and the error chain, and reported to the window
//! ([`ClusterConnectProblem`]) while the UI keeps retrying; the first
//! attempt that works clears it.
//!
//! The calls that wait for an attempt (every command needs the client)
//! share its outcome: a call that waited while one failed gets that error
//! instead of starting the next 30 s attempt itself, so N waiting calls do
//! not take N timeouts. Retry now ([`ConnectTries::retry_now`]) abandons
//! the attempt in progress, and the call waiting for it starts a new one
//! right away.

use super::WindowEmitter;
use serde::Serialize;
use specta::Type;
use std::future::Future;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri_specta::Event;
use tokio::sync::Notify;

/// A cluster's connect attempts went wrong, or work again. Sent to the
/// window that connects it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type, Event)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ClusterConnectProblem {
    pub(crate) cluster: String,
    /// How many attempts failed in a row (`0`: the last one worked).
    pub(crate) failed: u32,
    /// Why the last one failed (`""` when it worked).
    pub(crate) error: String,
}

/// Where a session's connect attempts stand.
#[derive(Default)]
pub(crate) struct ConnectTries {
    /// Failed attempts since the last one that worked.
    failed: AtomicU32,
    /// Bumped by every failed attempt, so a waiting call sees one failed.
    generation: AtomicU64,
    last_error: Mutex<String>,
    /// Wakes the attempt in progress to start over (Retry now).
    retry: Notify,
    /// Set while an attempt is in progress.
    running: AtomicU32,
    /// An attempt worked once: the window was told.
    told_ok: AtomicBool,
    /// The window to tell; unset in tests.
    emitter: OnceLock<WindowEmitter>,
}

impl ConnectTries {
    /// Where to report, set once (a session belongs to one window).
    pub(crate) fn report_to(&self, make: impl FnOnce() -> WindowEmitter) {
        if self.emitter.get().is_none() {
            let _ = self.emitter.set(make());
        }
    }

    /// Mark taken before waiting for the attempt in progress.
    pub(crate) fn mark(&self) -> u64 {
        self.generation.load(Ordering::SeqCst)
    }

    /// The error of an attempt that failed since `mark`: the caller waited
    /// for it, and takes its outcome.
    pub(crate) fn failed_since(&self, mark: u64) -> Option<String> {
        (self.generation.load(Ordering::SeqCst) != mark)
            .then(|| self.last_error.lock().unwrap().clone())
    }

    /// Abandon the attempt in progress: its caller starts again at once.
    /// Whether one was in progress.
    pub(crate) fn retry_now(&self) -> bool {
        let running = self.running.load(Ordering::SeqCst) > 0;
        self.retry.notify_waiters();
        running
    }

    /// Run `build` (one attempt) until it ends or is abandoned, then count
    /// the outcome. `cluster` names it for the window, `context` and
    /// `server` for the log.
    pub(crate) async fn attempt<T, F, Fut>(
        &self,
        cluster: &str,
        context: &str,
        server: &str,
        build: F,
    ) -> Result<T, String>
    where
        F: Fn() -> Fut,
        Fut: Future<Output = Result<T, String>>,
    {
        self.running.fetch_add(1, Ordering::SeqCst);
        let result = loop {
            let wake = self.retry.notified();
            tokio::pin!(wake);
            wake.as_mut().enable();
            tokio::select! {
                r = build() => break r,
                () = wake => {
                    tracing::info!(context, server, "connect attempt abandoned: Retry now");
                }
            }
        };
        self.running.fetch_sub(1, Ordering::SeqCst);
        match &result {
            Ok(_) => self.succeeded(cluster),
            Err(e) => self.failed(cluster, context, server, e),
        }
        result
    }

    fn failed(&self, cluster: &str, context: &str, server: &str, error: &str) {
        let attempt = self.failed.fetch_add(1, Ordering::SeqCst) + 1;
        *self.last_error.lock().unwrap() = error.to_string();
        self.generation.fetch_add(1, Ordering::SeqCst);
        // The message is the readable one the UI shows: the error chain,
        // with credentials in URLs masked (`nauvi::proxy::redact_credentials`).
        tracing::warn!(
            context,
            server = %nauvi::proxy::redact_credentials(server),
            attempt,
            "connect attempt failed: {error}"
        );
        self.emit(cluster, attempt, error);
    }

    fn succeeded(&self, cluster: &str) {
        let before = self.failed.swap(0, Ordering::SeqCst);
        if before > 0 {
            tracing::info!(cluster, "connected after {before} failed attempt(s)");
        }
        // The first success of a session is told too: what the window still
        // shows may come from an earlier session on the same cluster.
        if before > 0 || !self.told_ok.swap(true, Ordering::SeqCst) {
            self.emit(cluster, 0, "");
        }
    }

    fn emit(&self, cluster: &str, failed: u32, error: &str) {
        if let Some(e) = self.emitter.get() {
            e.emit(ClusterConnectProblem {
                cluster: cluster.to_string(),
                failed,
                error: error.to_string(),
            });
        }
    }

    #[cfg(test)]
    pub(crate) fn failed_count(&self) -> u32 {
        self.failed.load(Ordering::SeqCst)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::time::Duration;

    #[tokio::test]
    async fn failures_count_up_and_a_success_clears_them() {
        let t = ConnectTries::default();
        let err = t
            .attempt("c", "c", "https://x", || async {
                Err::<(), _>("nope".to_string())
            })
            .await;
        assert_eq!(err.unwrap_err(), "nope");
        let _ = t
            .attempt("c", "c", "https://x", || async {
                Err::<(), _>("nope".to_string())
            })
            .await;
        assert_eq!(t.failed_count(), 2);
        t.attempt("c", "c", "https://x", || async { Ok(()) })
            .await
            .unwrap();
        assert_eq!(t.failed_count(), 0);
    }

    #[tokio::test]
    async fn a_waiting_call_takes_the_failure_it_waited_for() {
        let t = ConnectTries::default();
        let mark = t.mark();
        assert_eq!(t.failed_since(mark), None);
        let _ = t
            .attempt("c", "c", "s", || async { Err::<(), _>("down".to_string()) })
            .await;
        assert_eq!(t.failed_since(mark).as_deref(), Some("down"));
        assert_eq!(t.failed_since(t.mark()), None);
    }

    #[tokio::test]
    async fn retry_now_starts_the_attempt_over() {
        let t = Arc::new(ConnectTries::default());
        let starts = Arc::new(AtomicU32::new(0));
        let (t2, s2) = (t.clone(), starts.clone());
        let task = tokio::spawn(async move {
            t2.attempt("c", "c", "s", || {
                let n = s2.fetch_add(1, Ordering::SeqCst);
                async move {
                    if n == 0 {
                        // The first attempt hangs, like a server that does not answer.
                        std::future::pending::<()>().await;
                    }
                    Ok::<_, String>(n)
                }
            })
            .await
        });
        while starts.load(Ordering::SeqCst) == 0 {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        assert!(t.retry_now());
        let got = tokio::time::timeout(Duration::from_secs(5), task)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(got.unwrap(), 1);
        assert!(!t.retry_now());
    }
}
