//! "Use <tag>" (#648) against a real cluster: the object whose YAML sets a
//! pod's images is its Deployment (through the ReplicaSet), a pod
//! without an owner is its own, and a ReplicaSet's own pod or a static pod
//! is refused plainly. `#[ignore]`d like `tests/cluster.rs`; run
//! with `cargo test --test registry_tags_cluster -- --ignored`.

mod common;

use std::time::Duration;

use anyhow::{bail, Context, Result};
use k8s_openapi::api::apps::v1::{Deployment, ReplicaSet};
use k8s_openapi::api::core::v1::{Namespace, Pod};
use kube::api::{Api, DeleteParams, ListParams, PostParams};
use kube::Client;
use nauvi::client_for_context;
use nauvi::registry_tags::{pod_template_owner, WorkloadName};

async fn connect() -> Result<Client> {
    let ctx = std::env::var("NAUVI_TEST_CONTEXT").unwrap_or_else(|_| "kind-nauvi-test".to_string());
    tokio::time::timeout(Duration::from_secs(20), client_for_context(Some(&ctx)))
        .await
        .context("timed out building client")?
        .with_context(|| format!("cannot connect to context {ctx}"))
}

#[tokio::test]
#[ignore]
async fn pod_template_owner_is_the_deployment_or_the_pod() -> Result<()> {
    let client = connect().await?;
    let ns = format!("kl-it-tags-{:x}", common::unique_suffix());
    let namespaces: Api<Namespace> = Api::all(client.clone());
    let obj: Namespace = serde_json::from_value(serde_json::json!({
        "apiVersion": "v1", "kind": "Namespace", "metadata": { "name": ns }
    }))?;
    namespaces.create(&PostParams::default(), &obj).await?;
    let result = scenario(&client, &ns).await;
    let _ = namespaces.delete(&ns, &DeleteParams::background()).await;
    result
}

async fn scenario(client: &Client, ns: &str) -> Result<()> {
    let spec = serde_json::json!({
        "terminationGracePeriodSeconds": 0,
        "containers": [{ "name": "c", "image": "busybox:1.36", "command": ["sleep", "3600"] }]
    });
    let deploy: Deployment = serde_json::from_value(serde_json::json!({
        "apiVersion": "apps/v1", "kind": "Deployment",
        "metadata": { "name": "web" },
        "spec": {
            "replicas": 1,
            "selector": { "matchLabels": { "app": "web" } },
            "template": { "metadata": { "labels": { "app": "web" } }, "spec": spec }
        }
    }))?;
    Api::<Deployment>::namespaced(client.clone(), ns)
        .create(&PostParams::default(), &deploy)
        .await?;
    // A ReplicaSet without a Deployment: its template does not replace
    // the pods it runs.
    let rs: ReplicaSet = serde_json::from_value(serde_json::json!({
        "apiVersion": "apps/v1", "kind": "ReplicaSet",
        "metadata": { "name": "lone" },
        "spec": {
            "replicas": 1,
            "selector": { "matchLabels": { "app": "lone" } },
            "template": { "metadata": { "labels": { "app": "lone" } }, "spec": spec }
        }
    }))?;
    Api::<ReplicaSet>::namespaced(client.clone(), ns)
        .create(&PostParams::default(), &rs)
        .await?;
    let bare: Pod = serde_json::from_value(serde_json::json!({
        "apiVersion": "v1", "kind": "Pod", "metadata": { "name": "bare" }, "spec": spec
    }))?;
    let pods = Api::<Pod>::namespaced(client.clone(), ns);
    pods.create(&PostParams::default(), &bare).await?;

    // The Deployment's pod exists once its ReplicaSet made it.
    let mut name = None;
    for _ in 0..60 {
        let list = pods.list(&ListParams::default().labels("app=web")).await?;
        if let Some(p) = list.items.into_iter().next() {
            name = p.metadata.name;
            break;
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    let Some(name) = name else {
        bail!("the Deployment made no pod within 30 s");
    };
    let lone = first_pod(&pods, "app=lone").await?;
    let why = pod_template_owner(client, ns, &lone).await.unwrap_err();
    assert!(
        format!("{why:#}").contains("ReplicaSet lone runs pod"),
        "{why:#}"
    );
    let owner = pod_template_owner(client, ns, &name).await?;
    assert_eq!(
        owner,
        WorkloadName {
            group: "apps".into(),
            kind: "Deployment".into(),
            name: "web".into()
        }
    );
    let own = pod_template_owner(client, ns, "bare").await?;
    assert_eq!(
        (own.group.as_str(), own.kind.as_str(), own.name.as_str()),
        ("", "Pod", "bare")
    );
    let gone = pod_template_owner(client, ns, "nope").await.unwrap_err();
    assert!(
        format!("{gone:#}").contains(&format!("Could not read pod {ns}/nope")),
        "{gone:#}"
    );
    // kind's control plane pods are static: owned by their Node.
    let system = Api::<Pod>::namespaced(client.clone(), "kube-system");
    let static_pod = system
        .list(&ListParams::default())
        .await?
        .items
        .into_iter()
        .find(|p| {
            p.metadata
                .owner_references
                .iter()
                .flatten()
                .any(|o| o.kind == "Node")
        });
    if let Some(name) = static_pod.and_then(|p| p.metadata.name) {
        let why = pod_template_owner(client, "kube-system", &name)
            .await
            .unwrap_err();
        assert!(format!("{why:#}").contains("is a static pod"), "{why:#}");
    }
    Ok(())
}

/// The name of the first pod labelled `selector`, waiting up to 30 s.
async fn first_pod(pods: &Api<Pod>, selector: &str) -> Result<String> {
    for _ in 0..60 {
        let list = pods.list(&ListParams::default().labels(selector)).await?;
        if let Some(name) = list.items.into_iter().find_map(|p| p.metadata.name) {
            return Ok(name);
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    bail!("no pod {selector} within 30 s")
}
