<script lang="ts">
  import { chart } from "../stores/chart.svelte";
  import { onDestroy, onMount, untrack } from "svelte";
  import DetailHeader from "./DetailHeader.svelte";
  import ConditionsTable from "./ConditionsTable.svelte";
  import ContainerCard from "./ContainerCard.svelte";
  import DetailNotices from "./DetailNotices.svelte";
  import EventsTable from "./EventsTable.svelte";
  import MetaSection from "./MetaSection.svelte";
  import PodWhy from "./PodWhy.svelte";
  import PortForward from "./PortForward.svelte";
  import RelatedGroups from "./RelatedGroups.svelte";
  import UsageCharts from "./UsageCharts.svelte";
  import YamlEditor from "./YamlEditor.svelte";
  import { detail } from "../stores/detail.svelte";
  import { registerTabs } from "../stores/keyboard.svelte";
  import type { DockTabSpec } from "../dock";
  import type { Target } from "../stores/detail.svelte";
  import { LiveDetail } from "../stores/live-detail.svelte";
  import { LiveRelated } from "../stores/related.svelte";
  import { podWhy } from "../podWhy";

  /** The pod panel: the header every panel has (the actions, the Overview
   *  / YAML tabs, #615), then on Overview the generic sections plus the pod
   *  section (containers, QoS, IPs...) and port-forward.
   *  Every other kind uses `GenericDetail`. */
  let { target }: { target: Target } = $props();
  const pod = $derived({ namespace: target.namespace, name: target.name });

  // The panel is remounted for every object, so `target` is fixed here.
  // svelte-ignore state_referenced_locally
  const live = new LiveDetail(target);
  const info = $derived(live.info);
  const extras = $derived(info?.pod ?? null);
  /** The Services that select the pod and the ConfigMaps, Secrets and PVCs
   *  it uses. */
  // svelte-ignore state_referenced_locally
  const related = new LiveRelated(target);
  $effect(() => {
    if (live.info) related.seen(live.info);
  });
  let portForward: PortForward | undefined = $state();
  /** What is wrong, for a pod that needs a look (#496): the panel leads with it. */
  const why = $derived(info && extras && !live.deleted ? podWhy(extras, info.events, chart.verdict) : null);
  let eventsEl = $state<HTMLDivElement | null>(null);

  onMount(() => {
    void live.start();
    void related.refresh();
  });
  onDestroy(() => {
    live.stop();
    related.stop();
  });

  /** The terminal opens in the first regular container. */
  const shellContainer = $derived(extras?.containers.find((c) => c.kind === "regular")?.name ?? null);

  /** The header's Logs and Shell know the containers once the details load;
   *  before that, the dock tab looks them up itself. */
  function dockSpec(spec: DockTabSpec): DockTabSpec {
    if (!extras) return spec;
    if (spec.type === "podLogs") return { ...spec, containers: $state.snapshot(extras.log_containers) };
    if (spec.type === "terminal") return { ...spec, container: shellContainer };
    return spec;
  }

  const tabs = [
    { id: "overview", label: "Overview" },
    { id: "yaml", label: "YAML" },
  ];
  // Opened with E from the table: straight to the YAML editor.
  let tab = $state(detail.yaml ? "yaml" : "overview");
  detail.yaml = false;
  // YAML wants the room: it takes the sheet (W gives the table back).
  $effect(() => {
    if (tab === "yaml" && !chart.pinned) untrack(() => (chart.wide = true));
  });
  // Ctrl/Cmd+1…9 picks a tab.
  onMount(() => registerTabs({ count: () => tabs.length, select: (i) => (tab = tabs[i].id) }));
</script>

<aside data-testid="detail-panel">
  <DetailHeader {target} disabled={live.deleted} {tabs} bind:tab {dockSpec} />
  <DetailNotices {live} kind="Pod" />

  {#if tab === "yaml"}
    <YamlEditor {target} />
  {:else}
    <div class="body">
      {#if live.deleted && !info}
        <!-- DetailNotices says it was deleted. -->
      {:else if live.loadError && !info}
        <p class="error-text">Could not load pod details: {live.loadError}</p>
      {:else if !info || !extras}
        <p class="muted">Loading…</p>
      {:else}
        {#if why}
          <PodWhy
            {why}
            pod={{ resource: target.resource, namespace: target.namespace, name: target.name }}
            logContainers={extras.log_containers}
            events={info.events.length}
            onEvents={() => eventsEl?.scrollIntoView({ block: "start", behavior: "smooth" })}
            disabled={live.deleted}
          />
        {/if}
        <MetaSection {info}>
          <dt>Phase</dt>
          <dd class="phase-{extras.phase}" class:overruled={!!chart.verdict}>
            {extras.phase}{#if extras.reason}<span class="muted"> ({extras.reason})</span>{/if}
          </dd>
          {#if extras.message}
            <dt>Message</dt>
            <dd>{extras.message}</dd>
          {/if}
          <dt>Node</dt>
          <!-- Names and IPs stay on one line, cut with the whole in a title (#384). -->
          <dd class="token" data-testid="meta-node" title={extras.node || undefined}>{extras.node || "—"}</dd>
          <dt>Pod IPs</dt>
          <dd>{extras.pod_ips.join(", ") || "—"}</dd>
          {#if extras.host_ip}
            <dt>Host IP</dt>
            <dd class="token" title={extras.host_ip}>{extras.host_ip}</dd>
          {/if}
          <dt>QoS</dt>
          <dd>{extras.qos_class || "—"}</dd>
          {#if extras.priority_class}
            <dt>Priority</dt>
            <dd class="token" title={extras.priority_class}>{extras.priority_class}</dd>
          {/if}
          <dt>Service acct</dt>
          <dd class="token" title={extras.service_account || undefined}>{extras.service_account || "—"}</dd>
        </MetaSection>

        <UsageCharts what="pods" namespace={target.namespace} name={target.name} />

        <h3>Containers</h3>
        {#each extras.containers as c (c.kind + "/" + c.name)}
          <ContainerCard container={c} {pod} disabled={live.deleted} onForward={(p) => portForward?.forward(p)} />
        {:else}
          <p class="muted">No containers.</p>
        {/each}

        <!-- A pod that needs a look has its events right after its containers. -->
        {#if why}
          <div class="events" bind:this={eventsEl}><EventsTable events={info.events} /></div>
        {/if}
        <RelatedGroups {related} />
        <ConditionsTable conditions={info.conditions} />
        {#if !why}
          <div class="events" bind:this={eventsEl}><EventsTable events={info.events} /></div>
        {/if}
      {/if}
    </div>

    <PortForward bind:this={portForward} {pod} disabled={live.deleted} />
  {/if}
</aside>

<style>
  /* The phase is true but not the news: with a verdict above, it is not green. */
  .overruled {
    color: var(--amber);
  }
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
  /* Sections keep their natural height and the panel scrolls as a whole;
     without this the flex column squeezes them. */
  aside > :global(*) {
    flex-shrink: 0;
  }
  .events {
    scroll-margin-top: 130px;
  }
  .body {
    padding: 12px 16px;
  }
  .body h3 {
    margin: 14px 0 8px;
    font-size: 13px;
  }
</style>
