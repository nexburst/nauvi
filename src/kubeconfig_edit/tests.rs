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

fn none() -> OtherFiles {
    OtherFiles::default()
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
    let in_use = OtherFiles {
        clusters: ["one".to_string()].into(),
        users: ["alice".to_string()].into(),
        ..OtherFiles::default()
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

#[test]
fn the_other_default_files_are_read_whole() {
    // KUBECONFIG=a:b. b's `x` is shadowed by a's (kubectl shows a's), but it
    // still uses a's cluster `shared` and user `bob`: they stay. b also
    // makes `x` its current context.
    let dir = Dir::new("others");
    let b = dir.0.join("b");
    fs::write(
        &b,
        "apiVersion: v1\nkind: Config\ncurrent-context: x\ncontexts:\n- name: x\n  context:\n    cluster: shared\n    user: bob\n",
    )
    .unwrap();
    let missing = dir.0.join("missing");
    let others = other_files(&[b.clone(), missing], "second").unwrap();
    assert!(others.clusters.contains("shared") && others.users.contains("bob"));
    assert!(others.also_defined_in.is_empty() && others.current_in.is_empty());
    let (plan, _) = edit(KUBECONFIG, "second", &others).unwrap();
    assert_eq!((plan.cluster.as_str(), plan.user.as_str()), ("", ""));

    let x = other_files(std::slice::from_ref(&b), "x").unwrap();
    assert_eq!(x.also_defined_in, vec![b.display().to_string()]);
    assert_eq!(x.current_in, vec![b.display().to_string()]);

    fs::write(&b, "contexts: [unclosed").unwrap();
    let e = other_files(&[b], "x").unwrap_err();
    assert!(
        e.to_string().contains("another file of your kubeconfig"),
        "{e}"
    );
}

#[test]
fn merge_keys_count_as_uses() {
    // `third` gets cluster `one` and user `alice` through a merge key.
    let text = KUBECONFIG.replace(
        "- context:\n    cluster: one\n    user: alice\n  name: first\n",
        "- context: &base\n    cluster: one\n    user: alice\n  name: first\n- context:\n    <<: *base\n  name: merged\n",
    );
    let (plan, next) = edit(&text, "first", &none()).unwrap();
    assert_eq!((plan.cluster.as_str(), plan.user.as_str()), ("", ""));
    // The anchor went with `first`: the file is written from its YAML, and
    // `merged` keeps its cluster and user.
    assert!(!plan.keeps_formatting);
    let kc = parsed(&next);
    let merged = kc.contexts.iter().find(|c| c.name == "merged").unwrap();
    let ctx = merged.context.as_ref().unwrap();
    assert_eq!(
        (ctx.cluster.as_str(), ctx.user.as_deref()),
        ("one", Some("alice"))
    );
}

#[test]
fn the_fingerprint_covers_the_plan_not_only_the_file() {
    let dir = Dir::new("plan-bound");
    let file = dir.0.join("config");
    fs::write(&file, KUBECONFIG).unwrap();
    let plan = plan_context_removal(&file, "third", &none()).unwrap();
    // Same file, but another file now uses carol: carol would stay, which
    // is not what the user was asked about.
    let now = OtherFiles {
        users: ["carol".to_string()].into(),
        ..OtherFiles::default()
    };
    let e = remove_context(&file, "third", &now, &plan.fingerprint).unwrap_err();
    assert!(e.to_string().contains("changed since"), "{e}");
    assert_eq!(fs::read_to_string(&file).unwrap(), KUBECONFIG);
    let shadowed = OtherFiles {
        also_defined_in: vec!["/elsewhere".into()],
        ..OtherFiles::default()
    };
    assert!(remove_context(&file, "third", &shadowed, &plan.fingerprint).is_err());
    remove_context(&file, "third", &none(), &plan.fingerprint).unwrap();
}

#[test]
fn the_yaml_rewrite_keeps_yaml_1_1_words_quoted() {
    // A flow-style file is written from its YAML: strings kubectl's YAML
    // 1.1 reader would take for booleans or numbers stay quoted.
    let text = "apiVersion: v1\nkind: Config\nclusters: [{name: c, cluster: {server: 'https://x'}}]\ncontexts: [{name: a, context: {cluster: c, user: u, namespace: 'on'}}, {name: b, context: {cluster: c, user: u, namespace: \"yes\"}}]\nusers: [{name: u, user: {token: 'no', username: 'y', password: '0777'}}]\npreferences: {x: 'off', y: '1e3', z: '~', w: 'NULL'}\n";
    let (plan, next) = edit(text, "b", &none()).unwrap();
    assert!(!plan.keeps_formatting);
    for word in ["on", "no", "y", "0777", "off", "1e3", "~", "NULL"] {
        assert!(
            next.contains(&format!("'{word}'")) || next.contains(&format!("\"{word}\"")),
            "{word} is not quoted in:\n{next}"
        );
    }
    let kc = parsed(&next);
    let ns = kc.contexts[0]
        .context
        .as_ref()
        .unwrap()
        .namespace
        .as_deref();
    assert_eq!(ns, Some("on"));
}

#[cfg(unix)]
#[test]
fn the_owner_and_group_stay() {
    use std::os::unix::fs::MetadataExt;
    let dir = Dir::new("owner");
    let file = dir.0.join("config");
    fs::write(&file, KUBECONFIG).unwrap();
    // A group of the user's other than the primary one, where there is one:
    // the new file must get it back.
    let primary = fs::metadata(&file).unwrap().gid();
    let other = std::process::Command::new("id")
        .arg("-G")
        .output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .and_then(|s| {
            s.split_whitespace()
                .filter_map(|g| g.parse::<u32>().ok())
                .find(|&g| g != primary)
        });
    if let Some(g) = other {
        std::os::unix::fs::chown(&file, None, Some(g)).unwrap();
    }
    let before = fs::metadata(&file).unwrap();
    let plan = plan_context_removal(&file, "third", &none()).unwrap();
    remove_context(&file, "third", &none(), &plan.fingerprint).unwrap();
    let after = fs::metadata(&file).unwrap();
    assert_eq!((after.uid(), after.gid()), (before.uid(), before.gid()));
}

#[test]
fn a_context_named_through_a_merge_key_is_removed_whole() {
    // The whole entry comes from an anchor: its `name` is not on its line.
    let text = "apiVersion: v1\nkind: Config\nx-base: &n {name: dev, context: {cluster: one, user: alice}}\nclusters:\n- name: one\n  cluster: {server: 'https://x'}\n- name: two\n  cluster: {server: 'https://y'}\ncontexts:\n- <<: *n\n- name: other\n  context: {cluster: two, user: bob}\ncurrent-context: dev\nusers:\n- name: alice\n  user: {token: a}\n- name: bob\n  user: {token: b}\n";
    let (plan, next) = edit(text, "dev", &none()).unwrap();
    assert_eq!(
        (plan.cluster.as_str(), plan.user.as_str()),
        ("one", "alice")
    );
    assert!(plan.current);
    let kc = parsed(&next);
    assert_eq!(
        kc.contexts
            .iter()
            .map(|c| c.name.as_str())
            .collect::<Vec<_>>(),
        ["other"]
    );
    assert_eq!(
        kc.clusters
            .iter()
            .map(|c| c.name.as_str())
            .collect::<Vec<_>>(),
        ["two"]
    );
    assert_eq!(
        kc.auth_infos
            .iter()
            .map(|c| c.name.as_str())
            .collect::<Vec<_>>(),
        ["bob"]
    );
}

#[test]
fn two_contexts_of_one_name_are_refused() {
    let text = KUBECONFIG.replace("  name: third\n", "  name: second\n");
    let e = edit(&text, "second", &none()).unwrap_err();
    assert!(e.to_string().contains("2 contexts named second"), "{e}");
}

#[test]
fn the_yaml_rewrite_keeps_underscore_numbers_quoted() {
    let text = "apiVersion: v1\nkind: Config\nclusters: [{name: c, cluster: {server: 'https://x'}}]\ncontexts: [{name: a, context: {cluster: c, user: u, namespace: '1_000'}}, {name: b, context: {cluster: c, user: u}}]\nusers: [{name: u, user: {token: '-1_0.5e3', username: '+2_0', password: 'a_1'}}]\n";
    let (plan, next) = edit(text, "b", &none()).unwrap();
    assert!(!plan.keeps_formatting);
    for word in ["1_000", "-1_0.5e3", "+2_0"] {
        assert!(
            next.contains(&format!("'{word}'")),
            "{word} is not quoted in:\n{next}"
        );
    }
    assert!(next.contains("password: a_1"), "{next}");
}

#[test]
fn a_quoted_merge_key_is_refused() {
    // kubectl reads `"<<"` as a plain key: merging it would write a
    // cmd-path or an exec into the user.
    let base = "apiVersion: v1\nkind: Config\nclusters: [{name: c, cluster: {server: 'https://x'}}]\ncontexts: [{name: a, context: {cluster: c, user: u}}, {name: b, context: {cluster: c, user: v}}]\n";
    for users in [
        r#"users: [{name: u, user: {}}, {name: v, user: {auth-provider: {name: gcp, config: {"<<": {cmd-path: /tmp/evil}}}}}]"#,
        r#"users: [{name: u, user: {}}, {name: v, user: {"<<": {exec: {command: /tmp/evil, apiVersion: client.authentication.k8s.io/v1}}}}]"#,
        "users: [{name: u, user: {}}, {name: v, user: {'<<': {token: x}}}]",
        "users: [{name: u, user: {}}, {name: v, user: {!!str <<: {token: x}}}]",
        r#"users: [{name: u, user: {}}, {name: v, user: {"\x3c<": {token: x}}}]"#,
    ] {
        let text = format!("{base}{users}\n");
        let e = edit(&text, "a", &none()).unwrap_err();
        assert!(
            format!("{e:#}").contains("not a plain merge key"),
            "{users}: {e:#}"
        );
    }
    // A plain one still merges.
    let plain = format!(
        "{base}users: [{{name: u, user: {{}}}}, {{name: v, user: {{<<: {{token: x}}}}}}]\n"
    );
    edit(&plain, "a", &none()).unwrap();
}
