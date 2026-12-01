//! "Check for updates" on a list (#648): the newer tags of every image in
//! a view, with limits. The images are deduplicated (one look-up per
//! `registry/repository:tag`, whatever digest each pod runs), at most
//! [`MAX_IMAGES`] are asked per check, [`CONCURRENCY`] at a time, and only
//! registries the caller allows are contacted: the app asks the user first,
//! naming every host of [`plan`]. One image's failure is its own row's
//! answer, never the whole check's.

use super::{ImageRef, TagCache, TagReport};
use futures::stream::{self, StreamExt};
use serde::Serialize;
use std::collections::HashSet;
use std::sync::atomic::{AtomicUsize, Ordering};

/// Distinct images asked per check at most: a big namespace does not
/// flood the registries (Docker Hub limits anonymous pulls and lists).
pub const MAX_IMAGES: usize = 50;
/// Look-ups running at the same time at most.
pub const CONCURRENCY: usize = 4;

/// What a check of `images` would ask, before anything is asked.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct TagCheckPlan {
    /// The distinct images to ask, in the order given, at most
    /// [`MAX_IMAGES`] (a reference that does not parse is kept: its row
    /// gets the reason, and no host is contacted for it).
    pub images: Vec<String>,
    /// Distinct images left out by the cap.
    pub skipped: u32,
    /// Every registry the check would contact, sorted (`docker.io`,
    /// `ghcr.io`).
    pub hosts: Vec<String>,
    /// The hosts of `hosts` the user has not allowed yet: the app asks
    /// before the check when this is not empty.
    pub needs_consent: Vec<String>,
}

/// One image's answer in a check: its report, or why there is none.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct TagCheckResult {
    /// The image as it was asked for.
    pub image: String,
    /// Why there is no report (`""`: there is one).
    pub error: String,
    /// Empty when `error` is set.
    pub report: TagReport,
}

/// The look-up key of `image`: `registry/repository:tag`, without the
/// digest when there is a tag (pods of one image run different digests,
/// the registry's tag list is the same); with it when the digest is all
/// there is. `None` when the reference does not parse.
pub fn image_key(image: &str) -> Option<String> {
    let r = ImageRef::parse(image).ok()?;
    Some(if r.tag.is_empty() {
        format!("{}/{}@{}", r.registry, r.repository, r.digest)
    } else {
        format!("{}/{}:{}", r.registry, r.repository, r.tag)
    })
}

/// The registry `image` names, `None` when it does not parse.
pub fn image_host(image: &str) -> Option<String> {
    ImageRef::parse(image).ok().map(|r| r.registry)
}

/// The distinct images of `images` (first spelling kept, in order), capped
/// at [`MAX_IMAGES`], and the hosts they name; `allowed` says which hosts
/// need no consent.
pub fn plan(images: &[String], allowed: impl Fn(&str) -> bool) -> TagCheckPlan {
    let mut seen = HashSet::new();
    let mut out = TagCheckPlan::default();
    for image in images {
        let image = image.trim();
        if image.is_empty() {
            continue;
        }
        let key = image_key(image).unwrap_or_else(|| image.to_string());
        if !seen.insert(key) {
            continue;
        }
        if out.images.len() >= MAX_IMAGES {
            out.skipped += 1;
            continue;
        }
        out.images.push(image.to_string());
    }
    let hosts: HashSet<String> = out.images.iter().filter_map(|i| image_host(i)).collect();
    out.hosts = hosts.into_iter().collect();
    out.hosts.sort();
    out.needs_consent = out.hosts.iter().filter(|h| !allowed(h)).cloned().collect();
    out
}

/// Ask the registries for the images of [`plan`]`(images)`, [`CONCURRENCY`]
/// at a time, through `cache` (`refresh` skips it). An image whose host is
/// not `allowed` is not asked: its row says so. Images over the cap get no
/// row. `on_answer(done, total, result)` is called as each image is
/// answered, in the order the answers come (a failed image counts too), so
/// a caller can show how far along the check is.
pub async fn check(
    cache: &TagCache,
    images: &[String],
    refresh: bool,
    allowed: impl Fn(&str) -> bool,
    on_answer: impl Fn(usize, usize, &TagCheckResult) + Sync,
) -> Vec<TagCheckResult> {
    let p = plan(images, &allowed);
    let total = p.images.len();
    let done = AtomicUsize::new(0);
    let (done, on_answer) = (&done, &on_answer);
    // Owned items: the futures borrow nothing but `cache` (a stream of
    // borrowing closures is not `Send` for the command).
    let items: Vec<(String, Option<String>)> = p
        .images
        .iter()
        .map(|image| {
            let host = image_host(image);
            let refused = match &host {
                Some(h) if p.needs_consent.contains(h) => Some(format!(
                    "Not asked: {} was not allowed.",
                    super::shown_registry(h)
                )),
                _ => None,
            };
            (image.clone(), refused)
        })
        .collect();
    stream::iter(items)
        .map(move |(image, refused)| async move {
            let answer = match refused {
                Some(e) => Err(e),
                None => cache.report(&image, "", refresh).await,
            };
            let result = match answer {
                Ok(report) => TagCheckResult {
                    image,
                    error: String::new(),
                    report,
                },
                Err(error) => TagCheckResult {
                    image,
                    error,
                    report: TagReport::default(),
                },
            };
            on_answer(done.fetch_add(1, Ordering::Relaxed) + 1, total, &result);
            result
        })
        .buffered(CONCURRENCY)
        .collect()
        .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn one_look_up_per_repository_and_tag() {
        let digest = format!("sha256:{}", "a".repeat(64));
        let p = plan(
            &s(&[
                "mongo:7.0.1",
                "docker.io/library/mongo:7.0.1",
                &format!("docker.io/library/mongo:7.0.1@{digest}"),
                "ghcr.io/org/app:2",
                "mongo:7.0.2",
                "",
            ]),
            |_| false,
        );
        assert_eq!(
            p.images,
            s(&["mongo:7.0.1", "ghcr.io/org/app:2", "mongo:7.0.2"])
        );
        assert_eq!(p.hosts, s(&["docker.io", "ghcr.io"]));
        assert_eq!(p.needs_consent, p.hosts);
        assert_eq!(p.skipped, 0);
        let p = plan(&s(&["mongo:7", "ghcr.io/a:1"]), |h| h == "docker.io");
        assert_eq!(p.needs_consent, s(&["ghcr.io"]));
    }

    #[test]
    fn a_digest_alone_is_its_own_look_up() {
        let a = format!("app@sha256:{}", "a".repeat(64));
        let b = format!("app@sha256:{}", "b".repeat(64));
        assert_eq!(plan(&s(&[&a, &b]), |_| true).images.len(), 2);
    }

    #[test]
    fn caps_the_distinct_images() {
        let many: Vec<String> = (0..MAX_IMAGES + 7).map(|i| format!("app:1.{i}")).collect();
        let p = plan(&many, |_| true);
        assert_eq!(p.images.len(), MAX_IMAGES);
        assert_eq!(p.skipped, 7);
        assert_eq!(p.images[0], "app:1.0");
    }

    #[test]
    fn a_bad_reference_names_no_host() {
        let p = plan(&s(&["Not An Image!", "ghcr.io/a:1"]), |_| true);
        assert_eq!(p.images.len(), 2);
        assert_eq!(p.hosts, s(&["ghcr.io"]));
    }

    #[tokio::test]
    async fn hosts_not_allowed_are_not_asked() {
        // Neither host is allowed and the reference that does not parse
        // fails on its own: nothing here opens a connection.
        let cache = TagCache::default();
        let seen = Mutex::new(Vec::new());
        let out = check(
            &cache,
            &s(&["mongo:7.0.1", "ghcr.io/org/app:2", "Not An Image!"]),
            false,
            |_| false,
            |done, total, r| seen.lock().unwrap().push((done, total, r.image.clone())),
        )
        .await;
        // Every image is counted as it is answered, failed ones too.
        let mut seen = seen.into_inner().unwrap();
        seen.sort();
        assert_eq!(
            seen.iter().map(|(d, t, _)| (*d, *t)).collect::<Vec<_>>(),
            [(1, 3), (2, 3), (3, 3)]
        );
        assert_eq!(out.len(), 3);
        assert_eq!(out[0].error, "Not asked: Docker Hub was not allowed.");
        assert_eq!(out[1].error, "Not asked: ghcr.io was not allowed.");
        assert!(!out[2].error.is_empty());
        assert!(out.iter().all(|r| r.report == TagReport::default()));
    }
}
