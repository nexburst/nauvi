//! "Use <tag>" in the pod panel (#648): the object whose YAML to change so
//! the pod's container runs another tag. A pod's image comes from its
//! workload's pod template: the Deployment of its ReplicaSet, the CronJob
//! of its Job, a StatefulSet or DaemonSet itself. A pod without an owner
//! has its own image changed (a pod's `image` may be updated in place).
//!
//! Some pods have no template that would take the change: a Job's is
//! immutable, a static pod is run by its node from a file, and a
//! ReplicaSet without a Deployment does not replace the pods it runs.
//! These get a plain refusal instead ([`refusal`]).

use crate::api::Api;
use crate::owner::pod_owner;
use anyhow::Context as _;
use k8s_openapi::api::apps::v1::ReplicaSet;
use k8s_openapi::api::batch::v1::Job;
use k8s_openapi::api::core::v1::Pod;
use k8s_openapi::apimachinery::pkg::apis::meta::v1::{ObjectMeta, OwnerReference};
use kube::Client;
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

/// Why the image of a pod made by `w` cannot be changed through `w`
/// (`None`: it can). `pod` is the pod's name.
pub fn refusal(w: &WorkloadName, pod: &str) -> Option<String> {
    match (w.kind.as_str(), w.group.as_str()) {
        ("Job", "batch") => Some(format!(
            "Job {} sets the images of pod {pod}, and a Job's pod template cannot be changed. \
             Run a new Job with the image you want.",
            w.name
        )),
        ("Node", "") => Some(format!(
            "Pod {pod} is a static pod: node {} runs it from a manifest file on the node, \
             so its image can only be changed in that file.",
            w.name
        )),
        ("ReplicaSet", "apps") => Some(format!(
            "ReplicaSet {} runs pod {pod}, and no Deployment manages it. \
             Changing its pod template does not replace the pods it already runs.",
            w.name
        )),
        ("Pod", "")
        | ("Deployment", "apps")
        | ("StatefulSet", "apps")
        | ("DaemonSet", "apps")
        | ("CronJob", "batch") => None,
        _ => Some(format!(
            "{} {} runs pod {pod}; nauvi cannot change the image through it. \
             Edit its YAML to change the image.",
            w.kind, w.name
        )),
    }
}

/// The object whose pod template makes pod `namespace/pod`, or why its
/// image cannot be changed that way ([`refusal`]).
pub async fn pod_template_owner(
    client: &Client,
    namespace: &str,
    pod: &str,
) -> anyhow::Result<WorkloadName> {
    let p = Api::<Pod>::namespaced(client.clone(), namespace)
        .get(pod)
        .await
        .with_context(|| format!("Could not read pod {namespace}/{pod}"))?;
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
            .with_context(|| format!("Could not read ReplicaSet {namespace}/{}", owner.name))?,
        ("Job", "batch") => Api::<Job>::namespaced(client.clone(), namespace)
            .get(&owner.name)
            .await
            .map(|j| {
                controller(&j.metadata)
                    .filter(|o| o.kind == "CronJob")
                    .map(named)
            })
            .with_context(|| format!("Could not read Job {namespace}/{}", owner.name))?,
        _ => None,
    };
    let w = parent.unwrap_or_else(|| named(owner));
    match refusal(&w, pod) {
        Some(why) => anyhow::bail!(why),
        None => Ok(w),
    }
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

    #[test]
    fn refuses_what_has_no_template_to_change() {
        let w = |group: &str, kind: &str| WorkloadName {
            group: group.into(),
            kind: kind.into(),
            name: "x".into(),
        };
        for (g, k) in [
            ("", "Pod"),
            ("apps", "Deployment"),
            ("apps", "StatefulSet"),
            ("apps", "DaemonSet"),
            ("batch", "CronJob"),
        ] {
            assert_eq!(refusal(&w(g, k), "p"), None, "{k}");
        }
        let job = refusal(&w("batch", "Job"), "p").unwrap();
        assert!(job.starts_with("Job x sets the images of pod p"), "{job}");
        let node = refusal(&w("", "Node"), "etcd-n1").unwrap();
        assert!(node.contains("static pod: node x"), "{node}");
        let rs = refusal(&w("apps", "ReplicaSet"), "p").unwrap();
        assert!(rs.contains("no Deployment manages it"), "{rs}");
        let other = refusal(&w("example.com", "Widget"), "p").unwrap();
        assert!(other.starts_with("Widget x runs pod p"), "{other}");
    }
}
