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
//! not take N timeouts. A call that comes within [`SHARE_FAILURE`] of a
//! failure takes it too, so the views starting together after a fast
//! failure (refused, a name that does not resolve) make one attempt, not
//! one each ([`ConnectTries::recent_failure`]).
//!
//! Retry now ([`ConnectTries::retry_now`]) forgets that failure, so the next
//! call really tries (and the calls behind it share its outcome), and
//! abandons the attempt in progress, so the call waiting for it starts a
//! new one right away. An attempt that logs in with a plugin (`exec`,
//! `auth-provider`) is not abandoned: it may be waiting for the user (a
//! browser sign-in), and a second run would ask again. Retry now then
//! takes effect when that attempt ends.

use super::WindowEmitter;
use serde::Serialize;
use specta::Type;
use std::future::Future;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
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

/// How long a failure stands for the calls that come after it.
pub(crate) const SHARE_FAILURE: Duration = Duration::from_secs(2);

/// Where a session's connect attempts stand.
#[derive(Default)]
pub(crate) struct ConnectTries {
    /// Failed attempts since the last one that worked.
    failed: AtomicU32,
    /// Bumped by every failed attempt, so a waiting call sees one failed.
    generation: AtomicU64,
    last_error: Mutex<String>,
    /// When the last attempt failed (`None`: it worked, or Retry now).
    last_failure: Mutex<Option<Instant>>,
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

    /// The error of an attempt that failed less than [`SHARE_FAILURE`]
    /// ago, unless Retry now was pressed since: the caller takes it
    /// instead of making an attempt of its own.
    pub(crate) fn recent_failure(&self) -> Option<String> {
        self.recent_failure_at(Instant::now())
    }

    fn recent_failure_at(&self, now: Instant) -> Option<String> {
        let at = (*self.last_failure.lock().unwrap())?;
        (now.saturating_duration_since(at) < SHARE_FAILURE)
            .then(|| self.last_error.lock().unwrap().clone())
    }

    /// Retry now: the next call makes an attempt, and the attempt in
    /// progress (unless it logs in with a plugin) is abandoned, so its
    /// caller starts again at once. Whether one was in progress.
    pub(crate) fn retry_now(&self) -> bool {
        *self.last_failure.lock().unwrap() = None;
        let running = self.running.load(Ordering::SeqCst) > 0;
        self.retry.notify_waiters();
        running
    }

    /// Run `build` (one attempt) until it ends or is abandoned, then count
    /// the outcome. `cluster` names it for the window, `context` and
    /// `server` for the log. `plugin`: it logs in with a plugin, and is
    /// never abandoned.
    pub(crate) async fn attempt<T, F, Fut>(
        &self,
        cluster: &str,
        context: &str,
        server: &str,
        plugin: bool,
        build: F,
    ) -> Result<T, String>
    where
        F: Fn() -> Fut,
        Fut: Future<Output = Result<T, String>>,
    {
        // Logged without the user and password a URL may hold.
        let server = nauvi::proxy::redact_credentials(server);
        let server = server.as_str();
        let running = Running::new(&self.running);
        let result = if plugin {
            build().await
        } else {
            loop {
                let wake = self.retry.notified();
                tokio::pin!(wake);
                wake.as_mut().enable();
                tokio::select! {
                    r = build() => break r,
                    () = wake => {
                        tracing::info!(context, server, "connect attempt abandoned: Retry now");
                    }
                }
            }
        };
        drop(running);
        match &result {
            Ok(_) => self.succeeded(cluster),
            Err(e) => self.failed(cluster, context, server, e),
        }
        result
    }

    fn failed(&self, cluster: &str, context: &str, server: &str, error: &str) {
        let attempt = self.failed.fetch_add(1, Ordering::SeqCst) + 1;
        *self.last_error.lock().unwrap() = error.to_string();
        *self.last_failure.lock().unwrap() = Some(Instant::now());
        self.generation.fetch_add(1, Ordering::SeqCst);
        // The message is the readable one the UI shows: the error chain,
        // with credentials in URLs masked (`nauvi::proxy::redact_credentials`);
        // the log writes each event on one line (`crate::logging`).
        tracing::warn!(context, server, attempt, "connect attempt failed: {error}");
        self.emit(cluster, attempt, error);
    }

    fn succeeded(&self, cluster: &str) {
        *self.last_failure.lock().unwrap() = None;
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

/// Counts an attempt in progress while it lives, so a call whose future is
/// dropped (its caller went away) does not leave it counted.
struct Running<'a>(&'a AtomicU32);

impl<'a> Running<'a> {
    fn new(n: &'a AtomicU32) -> Self {
        n.fetch_add(1, Ordering::SeqCst);
        Self(n)
    }
}

impl Drop for Running<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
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
            .attempt("c", "c", "https://x", false, || async {
                Err::<(), _>("nope".to_string())
            })
            .await;
        assert_eq!(err.unwrap_err(), "nope");
        let _ = t
            .attempt("c", "c", "https://x", false, || async {
                Err::<(), _>("nope".to_string())
            })
            .await;
        assert_eq!(t.failed_count(), 2);
        t.attempt("c", "c", "https://x", false, || async { Ok(()) })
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
            .attempt("c", "c", "s", false, || async {
                Err::<(), _>("down".to_string())
            })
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
            t2.attempt("c", "c", "s", false, || {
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

    #[tokio::test]
    async fn a_failure_stands_for_a_moment_unless_retry_now() {
        let t = ConnectTries::default();
        let _ = t
            .attempt("c", "c", "s", false, || async {
                Err::<(), _>("refused".to_string())
            })
            .await;
        assert_eq!(t.recent_failure().as_deref(), Some("refused"));
        let later = Instant::now() + SHARE_FAILURE;
        assert_eq!(t.recent_failure_at(later), None);
        let _ = t
            .attempt("c", "c", "s", false, || async {
                Err::<(), _>("refused".to_string())
            })
            .await;
        t.retry_now();
        assert_eq!(t.recent_failure(), None);
    }

    #[tokio::test]
    async fn a_dropped_attempt_is_not_left_running() {
        let t = ConnectTries::default();
        let hang = t.attempt("c", "c", "s", false, || {
            std::future::pending::<Result<(), String>>()
        });
        let _ = tokio::time::timeout(Duration::from_millis(20), hang).await;
        assert!(!t.retry_now());
    }

    #[tokio::test]
    async fn a_plugin_login_is_not_abandoned() {
        let t = Arc::new(ConnectTries::default());
        let starts = Arc::new(AtomicU32::new(0));
        let (t2, s2) = (t.clone(), starts.clone());
        let (tx, rx) = tokio::sync::oneshot::channel::<()>();
        let rx = Arc::new(tokio::sync::Mutex::new(Some(rx)));
        let task = tokio::spawn(async move {
            t2.attempt("c", "c", "s", true, || {
                s2.fetch_add(1, Ordering::SeqCst);
                let rx = rx.clone();
                async move {
                    if let Some(rx) = rx.lock().await.take() {
                        let _ = rx.await;
                    }
                    Ok::<_, String>(())
                }
            })
            .await
        });
        while starts.load(Ordering::SeqCst) == 0 {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        assert!(t.retry_now());
        tokio::time::sleep(Duration::from_millis(30)).await;
        assert_eq!(starts.load(Ordering::SeqCst), 1, "not run again");
        tx.send(()).unwrap();
        task.await.unwrap().unwrap();
        assert_eq!(starts.load(Ordering::SeqCst), 1);
    }
}
