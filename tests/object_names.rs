//! Every operation on a named object, with names that are not one segment of
//! a path (`nauvi::object_name`): none of them may send a request. The
//! client is a stand-in that records what it is asked. No cluster needed.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures::future::BoxFuture;
use futures::{FutureExt, StreamExt};
use kube::client::Body;
use kube::Client;
use nauvi::actions::{self, ActionId, DrainOptions};
use nauvi::image_security::{kubescape, trivy_operator};
use nauvi::resources::{self, ManifestOptions, ResourceRef};
use nauvi::{attach, debug, node_shell, LogOptions, PrometheusTarget};

/// Names that would change what a path asks for, or cannot be in one.
const BAD: &[&str] = &[
    "",
    ".",
    "..",
    "web/log",
    "demo/secrets",
    "demo/secrets/creds",
    "../secrets/creds",
    "demo%2Fsecrets",
    "%2e%2e",
    "web?watch=1",
    "web#x",
    "web x",
    "web\n",
];

/// Names of real objects that look unusual.
const GOOD: &[&str] = &[
    "web-7d9f",
    "system:node",
    "system:controller:job-controller",
    "certificates.cert-manager.io",
    "user@example.com",
];

type Seen = Arc<Mutex<Vec<String>>>;

/// A client whose server has nothing (404), and the requests it was sent.
fn recorder() -> (Client, Seen) {
    let seen = Seen::default();
    let log = seen.clone();
    let svc = tower::service_fn(move |req: http::Request<Body>| {
        let line = format!("{} {}", req.method(), req.uri().path());
        log.lock().unwrap().push(line);
        let status = serde_json::json!({
            "kind": "Status", "apiVersion": "v1", "status": "Failure",
            "message": "not found", "reason": "NotFound", "code": 404,
        });
        let mut resp = http::Response::new(Body::from(status.to_string().into_bytes()));
        *resp.status_mut() = http::StatusCode::NOT_FOUND;
        std::future::ready(Ok::<_, std::convert::Infallible>(resp))
    });
    (Client::new(svc, "default"), seen)
}

fn rref(group: &str, version: &str, kind: &str, plural: &str, namespaced: bool) -> ResourceRef {
    ResourceRef {
        group: group.into(),
        version: version.into(),
        kind: kind.into(),
        plural: plural.into(),
        namespaced,
    }
}

fn pods() -> ResourceRef {
    rref("", "v1", "Pod", "pods", true)
}

fn text<T>(r: anyhow::Result<T>) -> Result<(), String> {
    r.map(|_| ()).map_err(|e| nauvi::error_text(&e))
}

type Op = Box<dyn Fn(Client, String, String) -> BoxFuture<'static, Result<(), String>>>;

macro_rules! op {
    ($out:ident, $label:expr, |$c:ident, $ns:ident, $name:ident| $body:expr) => {
        $out.push((
            $label,
            Box::new(|$c: Client, $ns: String, $name: String| async move { $body }.boxed()) as Op,
        ));
    };
}

/// The operations on one object in a namespace.
fn namespaced() -> Vec<(&'static str, Op)> {
    let mut ops: Vec<(&'static str, Op)> = Vec::new();
    op!(ops, "get", |c, ns, n| text(
        resources::get_resource(&c, &pods(), &ns, &n).await
    ));
    op!(ops, "yaml", |c, ns, n| text(
        resources::get_resource_yaml(&c, &pods(), &ns, &n, true).await
    ));
    op!(ops, "detail", |c, ns, n| text(
        resources::get_resource_detail(&c, &pods(), &ns, &n).await
    ));
    op!(ops, "related", |c, ns, n| text(
        resources::get_related(&c, &pods(), &ns, &n).await
    ));
    op!(ops, "delete", |c, ns, n| text(
        resources::delete_resource(&c, &pods(), &ns, &n).await
    ));
    op!(ops, "apply", |c, ns, n| {
        let yaml =
            serde_json::json!({ "apiVersion": "v1", "kind": "Pod", "metadata": { "name": n } });
        text(resources::apply_resource_yaml(&c, &pods(), &ns, &n, &yaml.to_string()).await)
    });
    op!(ops, "data", |c, ns, n| {
        let r = rref("", "v1", "ConfigMap", "configmaps", true);
        text(resources::get_data_entries(&c, &r, &ns, &n).await)
    });
    op!(ops, "save data", |c, ns, n| {
        let r = rref("", "v1", "ConfigMap", "configmaps", true);
        let change = resources::DataChange {
            key: "k".into(),
            field: resources::DataField::Data,
            delete: false,
            value: "v".into(),
            encoding: resources::DataEncoding::Text,
        };
        resources::patch_data(&c, &r, &ns, &n, &[change], "1")
            .await
            .map(|_| ())
    });
    op!(ops, "reveal", |c, ns, n| {
        let r = rref("", "v1", "Secret", "secrets", true);
        text(resources::reveal_data_value(&c, &r, &ns, &n, "k").await)
    });
    op!(ops, "pod env", |c, ns, n| text(
        resources::get_pod_env(&c, &ns, &n, "c").await
    ));
    for action in [
        ActionId::Delete,
        ActionId::ForceDelete,
        ActionId::Scale,
        ActionId::Restart,
        ActionId::Trigger,
        ActionId::Suspend,
        ActionId::Resume,
    ] {
        let label = match action {
            ActionId::Delete => "action delete",
            ActionId::ForceDelete => "action force delete",
            ActionId::Scale => "action scale",
            ActionId::Restart => "action restart",
            ActionId::Trigger => "action trigger",
            ActionId::Suspend => "action suspend",
            _ => "action resume",
        };
        ops.push((
            label,
            Box::new(move |c: Client, ns: String, n: String| {
                async move {
                    let r = match action {
                        ActionId::Delete | ActionId::ForceDelete => pods(),
                        ActionId::Scale | ActionId::Restart => {
                            rref("apps", "v1", "Deployment", "deployments", true)
                        }
                        _ => rref("batch", "v1", "CronJob", "cronjobs", true),
                    };
                    text(actions::run_action(&c, &r, &ns, &n, action, Some(1)).await)
                }
                .boxed()
            }),
        ));
    }
    op!(ops, "evict", |c, ns, n| text(
        actions::evict_pod(&c, &ns, &n).await
    ));
    op!(ops, "logs", |c, ns, n| text(
        nauvi::get_pod_logs(&c, &ns, &n, &LogOptions::default()).await
    ));
    op!(ops, "follow logs", |c, ns, n| text(
        nauvi::stream_pod_logs(&c, &ns, &n, &LogOptions::default(), |_| {}).await
    ));
    op!(ops, "workload", |c, ns, n| text(
        nauvi::workload_selector(&c, nauvi::WorkloadKind::Deployment, &ns, &n).await
    ));
    op!(ops, "shell", |c, ns, n| text(
        nauvi::exec_pod(&c, &ns, &n, None).await
    ));
    op!(ops, "exec", |c, ns, n| text(
        nauvi::exec_command(&c, &ns, &n, None, &["true".to_string()]).await
    ));
    op!(ops, "attach", |c, ns, n| text(
        attach::attach_pod(&c, &ns, &n, None).await
    ));
    op!(ops, "debug", |c, ns, n| text(
        debug::add_debug_container(&c, &ns, &n, "c", "busybox", false, |_| {}).await
    ));
    op!(ops, "debug attach", |c, ns, n| text(
        debug::attach_container(&c, &ns, &n, "c", false).await
    ));
    op!(ops, "node shell exec", |c, ns, n| text(
        node_shell::exec_node_shell(&c, &ns, &n, false).await
    ));
    op!(ops, "node shell delete", |c, ns, n| text(
        node_shell::delete_node_shell(&c, &ns, &n).await
    ));
    op!(ops, "pod metrics", |c, ns, n| text(
        nauvi::get_one_pod_metrics(&c, &ns, &n).await
    ));
    op!(ops, "pod usage reference", |c, ns, n| text(
        nauvi::get_usage_reference(&c, Some(&ns), &n).await
    ));
    op!(ops, "service ports", |c, ns, n| text(
        nauvi::service_ports(&c, &ns, &n).await
    ));
    for kind in ["pod", "svc", "deploy"] {
        ops.push((
            "port-forward",
            Box::new(move |c: Client, ns: String, n: String| {
                async move {
                    let target = nauvi::ForwardTarget {
                        kind: nauvi::ForwardKind::parse(kind).unwrap(),
                        namespace: ns,
                        name: n,
                    };
                    let (remote, local) = (nauvi::RemotePort::Number(80), nauvi::LocalPort::Random);
                    text(nauvi::PortForward::start(&c, target, remote, local).await)
                }
                .boxed()
            }),
        ));
    }
    op!(ops, "pod owner", |c, ns, n| text(
        nauvi::registry_tags::pod_template_owner(&c, &ns, &n).await
    ));
    op!(ops, "trivy report", |c, ns, n| text(
        trivy_operator::get_report(&c, &ns, &n)
            .await
            .map_err(Into::into)
    ));
    op!(ops, "kubescape report", |c, ns, n| text(
        kubescape::get_manifest(&c, &ns, &n)
            .await
            .map_err(Into::into)
    ));
    op!(ops, "prometheus", |c, ns, n| {
        let t = PrometheusTarget {
            namespace: ns,
            name: n,
            port: "9090".into(),
        };
        text(nauvi::query_range(&c, &t, "up", 0, 60, 15).await)
    });
    ops
}

/// The operations on one cluster-scoped object.
fn cluster_scoped() -> Vec<(&'static str, Op)> {
    let mut ops: Vec<(&'static str, Op)> = Vec::new();
    op!(ops, "namespace", |c, _ns, n| {
        let r = rref("", "v1", "Namespace", "namespaces", false);
        text(resources::get_resource_yaml(&c, &r, "", &n, true).await)
    });
    op!(ops, "namespace delete", |c, _ns, n| {
        let r = rref("", "v1", "Namespace", "namespaces", false);
        text(actions::run_action(&c, &r, "", &n, ActionId::Delete, None).await)
    });
    op!(ops, "cordon", |c, _ns, n| text(
        actions::set_unschedulable(&c, &n, true).await
    ));
    op!(ops, "drain", |c, _ns, n| {
        let opts = DrainOptions {
            timeout: Duration::from_secs(1),
            pod_selector: None,
        };
        text(actions::drain_node(&c, &n, &opts, |_| {}).await)
    });
    op!(ops, "node shell", |c, _ns, n| text(
        node_shell::create_node_shell(&c, &n, "default", "shell-x", "", |_| {}).await
    ));
    op!(ops, "node metrics", |c, _ns, n| text(
        nauvi::get_one_node_metrics(&c, &n).await
    ));
    op!(ops, "node usage reference", |c, _ns, n| text(
        nauvi::get_usage_reference(&c, None, &n).await
    ));
    ops
}

/// The reads of a whole namespace.
fn lists() -> Vec<(&'static str, Op)> {
    let mut ops: Vec<(&'static str, Op)> = Vec::new();
    op!(ops, "list", |c, ns, _n| text(
        resources::dyn_api(&c, &pods(), Some(&ns))
            .list(&Default::default())
            .await
            .map_err(Into::into)
    ));
    op!(ops, "pods", |c, ns, _n| text(
        nauvi::get_pods(&c, Some(&ns)).await
    ));
    op!(ops, "pods metrics", |c, ns, _n| text(
        nauvi::get_pod_metrics(&c, Some(&ns)).await
    ));
    op!(ops, "helm release", |c, ns, _n| text(
        nauvi::helm::get_helm_release(&c, &ns, "web", None, false).await
    ));
    op!(ops, "trivy list", |c, ns, _n| text(
        trivy_operator::list_summaries(&c, Some(&ns), 10)
            .await
            .map_err(Into::into)
    ));
    op!(ops, "kubescape list", |c, ns, _n| text(
        kubescape::list_summaries(&c, Some(&ns), 10)
            .await
            .map_err(Into::into)
    ));
    ops
}

/// Run `op`; it must fail for the name, without a request. What went wrong
/// otherwise.
async fn refused(label: &str, op: &Op, ns: &str, name: &str, out: &mut Vec<String>) {
    let (client, seen) = recorder();
    let run = op(client, ns.to_string(), name.to_string());
    let result = tokio::time::timeout(Duration::from_secs(20), run)
        .await
        .unwrap_or_else(|_| Err("timed out".into()));
    let case = format!("{label} {ns:?} {name:?}");
    let sent = seen.lock().unwrap().clone();
    if !sent.is_empty() {
        out.push(format!("{case}: sent {sent:?}"));
    }
    match result {
        Ok(()) => out.push(format!("{case}: succeeded")),
        // An empty namespace has its own message for some kinds.
        Err(e) if e.contains(" name") || e.contains("a namespace is required") => {}
        Err(e) => out.push(format!("{case}: {e}")),
    }
}

#[tokio::test]
async fn no_operation_sends_a_request_for_a_bad_name() {
    let mut wrong = Vec::new();
    for (label, op) in namespaced().iter().chain(&cluster_scoped()) {
        for name in BAD {
            refused(label, op, "demo", name, &mut wrong).await;
        }
    }
    assert!(wrong.is_empty(), "{}\n{}", wrong.len(), wrong.join("\n"));
}

#[tokio::test]
async fn no_operation_sends_a_request_for_a_bad_namespace() {
    let mut wrong = Vec::new();
    for (label, op) in namespaced().iter().chain(&lists()) {
        // An empty one is every namespace for some lists.
        for ns in BAD.iter().filter(|ns| !ns.is_empty()) {
            refused(label, op, ns, "web", &mut wrong).await;
        }
    }
    assert!(wrong.is_empty(), "{}\n{}", wrong.len(), wrong.join("\n"));
}

#[tokio::test]
async fn watches_of_a_bad_namespace_send_no_request() {
    for ns in BAD.iter().filter(|ns| !ns.is_empty()) {
        let (client, seen) = recorder();
        let prober = nauvi::liveness::Prober::new(client.clone());
        let (_store, mut updates) = nauvi::watch::watch_pods(&client, &prober, Some(ns));
        for _ in 0..2 {
            tokio::time::timeout(Duration::from_secs(5), updates.next())
                .await
                .expect("an update");
        }
        let sent = seen.lock().unwrap().clone();
        let sent: Vec<_> = sent.iter().filter(|s| !s.ends_with("/readyz")).collect();
        assert!(sent.is_empty(), "{ns:?}: {sent:?}");
    }
}

#[tokio::test]
async fn legitimate_names_are_asked_for_as_they_are() {
    for name in GOOD {
        let (client, seen) = recorder();
        let role = rref(
            "rbac.authorization.k8s.io",
            "v1",
            "ClusterRole",
            "clusterroles",
            false,
        );
        let err = resources::get_resource(&client, &role, "", name)
            .await
            .unwrap_err();
        assert_eq!(nauvi::error_text(&err), "not found", "{name}");
        let _ = resources::delete_resource(&client, &pods(), "demo", name).await;
        let _ = actions::evict_pod(&client, "demo", name).await;
        assert_eq!(
            *seen.lock().unwrap(),
            [
                format!("GET /apis/rbac.authorization.k8s.io/v1/clusterroles/{name}"),
                format!("DELETE /api/v1/namespaces/demo/pods/{name}"),
                format!("POST /api/v1/namespaces/demo/pods/{name}/eviction"),
            ]
        );
    }
}

/// `metadata.name` and `metadata.namespace` of a manifest.
#[tokio::test]
async fn a_manifest_with_a_bad_name_is_not_applied() {
    let kind = nauvi::resources::ResourceKind {
        id: pods().id(),
        label: "Pods".into(),
        category: resources::Category::Workloads,
        crd: false,
        verbs: vec!["patch".into()],
        short_names: vec![],
        columns: vec![],
        actions: vec![],
        resource: pods(),
    };
    for bad in BAD.iter().filter(|b| !b.is_empty()) {
        for meta in [
            serde_json::json!({ "name": bad }),
            serde_json::json!({ "name": "web", "namespace": bad }),
        ] {
            let doc = serde_json::json!({ "apiVersion": "v1", "kind": "Pod", "metadata": meta });
            let (client, seen) = recorder();
            let kinds = [kind.clone()];
            let opts = ManifestOptions::default();
            let done =
                resources::apply_manifests(&client, &kinds, &doc.to_string(), "demo", opts).await;
            assert!(
                done.iter()
                    .all(|r| r.status == resources::ApplyStatus::Failed),
                "{meta}"
            );
            let sent = seen.lock().unwrap().clone();
            assert!(sent.is_empty(), "{meta}: {sent:?}");
        }
    }
}
