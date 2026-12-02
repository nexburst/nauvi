# Settings

Open Settings with the gear in the header, or `Ctrl+,` (`Cmd+,` on macOS).
Each cluster also has its own Settings page
([Clusters](clusters.md#a-clusters-settings)).

## App settings

The sections are Appearance, Editor and logs, Startup and updates, Clusters,
Metrics, Helm, Agents (MCP), Image security, Keyboard and About nauvi; **All settings** shows them all
on one page.

- The first time, Settings opens on Appearance. After that it opens on the
  section you picked last, **All settings** included.
- With every section on the page (**All settings**, or a search), the list
  on the left marks the section you are looking at as you scroll.
- Each setting is one row: its name and a one-line description on the
  left, the control on the right. Longer help is under **Details**.

They hold:

- **Theme and zoom**: **Theme** (System, Dark or Light), the window **Zoom**
  (50–200%) and the **Terminal font size** (8–32 px), all remembered. A new
  font size applies to open terminals at once. The log viewer and terminals
  stay dark in both themes; the YAML editor follows the theme.
- **Log defaults**: tail, timestamps and wrapping for new log tabs.
- **YAML editor**: font size and tab size.
- **Table rows**: Normal or Compact. Compact fits more rows on the screen.
- **Time zone**: Local time or UTC.
- **Background clusters**: when an unused cluster disconnects
  ([Clusters](clusters.md#background-clusters)).
- **Start at login** (off by default).
- **Updates**: **Check for updates automatically** (on start, then about
  every 12 hours), and a button to check now
  ([Update](../../how-to/update.md)).
- **Container images**: **Always allow registry look-ups** (off by default)
  lets **Available tags** and **Check for updates** ask any registry without
  asking you first. **Check for updates when a list opens** (off by default,
  and only with Always allow on) checks a list's images as soon as you open
  it ([Find a newer tag](../../how-to/image-tags.md#check-when-a-list-opens)).
- **Local terminal**: "Offer a kubectl that matches the cluster"
  ([The dock](dock.md#matching-kubectl)).
- **AI**: the custom command for [Ask AI](ask-ai.md), **Let Ask AI open
  views** (off by default, [details](ask-ai.md#let-ask-ai-open-views)), and
  the `nauvi` skill files it wrote, with **Remove**.
- **Agents (MCP)**: the `nauvi mcp` entries for agents without skills, and
  the agent guide ([MCP](../../how-to/mcp.md)).
- **Prometheus**: install a small Prometheus ([Metrics](metrics.md)).
- **Helm** repositories ([Helm](helm.md)).
- **Image security**: show image vulnerabilities from the Trivy Operator
  (off by default), the least severity to count, only those with a fix,
  namespaces to leave out, and how long a reading is reused
  ([Image security](../../how-to/image-security.md)). Also:
  - **Source**: Trivy Operator reports in the cluster (the default), a
    scanner on this computer, or cluster reports, then this computer for
    the rest. With a scanner on this computer: **Scanner** (Trivy or
    Grype), its approval (**Approve**, **Forget approval**, **Check
    again**), **Database repository** and **Trivy server** for Trivy, and
    **Do not let the scanner update its database**
    ([Scan with your own Trivy or Grype](../../how-to/image-security.md#scan-with-your-own-trivy-or-grype));
  - **Ignore file**: a `.trivyignore` whose vulnerabilities are ignored in
    every image, and the list of your own ignores, with **Remove**
    ([Ignore a vulnerability](../../how-to/image-security.md#ignore-a-vulnerability));
  - **Download CISA's list of known exploited vulnerabilities**, off by
    default, with **Download now**
    ([Known exploited vulnerabilities](../../how-to/image-security.md#known-exploited-vulnerabilities)).
- **Keyboard**: **k9s keys** (off by default) adds the k9s keys that clash
  with nauvi's own, such as `Ctrl+K` to kill a pod
  ([Keyboard shortcuts](keyboard.md#k9s-keys)).
- **About**: the version and commit, and **Copy diagnostics**
  ([Diagnostics](diagnostics.md)).

Settings are saved in `settings.json` in the app's config directory
([where](../../explanations/storage.md)).

## What nauvi remembers

- The last context and, per context, the view and namespaces.
- Per kind, the table sort, which columns show and their order, and your
  own columns ([Columns](tables.md#columns)).
- The detail panel's width.
- Saved port forwards.
- The filter's recent and starred searches.
- Your pins, which sidebar sections are collapsed and which show **N more**,
  and whether the sidebar is open.
- The clusters on the [hotbar](clusters.md#the-hotbar), their order and
  labels, and the names you gave clusters and kubeconfig files.
- The windows open when you quit.
