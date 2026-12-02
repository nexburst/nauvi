// Available tags (`commands/registry_tags.rs`, #539, #648).
// `cluster.registryTags` gives the answer by image: a report, or a string
// the command fails with. An image without one gets `nginx:1.27`'s report
// with its own name, so any container shows something. Like the backend, a
// registry is asked only with the setting on or after "Allow" (kept for
// the page's life), and a check asks each distinct image once, at most 50,
// one at a time (`cluster.registryTagsStepMs` each), with a
// `registry-tags-progress` event as each is answered (#686).

import { events } from "../../lib/bindings";
import type { ContainerImage, TagCheckPlan, TagCheckResult, TagReport, WorkloadName } from "../../lib/bindings";
import { imageRegistry } from "../../lib/registryTags";
import { imageKey } from "../../lib/tagBadges";
import type { AreaHandlers, FakeState } from "./state";

const none = { tags: [], more: 0 };

/** The default answer: `nginx:1.27` on Docker Hub, with dates. */
export function nginxReport(image = "nginx:1.27"): TagReport {
  return {
    image,
    registry: "docker.io",
    repository: "library/nginx",
    tag: "1.27",
    version: "1.27",
    variant: "",
    patch: none,
    minor: { tags: [{ tag: "1.29", updated: "2026-10-14T09:00:00Z" }, { tag: "1.28", updated: "2026-04-02T09:00:00Z" }], more: 0 },
    major: none,
    other: { tags: [{ tag: "latest", updated: "" }, { tag: "alpine", updated: "" }], more: 0 },
    tag_count: 812,
    truncated: false,
    state: "unknown",
    registry_digest: "",
    running_digest: "",
    fetched_at: 0,
  };
}

/** Like the backend's `MAX_IMAGES`. */
const MAX_IMAGES = 50;

const shown = (host: string) => (host === "docker.io" ? "Docker Hub" : host);

export function registryTagsHandlers(s: FakeState) {
  /** Hosts allowed with "Allow", until the page reloads (the app quits). */
  const session = new Set<string>();
  const allowed = (host: string) => s.cluster.settings.registry_tags || session.has(host);

  const answer = (image: string): TagReport | string =>
    s.cluster.registryTags?.[image] ?? s.cluster.registryTags?.[imageKey(image)] ?? nginxReport(image);

  /** Like the backend: an automatic check (#685) only while both
   *  settings are on in the backend's current settings. */
  const refused = (auto: boolean) => auto && !(s.cluster.settings.registry_tags && s.cluster.settings.tag_check_on_open);

  function plan(images: string[]): TagCheckPlan {
    const seen = new Set<string>();
    const out: TagCheckPlan = { images: [], skipped: 0, hosts: [], needs_consent: [] };
    for (const image of images.map((i) => i.trim()).filter(Boolean)) {
      const key = imageKey(image);
      if (seen.has(key)) continue;
      seen.add(key);
      if (out.images.length >= MAX_IMAGES) out.skipped += 1;
      else out.images.push(image);
    }
    out.hosts = [...new Set(out.images.map(imageRegistry))].sort();
    out.needs_consent = out.hosts.filter((h) => !allowed(h));
    return out;
  }

  return {
    cmdRegistryTags: async (image: string, _imageId: string, _refresh: boolean) => {
      const host = imageRegistry(image);
      if (!allowed(host)) throw `Allow nauvi to ask ${shown(host)} for its tags first.`;
      await new Promise((r) => setTimeout(r, 100));
      const a = answer(image);
      if (typeof a === "string") throw a;
      return a;
    },
    cmdRegistryTagsPlan: (images: string[], auto: boolean): TagCheckPlan =>
      refused(auto) ? { images: [], skipped: 0, hosts: [], needs_consent: [] } : plan(images),
    cmdRegistryTagsAllow: (hosts: string[]) => {
      for (const h of hosts) session.add(h.trim().toLowerCase());
    },
    cmdRegistryTagsCheck: async (
      images: string[],
      _refresh: boolean,
      checkId: string,
      auto: boolean,
    ): Promise<TagCheckResult[]> => {
      if (refused(auto)) return [];
      const asked = plan(images).images;
      const out: TagCheckResult[] = [];
      for (const image of asked) {
        await new Promise((r) => setTimeout(r, s.cluster.registryTagsStepMs ?? 20));
        const host = imageRegistry(image);
        const a = allowed(host) ? answer(image) : `Not asked: ${shown(host)} was not allowed.`;
        const result = typeof a === "string" ? { image, error: a, report: nginxReport("") } : { image, error: "", report: { ...a, image } };
        out.push(result);
        await events.registryTagsProgress.emit({ checkId, done: out.length, total: asked.length, result });
      }
      return out;
    },
    cmdPodTemplateOwner: (_namespace: string, pod: string): WorkloadName => {
      // A string: the backend's refusal (a Job, a static pod).
      const w = s.cluster.podTemplateOwners?.[pod] ?? { group: "apps", kind: "Deployment", name: "web" };
      if (typeof w === "string") throw w;
      return w;
    },
    cmdWorkloadImages: (_resource: unknown, _namespace: string, name: string): ContainerImage[] =>
      s.cluster.workloadImages?.[name] ?? [{ container: name, image: "nginx:1.27", kind: "regular" }],
  } satisfies AreaHandlers;
}
