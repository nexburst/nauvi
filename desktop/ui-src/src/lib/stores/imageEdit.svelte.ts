// "Use <tag>" (#648): open an object's YAML editor with one container's
// image changed. The edit waits here until the editor of that object
// loads, which applies it to its text: the user sees the diff and saves
// as for any edit. Nothing is applied here.

import type { ResourceKind } from "../bindings";
import { setContainerImage } from "../imageEdit";
import { ownerKind } from "../owner";
import { api, visibleCluster } from "../cluster";
import { kinds, openObject } from "./app.svelte";
import { detail, type Target } from "./detail.svelte";

interface Pending {
  group: string;
  kind: string;
  namespace: string;
  name: string;
  container: string;
  init: boolean;
  image: string;
}

let pending: Pending | null = null;

/** Open `kind` `namespace/name`'s YAML with `container`'s image set to `image`. */
export function requestImageEdit(
  kind: ResourceKind,
  namespace: string,
  name: string,
  container: string,
  init: boolean,
  image: string,
) {
  pending = { group: kind.resource.group, kind: kind.resource.kind, namespace, name, container, init, image };
  detail.yaml = true;
  openObject(kind, namespace, name);
}

/**
 * "Use <tag>" in a pod's panel: the object whose pod template makes the
 * pod (its Deployment, StatefulSet, DaemonSet, CronJob, or the pod
 * itself). Returns why it cannot, or `""`.
 */
export async function usePodImage(
  namespace: string,
  pod: string,
  container: string,
  init: boolean,
  image: string,
): Promise<string> {
  try {
    const w = await api(visibleCluster()).cmdPodTemplateOwner(namespace, pod);
    const kind = ownerKind(kinds.all, { kind: w.kind, group: w.group, name: w.name });
    if (!kind) return `This cluster does not serve ${w.kind}, which sets this pod's images.`;
    if (w.kind === "Job")
      return `${w.kind} ${w.name} sets this pod's images, and its pod template cannot be changed this way.`;
    requestImageEdit(kind, namespace, w.name, container, init, image);
    return "";
  } catch (e) {
    return `Could not find what sets this pod's images: ${e}`;
  }
}

/**
 * The editor of `target` loaded `yaml`: the text with the waiting edit
 * applied and a note saying so, or `null` when no edit waits for it.
 */
export function takeImageEdit(target: Target, yaml: string): { text: string; note: string; ok: boolean } | null {
  const p = pending;
  if (
    !p ||
    p.group !== target.resource.group ||
    p.kind !== target.resource.kind ||
    p.namespace !== target.namespace ||
    p.name !== target.name
  )
    return null;
  pending = null;
  const text = setContainerImage(yaml, p.kind, p.container, p.image, p.init);
  if (text === null) return { text: yaml, note: `Could not find the image of container ${p.container} in this YAML.`, ok: false };
  return {
    text,
    note: `Changed the image of ${p.container} to ${p.image}. Review the change and save to apply it.`,
    ok: true,
  };
}
