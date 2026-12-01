// "Use <tag>" (#648): open an object's YAML editor with one container's
// image changed. The edit waits here until the editor of that object
// loads, which applies it to its text: the user sees the diff and saves
// as for any edit. Nothing is applied here.
//
// The edit is for the one opening "Use <tag>" asked for (its panel's
// `detail.nonce`): it is dropped once the panel shows something else or
// closes, when that editor fails to load or goes before it loaded, or when
// the user keeps their unsaved edits at the discard prompt it brings up, so
// a later, unrelated opening of the same object's YAML never gets it.

import type { ResourceKind } from "../bindings";
import { setContainerImage } from "../imageEdit";
import { ownerKind } from "../owner";
import { api, visibleCluster } from "../cluster";
import { kinds, openObject } from "./app.svelte";
import { untrack } from "svelte";
import { detail, type Target } from "./detail.svelte";

interface Pending {
  group: string;
  kind: string;
  namespace: string;
  name: string;
  container: string;
  init: boolean;
  image: string;
  /** The `detail.nonce` of the panel opened for it. */
  nonce: number;
}

let pending: Pending | null = null;

/** Whether `p` is for the panel opening `nonce` of `target` (pure). */
export function pendingFor(
  p: Pick<Pending, "group" | "kind" | "namespace" | "name" | "nonce"> | null,
  target: Target | null,
  nonce: number,
): boolean {
  return (
    !!p &&
    !!target &&
    p.nonce === nonce &&
    p.group === target.resource.group &&
    p.kind === target.resource.kind &&
    p.namespace === target.namespace &&
    p.name === target.name
  );
}

// Navigating away (another object, the panel closed) drops it. Before its
// panel opens (`nonce` still lower: a discard prompt may be up) it waits.
$effect.root(() => {
  $effect(() => {
    const nonce = detail.nonce;
    const target = detail.target;
    untrack(() => {
      if (pending && nonce >= pending.nonce && !pendingFor(pending, target, nonce)) pending = null;
    });
  });
});

/** The editor of panel opening `nonce` failed to load, or went before it
 *  loaded: its waiting edit, if any, is dropped. */
export function dropImageEdit(nonce: number) {
  if (pending?.nonce === nonce) pending = null;
}

/** Whether an edit waits (for the tests). */
export function hasImageEdit(): boolean {
  return pending !== null;
}

/** Open `kind` `namespace/name`'s YAML with `container`'s image set to `image`. */
export function requestImageEdit(
  kind: ResourceKind,
  namespace: string,
  name: string,
  container: string,
  init: boolean,
  image: string,
) {
  // openObject bumps the nonce once, now or after a discard prompt.
  const edit: Pending = {
    group: kind.resource.group,
    kind: kind.resource.kind,
    namespace,
    name,
    container,
    init,
    image,
    nonce: detail.nonce + 1,
  };
  pending = edit;
  const yaml = detail.yaml;
  detail.yaml = true;
  // Keep editing at the discard prompt: nothing opens, so the edit is
  // dropped (#656), or the next opening of that object would get it, and
  // so is the request for the YAML tab.
  openObject(kind, namespace, name, () => {
    if (pending === edit) pending = null;
    detail.yaml = yaml;
  });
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
  let w;
  try {
    // The backend refuses plainly what has no template to change (a Job,
    // a static pod, a ReplicaSet without a Deployment): said as it is.
    w = await api(visibleCluster()).cmdPodTemplateOwner(namespace, pod);
  } catch (e) {
    return String(e);
  }
  const kind = ownerKind(kinds.all, { kind: w.kind, group: w.group, name: w.name });
  if (!kind) return `This cluster does not serve ${w.kind}, which sets this pod's images.`;
  requestImageEdit(kind, namespace, w.name, container, init, image);
  return "";
}

/**
 * The editor of `target`, in panel opening `nonce`, loaded `yaml`: the text with the waiting edit
 * applied and a note saying so, or `null` when no edit waits for it.
 */
export function takeImageEdit(
  target: Target,
  nonce: number,
  yaml: string,
): { text: string; note: string; ok: boolean } | null {
  const p = pending;
  if (!p || !pendingFor(p, target, nonce)) return null;
  pending = null;
  const text = setContainerImage(yaml, p.kind, p.container, p.image, p.init);
  if (text === null) return { text: yaml, note: `Could not find the image of container ${p.container} in this YAML.`, ok: false };
  return {
    text,
    note: `Changed the image of ${p.container} to ${p.image}. Review the change and save to apply it.`,
    ok: true,
  };
}
