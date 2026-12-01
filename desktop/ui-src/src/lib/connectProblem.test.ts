import { describe, expect, it } from "vitest";
import { connectReason, retryingText } from "./connectProblem";

const TIMEOUT =
  "Cannot reach the cluster for `eks` (https://10.0.0.1:443): client error (Connect): deadline has elapsed (timed out after 30 s)";

describe("connectReason", () => {
  it("names the address, the cause and how long it waited", () => {
    expect(connectReason(TIMEOUT, "https://10.0.0.1:443")).toBe(
      "Cannot reach 10.0.0.1:443: timed out after 30 s.",
    );
  });

  it("says a refused connection or a name that does not resolve", () => {
    expect(
      connectReason(
        "Cannot reach the cluster for `kind` (https://127.0.0.1:6443): client error (Connect): tcp connect error: Connection refused (os error 111)",
        "https://127.0.0.1:6443",
      ),
    ).toBe("Cannot reach 127.0.0.1:6443: connection refused.");
    expect(
      connectReason(
        "Cannot reach the cluster for `x` (https://api.example.test): dns error: failed to lookup address",
        "https://api.example.test",
      ),
    ).toBe("Cannot reach api.example.test:443: the name does not resolve.");
  });

  it("names the context's server, never one the message names", () => {
    expect(connectReason("Cannot reach the cluster: no answer", "https://h:443")).toBe("Cannot reach h:443: no answer.");
    // A context named to look like another server, and like a cause.
    const spoof =
      "Cannot reach the cluster for `prod (https://10.9.9.9) timed out after 1 s` (https://real:6443): tcp connect error: Connection refused";
    expect(connectReason(spoof, "https://real:6443")).toBe("Cannot reach real:6443: connection refused.");
  });

  it("shows a message on one line, without bidi characters", () => {
    expect(connectReason("Login to `a\u202Eb` failed:\nnope")).toBe("Login to `ab` failed: nope");
  });

  it("keeps a login or certificate message as it is", () => {
    const login = "Login to `eks` failed: the plugin exited with 1";
    expect(connectReason(login)).toBe(login);
  });
});

describe("retryingText", () => {
  it("counts the attempt to come", () => {
    expect(retryingText(1)).toBe("Retrying (attempt 2)…");
  });
});
