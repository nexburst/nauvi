/**
 * What `App.svelte` shows besides the resource tables: the views, side
 * panels, banners and dialogs of each area, and what starts with the app.
 *
 * Every list here is append-only, one entry per line with a trailing comma,
 * so branches that add different features do not touch the same lines of
 * `App.svelte`. Add a new entry at the end of its list (the order of the
 * banners, side panels and dialogs is their order on the page).
 */

import type { Component } from "svelte";
import { APPLICATIONS_VIEW } from "./applications";
import { CATALOG_VIEW } from "./catalog";
import { PORT_FORWARDS_VIEW } from "./forwards";
import { HELM_VIEW } from "./helm";
import { HELM_CHARTS_VIEW } from "./helmCharts";
import { isWatchless } from "./health";
import { WORKLOADS_VIEW } from "./workloads";
import { IMAGE_SECURITY_VIEW } from "./imageSecurity";
import ImageFindings from "./components/ImageFindings.svelte";
import ImageSecurityView from "./components/ImageSecurityView.svelte";
import ConfigFindings from "./components/ConfigFindings.svelte";
import { imageConfig, selectedConfig } from "./stores/imageConfig.svelte";
import { imageSecurity, selectedImage } from "./stores/imageSecurity.svelte";
import { isNoKubeconfig, WELCOME_VIEW } from "./welcome";
import { startTips, tips } from "./stores/welcome.svelte";
import TipsStrip from "./components/TipsStrip.svelte";
import Welcome from "./components/Welcome.svelte";
import { app } from "./stores/app.svelte";
import { listenDrain } from "./stores/actions.svelte";
import { listenLinks, takePendingLink } from "./stores/links.svelte";
import { apps } from "./stores/applications.svelte";
import { catalog, listenKubeconfigs } from "./stores/catalog.svelte";
import { listenClusterStates } from "./stores/clusterStates.svelte";
import { listenConnectProblems } from "./stores/connectProblems.svelte";
import { createUi } from "./stores/create.svelte";
import { checkLeftovers } from "./stores/debug.svelte";
import { helm } from "./stores/helm.svelte";
import { hideDialog } from "./stores/hidden.svelte";
import { charts } from "./stores/helmCharts.svelte";
import { keyboard, listenMouseButtons } from "./stores/keyboard.svelte";
import { live } from "./stores/live.svelte";
import { metricsInstall } from "./stores/metricsInstall.svelte";
import { protect } from "./stores/contextMode.svelte";
import { notifications } from "./stores/notifications.svelte";
import { trackHistory } from "./stores/navigation.svelte";
import { listenUpdates, startupCheck } from "./stores/updates.svelte";
import ActionDialog from "./components/ActionDialog.svelte";
import ActionNotice from "./components/ActionNotice.svelte";
import ApplicationDetail from "./components/ApplicationDetail.svelte";
import Applications from "./components/Applications.svelte";
import CatalogView from "./components/catalog/CatalogView.svelte";
import ClusterSettings from "./components/catalog/ClusterSettings.svelte";
import CommandPalette from "./components/CommandPalette.svelte";
import CreateDialog from "./components/CreateDialog.svelte";
import ErrorBanner from "./components/ErrorBanner.svelte";
import HelmChartDetail from "./components/helm/HelmChartDetail.svelte";
import HelmChartsView from "./components/helm/HelmChartsView.svelte";
import HelmConfirm from "./components/helm/HelmConfirm.svelte";
import HelmDeployDialog from "./components/helm/HelmDeployDialog.svelte";
import HelmDetail from "./components/helm/HelmDetail.svelte";
import HideClusterDialog from "./components/HideClusterDialog.svelte";
import RemoveContextDialog from "./components/clusterMenu/RemoveContextDialog.svelte";
import RenameClusterDialog from "./components/clusterMenu/RenameClusterDialog.svelte";
import { removeDialog, renameDialog } from "./stores/clusterMenu.svelte";
import HideGroupDialog from "./components/groupMenu/HideGroupDialog.svelte";
import RemoveSourceDialog from "./components/groupMenu/RemoveSourceDialog.svelte";
import RenameGroupDialog from "./components/groupMenu/RenameGroupDialog.svelte";
import { hideGroupDialog, removeSourceDialog, renameGroupDialog } from "./stores/groupMenu.svelte";
import HotbarLabelDialog from "./components/hotbar/HotbarLabelDialog.svelte";
import { labelDialog } from "./stores/hotbar.svelte";
import HealthCheck from "./components/HealthCheck.svelte";
import HelmView from "./components/helm/HelmView.svelte";
import MetricsInstallDialog from "./components/helm/MetricsInstallDialog.svelte";
import NodeShellLeftovers from "./components/NodeShellLeftovers.svelte";
import NotificationsPanel from "./components/NotificationsPanel.svelte";
import ProtectedConfirm from "./components/ProtectedConfirm.svelte";
import Overview from "./components/Overview.svelte";
import PortForwards from "./components/PortForwards.svelte";
import SettingsDialog from "./components/SettingsDialog.svelte";
import ShortcutHelp from "./components/ShortcutHelp.svelte";
import UnsavedDialog from "./components/UnsavedDialog.svelte";
import UpdateBanner from "./components/UpdateBanner.svelte";
import WorkloadsOverview from "./components/WorkloadsOverview.svelte";
import AskAiDialog from "./components/AskAiDialog.svelte";
import Tooltips from "./components/Tooltips.svelte";
import { askAi, loadAskAiSetup } from "./stores/askAi.svelte";

/** A view of its own (not a resource table), shown when `app.view` is `id`. */
export interface View {
  id: string;
  component: Component<any>;
  /** Whether the table toolbar (namespaces, filter) shows above it. */
  toolbar: boolean;
}

/** A component shown while `when()` holds, recreated when `key()` changes. */
export interface Slot {
  component: Component<any>;
  props: () => Record<string, unknown>;
  when: () => boolean;
  key: () => unknown;
}

interface Options<P> {
  when?: () => boolean;
  key?: () => unknown;
  props?: () => P;
}

/** A `Slot`, with its props type-checked against the component. */
function slot<P extends Record<string, any>>(component: Component<P>, opts: Options<P> = {}): Slot {
  return {
    component,
    props: (opts.props ?? (() => ({}))) as () => Record<string, unknown>,
    when: opts.when ?? (() => true),
    key: opts.key ?? (() => undefined),
  };
}

export const VIEWS: View[] = [
  { id: CATALOG_VIEW, component: CatalogView, toolbar: false },
  { id: "overview", component: Overview, toolbar: false },
  { id: HELM_VIEW, component: HelmView, toolbar: true },
  { id: HELM_CHARTS_VIEW, component: HelmChartsView, toolbar: true },
  { id: WORKLOADS_VIEW, component: WorkloadsOverview, toolbar: true },
  { id: PORT_FORWARDS_VIEW, component: PortForwards, toolbar: false },
  { id: APPLICATIONS_VIEW, component: Applications, toolbar: true },
  // The first run, and no kubeconfig at all (#485).
  { id: WELCOME_VIEW, component: Welcome, toolbar: false },
  // Image vulnerabilities from the Trivy Operator (#534).
  { id: IMAGE_SECURITY_VIEW, component: ImageSecurityView, toolbar: true },
];

/** Above the view. */
export const BANNERS: Slot[] = [
  // The welcome screen says itself that there is no kubeconfig (#485).
  slot(ErrorBanner, { when: () => !(app.view === WELCOME_VIEW && isNoKubeconfig(app.error)) }),
  slot(ActionNotice),
  slot(UpdateBanner),
  slot(NodeShellLeftovers),
  // The views that watch nothing ask whether the cluster answers (#469).
  slot(HealthCheck, { when: () => app.ready && app.contexts.length > 0 && isWatchless(app.view) }),
  // The first few sessions' tips (#485).
  slot(TipsStrip, { when: () => tips.show && app.view !== WELCOME_VIEW }),
];

/** Right of the view, after the resource detail panel. */
export const SIDE_PANELS: Slot[] = [
  slot(HelmDetail, {
    when: () => app.view === HELM_VIEW && !!helm.selected,
    key: () => `${helm.selected?.namespace}/${helm.selected?.name}`,
    props: () => ({ target: helm.selected! }),
  }),
  slot(HelmChartDetail, {
    when: () => app.view === HELM_CHARTS_VIEW && !!charts.selected,
    key: () => charts.selected,
    props: () => ({ chart: charts.selected! }),
  }),
  slot(ApplicationDetail, {
    when: () => app.view === APPLICATIONS_VIEW && !!apps.current,
    key: () => apps.selected,
    props: () => ({ target: apps.current! }),
  }),
  // The notification history (#326), opened from the bell.
  slot(NotificationsPanel, { when: () => notifications.open }),
  // One image's findings (#534).
  slot(ImageFindings, {
    when: () => app.view === IMAGE_SECURITY_VIEW && !!selectedImage(),
    key: () => imageSecurity.selected,
    props: () => ({ target: selectedImage()! }),
  }),
  // One workload's failed configuration checks (#538).
  slot(ConfigFindings, {
    when: () => app.view === IMAGE_SECURITY_VIEW && imageConfig.tab === "config" && !!selectedConfig(),
    key: () => imageConfig.selected,
    props: () => ({ target: selectedConfig()! }),
  }),
];

/** Dialogs and overlays, after the dock and the footer. */
export const DIALOGS: Slot[] = [
  slot(ActionDialog),
  slot(HelmConfirm),
  slot(HelmDeployDialog, { when: () => !!charts.deploy, key: () => charts.deploy, props: () => ({ target: charts.deploy! }) }),
  slot(CreateDialog, { when: () => createUi.open }),
  slot(UnsavedDialog),
  slot(CommandPalette, { when: () => keyboard.palette }),
  slot(ShortcutHelp, { when: () => keyboard.help }),
  slot(SettingsDialog, { when: () => keyboard.settings }),
  slot(ClusterSettings, {
    when: () => catalog.settingsFor !== null,
    key: () => catalog.settingsFor,
    props: () => ({ id: catalog.settingsFor! }),
  }),
  slot(MetricsInstallDialog, {
    when: () => metricsInstall.addon !== null,
    key: () => metricsInstall.addon,
    props: () => ({ id: metricsInstall.addon! }),
  }),
  // The typed confirmation of a change to a protected cluster (#338).
  slot(ProtectedConfirm, { when: () => protect.queue.length > 0 }),
  // "Remove = hide" (ADR 0007, #333).
  slot(HideClusterDialog, { when: () => hideDialog.id !== "" }),
  // Ask AI (#376).
  slot(AskAiDialog, { when: () => askAi.scope !== null, key: () => askAi.scope }),
  // Every title as one styled tooltip, on focus too (#483).
  slot(Tooltips),
  // The cluster tree's menu (#681): Rename… and Remove from kubeconfig….
  slot(RenameClusterDialog, { when: () => renameDialog.id !== "", key: () => renameDialog.id }),
  slot(RemoveContextDialog, { when: () => removeDialog.id !== "", key: () => removeDialog.id }),
  // A group header's menu (#682): Rename…, Hide all, Remove from nauvi.
  slot(RenameGroupDialog, { when: () => renameGroupDialog.source !== null, key: () => renameGroupDialog.source }),
  slot(HideGroupDialog, { when: () => hideGroupDialog.source !== null }),
  slot(RemoveSourceDialog, { when: () => removeSourceDialog.source !== null, key: () => removeSourceDialog.source }),
  // The cluster hotbar (#683): Edit label….
  slot(HotbarLabelDialog, { when: () => labelDialog.id !== "", key: () => labelDialog.id }),
];

/** Event subscriptions, made before the first watch starts; each returns its unlisten. */
export const LISTENERS: (() => Promise<() => void>)[] = [
  listenDrain,
  listenUpdates,
  listenKubeconfigs,
  listenMouseButtons,
  // Back/forward (#223): records each place the window shows.
  async () => trackHistory(),
  // nauvi:// links (#299).
  listenLinks,
  // Background clusters connected or disconnected while idle (#333).
  listenClusterStates,
  // Why a cluster cannot connect while nauvi retries (#680).
  listenConnectProblems,
];

/** Started once the app has its settings and context (`startApp`). */
export const AFTER_START: (() => Promise<void>)[] = [
  checkLeftovers,
  // The update check waits for the settings (its on/off switch).
  startupCheck,
  // A nauvi:// link that came while the window started (#299).
  takePendingLink,
  // Which AI CLIs are on PATH, for Ask AI (#376).
  loadAskAiSetup,
  // The first few sessions show the tips strip (#485).
  startTips,
];
