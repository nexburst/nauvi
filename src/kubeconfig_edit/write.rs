//! Writing a kubeconfig the user owns, safely:
//!
//! - **Symlinks.** A kubeconfig that is a symlink (dotfiles) is read
//!   through the link, so the file it points to is the one changed, and
//!   the link stays a link. Only a regular file is written: never a
//!   folder, a device or a pipe.
//! - **Atomically.** The new text goes to a temporary file next to the
//!   real one (created readable by the user only), is synced to disk, gets
//!   the old file's owner, group and permissions (refused if the owner or
//!   group cannot be kept) and then replaces it with one rename. A
//!   reader (kubectl, another nauvi window) sees the old file or the new
//!   one, never half of it; a crash leaves the old one. A hard link to the
//!   old file keeps the old text.
//! - **Concurrent edits.** kubectl's own lock (`<file>.lock`, created and
//!   removed the way client-go does) is held while writing, so a kubectl
//!   that changes the file meanwhile waits or fails instead of being
//!   overwritten; a lock left by someone else refuses the change. The text
//!   is compared to the one the user was asked about (its fingerprint)
//!   once more right before the rename: an edit made meanwhile by a tool
//!   that does not lock is not overwritten.

use super::{changed, sha256};
use anyhow::{bail, Context as _, Result};
use std::fs;
use std::io::Write as _;
use std::path::{Path, PathBuf};

/// The regular file `file` is, or links to.
pub(super) fn real_file(file: &Path) -> Result<PathBuf> {
    let real = fs::canonicalize(file).with_context(|| format!("cannot find {}", file.display()))?;
    let meta = fs::metadata(&real).with_context(|| format!("cannot read {}", file.display()))?;
    if !meta.is_file() {
        bail!("{} is not a regular file", file.display());
    }
    Ok(real)
}

/// The text of `real` (`shown` in errors).
pub(super) fn read(real: &Path, shown: &Path) -> Result<String> {
    fs::read_to_string(real).with_context(|| format!("cannot read {}", shown.display()))
}

/// kubectl's lock on a kubeconfig file, removed when dropped.
pub(super) struct Lock(PathBuf);

impl Lock {
    pub(super) fn take(file: &Path) -> Result<Lock> {
        let mut name = file.as_os_str().to_owned();
        name.push(".lock");
        let path = PathBuf::from(name);
        match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
        {
            Ok(_) => Ok(Lock(path)),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => bail!(
                "{} is locked: kubectl or another tool is changing it ({} exists). \
                 Try again in a moment; if no such tool runs, delete that lock file.",
                file.display(),
                path.display()
            ),
            Err(e) => bail!("cannot lock {}: {e}", file.display()),
        }
    }
}

impl Drop for Lock {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

/// Replace `real`'s text with `text`, if its text still has the SHA-256
/// `was`. `shown` is the file as listed, for errors.
pub(super) fn replace(real: &Path, shown: &Path, was: &str, text: &str) -> Result<()> {
    let meta = fs::metadata(real).with_context(|| format!("cannot read {}", shown.display()))?;
    // A file the user may not write is not replaced through its folder.
    fs::OpenOptions::new()
        .write(true)
        .open(real)
        .with_context(|| format!("cannot write {}", shown.display()))?;
    let dir = real.parent().unwrap_or(Path::new("."));
    let base = real
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let tmp = dir.join(format!(".{base}.nauvi-{}.tmp", std::process::id()));
    let result = (|| {
        let mut out = create_private(&tmp)
            .with_context(|| format!("cannot write a file next to {}", shown.display()))?;
        out.write_all(text.as_bytes())?;
        out.sync_all()?;
        same_owner(&out, &meta, shown)?;
        drop(out);
        fs::set_permissions(&tmp, meta.permissions())?;
        if sha256(&read(real, shown)?) != was {
            bail!(changed(shown));
        }
        fs::rename(&tmp, real).with_context(|| format!("cannot replace {}", shown.display()))?;
        sync_dir(dir);
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

/// Give the new file the old one's owner and group (Unix), so the rename
/// changes neither. Where that is not allowed (a file of another user the
/// user may write, or a group the user is not in) the change is refused:
/// replacing it would hand the file to the user, and the old owner (or
/// group) could no longer read it.
#[cfg(unix)]
fn same_owner(file: &fs::File, old: &fs::Metadata, shown: &Path) -> Result<()> {
    use std::os::unix::fs::MetadataExt;
    let new = file.metadata()?;
    if (new.uid(), new.gid()) == (old.uid(), old.gid()) {
        return Ok(());
    }
    std::os::unix::fs::fchown(file, Some(old.uid()), Some(old.gid())).map_err(|e| {
        anyhow::anyhow!(
            "{} belongs to another user or group (uid {}, gid {}), which nauvi cannot keep when it writes the file ({e}). Nothing was removed; edit the file as its owner.",
            shown.display(),
            old.uid(),
            old.gid()
        )
    })
}

#[cfg(not(unix))]
fn same_owner(_: &fs::File, _: &fs::Metadata, _: &Path) -> Result<()> {
    Ok(())
}

/// A new file only the user can read (a kubeconfig holds credentials). One
/// left by an earlier run that died is replaced.
fn create_private(path: &Path) -> std::io::Result<fs::File> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    match options.open(path) {
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
            // Only a regular file of ours is removed (never what a link points to).
            if fs::symlink_metadata(path)?.is_file() {
                fs::remove_file(path)?;
            }
            options.open(path)
        }
        other => other,
    }
}

/// Make the rename itself durable (Unix; elsewhere there is no such call).
fn sync_dir(dir: &Path) {
    #[cfg(unix)]
    if let Ok(d) = fs::File::open(dir) {
        let _ = d.sync_all();
    }
    #[cfg(not(unix))]
    let _ = dir;
}
