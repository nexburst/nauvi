import { describe, expect, it } from "vitest";
import type { ResourceKind } from "../bindings";
import { dropImageEdit, hasImageEdit, pendingFor, requestImageEdit } from "./imageEdit.svelte";
import { detail } from "./detail.svelte";
import { answerDiscard, markSaved, markUnsaved } from "./unsaved.svelte";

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

describe("Use <tag> with unsaved edits elsewhere (#656)", () => {
  it("is dropped, with the YAML tab request, when the user keeps editing", async () => {
    const kind = {
      id: "apps/v1/deployments",
      resource: deploy,
    } as unknown as ResourceKind;
    const nonce = detail.nonce;
    markUnsaved("t", () => {});
    try {
      requestImageEdit(kind, "demo", "web", "app", false, "nginx:1.29");
      expect(hasImageEdit()).toBe(true);
      answerDiscard(false);
      await Promise.resolve();
      expect(hasImageEdit()).toBe(false);
      expect(detail.yaml).toBe(false);
      expect(detail.nonce).toBe(nonce);
    } finally {
      markSaved("t");
    }
  });
});
