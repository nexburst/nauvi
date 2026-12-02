# Clusters, windows and the catalog

nauvi reads the contexts of your kubeconfig files (`KUBECONFIG`, or
`~/.kube/config`) and any you add. It does not change these files, except
when you choose **Remove from kubeconfig…** on a cluster
([below](#remove-from-kubeconfig)).

## The cluster tree

The sidebar holds a tree of every kubeconfig context, grouped by file.
Nothing connects until you use it: expand a cluster to connect it in the
background and see its resource types, and click its name to show it.

- Several clusters stay connected in one window. Tables and the Overview
  watch only the one shown.
- Logs, terminals and port forwards keep running when you show another
  cluster. Dock tabs, port forwards, notifications and the status bar name
  the cluster each one runs on, in the cluster's colour.
- The colour also runs along the top edge of the window and shows in every
  confirm dialog. A read-only or protected cluster without a colour gets an
  amber or red edge.
- The other clusters this window is connected to are chips beside the
  context selector: click one to show it, **✕** to disconnect it. **✕** on a
  cluster's row in the tree does the same and stops what runs there.
- Long cloud context names (EKS ARNs, GKE, AKS) show the cluster name; hover
  for the full name.

## The cluster menu

Right-click a cluster in the tree (or focus it and press `Shift+F10` or the
menu key) for its menu:

- **Connect** or **Disconnect**, depending on its state. Neither is offered
  for the cluster this window shows.
- **Open in new window**.
- **Rename…**: the name nauvi shows for the cluster, in the tree, the
  context selector and the catalog. Only nauvi uses it; the kubeconfig is
  not changed. Leave it empty to go back to the context's name.
- **Appearance**: the cluster's colour, chosen from named colours. The
  current one is checked.
- **Add to hotbar** or **Remove from hotbar** ([The hotbar](#the-hotbar)).
- **Cluster settings…** ([A cluster's Settings](#a-clusters-settings)).
- **Copy context name**: the context's name as your kubeconfig spells it.
- **Hide in nauvi…** ([Hiding clusters](#hiding-clusters)), or **Unhide** for
  a hidden cluster.
- **Remove from kubeconfig…** ([below](#remove-from-kubeconfig)).

**Hide in nauvi…** and **Remove from kubeconfig…** are greyed out for the
cluster this window shows, and the menu says why.

### Remove from kubeconfig

**Remove from kubeconfig…** deletes the context from the kubeconfig file it
comes from. This is the one thing in nauvi that changes your kubeconfig, and
there is no undo.

Before anything changes, a dialog names the file and lists what goes:

- the context;
- its cluster and user entries, but only if no other context uses them
  (contexts in your other kubeconfig files count too);
- the file's `current-context`, which is cleared if it named this context.

The dialog also warns you when:

- the file is a symbolic link: the file it points to is changed, and the
  link stays;
- another kubeconfig file defines a context with the same name: kubectl and
  nauvi then use that one;
- another file's `current-context` names this context: that file is not
  changed, so kubectl has no valid current context until you pick one;
- nauvi cannot keep the file's layout: it then writes the file again from
  its contents, and comments are lost.

Otherwise the rest of the file stays as it was, comments and permissions
included. nauvi refuses to remove the context:

- while the cluster is shown or connected in any nauvi window (the dialog
  says when it will disconnect a background connection first);
- while kubectl is editing the file (its `.lock` file exists);
- when the file changed since the dialog opened: look at the dialog again.

The cluster's nauvi settings (name, colour, pins) are kept, and come back if
you add the context again.

## The group menu

Each kubeconfig file is a group in the tree. Right-click its header (or
focus it and press `Shift+F10` or the menu key) for its menu:

- **Rename…**: a name that is easier to recognise than the file name. Only
  nauvi uses it; the file is not changed. The tooltip still shows the full
  path, and the catalog shows the name too. Leave it empty to go back to the
  file name.
- **Collapse all**: collapse every expanded cluster of the group.
- **Hide all contexts in this group…**: hide all of the group's clusters,
  the same as **Hide in nauvi…** on each one, after a confirmation that
  lists them. The cluster this window shows is left out.
- **Remove this kubeconfig file from nauvi…** (**Remove this folder from
  nauvi…** for a folder), for files and folders you added in the catalog:
  nauvi stops reading it. The file is not changed or deleted, and you can
  add it again in the catalog. It is greyed out while this window shows one
  of its clusters.

## The hotbar

The hotbar is a narrow bar at the left edge of the window with the clusters
you pinned to it, so you can switch with one click.

- Right-click a cluster in the tree and choose **Add to hotbar**.
- Click an item, or press `Ctrl+Alt+1`…`9` (`⌥⌘1`…`9` on macOS), to show
  that cluster.
- Each item shows a short label, the cluster's colour and a dot for its
  connection state, as in the tree. The cluster shown is marked.
- Drag an item to move it, or focus it and press `Alt+↑` / `Alt+↓`.
- Right-click an item (or `Shift+F10`) for **Switch to this cluster**,
  **Edit label…**, **Move up**, **Move down** and **Remove from hotbar**.
  The label is made from the cluster's name (its initials) and has at most
  4 characters. When two made labels are the same, the second gets a number
  (`KNT`, `KNT2`). A label you typed is shown as you typed it.
- The bar is hidden while it is empty. Clusters that are hidden or no
  longer in your kubeconfig are not shown on it.

## When a cluster can't connect

When a cluster cannot connect (for example a private API server while your
VPN is still starting), its row in the tree says why after the first failed
attempt: the address, the cause and how long nauvi waited, such as
`Cannot reach 10.0.0.1:443: timed out after 30 s.` Then it says
`Retrying (attempt 2)…` and offers **Retry now**. The banner of the cluster
shown says the same.

- nauvi keeps trying: after 5, 10, 20 and 40 seconds, then every minute.
- A cluster in the background stays "connecting" while nauvi retries. It
  shows as failed only when nauvi stops retrying, after about five minutes
  ("Stopped retrying."), or at once for problems a retry won't fix, such as
  a failed login or a certificate problem.
- When an attempt works, the note goes away. If you clicked the cluster
  while it retried, it is shown as soon as it connects.
- Each failed attempt is written to the app log (**Help → Open log
  folder**), with the context, the server and the attempt number.

See also [A cluster shows "Can't reach"](../../troubleshooting.md#a-cluster-shows-cant-reach).

## The status bar

The status bar shows the cluster, its Kubernetes version and the time. On a
live view it says `Live · last change <time>`: the rows are current, and the
time is when they last changed. `Stale since <time>` means the connection is
lost and the rows are as of that time.

## Background clusters

A cluster you are not looking at is disconnected after 10 minutes untouched
(**Settings → Background clusters**; Never turns this off). A port forward,
terminal, local shell, log stream or drain keeps it connected. So does a
[login command](login-commands.md) that may ask you something, unless the
kubeconfig sets `interactiveMode: Never` or the plugin is known not to ask
(aws eks get-token without a profile, aws-iam-authenticator,
gke-gcloud-auth-plugin, kubelogin with `--login`
spn/msi/workloadidentity/azurecli). Using the cluster again reconnects it,
without asking about its login command again.

## Hiding clusters

**Hide** a cluster with the eye button in the tree, **Hide in nauvi…** in
its right-click menu, or the catalog's **⋯** menu. **Hide all contexts in
this group…** on a group header hides a whole file's clusters. A cluster is
only hidden in nauvi: your kubeconfig is not changed. The
catalog's **Show hidden** lists hidden clusters with an **Unhide** button.

## The cluster catalog

The grid button next to the context selector, or "Go to Cluster catalog" in
the palette, opens the catalog: every context with its API server, user,
source file, last use and status (connected, login failed, certificate
problem, unreachable, not allowed).

- Statuses are checked when the catalog opens, except for contexts that run a
  login command or send local files (below), which are checked only when you
  click **Check**.
- **Add** more kubeconfig files or a folder of them (watched for changes), or
  **paste** a kubeconfig (saved as `kubeconfigs/<name>.yaml`, mode 0600, in
  the app's config directory). Each added file connects on its own; a context
  whose name is already taken shows up as `name (file name)`. Removing an
  added file or folder leaves it as it is.
- A file you renamed in the tree's [group menu](#the-group-menu) shows that
  name in the **Source** column and in the list of kubeconfig sources.
- **Pin** clusters to put them first in the context selector and the palette.
- Contexts of an added kubeconfig that send a token file or client
  certificate/key from outside that kubeconfig's folder are listed under
  "Sends local files" and checked only when you click **Check**.

## A cluster's Settings

Each cluster's Settings page has:

- its display name and colour;
- default and accessible namespaces;
- the Prometheus Service ([Metrics](metrics.md));
- the local terminal's working directory;
- a proxy (**Network**, see [Use a proxy](../../how-to/proxy.md));
- a read-only or protected mode (**Changes**, see [modes](modes.md));
- **Hide metrics** (**Metrics**);
- **Image security**: As in Settings, On or Off
  ([Image security](../../how-to/image-security.md)).

## Windows

Open a context in its own window with the button next to the context
selector, or "Open context in new window…" in the palette. Each window has
its own clusters, watches, logs, terminals and port forwards, and closing one
leaves the others alone.

- The windows open when you quit are reopened on the next start, where they
  were and at their size. "New window" opens offset from the current window.
- On macOS, closing the last window keeps nauvi in the Dock (that window's
  port forwards, shells and logs stop with it); click the Dock icon to open a
  window again.
- nauvi runs once per user: launching it again (from the menu, a shortcut or
  the command line) brings the running app's window to the front instead of
  starting a second copy. On Linux this uses the D-Bus session bus; without
  one, each launch starts its own copy.
