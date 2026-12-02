# Find a newer tag for an image

This page shows which newer tags the registry has for an image you run, and
whether the tag you run was pushed again since your pod pulled it.

## In the app

1. Open a pod's detail panel. Each container card has an **Available tags**
   button under its image. The panel of a Deployment, StatefulSet,
   DaemonSet, ReplicaSet, Job or CronJob has the same button in its **Images**
   section, one per container of the pod template.
2. Click it. The first time, nauvi asks before it contacts the registry:
   "This asks Docker Hub for its tags, from your computer."
   - **Allow** asks this registry until nauvi quits.
   - **Always allow any registry** turns on **Settings → Clusters →
     Container images → Always allow registry look-ups**, so nauvi no longer
     asks first, for any registry.
   - **Cancel** asks nothing.
3. nauvi lists the newer tags, newest first:
   - **Newer patch**: safe to update;
   - **Newer minor**: new features;
   - **Newer major**: may break things;
   - **Not versions**: tags like `latest` or `stable`, listed apart.

The tag's variant and prefix are kept: `7.0.1-jammy` is offered
`7.0.2-jammy`, never `7.0.2-alpine`, and `v1.2.3` only `v…` tags. A floating
tag such as `1.36` is compared with `1.37`, not with `1.36.1`. Docker Hub
also gives the date each tag was pushed.

In the pod panel, nauvi also compares the tag in the registry with what the
container runs. It says "This tag was updated in the registry" when the tag
now points to another image, "still points to what the container runs", or
that the registry no longer has the tag. When the pod does not report a
registry digest (for example an image loaded straight into the node), it
says nothing about it.

**Use <tag>**, next to the newest tag of each group, opens the YAML of the
workload that sets the image with only the image changed: the Deployment of
a pod's ReplicaSet, the CronJob of its Job, a StatefulSet or DaemonSet, or
the pod itself. Nothing changes until you **Review & save**
([Edit a Deployment's YAML safely](edit-yaml.md)). nauvi says plainly when it
cannot: a Job's pods (run a new Job), a static pod (its manifest is a file
on the node) or a ReplicaSet without a Deployment (it does not replace the
pods it already runs).

## Check a whole list

**Check for updates** in the toolbar of **Pods**, **Deployments**,
**StatefulSets** and **DaemonSets** checks every image of the rows shown.

- It first names every registry it will ask, with the same **Allow**,
  **Always allow any registry** and **Cancel**.
- It asks once per distinct image, at most 50 images per check and 4 at a
  time.
- While it runs, the button counts the images answered (**Checking
  12/31…**) with a bar under it. Hover it to see which registries it is
  still waiting for. Each row's badge shows as soon as its image is
  answered.
- The **Image** column then shows a badge after each image that has a newer
  tag, `busybox:1.36 ↑1.38`, coloured by step: green for a patch, amber for
  a minor version, red for a major version. Its tooltip lists the newer
  tags.
- A `?` means that registry could not be asked; its tooltip says why.
- The button then reads **Check again**, which asks the registries again.
  Otherwise answers are reused for 10 minutes.
- The **Workloads overview** then says how many workloads have newer tags,
  for example "4 workloads have newer patch tags".

### Check when a list opens

To skip the click, turn on **Settings → Clusters → Container images →
Check for updates when a list opens**. It needs **Always allow registry
look-ups**, and turning that off turns this off too.

- Opening Pods, Deployments, StatefulSets or DaemonSets, or changing its
  namespaces, filter or status filter, checks the images of the rows shown,
  as the button does. The Image column shows the badges.
- Answers are kept for 10 minutes, so going back to a list does not ask the
  registries again. **Check again** asks past that.
- Each time, at most 50 images are checked, once the rows have loaded and
  you stopped typing in the filter.
- Nothing is checked at start-up, in the background, or for a list you are
  not looking at.

It is off by default because each check tells every registry which images
you run, from your computer.

## From the CLI

`nauvi tags` does the same without a cluster connection:

```sh
nauvi tags mongo:7.0.1
nauvi tags ghcr.io/stefanprodan/podinfo:6.5.0 --json
```

Give `--image-id` the `imageID` a pod reports
(`docker.io/library/mongo@sha256:…`) to learn whether the tag was pushed
again. See [`nauvi tags`](../reference/cli/inspect.md#nauvi-tags).

## Which registries work

- **Public images** on Docker Hub, GitHub (ghcr.io) and Quay work without a
  login.
- **Private images** use your own `docker login`: the `auths` of
  `~/.docker/config.json` (or `$DOCKER_CONFIG/config.json`) and its
  credential helpers (`docker-credential-<name>`, found only in the
  folders of your `PATH` written as full paths). nauvi never uses the
  cluster's image pull secrets.
- Registries that work: Docker Hub, GHCR, Quay, Harbor, GitLab (gitlab.com
  and self-hosted), Azure Container Registry, and others that sign you in on
  their own host or its parent domain.
- **Amazon ECR** works through its credential helper: `credHelpers` in
  `~/.docker/config.json` naming `ecr-login`, with
  `docker-credential-ecr-login` on your `PATH`. **Google Artifact Registry**
  should work the same way with `docker-credential-gcloud`
  (`gcloud auth configure-docker <region>-docker.pkg.dev`), but it is not
  tested yet.
- Registries that do not work yet:
  - those that sign in on an unrelated host (for example nvcr.io, which
    signs in at authn.nvidia.com);
  - a private project on a self-hosted GitLab whose registry has its own
    port (public projects work);
  - a registry you can reach only through a proxy.

## What it asks, and from where

- Only when you click, or when you open a list with **Check for updates when
  a list opens** on, and only registries you allowed. Nothing is asked at
  start-up or while you are idle. An answer is reused for 10 minutes;
  **Refresh** (or **Check again** on a list) asks again.
- From your computer, over HTTPS only. The cluster's proxy setting is not
  used, and neither are proxy environment variables.
- Registries on your private network (an internal Harbor, for example) work.
  Loopback, link-local and cloud metadata addresses are refused, even when a
  registry's name points to one.
