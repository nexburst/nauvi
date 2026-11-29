import { describe, expect, it } from "vitest";
import { describeOutage, reachCause, RUNNING_HINT, serverAddress } from "./outage";

const REFUSED =
  "Cannot reach the cluster for `kind-dev` (https://127.0.0.1:6443): client error (Connect): tcp connect error: Connection refused (os error 111)";

describe("describeOutage", () => {
  it("says which cluster, the cause in plain words and what to check", () => {
    const o = describeOutage("Cluster unreachable", REFUSED, "kind-dev", "https://127.0.0.1:6443");
    expect(o.title).toBe("Can't reach kind-dev");
    expect(o.cause).toBe("Connection refused at 127.0.0.1:6443.");
    expect(o.hint).toBe(RUNNING_HINT);
    // The raw error, without backticks.
    expect(o.detail).toBe(REFUSED.replaceAll("`", ""));
    expect(o.detail).not.toContain("`");
  });

  it("reads the Go-style dial error too", () => {
    const o = describeOutage(
      "Cluster unreachable",
      "dial tcp 10.0.0.5:6443: connect: connection refused",
      "prod",
      "",
    );
    expect(o.cause).toBe("Connection refused at 10.0.0.5:6443.");
  });

  it("falls back to the context's server when the message names none", () => {
    const o = describeOutage("Cluster unreachable", "Cannot reach the cluster for `x`: no answer within 5 s", "x", "https://api.example:443");
    expect(o.cause).toBe("api.example did not answer in time.");
  });

  it("a reconnecting cluster, a stopped one and a table of several namespaces", () => {
    const lost = "Lost the connection to the cluster (https://127.0.0.1:6443); retrying.";
    expect(describeOutage("Reconnecting…", lost, "kind-dev", "").title).toBe("Reconnecting to kind-dev…");
    expect(describeOutage("Reconnecting…", lost, "kind-dev", "").cause).toBe("The connection to 127.0.0.1:6443 was lost.");
    expect(describeOutage("Not connected", lost, "kind-dev", "").title).toBe("Can't reach kind-dev");
    expect(describeOutage("Reconnecting… (demo, kube-system)", lost, "kind-dev", "").title).toBe(
      "Reconnecting to kind-dev…",
    );
  });

  it("a failed login or certificate: the message says what to do", () => {
    const login = "Login to `prod` failed: `aws` exited with 255";
    const o = describeOutage("Login failed", login, "prod", "https://k");
    expect(o.title).toBe("Can't log in to prod");
    expect(o.cause).toBe(login);
    expect(o.detail).toBe("");
    expect(describeOutage("Certificate problem", "Certificate problem connecting to `prod`", "prod", "").title).toBe(
      "Certificate problem with prod",
    );
  });

  it("without a cluster name", () => {
    expect(describeOutage("Cluster unreachable", "", "", "").title).toBe("Can't reach the cluster");
  });
});

describe("reachCause", () => {
  it("names the common failures", () => {
    expect(reachCause("dns error: failed to lookup address information", "api.corp:6443").cause).toBe(
      "The name api.corp does not resolve.",
    );
    expect(reachCause("No route to host (os error 113)", "10.1.1.1:6443").cause).toBe("No route to 10.1.1.1:6443.");
    expect(reachCause("operation timed out", "").cause).toBe("The cluster did not answer in time.");
    expect(reachCause("something else", "h:1").cause).toBe("h:1 did not answer.");
  });
});

describe("serverAddress", () => {
  it("keeps host and port", () => {
    expect(serverAddress("https://127.0.0.1:6443")).toBe("127.0.0.1:6443");
    expect(serverAddress("https://k.example")).toBe("k.example");
    expect(serverAddress("not a url")).toBe("not a url");
    expect(serverAddress("")).toBe("");
  });
});
