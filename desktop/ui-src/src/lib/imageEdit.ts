// "Use <tag>" (#648): change one container's image in an object's YAML, as
// text, so the editor's diff shows only that line. Nothing is applied: the
// user reviews and saves as for any edit.

import { lineOfPath, type FieldPath } from "./yamlEdit";

/** Where a kind keeps its pod's spec. */
export function podSpecPath(kind: string): FieldPath {
  if (kind === "Pod") return ["spec"];
  if (kind === "CronJob") return ["spec", "jobTemplate", "spec", "template", "spec"];
  return ["spec", "template", "spec"];
}

/** The key and value of a `key: value` line (a list item's dash stripped). */
function field(line: string): { key: string; value: string } | null {
  const m = /^(?:-\s+)?("?)([A-Za-z]+)\1:\s*(.*)$/.exec(line.trim());
  return m ? { key: m[2], value: m[3] } : null;
}

const unquote = (v: string) => v.replace(/\s+#.*$/, "").replace(/^(['"])(.*)\1$/, "$2");

/** Max containers looked at (a pod has a handful). */
const MAX_CONTAINERS = 100;

/**
 * `yaml` with the image of container `container` (in `containers`, or
 * `initContainers` when `init`) of a `kind` set to `image`. `null` when
 * the container or its image line is not found.
 */
export function setContainerImage(
  yaml: string,
  kind: string,
  container: string,
  image: string,
  init = false,
): string | null {
  const lines = yaml.split("\n");
  const list = [...podSpecPath(kind), init ? "initContainers" : "containers"];
  for (let i = 0; i < MAX_CONTAINERS; i++) {
    const item = lineOfPath(yaml, [...list, i]);
    const nameAt = lineOfPath(yaml, [...list, i, "name"]);
    if (item === null || nameAt === null) return null;
    const name = field(lines[nameAt - 1]);
    // lineOfPath stops at the deepest part it finds: past the last item,
    // it names the list (or the item) itself.
    if (!name || name.key !== "name") return null;
    if (unquote(name.value) !== container) continue;
    const imageAt = lineOfPath(yaml, [...list, i, "image"]);
    if (imageAt === null) return null;
    const raw = lines[imageAt - 1];
    const f = field(raw);
    if (!f || f.key !== "image") return null;
    // Keep the indent, the dash and the key as written; replace the value,
    // quoted: a registry written as an IPv6 literal (`[fd00::1]:5000/app`)
    // would start a YAML flow sequence unquoted. JSON's double-quoted
    // string is a YAML one too.
    const colon = raw.indexOf(":", raw.indexOf("image"));
    lines[imageAt - 1] = `${raw.slice(0, colon + 1)} ${JSON.stringify(image)}`;
    return lines.join("\n");
  }
  return null;
}

/** `registry/repo:new` from `image` (`registry/repo:old[@digest]`): the
 *  tag replaced, a pinned digest dropped (it would win over the tag). */
export function withTag(image: string, tag: string): string {
  const noDigest = image.trim().split("@")[0];
  const slash = noDigest.lastIndexOf("/");
  const colon = noDigest.lastIndexOf(":");
  const name = colon > slash ? noDigest.slice(0, colon) : noDigest;
  return `${name}:${tag}`;
}
