# Actions

Actions run from the row menu (**⋮**, a right-click or `Shift+F10`), the
detail panel's header, the command palette (`>`), or on several selected rows
from the selection bar. The row menu lists **Logs**, **Shell** and **Edit
YAML** first, and shows each action's key.

| Action | On | What it does |
| --- | --- | --- |
| Scale | Deployments, StatefulSets, ReplicaSets | Set the replica count |
| Restart | Deployments, StatefulSets, DaemonSets | Rollout restart (`Shift+R` on the row). It always asks first, from the menu, the panel or the key |
| Cordon / Uncordon | Nodes | Mark the node unschedulable / schedulable |
| Drain | Nodes | Cordon, then evict its pods, with progress, respecting PodDisruptionBudgets |
| Evict | Pods | Evict through the Eviction API, as a drain does |
| Trigger | CronJobs | Create a Job now |
| Suspend / Resume | CronJobs | Stop or restart the schedule |
| Delete | Anything | Delete; **Force delete** on pods uses grace period 0 |

- **Destructive actions ask** for confirmation. The title names the object
  ("Delete pod web-1?", or "Delete 3 pods?" with the objects listed). Under
  it are the cluster, as a chip in its colour, and the namespace.
- **The delete dialog says whether the object comes back.** It reads the
  object's owner:
  - "Its ReplicaSet web-5d8f creates a replacement." for a pod of a
    ReplicaSet, StatefulSet, DaemonSet, ReplicationController or
    Deployment;
  - "Its owner, Job migrate, may create a replacement." for another owner;
  - "Nothing owns this pod, so it is deleted permanently." when nothing owns
    it.

  With several objects it says how many have an owner. While it is still
  reading the owners, if it can't read them, or with more than 8 objects, it
  says nothing about it.
- **Delete** is filled red, and **Cancel** has the focus: `Enter` alone
  deletes nothing. Press `→` then `Enter` to delete, or `Escape` to cancel
  ([Confirm dialogs](keyboard.md#confirm-dialogs)).
- **Evict**: if a PodDisruptionBudget would be violated, the eviction is
  refused and the dialog says why. It needs `create pods/eviction`.
- **Not allowed?** Actions you aren't allowed to run (per RBAC) are greyed
  out in the row menu, the detail panel and its **More** menu, the selection
  bar and the command palette, and the keyboard `Delete` refuses them. The tooltip names the
  missing permission, for example *Not allowed: you can't delete pods in
  namespace demo*.
- On a [protected cluster](modes.md) every action asks you to type the
  context's name; on a read-only one actions are refused.

The CLI has the same actions: [CLI actions](../cli/actions.md).
