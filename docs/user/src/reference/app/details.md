# Detail panels

Click a row, or press `Enter` on it, to open its detail panel on the right.
Every object has one.

- The panel **leads with what is wrong**, in the words of the table
  ("CrashLoopBackOff · 12 restarts").
- Its header shows the kind, the object's name, a row of actions and the
  **Overview** and **YAML** tabs. Every kind has both tabs, pods included.
- **Edit YAML** (or `E` on a row) opens the YAML tab, ready to type.
- **✕** or `Esc` closes the panel.
- When a link opens an object (a pod in a Problem group on the Overview, a related
  object), its row in the table scrolls into view.
- Drag its left edge to change its width; nauvi remembers it.
- `W` gives the object the whole window and gives the table back. The YAML
  tab takes the whole window by itself.
- Hover the creation time for the exact time, in local time or UTC (per
  Settings).

## The action bar

The bar under the title is always one row, with up to four buttons with
their names, then **More ▾**:

| Kind | Buttons |
| --- | --- |
| Pod | Logs, Shell, Edit YAML, Ask AI |
| Deployment | Logs, Edit YAML, Scale…, Ask AI |
| Node | Shell, Edit YAML, Cordon, Ask AI |

Without an AI CLI, or on a read-only context, Ask AI's place goes to the
kind's first change when there is one.

**More** holds the other actions, in the same groups as the row menu:
Attach, Debug, Port forward, Rollout restart, Uncordon, then the AI group
(**Add to Ask AI**, **Copy link**, which copies a
[`nauvi://` link](links.md) to the object), and the destructive ones last
(Evict, Delete, Force delete…, Drain…). Destructive actions are never on
the bar. In a narrow panel, buttons move into More so the bar stays one
row. See [Ask AI](ask-ai.md) for Ask AI and Add to Ask AI.

## Pods

### Why it's failing

For a pod that needs a look, the panel starts with **Why it's failing**:

- what is wrong, in words: an image that cannot be pulled and why ("host
  registry.invalid not found"), a container that keeps crashing or running
  out of memory, a missing Secret, or "No node has enough CPU" for a pod no
  node can take;
- the container and its state ("Container app · CrashLoopBackOff");
- the last run's exit code and when it ended, and its termination message;
- the newest warning event;
- **Logs** (the failing container's logs), **Previous logs** (the run before,
  once the container runs again) and **Events (n) ↓**, which jumps to the
  events. For such a pod, the events come right after the containers.

### Containers

<img class="shot-light" src="../../img/pod-env-light.png" alt="A pod's detail panel with its environment">
<img class="shot-dark" src="../../img/pod-env-dark.png" alt="A pod's detail panel with its environment">

Each container card starts with a summary: image, command, args, requests,
limits, the number of environment variables, and the mounts with what each
volume is.

- **Environment** lists each variable with its value and where it comes from:
  a literal, a ConfigMap or Secret key (`from Secret db/password`), a pod
  field, or a resource. Every key of an `envFrom` source is listed under one
  title, "all of ConfigMap app-config"; a row there shows `key <key>` only
  when a prefix renames it. Values line up in one column. Nothing is read
  until you open the list. **Environment (N)** counts the variables the
  container gets; with `envFrom` it says, for example, `2 + 1 source` until
  you open the list, which reads the source's keys.
- **Copy** shows on a row when you point at it or tab to it.
- **Secret values are hidden.** Env values from Secrets, and literal values
  that look like secrets, show as `••••` until you click **Reveal** on that
  row; **Hide** and closing the list drop them again. Without permission to
  read the Secret, the row says so.
- Values in command lines that look like secrets (`--token=`, `--password`,
  `…PASSWORD=`, passwords in URLs) are shown as `••••`.
- With **Show available tags** on (Settings → Clusters), **Available tags**
  under the image lists its newer tags, and says whether the tag was pushed
  again in the registry
  ([Find a newer tag](../../how-to/image-tags.md)).
- With [image security](../../how-to/image-security.md) on, a **Vulns** line
  gives the image's verdict ("2 critical and 5 high. All 7 have a fix."),
  with **Details** for its fixes.
- The panel has the pod's live logs (pick the container, or the previous
  instance of a crashed one) and an interactive terminal.
- CPU and memory charts against requests and limits
  ([Metrics](metrics.md)). One line under **Usage** says where the numbers
  come from ("From metrics-server since 10:42 (no Prometheus found)").
  **Details** says why Prometheus was not used (the Services it looked for)
  and that the history keeps 30 minutes, starting when a view with metrics
  opens.

### Events

Events show the reason in words ("Failed scheduling", "Back-off
restarting"; hover it for the raw reason) and how often it happened ("821
times, last 41s ago"). A short summary in bold comes first ("No node fits: 1
node short of CPU, 2 nodes short of memory"), with the full message under
it. A message nauvi does not know how to sum up shows on its own. Long
messages wrap and are folded to a few lines; **Show all** shows the rest.

## The last-applied annotation

The panel collapses kubectl's `last-applied-configuration` annotation.
**Show** opens it with secret-looking values masked the same way. The YAML
tab shows it as stored.

## Workloads and nodes

- Deployments, StatefulSets, DaemonSets, ReplicaSets and Jobs chart the summed
  CPU and memory of their pods.
- With **Show available tags** on, their panels, and a CronJob's, have an
  **Images** section: the pod template's containers and images, each with an
  **Available tags** button
  ([Find a newer tag](../../how-to/image-tags.md)).
- With [image security](../../how-to/image-security.md) on, a **Security**
  tab shows the verdict for each image the workload (or CronJob) runs, with **Show
  fixes**. It is there only while the reports know the workload's images.
- Nodes chart their usage against allocatable. Shell and Cordon are on the
  bar; Uncordon and Drain… are under **More**.

## Secrets and ConfigMaps

The panel lists their keys and lets you edit them: see
[Secret and ConfigMap data](data.md).
