use super::*;
use std::fs;
use std::path::PathBuf;

/// A kubeconfig as kubectl writes it, with comments and two contexts that
/// share a cluster.
const KUBECONFIG: &str = r#"# My clusters
apiVersion: v1
clusters:
- cluster:
    server: https://one.example:6443
  name: one
# the shared one
- cluster:
    server: https://shared.example:6443
  name: shared
contexts:
- context:
    cluster: one
    user: alice
  name: first
- context:
    cluster: shared
    user: bob
    namespace: team   # bob's team
  name: second
- context:
    cluster: shared
    user: carol
  name: third
current-context: first
kind: Config
preferences: {}
users:
- name: alice
  user:
    token: "a"
- name: bob
  user:
    token: "b"
- name: carol
  user:
    token: "c"
"#;

fn none() -> InUse {
    InUse::default()
}

fn parsed(text: &str) -> kube::config::Kubeconfig {
    serde_yaml::from_str(text).unwrap()
}

#[test]
fn removes_the_context_and_entries_nothing_else_uses() {
    let (plan, next) = edit(KUBECONFIG, "first", &none()).unwrap();
    assert_eq!(plan.context, "first");
    assert_eq!(plan.cluster, "one");
    assert_eq!(plan.user, "alice");
    assert!(plan.current);
    assert!(plan.keeps_formatting);
    assert_eq!(plan.fingerprint, fingerprint_of(KUBECONFIG));
    let expected = KUBECONFIG
        .replace(
            "- cluster:\n    server: https://one.example:6443\n  name: one\n",
            "",
        )
        .replace(
            "- context:\n    cluster: one\n    user: alice\n  name: first\n",
            "",
        )
        .replace("- name: alice\n  user:\n    token: \"a\"\n", "")
        .replace("current-context: first", "current-context: \"\"");
    assert_eq!(next, expected);
    let kc = parsed(&next);
    assert_eq!(kc.contexts.len(), 2);
    assert_eq!(kc.clusters.len(), 1);
    assert_eq!(kc.auth_infos.len(), 2);
}

#[test]
fn keeps_a_cluster_another_context_uses() {
    let (plan, next) = edit(KUBECONFIG, "second", &none()).unwrap();
    assert_eq!(plan.cluster, "");
    assert_eq!(plan.user, "bob");
    assert!(!plan.current);
    assert!(plan.keeps_formatting);
    // Comments elsewhere stay, and so does the shared cluster.
    assert!(next.contains("# My clusters\n"));
    assert!(next.contains("# the shared one\n"));
    assert!(next.contains("name: shared\n"));
    assert!(!next.contains("bob"));
    assert!(next.contains("current-context: first\n"));
}

#[test]
fn keeps_entries_contexts_of_other_files_use() {
    let in_use = InUse {
        clusters: ["one".to_string()].into(),
        users: ["alice".to_string()].into(),
    };
    let (plan, next) = edit(KUBECONFIG, "first", &in_use).unwrap();
    assert_eq!((plan.cluster.as_str(), plan.user.as_str()), ("", ""));
    assert!(next.contains("name: one\n") && next.contains("name: alice\n"));
}

#[test]
fn an_emptied_list_becomes_empty() {
    let text = "apiVersion: v1\nkind: Config\nclusters:\n  - name: c\n    cluster:\n      server: https://x\ncontexts:\n  - name: only\n    context:\n      cluster: c\n      user: u\nusers:\n  - name: u\n    user: {}\ncurrent-context: only\n";
    let (plan, next) = edit(text, "only", &none()).unwrap();
    assert!(plan.keeps_formatting);
    assert_eq!(
        next,
        "apiVersion: v1\nkind: Config\nclusters: []\ncontexts: []\nusers: []\ncurrent-context: \"\"\n"
    );
    let kc = parsed(&next);
    assert!(kc.contexts.is_empty() && kc.clusters.is_empty());
}

#[test]
fn keeps_crlf_line_endings() {
    let text = KUBECONFIG.replace('\n', "\r\n");
    let (plan, next) = edit(&text, "third", &none()).unwrap();
    assert!(plan.keeps_formatting);
    assert!(!next.contains("carol"));
    assert_eq!(next.matches('\n').count(), next.matches("\r\n").count());
}

#[test]
fn a_layout_it_does_not_know_is_written_from_the_yaml() {
    let text = "apiVersion: v1\nkind: Config\n# gone\nclusters: [{name: c, cluster: {server: 'https://x'}}]\ncontexts: [{name: a, context: {cluster: c, user: u}}, {name: b, context: {cluster: c, user: u}}]\nusers: [{name: u, user: {}}]\n";
    let (plan, next) = edit(text, "a", &none()).unwrap();
    assert!(!plan.keeps_formatting);
    assert!(!next.contains("# gone"));
    let kc = parsed(&next);
    assert_eq!(kc.contexts.len(), 1);
    assert_eq!(kc.contexts[0].name, "b");
    assert_eq!(kc.clusters.len(), 1);
}

#[test]
fn a_context_that_is_not_there_is_an_error() {
    let e = edit(KUBECONFIG, "nope", &none()).unwrap_err();
    assert!(e.to_string().contains("no context named nope"), "{e}");
    assert!(edit("- not\n- a map\n", "x", &none()).is_err());
}

/// A temporary folder, removed when dropped.
struct Dir(PathBuf);

impl Dir {
    fn new(name: &str) -> Dir {
        let d = std::env::temp_dir().join(format!(
            "nauvi-kubeconfig-edit-{name}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        Dir(d)
    }
}

impl Drop for Dir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn removes_it_from_a_temporary_kubeconfig() {
    let dir = Dir::new("write");
    let file = dir.0.join("config");
    fs::write(&file, KUBECONFIG).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&file, fs::Permissions::from_mode(0o640)).unwrap();
    }
    let plan = plan_context_removal(&file, "third", &none()).unwrap();
    // Planning writes nothing.
    assert_eq!(fs::read_to_string(&file).unwrap(), KUBECONFIG);
    let done = remove_context(&file, "third", &none(), &plan.fingerprint).unwrap();
    assert_eq!(done, plan);
    let now = fs::read_to_string(&file).unwrap();
    assert!(!now.contains("carol") && now.contains("# My clusters"));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            fs::metadata(&file).unwrap().permissions().mode() & 0o777,
            0o640
        );
    }
    // No temporary file or lock is left.
    let left: Vec<_> = fs::read_dir(&dir.0)
        .unwrap()
        .map(|e| e.unwrap().file_name())
        .collect();
    assert_eq!(left, vec![std::ffi::OsString::from("config")]);
}

#[test]
fn a_file_changed_since_the_plan_is_not_written() {
    let dir = Dir::new("changed");
    let file = dir.0.join("config");
    fs::write(&file, KUBECONFIG).unwrap();
    let plan = plan_context_removal(&file, "third", &none()).unwrap();
    let edited = format!("{KUBECONFIG}# edited meanwhile\n");
    fs::write(&file, &edited).unwrap();
    let e = remove_context(&file, "third", &none(), &plan.fingerprint).unwrap_err();
    assert!(e.to_string().contains("changed since"), "{e}");
    assert_eq!(fs::read_to_string(&file).unwrap(), edited);
}

#[test]
fn a_locked_file_is_not_written() {
    let dir = Dir::new("locked");
    let file = dir.0.join("config");
    fs::write(&file, KUBECONFIG).unwrap();
    fs::write(dir.0.join("config.lock"), "").unwrap();
    let plan = plan_context_removal(&file, "third", &none()).unwrap();
    let e = remove_context(&file, "third", &none(), &plan.fingerprint).unwrap_err();
    assert!(e.to_string().contains("is locked"), "{e}");
    assert_eq!(fs::read_to_string(&file).unwrap(), KUBECONFIG);
    // The lock that was there stays.
    assert!(dir.0.join("config.lock").exists());
}

#[cfg(unix)]
#[test]
fn a_symlinked_kubeconfig_keeps_its_link() {
    let dir = Dir::new("link");
    let real = dir.0.join("dotfiles-config");
    let link = dir.0.join("config");
    fs::write(&real, KUBECONFIG).unwrap();
    std::os::unix::fs::symlink(&real, &link).unwrap();
    let plan = plan_context_removal(&link, "third", &none()).unwrap();
    assert_eq!(plan.file, link.display().to_string());
    assert_eq!(
        plan.written,
        fs::canonicalize(&real).unwrap().display().to_string()
    );
    remove_context(&link, "third", &none(), &plan.fingerprint).unwrap();
    assert!(fs::symlink_metadata(&link)
        .unwrap()
        .file_type()
        .is_symlink());
    assert!(!fs::read_to_string(&real).unwrap().contains("carol"));
}

#[test]
fn a_folder_is_not_a_kubeconfig_to_write() {
    let dir = Dir::new("folder");
    let e = plan_context_removal(&dir.0, "x", &none()).unwrap_err();
    assert!(e.to_string().contains("not a regular file"), "{e}");
}
