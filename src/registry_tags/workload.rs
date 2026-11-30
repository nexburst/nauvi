//! "Use <tag>" in the pod panel (#648): the object whose YAML to change so
//! the pod's container runs another tag. A pod's image comes from its
//! workload's pod template: the Deployment of its ReplicaSet, the CronJob
//! of its Job, a StatefulSet or DaemonSet itself. A pod without an owner
//! has its own image changed (a pod's `image` may be updated in place).

use crate::owner::pod_owner;
use anyhow::Context as _;
use k8s_openapi::api::apps::v1::ReplicaSet;
use k8s_openapi::api::batch::v1::Job;
use k8s_openapi::api::core::v1::Pod;
use k8s_openapi::apimachinery::pkg::apis::meta::v1::{ObjectMeta, OwnerReference};
use kube::{Api, Client};
use serde::Serialize;

/// The object to edit: `group` is `""` for core and the built-in groups
/// of the controllers (`apps`, `batch`), as the owner columns say them.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct WorkloadName {
    /// The API group (`apps`, `batch`, `""` for a pod).
    pub group: String,
    pub kind: String,
    pub name: String,
}

fn controller(meta: &ObjectMeta) -> Option<&OwnerReference> {
    meta.owner_references
        .iter()
        .flatten()
        .find(|o| o.controller == Some(true))
}

fn group_of(api_version: &str) -> String {
    api_version
        .split_once('/')
        .map(|(g, _)| g.to_string())
        .unwrap_or_default()
}

fn named(o: &OwnerReference) -> WorkloadName {
    WorkloadName {
        group: group_of(&o.api_version),
        kind: o.kind.clone(),
        name: o.name.clone(),
    }
}

/// The object whose pod template makes pod `namespace/pod`.
pub async fn pod_template_owner(
    client: &Client,
    namespace: &str,
    pod: &str,
) -> anyhow::Result<WorkloadName> {
    let p = Api::<Pod>::namespaced(client.clone(), namespace)
        .get(pod)
        .await
        .with_context(|| format!("Pod {namespace}/{pod}"))?;
    let Some(owner) = pod_owner(&p) else {
        return Ok(WorkloadName {
            group: String::new(),
            kind: "Pod".into(),
            name: pod.into(),
        });
    };
    let parent = match (owner.kind.as_str(), group_of(&owner.api_version).as_str()) {
        ("ReplicaSet", "apps") => Api::<ReplicaSet>::namespaced(client.clone(), namespace)
            .get(&owner.name)
            .await
            .map(|rs| {
                controller(&rs.metadata)
                    .filter(|o| o.kind == "Deployment")
                    .map(named)
            })
            .with_context(|| format!("ReplicaSet {namespace}/{}", owner.name))?,
        ("Job", "batch") => Api::<Job>::namespaced(client.clone(), namespace)
            .get(&owner.name)
            .await
            .map(|j| {
                controller(&j.metadata)
                    .filter(|o| o.kind == "CronJob")
                    .map(named)
            })
            .with_context(|| format!("Job {namespace}/{}", owner.name))?,
        _ => None,
    };
    Ok(parent.unwrap_or_else(|| named(owner)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_the_group_as_the_owner_says_it() {
        let o = OwnerReference {
            api_version: "apps/v1".into(),
            kind: "Deployment".into(),
            name: "web".into(),
            ..Default::default()
        };
        assert_eq!(
            named(&o),
            WorkloadName {
                group: "apps".into(),
                kind: "Deployment".into(),
                name: "web".into()
            }
        );
        assert_eq!(group_of("v1"), "");
    }
}
