//! kube's `Api` with the names checked: what nauvi sends requests to the
//! API server with.
//!
//! kube puts a name and a namespace into a request's path as they are.
//! [`Api`] has the same methods, and each one checks both first
//! ([`crate::object_name`]), so no request is sent for a name that would
//! lead to another resource. A test below keeps kube's own `Api` and
//! hand-made requests out of the rest of the code.

use crate::object_name::{check_name, check_namespace};
use futures::stream::{self, BoxStream, StreamExt};
use futures::AsyncBufRead;
use k8s_openapi::api::autoscaling::v1::Scale;
use k8s_openapi::NamespaceResourceScope;
use kube::api::{
    Attach, AttachParams, AttachedProcess, DeleteParams, Ephemeral, Evict, EvictParams, Execute,
    ListParams, Log, LogParams, Patch, PatchParams, PostParams,
};
use kube::core::{DynamicResourceScope, ObjectList, PartialObjectMeta, Status};
use kube::runtime::watcher;
use kube::{Client, Resource, Result};
use serde::{de::DeserializeOwned, Serialize};
use std::fmt::Debug;

/// kube's `Api` for the kind `K`, in one namespace or cluster-wide.
#[derive(Clone)]
pub struct Api<K> {
    /// Only for [`Api::checked`] and [`Api::named`].
    unchecked: kube::Api<K>,
}

impl<K: Resource> Api<K> {
    pub fn all_with(client: Client, dyntype: &K::DynamicType) -> Self {
        Self {
            unchecked: kube::Api::all_with(client, dyntype),
        }
    }

    /// `namespace` is checked by each request.
    pub fn namespaced_with(client: Client, namespace: &str, dyntype: &K::DynamicType) -> Self
    where
        K: Resource<Scope = DynamicResourceScope>,
    {
        Self {
            unchecked: kube::Api::namespaced_with(client, namespace, dyntype),
        }
    }

    pub fn all(client: Client) -> Self
    where
        K::DynamicType: Default,
    {
        Self {
            unchecked: kube::Api::all(client),
        }
    }

    /// `namespace` is checked by each request.
    pub fn namespaced(client: Client, namespace: &str) -> Self
    where
        K: Resource<Scope = NamespaceResourceScope>,
        K::DynamicType: Default,
    {
        Self {
            unchecked: kube::Api::namespaced(client, namespace),
        }
    }
}

impl<K: Resource> Api<K> {
    /// kube's `Api`, if the namespace can be in a path.
    fn checked(&self) -> Result<&kube::Api<K>> {
        if let Some(ns) = self.unchecked.namespace() {
            check_namespace(ns)?;
        }
        Ok(&self.unchecked)
    }

    /// kube's `Api`, if the namespace and the object's name can be in a path.
    fn named(&self, name: &str) -> Result<&kube::Api<K>> {
        check_name(name)?;
        self.checked()
    }
}

impl<K: Resource + Clone + DeserializeOwned + Debug> Api<K> {
    pub async fn get(&self, name: &str) -> Result<K> {
        self.named(name)?.get(name).await
    }

    pub async fn get_opt(&self, name: &str) -> Result<Option<K>> {
        self.named(name)?.get_opt(name).await
    }

    pub async fn get_metadata(&self, name: &str) -> Result<PartialObjectMeta<K>> {
        self.named(name)?.get_metadata(name).await
    }

    pub async fn list(&self, lp: &ListParams) -> Result<ObjectList<K>> {
        self.checked()?.list(lp).await
    }

    pub async fn list_metadata(&self, lp: &ListParams) -> Result<ObjectList<PartialObjectMeta<K>>> {
        self.checked()?.list_metadata(lp).await
    }

    pub async fn create(&self, pp: &PostParams, data: &K) -> Result<K>
    where
        K: Serialize,
    {
        self.checked()?.create(pp, data).await
    }

    pub async fn delete(&self, name: &str, dp: &DeleteParams) -> Result<()> {
        self.named(name)?.delete(name, dp).await.map(|_| ())
    }

    pub async fn patch<P: Serialize + Debug>(
        &self,
        name: &str,
        pp: &PatchParams,
        patch: &Patch<P>,
    ) -> Result<K> {
        self.named(name)?.patch(name, pp, patch).await
    }

    pub async fn patch_scale<P: Serialize + Debug>(
        &self,
        name: &str,
        pp: &PatchParams,
        patch: &Patch<P>,
    ) -> Result<Scale> {
        self.named(name)?.patch_scale(name, pp, patch).await
    }

    pub async fn patch_ephemeral_containers<P: Serialize>(
        &self,
        name: &str,
        pp: &PatchParams,
        patch: &Patch<P>,
    ) -> Result<K>
    where
        K: Ephemeral,
    {
        self.named(name)?
            .patch_ephemeral_containers(name, pp, patch)
            .await
    }

    pub async fn evict(&self, name: &str, ep: &EvictParams) -> Result<Status>
    where
        K: Evict,
    {
        self.named(name)?.evict(name, ep).await
    }

    pub async fn logs(&self, name: &str, lp: &LogParams) -> Result<String>
    where
        K: Log,
    {
        self.named(name)?.logs(name, lp).await
    }

    pub async fn log_stream(&self, name: &str, lp: &LogParams) -> Result<impl AsyncBufRead + use<K>>
    where
        K: Log,
    {
        self.named(name)?.log_stream(name, lp).await
    }

    pub async fn attach(&self, name: &str, ap: &AttachParams) -> Result<AttachedProcess>
    where
        K: Attach,
    {
        self.named(name)?.attach(name, ap).await
    }

    pub async fn exec<I, T>(
        &self,
        name: &str,
        command: I,
        ap: &AttachParams,
    ) -> Result<AttachedProcess>
    where
        K: Execute,
        I: IntoIterator<Item = T> + Debug,
        T: Into<String>,
    {
        self.named(name)?.exec(name, command, ap).await
    }

    /// kube's `watcher` on this `Api`; one error if the namespace is refused.
    pub fn watcher(
        &self,
        config: watcher::Config,
    ) -> BoxStream<'static, Result<watcher::Event<K>, watcher::Error>>
    where
        K: Send + 'static,
    {
        match self.checked() {
            Ok(api) => watcher::watcher(api.clone(), config).boxed(),
            Err(e) => {
                let e = watcher::Error::InitialListFailed(e);
                stream::once(std::future::ready(Err(e))).boxed()
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use std::path::{Path, PathBuf};

    /// Files that make requests by hand: they call `check_name` and
    /// `check_namespace` for what goes into the path, or put nothing there.
    const BY_HAND: &[&str] = &[
        "src/image_security/paged.rs",
        "src/image_security/trivy_operator.rs",
        // `/readyz`.
        "src/liveness.rs",
        "src/portforward/mux.rs",
        "src/portforward/tunnel.rs",
        "src/prometheus.rs",
        // To image registries, not to the API server.
        "src/registry_tags/http.rs",
    ];

    fn sources(dir: &Path, out: &mut Vec<PathBuf>) {
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                sources(&path, out);
            } else if path.extension().is_some_and(|e| e == "rs") {
                out.push(path);
            }
        }
    }

    /// Whether `text` names kube's own `Api`, in a path or in a `use`.
    fn uses_kubes_api(text: &str) -> bool {
        let word = |s: &str| {
            s.split(|c: char| !(c.is_alphanumeric() || c == '_'))
                .any(|w| w == "Api")
        };
        let uses = text
            .split("use kube::")
            .skip(1)
            .filter_map(|rest| rest.split(';').next())
            .any(|u| word(u) || u.contains('*'));
        uses || ["kube::Api", "kube::api::Api", "kube::client::Api"]
            .iter()
            .any(|p| {
                text.match_indices(p)
                    .any(|(i, _)| !text[i + p.len()..].starts_with(|c: char| c.is_alphanumeric()))
            })
    }

    fn makes_a_request(text: &str) -> bool {
        [
            "Request::new(",
            "Request::get(",
            "Request::post(",
            "Request::put(",
            "Request::patch(",
            "Request::delete(",
            "Request::builder(",
            "Request::from_parts(",
        ]
        .iter()
        .any(|p| text.contains(p))
    }

    #[test]
    fn the_guard_sees_kubes_api_and_requests() {
        for text in [
            "use kube::api::{Api, ListParams};",
            "use kube::{\n    Api,\n    Client,\n};",
            "use kube::Api;",
            "use kube::api::Api as KubeApi;",
            "use kube::prelude::*;",
            "let a: kube::Api<Pod> = x;",
        ] {
            assert!(uses_kubes_api(text), "{text}");
        }
        for text in [
            "use crate::api::Api;\nuse kube::api::{ApiResource, ListParams};",
            "kube::Error::Api(e)",
            "use kube::Client;\nlet p: Api<Pod> = Api::all(c);",
        ] {
            assert!(!uses_kubes_api(text), "{text}");
        }
        assert!(makes_a_request("kube::core::Request::new(path)"));
    }

    /// Nothing else sends a request with an unchecked name: see the module's
    /// header.
    #[test]
    fn only_this_module_uses_kubes_api() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"));
        let mut files = Vec::new();
        sources(&root.join("src"), &mut files);
        sources(&root.join("desktop/src"), &mut files);
        assert!(files.len() > 100, "{}", files.len());
        let mut by_hand = Vec::new();
        for file in files {
            let name = file.strip_prefix(root).unwrap().to_string_lossy();
            let name = name.replace('\\', "/");
            if name == "src/api.rs" {
                continue;
            }
            let text = std::fs::read_to_string(&file).unwrap();
            assert!(
                !uses_kubes_api(&text),
                "{name} uses kube's Api: use crate::api::Api, which checks names"
            );
            if makes_a_request(&text) {
                by_hand.push(name);
            }
        }
        by_hand.sort();
        assert_eq!(
            by_hand, BY_HAND,
            "a request made by hand must check its names (crate::object_name)"
        );
    }
}
