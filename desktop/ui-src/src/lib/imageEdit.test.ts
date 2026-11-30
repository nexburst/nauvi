import { describe, expect, it } from "vitest";
import { setContainerImage, withTag } from "./imageEdit";

const deploy = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 2
  template:
    metadata:
      labels:
        app: web
    spec:
      initContainers:
      - image: busybox:1.36
        name: init
      containers:
      - image: nginx:1.27
        name: web
        ports:
        - containerPort: 80
      - name: sidecar
        image: "busybox:1.36"  # pinned
status:
  replicas: 2
`;

describe("setContainerImage", () => {
  it("changes only the named container's image line", () => {
    const out = setContainerImage(deploy, "Deployment", "web", "nginx:1.29")!;
    const changed = out.split("\n").filter((l, i) => l !== deploy.split("\n")[i]);
    expect(changed).toEqual(['      - image: "nginx:1.29"']);
    const side = setContainerImage(deploy, "Deployment", "sidecar", "busybox:1.37")!;
    expect(side).toContain('        image: "busybox:1.37"\n');
    expect(side).toContain("- image: nginx:1.27");
  });

  it("finds init containers, and says when there is no such container", () => {
    expect(setContainerImage(deploy, "Deployment", "init", "busybox:1.37", true)).toContain('- image: "busybox:1.37"\n        name: init');
    expect(setContainerImage(deploy, "Deployment", "nope", "x:1")).toBeNull();
    expect(setContainerImage(deploy, "Deployment", "web", "x:1", true)).toBeNull();
  });

  it("knows where pods and CronJobs keep their containers", () => {
    const pod = "kind: Pod\nspec:\n  containers:\n  - name: app\n    image: app:1\n";
    expect(setContainerImage(pod, "Pod", "app", "app:2")).toBe(pod.replace("app:1", '"app:2"'));
    const cron =
      "kind: CronJob\nspec:\n  jobTemplate:\n    spec:\n      template:\n        spec:\n          containers:\n          - name: job\n            image: job:1\n";
    expect(setContainerImage(cron, "CronJob", "job", "job:2")).toBe(cron.replace("job:1", '"job:2"'));
  });

  it("quotes the image, so an IPv6-literal registry still parses as a string", () => {
    const pod = "kind: Pod\nspec:\n  containers:\n  - name: app\n    image: app:1\n";
    const out = setContainerImage(pod, "Pod", "app", "[fd00::1]:5000/app:2")!;
    expect(out).toContain('    image: "[fd00::1]:5000/app:2"\n');
    // The value as a YAML double-quoted scalar reads back as written.
    const value = /image: (.*)$/m.exec(out)![1];
    expect(JSON.parse(value)).toBe("[fd00::1]:5000/app:2");
  });
});

describe("withTag", () => {
  it("replaces the tag and drops a pinned digest", () => {
    expect(withTag("docker.io/library/mongo:7.0.1", "7.0.6")).toBe("docker.io/library/mongo:7.0.6");
    expect(withTag(`registry:5000/app:1@sha256:${"a".repeat(64)}`, "2")).toBe("registry:5000/app:2");
    expect(withTag("registry:5000/app", "2")).toBe("registry:5000/app:2");
  });
});
