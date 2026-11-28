import { describe, expect, it } from "vitest";
import { dockContext, sinceLabel } from "./dockContext";
import { ALL_CONTAINERS } from "./logs";

const resource = { group: "", version: "v1", kind: "Pod", plural: "pods", namespaced: true };
const pod = { resource, namespace: "demo", name: "web-1" };

describe("sinceLabel", () => {
  it("names the picker's options", () => {
    expect(sinceLabel("all")).toBe("all time");
    expect(sinceLabel(undefined)).toBe("all time");
    expect(sinceLabel("300")).toBe("the last 5m");
    expect(sinceLabel("3600")).toBe("the last 1h");
    expect(sinceLabel("45")).toBe("the last 45s");
    expect(sinceLabel("nope")).toBe("all time");
  });
});

describe("dockContext", () => {
  it("pod logs: pod, namespace, container and since", () => {
    expect(dockContext({ type: "podLogs", pod }, { container: "app", since: "300" })).toBe(
      "Logs of pod web-1 in namespace demo, container app, from the last 5m",
    );
  });

  it("pod logs of all containers", () => {
    expect(dockContext({ type: "podLogs", pod }, { container: ALL_CONTAINERS })).toBe(
      "Logs of pod web-1 in namespace demo, all containers, from all time",
    );
  });

  it("workload logs", () => {
    expect(
      dockContext({ type: "workloadLogs", workload: { kind: "Deployment", namespace: "demo", name: "web" } }, { container: "" }),
    ).toBe("Logs of deployment web in namespace demo, all pods, all containers, from all time");
  });

  it("a shell names its container, or the default one", () => {
    expect(dockContext({ type: "terminal", pod }, { shellContainer: "app" })).toBe(
      "Shell into pod web-1, container app, in namespace demo",
    );
    expect(dockContext({ type: "terminal", pod, container: null })).toBe(
      "Shell into pod web-1, default container, in namespace demo",
    );
  });

  it("attach, debug and node shells", () => {
    expect(dockContext({ type: "attach", pod, container: "app" })).toBe(
      "Attached to pod web-1, container app, in namespace demo",
    );
    expect(dockContext({ type: "debug", pod, target: "app", image: "busybox" })).toBe(
      "Debug container busybox in pod web-1, sharing the processes of app, in namespace demo",
    );
    expect(dockContext({ type: "nodeShell", node: "n1", namespace: "kube-system" })).toBe(
      "Root shell on node n1, through a pod in namespace kube-system",
    );
  });

  it("local terminals name the context and namespace kubectl uses", () => {
    expect(dockContext({ type: "localShell", seq: 1, context: "kind-dev", namespace: "default" })).toBe(
      "Shell on this machine, kubectl pointed at context kind-dev, namespace default. Changing the app's namespace does not change it.",
    );
  });
});
