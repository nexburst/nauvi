//! Tests of the `nauvi` binary: exit codes, stdout/stderr, and (the
//! `#[ignore]`d ones) its output against the kind cluster. Run those with
//! `cargo test --test cli -- --ignored`; the context comes from
//! `NAUVI_TEST_CONTEXT` (default `kind-nauvi-test`).

mod common;
#[path = "common/fake_api.rs"]
mod fake_api;

use std::process::{Command, Output};

use anyhow::Result;
use k8s_openapi::api::core::v1::{ConfigMap, Namespace, Secret};
use kube::api::{Api, DeleteParams, PostParams};
use serde_json::json;

fn context() -> String {
    std::env::var("NAUVI_TEST_CONTEXT").unwrap_or_else(|_| "kind-nauvi-test".into())
}

fn nauvi(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_nauvi"))
        .args(args)
        .output()
        .expect("run nauvi")
}

/// Run against the test cluster's context; panics unless it succeeds.
fn on_cluster(args: &[&str]) -> String {
    let ctx = context();
    let mut all = vec!["--context", &ctx];
    all.extend_from_slice(args);
    let out = nauvi(&all);
    assert!(
        out.status.success(),
        "{args:?} failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8(out.stdout).unwrap()
}

#[test]
fn completions_need_no_cluster() {
    for shell in ["bash", "zsh", "fish", "powershell", "elvish"] {
        let out = nauvi(&["--kubeconfig", "/nonexistent", "completions", shell]);
        assert!(out.status.success(), "{shell}");
        let script = String::from_utf8_lossy(&out.stdout);
        assert!(script.contains("nauvi"), "{shell}");
        assert!(script.contains("describe"), "{shell}");
    }
}

#[test]
fn version_needs_no_cluster() {
    let want = format!("nauvi {}\n", env!("CARGO_PKG_VERSION"));
    for flag in ["--version", "-V"] {
        let out = nauvi(&["--kubeconfig", "/nonexistent", flag]);
        assert!(out.status.success(), "{flag}");
        assert_eq!(String::from_utf8_lossy(&out.stdout), want, "{flag}");
    }
}

#[test]
fn errors_go_to_stderr_with_a_failing_exit_code() {
    let out = nauvi(&["--kubeconfig", "/nonexistent/kubeconfig", "get", "pods"]);
    assert_eq!(out.status.code(), Some(1));
    assert!(out.stdout.is_empty());
    let err = String::from_utf8_lossy(&out.stderr);
    assert!(
        err.starts_with("error: Cannot read the kubeconfig /nonexistent/kubeconfig: "),
        "{err}"
    );
    assert!(
        !err.contains('\x1b'),
        "no colour when not a terminal: {err}"
    );
}

#[test]
fn bad_arguments_exit_with_usage_error() {
    let out = nauvi(&["get", "pods", "-o", "xml"]);
    assert_eq!(out.status.code(), Some(2));
    assert!(out.stdout.is_empty());
}

#[test]
fn exec_help_documents_the_exit_code() {
    let out = nauvi(&["exec", "--help"]);
    assert!(out.status.success());
    let help = String::from_utf8_lossy(&out.stdout);
    assert!(
        help.contains("Exits with the command's exit code"),
        "{help}"
    );
}

/// Run against `api`: whether it succeeded, and its stdout and stderr.
fn on_fake(api: &fake_api::FakeApi, args: &[&str]) -> (bool, String) {
    let out = Command::new(env!("CARGO_BIN_EXE_nauvi"))
        .arg("--kubeconfig")
        .arg(&api.kubeconfig)
        .args(args)
        .output()
        .expect("run nauvi");
    let text = String::from_utf8_lossy(&out.stdout) + String::from_utf8_lossy(&out.stderr);
    (out.status.success(), text.into_owned())
}

#[test]
fn a_name_that_is_not_one_path_segment_is_refused() {
    let api = fake_api::FakeApi::start();
    for name in [
        "demo/secrets",
        "demo/secrets/creds",
        "demo%2Fsecrets",
        "..",
        "demo?x=1",
        "",
    ] {
        let target = format!("namespace/{name}");
        for args in [
            &["yaml", &target][..],
            &["get", "namespace", name, "-o", "yaml"],
            &["get", "namespace", name, "-o", "yaml", "--reveal"],
            &["describe", "namespace", name],
            &["delete", &target],
        ] {
            let (ok, text) = on_fake(&api, args);
            let sent = api.take_requests();
            assert!(!ok && sent.is_empty(), "{args:?}: {sent:?}\n{text}");
            assert!(!text.contains(fake_api::VALUE), "{args:?}: {text}");
            let want = match name {
                "" => text.contains("expected <kind>/<name>") || text.contains("name is empty"),
                _ => text.contains("is not a valid object name: it cannot "),
            };
            assert!(want, "{args:?}: {text}");
        }
    }
    let (ok, text) = on_fake(&api, &["get", "secrets", "-n", "demo/secrets/creds"]);
    assert!(!ok && api.take_requests().is_empty(), "{text}");
    assert!(text.contains("is not a valid namespace name"), "{text}");
}

#[test]
fn legitimate_names_and_reveal_still_work() {
    let api = fake_api::FakeApi::start();
    let (ok, text) = on_fake(&api, &["yaml", "clusterrole/system:node"]);
    assert!(ok && text.contains("name: system:node"), "{text}");
    let secret = ["yaml", "secret/creds", "-n", "demo"];
    let (ok, text) = on_fake(&api, &secret);
    assert!(ok && !text.contains(fake_api::VALUE), "{text}");
    let (ok, text) = on_fake(&api, &[&secret[..], &["--reveal"]].concat());
    assert!(ok && text.contains(fake_api::VALUE), "{text}");
    let (ok, text) = on_fake(&api, &["delete", "secret/creds", "-n", "demo"]);
    assert!(ok, "{text}");
    assert_eq!(
        api.take_requests(),
        [
            "GET /apis/rbac.authorization.k8s.io/v1/clusterroles/system:node",
            "GET /api/v1/namespaces/demo/secrets/creds",
            "GET /api/v1/namespaces/demo/secrets/creds",
            "DELETE /api/v1/namespaces/demo/secrets/creds",
        ]
    );
}

#[test]
#[ignore]
fn cli_apply_dry_run_with_context_and_missing_file() {
    let manifest = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join("cli-apply.yaml");
    std::fs::write(
        &manifest,
        "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: kl-cli-dry-run\ndata:\n  a: b\n",
    )
    .unwrap();
    let out = on_cluster(&[
        "apply",
        "-f",
        manifest.to_str().unwrap(),
        "-n",
        "demo",
        "--dry-run",
    ]);
    assert_eq!(out, "configmap/kl-cli-dry-run created (dry run)\n");
    let ctx = context();
    let out = nauvi(&["--context", &ctx, "apply", "-f", "/nonexistent.yaml"]);
    assert_eq!(out.status.code(), Some(1));
    assert!(out.stdout.is_empty());
    assert!(
        String::from_utf8_lossy(&out.stderr).starts_with("error: cannot read /nonexistent.yaml")
    );
}

#[test]
#[ignore]
fn cli_context_and_names() {
    let out = on_cluster(&["get", "pods", "-n", "demo", "-o", "name"]);
    let names: Vec<_> = out.lines().collect();
    assert!(names.contains(&"pod/crashed"), "{out}");
    assert!(names.iter().all(|n| n.starts_with("pod/")), "{out}");
    let out = on_cluster(&["get", "deploy", "-n", "demo", "-o", "name"]);
    assert!(out.lines().any(|l| l == "deployment.apps/web"), "{out}");
}

#[test]
#[ignore]
fn cli_kubeconfig_flag_reads_that_file() {
    let kc = kube::config::Kubeconfig::read().expect("a kubeconfig");
    let path = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join("cli-kubeconfig.yaml");
    std::fs::write(&path, serde_yaml::to_string(&kc).unwrap()).unwrap();
    let ctx = context();
    let out = Command::new(env!("CARGO_BIN_EXE_nauvi"))
        .args(["--kubeconfig", path.to_str().unwrap(), "--context", &ctx])
        .args(["get", "ns", "demo", "-o", "name"])
        // Make sure the file given is the only one it could have read.
        .env("KUBECONFIG", "/nonexistent")
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert_eq!(String::from_utf8_lossy(&out.stdout), "namespace/demo\n");
}

#[test]
#[ignore]
fn cli_yaml_of_a_deployment() {
    let out = on_cluster(&["yaml", "deploy/web", "-n", "demo"]);
    assert!(
        out.starts_with("apiVersion: apps/v1\nkind: Deployment\n"),
        "{out}"
    );
    assert!(!out.contains("managedFields"));
    // A bare name is still a pod.
    let out = on_cluster(&["yaml", "crashed", "-n", "demo"]);
    assert!(out.starts_with("apiVersion: v1\nkind: Pod\n"), "{out}");
}

#[test]
#[ignore]
fn cli_describe_shows_failed_scheduling() {
    let out = on_cluster(&["describe", "pod/hungry", "-n", "default"]);
    assert!(out.starts_with("Name:            hungry\n"), "{out}");
    assert!(out.contains("PodScheduled  False"), "{out}");
    assert!(out.contains("FailedScheduling"), "{out}");
    assert!(out.contains("Containers:\n  hungry:\n    Image:"), "{out}");
    assert!(out.contains("memory=100Gi"), "requests shown: {out}");
}

#[test]
#[ignore]
fn cli_not_found_is_a_plain_error() {
    let ctx = context();
    let out = nauvi(&[
        "--context",
        &ctx,
        "describe",
        "pod",
        "nothere",
        "-n",
        "demo",
    ]);
    assert_eq!(out.status.code(), Some(1));
    assert_eq!(
        String::from_utf8_lossy(&out.stderr),
        "error: pods \"nothere\" not found\n"
    );
}

#[tokio::test]
#[ignore]
async fn cli_selectors_formats_and_secret_reveal() -> Result<()> {
    let client = nauvi::client_for_context(Some(&context())).await?;
    let suffix = common::unique_suffix();
    let ns = format!("kl-it-cli-{suffix:x}");
    let namespaces: Api<Namespace> = Api::all(client.clone());
    namespaces
        .create(
            &PostParams::default(),
            &serde_json::from_value(json!({ "metadata": { "name": ns } }))?,
        )
        .await?;
    let result = async {
        let cms: Api<ConfigMap> = Api::namespaced(client.clone(), &ns);
        for (name, tier) in [("a", "fe"), ("b", "be")] {
            let cm = json!({ "metadata": { "name": name, "labels": { "tier": tier } } });
            cms.create(&PostParams::default(), &serde_json::from_value(cm)?)
                .await?;
        }
        let secrets: Api<Secret> = Api::namespaced(client.clone(), &ns);
        let secret = json!({ "metadata": { "name": "creds" }, "data": { "pw": "aHVudGVyMg==" } });
        secrets
            .create(&PostParams::default(), &serde_json::from_value(secret)?)
            .await?;

        let out = on_cluster(&["get", "cm", "-n", &ns, "-l", "tier=fe", "-o", "name"]);
        assert_eq!(out, "configmap/a\n");
        let out = on_cluster(&[
            "get",
            "cm",
            "-n",
            &ns,
            "--field-selector",
            "metadata.name=b",
            "-o",
            "json",
        ]);
        let list: serde_json::Value = serde_json::from_str(&out)?;
        assert_eq!(list["kind"], "List");
        assert_eq!(list["items"].as_array().map(Vec::len), Some(1));
        assert_eq!(list["items"][0]["metadata"]["name"], "b");
        let out = on_cluster(&["get", "cm/a", "-n", &ns, "-o", "wide"]);
        assert!(out.contains("tier=fe"), "{out}");

        let hidden = on_cluster(&["yaml", "secret/creds", "-n", &ns]);
        assert!(!hidden.contains("aHVudGVyMg=="), "{hidden}");
        let shown = on_cluster(&["yaml", "secret/creds", "-n", &ns, "--reveal"]);
        assert!(shown.contains("aHVudGVyMg=="), "{shown}");
        let hidden = on_cluster(&["get", "secret", "creds", "-n", &ns, "-o", "json"]);
        assert!(!hidden.contains("aHVudGVyMg=="), "{hidden}");
        let described = on_cluster(&["describe", "secret", "creds", "-n", &ns]);
        assert!(described.contains("pw: 7 bytes"), "{described}");
        assert!(!described.contains("aHVudGVyMg=="), "{described}");

        // An empty list says so on stderr and leaves stdout empty.
        let ctx = context();
        let out = nauvi(&["--context", &ctx, "get", "cm", "-n", &ns, "-l", "tier=none"]);
        assert!(out.status.success());
        assert!(out.stdout.is_empty());
        assert!(String::from_utf8_lossy(&out.stderr).contains("No resources found"));
        Ok(())
    }
    .await;
    let _ = namespaces.delete(&ns, &DeleteParams::background()).await;
    result
}

/// `top pods -n` asks for that namespace's metrics only, so a user limited to
/// it (scripts/test-cluster/limited-user.sh) can use it. Skips unless
/// NAUVI_LIMITED_KUBECONFIG is set.
#[test]
#[ignore]
fn cli_top_pods_in_a_namespace_works_for_a_limited_user() {
    let Ok(kubeconfig) = std::env::var("NAUVI_LIMITED_KUBECONFIG") else {
        eprintln!("NAUVI_LIMITED_KUBECONFIG not set; skipping");
        return;
    };
    let out = nauvi(&["--kubeconfig", &kubeconfig, "top", "pods", "-n", "team-a"]);
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let stdout = String::from_utf8_lossy(&out.stdout);
    assert!(stdout.starts_with("NAME"), "{stdout}");
    assert!(
        stdout.lines().skip(1).all(|l| l.contains("team-a")),
        "{stdout}"
    );
}

/// `nauvi` on the test cluster without the Ask AI terminal's environment.
fn links_cmd(args: &[&str]) -> Command {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_nauvi"));
    cmd.args(["--context", &context()]).args(args);
    for var in [
        "NAUVI_LINK_CONTEXT",
        "NAUVI_LINK_KUBE_CONTEXT",
        "NAUVI_ASK_AI_SESSION",
        "NAUVI_APP",
    ] {
        cmd.env_remove(var);
    }
    cmd
}

#[test]
#[ignore]
fn cli_link_prints_the_objects_link() {
    let ctx = context();
    let run = |cmd: &mut Command| {
        let out = cmd.output().unwrap();
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8(out.stdout).unwrap()
    };
    assert_eq!(
        run(&mut links_cmd(&["link", "deploy/web", "-n", "demo"])),
        format!("nauvi://{ctx}/apps/v1/Deployment/demo/web\n")
    );
    // The kind and the name apart; a core kind.
    assert_eq!(
        run(&mut links_cmd(&["link", "pod", "crashed", "-n", "demo"])),
        format!("nauvi://{ctx}/core/v1/Pod/demo/crashed\n")
    );
    // In an Ask AI terminal: the catalog id of its context, while the
    // kubeconfig still selects that context.
    let mut cmd = links_cmd(&["link", "deploy/web", "-n", "demo"]);
    cmd.env("NAUVI_LINK_KUBE_CONTEXT", &ctx)
        .env("NAUVI_LINK_CONTEXT", "catalog-id");
    assert_eq!(
        run(&mut cmd),
        "nauvi://catalog-id/apps/v1/Deployment/demo/web\n"
    );
    // ... and not for another context.
    let mut cmd = links_cmd(&["link", "deploy/web", "-n", "demo"]);
    cmd.env("NAUVI_LINK_KUBE_CONTEXT", "other")
        .env("NAUVI_LINK_CONTEXT", "catalog-id");
    assert_eq!(
        run(&mut cmd),
        format!("nauvi://{ctx}/apps/v1/Deployment/demo/web\n")
    );

    // A kind alone is not an object.
    let out = links_cmd(&["link", "pods", "-n", "demo"]).output().unwrap();
    assert_eq!(out.status.code(), Some(1));
    let err = String::from_utf8_lossy(&out.stderr);
    assert!(err.contains("link needs <kind>/<name>"), "{err}");
}

#[test]
#[ignore]
fn cli_show_outside_ask_ai_prints_the_link_and_exits_2() {
    let ctx = context();
    let link = format!("nauvi://{ctx}/apps/v1/Deployment/demo/web");
    let out = links_cmd(&["show", "deploy/web", "-n", "demo"])
        .output()
        .unwrap();
    assert_eq!(out.status.code(), Some(2));
    let text = String::from_utf8_lossy(&out.stdout);
    assert!(text.contains("Let Ask AI open views"), "{text}");
    assert!(text.lines().any(|l| l == link), "{text}");
    // A token, but no app to take it.
    let mut cmd = links_cmd(&["show", "deploy/web", "-n", "demo"]);
    cmd.env("NAUVI_ASK_AI_SESSION", "0".repeat(64))
        .env("NAUVI_APP", "/nonexistent/nauvi-desktop");
    let out = cmd.output().unwrap();
    assert_eq!(out.status.code(), Some(2));
    let text = String::from_utf8_lossy(&out.stdout);
    assert!(text.contains("Could not reach the nauvi app"), "{text}");
    assert!(text.lines().any(|l| l == link), "{text}");
}
