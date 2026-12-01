// Remove from kubeconfig (`commands/kubeconfig_edit.rs`, #681). The fake
// keeps the contexts in `cluster.contexts`: removing one takes it out and
// tells the windows, as the backend does once the file is written.

import { events } from "../../lib/bindings";
import type { ContextRemoval } from "../../lib/bindings";
import { fullContext } from "../fixtures/catalog";
import type { AreaHandlers, FakeState } from "./state";

export function kubeconfigEditHandlers(s: FakeState) {
  const { cluster } = s;
  /** Like the backend: what goes, or why it may not. */
  const plan = (name: string): ContextRemoval => {
    const found = cluster.contexts.find((c) => c.name === name);
    if (!found) throw `${name} is no longer in any kubeconfig file.`;
    if (found.current)
      throw `${name} is shown in this window: switch to another cluster before removing it.`;
    if (s.connected.has(name))
      throw `${name} is connected in this window: disconnect it before removing it.`;
    const c = fullContext(found);
    const others = cluster.contexts
      .filter((o) => o.name !== name && (o.file ?? c.file) === c.file)
      .map(fullContext);
    return {
      file: c.file,
      written: c.file,
      context: c.context,
      cluster: others.some((o) => o.cluster === c.cluster) ? "" : c.cluster,
      user: others.some((o) => o.user === c.user) ? "" : c.user,
      current: false,
      keeps_formatting: true,
      fingerprint: `sha-${cluster.contexts.length}`,
    };
  };
  return {
    cmdPlanContextRemoval: (name) => plan(name),
    cmdRemoveContextFromKubeconfig: (name, fingerprint) => {
      const done = plan(name);
      if (done.fingerprint !== fingerprint)
        throw `${done.file} changed since you were asked about it.`;
      cluster.contexts = cluster.contexts.filter((c) => c.name !== name);
      void events.kubeconfigsChanged.emit({ generation: Date.now() });
      return done;
    },
  } satisfies AreaHandlers;
}
