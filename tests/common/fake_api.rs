//! An API server on 127.0.0.1 with a namespace, a Secret and a ClusterRole,
//! which records the requests it gets. As in a real one, a path that names
//! the Secrets of a namespace is answered with them, whoever built it.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

/// The Secret's value, as the server stores it.
pub const VALUE: &str = "aHVudGVyMi1mYWtlLWFwaQ==";

pub struct FakeApi {
    /// A kubeconfig for this server, with its own directory.
    pub kubeconfig: PathBuf,
    requests: Arc<Mutex<Vec<String>>>,
}

impl FakeApi {
    pub fn start() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let requests = Arc::new(Mutex::new(Vec::new()));
        let log = requests.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let log = log.clone();
                std::thread::spawn(move || serve(stream, &log));
            }
        });
        let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR"));
        let suffix = super::common::unique_suffix();
        let kubeconfig = dir.join(format!("fake-api-{suffix:x}.yaml"));
        let config = json!({
            "apiVersion": "v1", "kind": "Config", "current-context": "fake",
            "contexts": [{ "name": "fake", "context": { "cluster": "fake", "user": "u" } }],
            "clusters": [{ "name": "fake", "cluster": { "server": format!("http://127.0.0.1:{port}") } }],
            "users": [{ "name": "u", "user": {} }],
        });
        std::fs::write(&kubeconfig, config.to_string()).unwrap();
        Self {
            kubeconfig,
            requests,
        }
    }

    /// The requests for objects so far (`GET /api/v1/namespaces/demo`), not
    /// those that ask what the server serves. Forgets them.
    pub fn take_requests(&self) -> Vec<String> {
        let all = std::mem::take(&mut *self.requests.lock().unwrap());
        all.into_iter()
            .filter(|r| {
                let path = r.split(' ').nth(1).unwrap_or_default();
                !["/version", "/api", "/apis", "/api/v1"].contains(&path)
                    && path != "/apis/rbac.authorization.k8s.io/v1"
                    && !path.ends_with("/customresourcedefinitions")
            })
            .collect()
    }
}

impl Drop for FakeApi {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.kubeconfig);
    }
}

fn serve(stream: TcpStream, log: &Mutex<Vec<String>>) {
    let mut reader = BufReader::new(stream);
    let mut first = String::new();
    if reader.read_line(&mut first).unwrap_or(0) == 0 {
        return;
    }
    let mut length = 0;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
            break;
        }
        if let Some(v) = line.to_ascii_lowercase().strip_prefix("content-length:") {
            length = v.trim().parse().unwrap_or(0);
        }
    }
    let mut body = vec![0; length];
    let _ = reader.read_exact(&mut body);
    let mut parts = first.split_whitespace();
    let (method, target) = (
        parts.next().unwrap_or_default(),
        parts.next().unwrap_or_default(),
    );
    let path = target.split('?').next().unwrap_or_default();
    log.lock().unwrap().push(format!("{method} {path}"));
    // The server reads `%2F` as `/`.
    let (code, reply) = match answer(&path.replace("%2F", "/")) {
        Some(v) => ("200 OK", v),
        None => (
            "404 Not Found",
            json!({
                "kind": "Status", "apiVersion": "v1", "status": "Failure",
                "message": "not found", "reason": "NotFound", "code": 404,
            }),
        ),
    };
    let reply = reply.to_string();
    let _ = write!(
        reader.get_mut(),
        "HTTP/1.1 {code}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{reply}",
        reply.len()
    );
}

fn answer(path: &str) -> Option<Value> {
    let verbs = json!(["get", "list", "delete", "patch"]);
    let secret = json!({
        "metadata": { "name": "creds", "namespace": "demo" },
        "type": "Opaque",
        "data": { "password": VALUE },
    });
    Some(match path {
        "/version" => json!({
            "major": "1", "minor": "31", "gitVersion": "v1.31.0", "gitCommit": "",
            "gitTreeState": "", "buildDate": "", "goVersion": "", "compiler": "", "platform": "",
        }),
        "/apis" => json!({ "kind": "APIGroupList", "apiVersion": "v1", "groups": [{
            "name": "rbac.authorization.k8s.io",
            "versions": [{ "groupVersion": "rbac.authorization.k8s.io/v1", "version": "v1" }],
        }] }),
        "/api/v1" => json!({
            "kind": "APIResourceList", "groupVersion": "v1", "resources": [
                { "name": "namespaces", "singularName": "namespace", "namespaced": false,
                  "kind": "Namespace", "verbs": verbs },
                { "name": "secrets", "singularName": "secret", "namespaced": true,
                  "kind": "Secret", "verbs": verbs },
            ],
        }),
        "/apis/rbac.authorization.k8s.io/v1" => json!({
            "kind": "APIResourceList", "groupVersion": "rbac.authorization.k8s.io/v1", "resources": [
                { "name": "clusterroles", "singularName": "clusterrole", "namespaced": false,
                  "kind": "ClusterRole", "verbs": verbs },
            ],
        }),
        "/api/v1/namespaces/demo" => json!({
            "kind": "Namespace", "apiVersion": "v1", "metadata": { "name": "demo" },
        }),
        // The items have no kind of their own.
        "/api/v1/namespaces/demo/secrets" => json!({
            "kind": "SecretList", "apiVersion": "v1", "metadata": {}, "items": [secret],
        }),
        "/api/v1/namespaces/demo/secrets/creds" => {
            let mut v = secret;
            v["kind"] = "Secret".into();
            v["apiVersion"] = "v1".into();
            v
        }
        "/apis/rbac.authorization.k8s.io/v1/clusterroles/system:node" => json!({
            "kind": "ClusterRole", "apiVersion": "rbac.authorization.k8s.io/v1",
            "metadata": { "name": "system:node" }, "rules": [],
        }),
        _ => return None,
    })
}
