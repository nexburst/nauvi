//! Running commands and interactive shells in pods.

use crate::api::Api;
use anyhow::Result;
use k8s_openapi::api::core::v1::Pod;
use k8s_openapi::apimachinery::pkg::apis::meta::v1::Status;
use kube::api::{AttachParams, AttachedProcess};
use kube::Client;
use std::future::Future;
use std::time::Duration;
use tokio::io::AsyncReadExt;
use tokio::sync::mpsc::Sender;

// ---------------------------------------------------------------------------
// Pod exec.
// ---------------------------------------------------------------------------

/// The script [`exec_pod`] runs with `/bin/sh -c`: the best shell the
/// container has, `bash`, then `ash` (busybox, Alpine), then `/bin/sh`
/// itself. `dash`, Debian's `/bin/sh`, has no line editing, so without this
/// Tab and the arrow keys did nothing in Debian images (#646). `exec`
/// replaces the script's shell, so no extra process stays behind and
/// [`end_shell`] reaches the interactive shell directly. A constant: no
/// user or cluster input ever goes into it.
pub const SHELL_SCRIPT: &str = "if command -v bash >/dev/null 2>&1; then exec bash; \
     elif command -v ash >/dev/null 2>&1; then exec ash; \
     else exec /bin/sh; fi";

/// The command [`exec_pod`] runs: `/bin/sh -c` [`SHELL_SCRIPT`]. An image
/// without `/bin/sh` fails as before, with the runtime's plain error.
pub fn shell_command() -> [&'static str; 3] {
    ["/bin/sh", "-c", SHELL_SCRIPT]
}

/// Open an interactive TTY shell ([`shell_command`]) in a pod. The caller
/// drives stdin/stdout/stderr and the terminal size on the returned process.
pub async fn exec_pod(
    client: &Client,
    namespace: &str,
    name: &str,
    container: Option<&str>,
) -> Result<AttachedProcess> {
    let pods: Api<Pod> = Api::namespaced(client.clone(), namespace);
    let mut params = AttachParams::interactive_tty();
    params.container = container.map(str::to_string);
    Ok(pods.exec(name, shell_command(), &params).await?)
}

/// What [`end_shell`] types into a shell: Ctrl-C (stops the foreground
/// command, drops a half-typed line), then Ctrl-D (end of input at the
/// prompt, so the shell exits).
pub const END_SHELL_KEYS: &[u8] = b"\x03\x04";

/// How often [`end_shell`] types [`END_SHELL_KEYS`]: once per nested shell
/// or interrupted command.
pub const END_SHELL_INTERVAL: Duration = Duration::from_millis(300);

/// How long [`end_shell`] waits for the shell to exit.
pub const END_SHELL_WAIT: Duration = Duration::from_secs(2);

/// End an interactive TTY shell before its connection is dropped, the way
/// typing `exit` would. Dropping the connection, or closing stdin, is not
/// enough: the container runtime keeps a TTY process alive, so every closed
/// terminal would leave its shell running in the container.
///
/// Types [`END_SHELL_KEYS`] into `stdin` every [`END_SHELL_INTERVAL`] until
/// `exited` resolves (the process ended), for at most [`END_SHELL_WAIT`].
/// Returns whether it exited. A program that ignores Ctrl-C and Ctrl-D
/// (an editor, say) keeps the shell alive.
pub async fn end_shell(stdin: &Sender<Vec<u8>>, exited: impl Future) -> bool {
    let type_keys = async {
        loop {
            if stdin.send(END_SHELL_KEYS.to_vec()).await.is_err() {
                // Nobody reads stdin any more: wait for `exited` alone.
                std::future::pending::<()>().await;
            }
            tokio::time::sleep(END_SHELL_INTERVAL).await;
        }
    };
    let ended = async {
        tokio::select! {
            _ = exited => {},
            () = type_keys => {},
        }
    };
    tokio::time::timeout(END_SHELL_WAIT, ended).await.is_ok()
}

/// Result of a non-interactive command run in a pod.
pub struct ExecResult {
    pub stdout: String,
    pub stderr: String,
    pub success: bool,
    /// The command's exit code: 0 on success, the remote code when it ran
    /// and exited non-zero, 1 when it could not be run (see `error`).
    pub exit_code: i32,
    /// Why the command could not be run (executable not found, say);
    /// empty when it ran.
    pub error: String,
}

/// The exit code a failure status reports for a command that ran and
/// exited non-zero (`reason: NonZeroExitCode`, cause `ExitCode`).
fn status_exit_code(status: &Status) -> Option<i32> {
    if status.reason.as_deref() != Some("NonZeroExitCode") {
        return None;
    }
    status
        .details
        .as_ref()?
        .causes
        .as_ref()?
        .iter()
        .find(|c| c.reason.as_deref() == Some("ExitCode"))?
        .message
        .as_deref()?
        .trim()
        .parse()
        .ok()
        .filter(|code| *code != 0)
}

/// Whether the status a TTY session ended with says its process exited on
/// its own (`exit`, Ctrl-D, any exit code), rather than not starting
/// (no `/bin/sh` in the image) or the connection dropping (no status at
/// all), or being killed (SIGKILL or SIGTERM: the pod was deleted or its
/// container stopped, see [`killed_by`]). A tab whose shell exited can
/// close; the others keep their message.
pub fn exited_on_its_own(status: Option<&Status>) -> bool {
    match status {
        Some(s) if s.status.as_deref() == Some("Success") => true,
        Some(s) => status_exit_code(s).is_some() && killed_by(s).is_none(),
        None => false,
    }
}

/// The signal that killed a TTY session's process, from its exit code
/// (128 + the signal): `SIGKILL` (137) or `SIGTERM` (143), what the runtime
/// sends when the pod is deleted or the container stops.
pub fn killed_by(status: &Status) -> Option<&'static str> {
    kill_signal(status_exit_code(status)?)
}

/// `SIGKILL` for exit code 137, `SIGTERM` for 143 (128 + the signal).
fn kill_signal(code: i32) -> Option<&'static str> {
    match code {
        137 => Some("SIGKILL"),
        143 => Some("SIGTERM"),
        _ => None,
    }
}

/// The note for a shell that ended with `code`, when that code says it was
/// killed (see [`killed_by`]). It names the code: a shell can also exit
/// with 137 on its own (`exit 137`).
pub fn stopped_note(code: i32) -> Option<String> {
    let signal = kill_signal(code)?;
    Some(format!(
        "The shell ended with exit code {code} ({signal}): the pod may have been deleted or its container stopped."
    ))
}

/// [`stopped_note`] for the status a TTY session ended with.
pub fn stopped_note_of(status: &Status) -> Option<String> {
    stopped_note(status_exit_code(status)?)
}

/// A failure status's message without the prefix the API server repeats
/// ("Internal error occurred: Internal error occurred: ...").
fn status_message(msg: &str) -> &str {
    const PREFIX: &str = "Internal error occurred: ";
    let mut msg = msg.trim();
    while msg.starts_with(PREFIX) && msg[PREFIX.len()..].starts_with(PREFIX) {
        msg = &msg[PREFIX.len()..];
    }
    msg
}

/// The exit code and (when the command could not be run) the reason a
/// failure status reports.
fn failure_of(status: &Status) -> (i32, String) {
    match status_exit_code(status) {
        // The exit code says it all; the message only repeats it.
        Some(code) => (code, String::new()),
        None => {
            let msg = status_message(status.message.as_deref().unwrap_or_default());
            let msg = if msg.is_empty() {
                "the command could not be run"
            } else {
                msg
            };
            (1, msg.to_string())
        }
    }
}

/// Run a command in a pod (non-TTY) and collect its output.
pub async fn exec_command(
    client: &Client,
    namespace: &str,
    name: &str,
    container: Option<&str>,
    command: &[String],
) -> Result<ExecResult> {
    let pods: Api<Pod> = Api::namespaced(client.clone(), namespace);
    let params = AttachParams {
        container: container.map(str::to_string),
        stdin: false,
        stdout: true,
        stderr: true,
        tty: false,
        ..AttachParams::default()
    };
    let mut attached = pods.exec(name, command, &params).await?;
    let stdout_reader = attached.stdout();
    let stderr_reader = attached.stderr();
    // join() returns Ok even when the command fails — the failure is only
    // visible on the status channel, so read it too.
    let status_fut = attached.take_status();
    let read_stdout = async {
        match stdout_reader {
            Some(mut r) => {
                let mut buf = String::new();
                let _ = r.read_to_string(&mut buf).await;
                buf
            }
            None => String::new(),
        }
    };
    let read_stderr = async {
        match stderr_reader {
            Some(mut r) => {
                let mut buf = String::new();
                let _ = r.read_to_string(&mut buf).await;
                buf
            }
            None => String::new(),
        }
    };
    let read_status = async {
        match status_fut {
            Some(f) => f.await,
            None => None,
        }
    };
    let (stdout, stderr, joined, status) =
        tokio::join!(read_stdout, read_stderr, attached.join(), read_status);
    let (exit_code, error) = match status {
        Some(s) if s.status.as_deref() == Some("Failure") => failure_of(&s),
        _ => match joined {
            Ok(()) => (0, String::new()),
            Err(e) => (1, e.to_string()),
        },
    };
    Ok(ExecResult {
        stdout,
        stderr,
        success: exit_code == 0,
        exit_code,
        error,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn status(json: serde_json::Value) -> Status {
        serde_json::from_value(json).unwrap()
    }

    #[test]
    fn a_non_zero_exit_passes_its_code_on_without_a_message() {
        let s = status(serde_json::json!({
            "status": "Failure",
            "reason": "NonZeroExitCode",
            "message": "command terminated with non-zero exit code: command terminated with exit code 3",
            "details": { "causes": [{ "reason": "ExitCode", "message": "3" }] }
        }));
        assert_eq!(failure_of(&s), (3, String::new()));
    }

    #[test]
    fn a_command_that_cannot_run_reports_why_once() {
        let s = status(serde_json::json!({
            "status": "Failure",
            "reason": "InternalError",
            "message": "Internal error occurred: Internal error occurred: exec: \"nope\": executable file not found in $PATH",
        }));
        assert_eq!(
            failure_of(&s),
            (
                1,
                "Internal error occurred: exec: \"nope\": executable file not found in $PATH"
                    .into()
            )
        );
    }

    #[test]
    fn an_unusable_exit_code_is_a_plain_failure() {
        for code in ["x", "0"] {
            let s = status(serde_json::json!({
                "status": "Failure",
                "reason": "NonZeroExitCode",
                "message": "command terminated",
                "details": { "causes": [{ "reason": "ExitCode", "message": code }] }
            }));
            assert_eq!(failure_of(&s), (1, "command terminated".into()), "{code}");
        }
        let s = status(serde_json::json!({ "status": "Failure" }));
        assert_eq!(failure_of(&s), (1, "the command could not be run".into()));
    }

    #[test]
    fn a_shell_exits_on_its_own_with_any_code_but_not_when_it_cannot_start() {
        let ok = status(serde_json::json!({ "status": "Success" }));
        assert!(exited_on_its_own(Some(&ok)));
        let code = status(serde_json::json!({
            "status": "Failure",
            "reason": "NonZeroExitCode",
            "details": { "causes": [{ "reason": "ExitCode", "message": "130" }] }
        }));
        assert!(exited_on_its_own(Some(&code)));
        for (killed, signal) in [("137", "SIGKILL"), ("143", "SIGTERM")] {
            let s = status(serde_json::json!({
                "status": "Failure",
                "reason": "NonZeroExitCode",
                "details": { "causes": [{ "reason": "ExitCode", "message": killed }] }
            }));
            assert!(!exited_on_its_own(Some(&s)), "{killed}");
            assert_eq!(killed_by(&s), Some(signal));
        }
        assert_eq!(killed_by(&code), None);
        assert_eq!(stopped_note_of(&code), None);
        assert_eq!(
            stopped_note(137).unwrap(),
            "The shell ended with exit code 137 (SIGKILL): the pod may have been deleted or its container stopped."
        );
        assert!(stopped_note(143).unwrap().contains("143 (SIGTERM)"));
        assert_eq!(stopped_note(0), None);
        let no_sh = status(serde_json::json!({
            "status": "Failure",
            "reason": "InternalError",
            "message": "exec: \"/bin/sh\": stat /bin/sh: no such file or directory",
        }));
        assert!(!exited_on_its_own(Some(&no_sh)));
        // The connection dropped before any status came.
        assert!(!exited_on_its_own(None));
    }

    #[test]
    fn the_pod_shell_prefers_bash_then_ash_then_sh() {
        let [sh, c, script] = shell_command();
        assert_eq!((sh, c), ("/bin/sh", "-c"));
        let bash = script.find("exec bash").unwrap();
        let ash = script.find("exec ash").unwrap();
        let sh = script.find("exec /bin/sh").unwrap();
        assert!(bash < ash && ash < sh, "{script}");
        // Every branch replaces the script's shell: nothing stays behind.
        assert_eq!(script.matches("exec ").count(), 3, "{script}");
    }

    #[cfg(unix)]
    #[test]
    fn the_pod_shell_script_parses_in_a_posix_sh() {
        // The same /bin/sh -c, with each `exec` turned into an echo.
        let [sh, c, script] = shell_command();
        let probe = script
            .replace("exec bash", "echo bash")
            .replace("exec ash", "echo ash")
            .replace("exec /bin/sh", "echo sh");
        let out = std::process::Command::new(sh)
            .args([c, probe.as_str()])
            .output()
            .unwrap();
        assert!(out.status.success());
        let got = String::from_utf8(out.stdout).unwrap();
        assert!(["bash\n", "ash\n", "sh\n"].contains(&got.as_str()), "{got}");
    }

    #[tokio::test(start_paused = true)]
    async fn end_shell_types_the_keys_until_the_shell_exits() {
        let (tx, mut rx) = tokio::sync::mpsc::channel(64);
        // The shell exits on the second Ctrl-D (a nested shell, say).
        let shell = async move {
            for _ in 0..2 {
                assert_eq!(rx.recv().await.unwrap(), END_SHELL_KEYS);
            }
        };
        let started = tokio::time::Instant::now();
        assert!(end_shell(&tx, tokio::spawn(shell)).await);
        assert_eq!(started.elapsed(), END_SHELL_INTERVAL);
    }

    #[tokio::test(start_paused = true)]
    async fn end_shell_gives_up_after_the_wait() {
        let (tx, mut rx) = tokio::sync::mpsc::channel(64);
        let started = tokio::time::Instant::now();
        assert!(!end_shell(&tx, std::future::pending::<()>()).await);
        assert_eq!(started.elapsed(), END_SHELL_WAIT);
        let mut typed = 0;
        while rx.try_recv().is_ok() {
            typed += 1;
        }
        assert_eq!(typed, 7, "once at 0 ms and every 300 ms until 2 s");
    }

    #[tokio::test(start_paused = true)]
    async fn end_shell_waits_for_exit_when_stdin_is_gone() {
        let (tx, rx) = tokio::sync::mpsc::channel(64);
        drop(rx);
        let exit = tokio::time::sleep(Duration::from_millis(500));
        assert!(end_shell(&tx, exit).await);
    }
}
