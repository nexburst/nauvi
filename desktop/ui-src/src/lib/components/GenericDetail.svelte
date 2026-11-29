<script lang="ts">
  import { untrack } from "svelte";
  import { chart } from "../stores/chart.svelte";
  import { onDestroy, onMount } from "svelte";
  import DetailHeader from "./DetailHeader.svelte";
  import ConditionsTable from "./ConditionsTable.svelte";
  import DetailNotices from "./DetailNotices.svelte";
  import EventsTable from "./EventsTable.svelte";
  import KeyValueData from "./KeyValueData.svelte";
  import KindSummary from "./KindSummary.svelte";
  import MetaSection from "./MetaSection.svelte";
  import RelatedGroups from "./RelatedGroups.svelte";
  import YamlEditor from "./YamlEditor.svelte";
  import ServicePorts from "./ServicePorts.svelte";
  import UsageCharts from "./UsageCharts.svelte";
  import WorkloadImages from "./WorkloadImages.svelte";
  import WorkloadSecurity from "./WorkloadSecurity.svelte";
  import { findingsIndex, useFindings } from "../stores/imageFindings.svelte";
  import { imageSecuritySettings } from "../stores/imageSecurity.svelte";
  import { FINDING_KINDS, workloadImages } from "../imageFindings";
  import { settings } from "../stores/settings.svelte";
  import { isCronJob, isWorkloadResource } from "../dock";
  import { crdInstancesKind, isCrdDefinitions } from "../crd";
  import { kinds, setView } from "../stores/app.svelte";
  import { detail } from "../stores/detail.svelte";
  import { registerTabs } from "../stores/keyboard.svelte";
  import type { Target } from "../stores/detail.svelte";
  import { LiveDetail } from "../stores/live-detail.svelte";
  import { LiveRelated } from "../stores/related.svelte";

  /** Detail panel for any kind without a dedicated one (pods have their own). */
  let { target }: { target: Target } = $props();

  // The panel is remounted for every object, so `target` is fixed here.
  // svelte-ignore state_referenced_locally
  const live = new LiveDetail(target);
  const info = $derived(live.info);
  // svelte-ignore state_referenced_locally
  const related = new LiveRelated(target);
  /** Kinds without related objects (a CRD, a Lease) show none of it. */
  const hasRelated = $derived.by(() => {
    const d = related.data;
    return !!d && (d.summary.length > 0 || d.facts.length > 0 || d.groups.length > 0);
  });
  // Reload the related objects when the live detail reports a change.
  $effect(() => {
    if (live.info) related.seen(live.info);
  });

  /** Workloads get usage charts of all their pods (and Logs in the header). */
  const isWorkload = $derived(isWorkloadResource(target.resource));
  /** Secrets and ConfigMaps get the key/value data editor (#224). */
  const hasData = $derived(
    target.resource.group === "" && (target.resource.kind === "Secret" || target.resource.kind === "ConfigMap"),
  );
  /** A CRD gets a button to the table of its instances. */
  const instances = $derived(isCrdDefinitions(target.resource) ? crdInstancesKind(kinds.all, target.name) : undefined);
  /** Workloads and CronJobs have a pod template: its images (#539, #557). */
  const hasTemplate = $derived(isWorkload || isCronJob(target.resource));
  /** The images of a workload in the image security listing (#535): a
   *  Security tab while there are any (never while the feature is off). */
  // svelte-ignore state_referenced_locally
  const findsImages =
    (isWorkloadResource(target.resource) || isCronJob(target.resource)) && FINDING_KINDS.includes(target.resource.kind);
  if (findsImages) useFindings();
  const securityImages = $derived.by(() => {
    const index = findsImages ? findingsIndex() : null;
    return index ? workloadImages(index, target.resource.kind, target.namespace, target.name, imageSecuritySettings()) : [];
  });
  const tabs = $derived([
    { id: "overview", label: "Overview" },
    { id: "yaml", label: "YAML" },
    ...(securityImages.length > 0 ? [{ id: "security", label: "Security" }] : []),
  ]);
  // Opened with E from the table: straight to the YAML editor.
  let tab = $state(detail.yaml ? "yaml" : "overview");
  detail.yaml = false;
  // The Security tab went away (image security turned off): back to Overview.
  $effect(() => {
    if (!tabs.some((t) => t.id === tab)) untrack(() => (tab = "overview"));
  });
  // YAML wants the room: it takes the sheet (W gives the table back).
  $effect(() => {
    if (tab === "yaml" && !chart.pinned) untrack(() => (chart.wide = true));
  });

  onMount(() => {
    void live.start();
    void related.refresh();
  });
  onDestroy(() => {
    live.stop();
    related.stop();
  });
  // Ctrl/Cmd+1…9 picks a tab.
  onMount(() => registerTabs({ count: () => tabs.length, select: (i) => (tab = tabs[i].id) }));
</script>

<aside data-testid="detail-panel">
  <DetailHeader {target} disabled={live.deleted} {tabs} bind:tab>
    {#snippet extra()}
      {#if instances}
        {@const to = instances}
        <button
          type="button"
          class="btn instances"
          title={`Opens the table of ${to.label}`}
          onclick={() => setView(to.id)}>View instances</button
        >
      {/if}
    {/snippet}
  </DetailHeader>
  <DetailNotices {live} kind={target.resource.kind} />

  {#if tab === "overview"}
    <div class="body">
      {#if live.deleted && !info}
        <!-- DetailNotices says it was deleted. -->
      {:else if live.loadError && !info}
        <p class="error-text">Could not load details: {live.loadError}</p>
      {:else if !info}
        <p class="muted">Loading…</p>
      {:else}
        {#if hasRelated}<KindSummary {related} />{/if}
        <MetaSection {info} />
        {#if target.resource.group === "" && target.resource.kind === "Node"}
          <UsageCharts what="nodes" namespace={null} name={target.name} />
        {:else if isWorkload}
          <!-- All its pods, summed (#79). -->
          <UsageCharts workload={target.resource.kind} namespace={target.namespace} name={target.name} />
        {/if}
        {#if hasTemplate && settings.current.registry_tags}
          <!-- Available tags of the template's images (#539). -->
          <WorkloadImages {target} {info} />
        {/if}
        {#if target.resource.group === "" && target.resource.kind === "Service"}
          <ServicePorts namespace={target.namespace} name={target.name} disabled={live.deleted} />
        {/if}

        {#if hasData}
          <KeyValueData {target} disabled={live.deleted} />
        {/if}

        <RelatedGroups {related} />
        <ConditionsTable conditions={info.conditions} />
        <EventsTable events={info.events} />
      {/if}
    </div>
  {:else if tab === "yaml"}
    <YamlEditor {target} />
  {:else if tab === "security"}
    <WorkloadSecurity images={securityImages} />
  {/if}
</aside>

<style>
  aside {
    width: min(var(--detail-width, 420px), 75vw);
    flex-shrink: 0;
    background: var(--bg-raised);
    border-left: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    min-height: 0;
    overflow-y: auto;
  }
  aside > :global(*) {
    flex-shrink: 0;
  }
  .instances {
    margin: 4px 0 4px auto;
  }
  .body {
    padding: 12px 16px;
  }
</style>
