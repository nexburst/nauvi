import { describe, expect, it } from "vitest";
import { dropImageEdit, hasImageEdit, pendingFor } from "./imageEdit.svelte";

const deploy = { group: "apps", version: "v1", kind: "Deployment", plural: "deployments", namespaced: true };
const target = (name = "web") => ({ resource: deploy, namespace: "demo", name });

describe("a waiting Use <tag> edit (#648)", () => {
  const p = { group: "apps", kind: "Deployment", namespace: "demo", name: "web", nonce: 4 };
  it("is for its own panel opening of its object only", () => {
    expect(pendingFor(p, target(), 4)).toBe(true);
    // A later opening of the same object: not its.
    expect(pendingFor(p, target(), 5)).toBe(false);
    expect(pendingFor(p, target("api"), 4)).toBe(false);
    expect(pendingFor(p, null, 4)).toBe(false);
    expect(pendingFor(null, target(), 4)).toBe(false);
  });
  it("dropping one that is not waiting changes nothing", () => {
    expect(hasImageEdit()).toBe(false);
    dropImageEdit(4);
    expect(hasImageEdit()).toBe(false);
  });
});
