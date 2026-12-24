// @vitest-environment happy-dom
// BLD-15 and BLD-16: what changed since the version before, read from the two manifests, and the note on one's own submission.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { ChangesCard } from "./sections/ListingFacts";
import { compareVersions, manifestChanges, ownSubmissionNote, previousVersion, sizeWords, versionChanges } from "./listingChanges";
import type { PackageVersion } from "./types";

const v = (version: string, manifest: unknown, size = 1000): PackageVersion => ({ version, manifest, sha256: "x", size });
const reviewManifest = (version: string, connections: Record<string, unknown> = {}) =>
  ({ schema: "mini.app/v1", id: "fixture.review", version, name: "Review", publisher: { id: "fixture", name: "Fixture" }, ...connections });

describe("versions", () => {
  it("orders versions part by part, a pre-release before its release", () => {
    expect(compareVersions("1.10.0", "1.9.2")).toBe(1);
    expect(compareVersions("0.1.0", "0.1.0")).toBe(0);
    expect(compareVersions("1.0.0-beta", "1.0.0")).toBe(-1);
    expect(compareVersions("1.0", "1.0.1")).toBe(-1);
  });

  it("finds the version just before, whatever order the portal lists them in", () => {
    const vs = [v("0.2.0", {}), v("0.0.9", {}), v("0.1.0", {}), v("0.0.10", {})];
    expect(previousVersion(vs, "0.1.0")?.version).toBe("0.0.10");
    expect(previousVersion(vs, "0.0.9")).toBeNull();
  });
});

describe("manifestChanges", () => {
  it("names new, dropped and widened permissions first, then actions, widgets and views", () => {
    const before = { capabilities: [{ id: "storage.kv" }, { id: "net.fetch", hosts: ["a.example"] }, { id: "host.fs", roots: ["/srv/data"], mode: "r" }, { id: "notify" }], actions: [{ id: "a.list.v1" }], widgets: [{ id: "today" }] };
    const after = { capabilities: [{ id: "storage.kv" }, { id: "net.fetch", hosts: ["a.example", "b.example"] }, { id: "host.fs", roots: ["/srv/data"], mode: "rw" }, { id: "clipboard.write" }], actions: [{ id: "a.list.v1" }, { id: "a.save.v1" }], views: [{ id: "main" }] };
    expect(manifestChanges(before, after)).toEqual([
      { what: "net.fetch", kind: "changed", detail: "adds hosts b.example" },
      { what: "host.fs", kind: "changed", detail: "can now change files, not only read them" },
      { what: "clipboard.write", kind: "added", detail: "New permission" },
      { what: "notify", kind: "removed", detail: "No longer asked for" },
      { what: "a.save.v1", kind: "added", detail: "New action" },
      { what: "today", kind: "removed", detail: "Widget removed" },
      { what: "main", kind: "added", detail: "New view" },
    ]);
  });

  it("finds nothing when the declarations are the same, and copes with manifests that are not objects", () => {
    const m = { capabilities: [{ id: "storage.kv" }], actions: [{ id: "x.v1" }] };
    expect(manifestChanges(m, structuredClone(m))).toEqual([]);
    expect(manifestChanges(null, { capabilities: [{ id: "notify" }, 4] })).toEqual([{ what: "notify", kind: "added", detail: "New permission" }]);
  });
});

describe("versionChanges", () => {
  it("compares the listing's version with the one before and gives the size change", () => {
    const vs = [v("0.0.9", { capabilities: [] }, 1000), v("0.1.0", { capabilities: [{ id: "notify" }] }, 3048)];
    const c = versionChanges({ version: "0.1.0", capabilities: [], size: 3048 }, vs);
    expect(c.from).toBe("0.0.9");
    expect(c.rows).toEqual([{ what: "notify", kind: "added", detail: "New permission" }]);
    expect(c.sizeDelta).toBe(2048);
    expect(sizeWords(2048)).toBe("+2.0 KB");
  });

  it("distinguishes an absent declaration in a complete manifest from a missing, mismatched or legacy manifest", () => {
    const before = v("1.0.0", reviewManifest("1.0.0", { provides: [{ id: "review.notes", version: "1.0.0" }] }));
    const listing = { packageId: "fixture.review", version: "2.0.0", capabilities: [{ id: "notify" }] };
    const known = versionChanges(listing, [before, v("2.0.0", reviewManifest("2.0.0"))]);
    expect(known.connections).toEqual([{ what: "review.notes", kind: "removed", detail: "Offered version: 1.0.0" }]);

    for (const m of [
      null, {}, { capabilities: [] }, reviewManifest("wrong"),
      reviewManifest("2.0.0", { id: "fixture.other" }), reviewManifest("2.0.0", { provides: null }),
    ]) {
      expect(versionChanges(listing, [before, v("2.0.0", m)]).connections).toBe("unverified");
    }
    const missing = versionChanges(listing, [before]);
    expect(missing.connections).toBe("unverified");
    expect(missing.rows).toEqual([{ what: "notify", kind: "added", detail: "New permission" }]);
  });

  it("defaults omitted optional to true and ignores feature order but not actual feature changes", () => {
    const row = (version: string, features: string[], optional?: boolean) => v(version, reviewManifest(version, {
      consumes: [{ id: "voice.session", range: "^1.0.0", features, ...(optional === undefined ? {} : { optional }) }],
    }));
    const listing = { packageId: "fixture.review", version: "2.0.0" };
    const before = row("1.0.0", ["level", "history"]);
    expect(versionChanges(listing, [before, row("2.0.0", ["history", "level"], true)]).connections).toBeUndefined();
    expect(versionChanges(listing, [before, row("2.0.0", ["controls", "history"], true)]).connections).toEqual([
      { what: "voice.session", kind: "changed", detail: "Used features added: controls; Used features removed: level" },
    ]);
  });

  it("has nothing to compare for a first version", () => {
    expect(versionChanges({ version: "0.1.0" }, [v("0.1.0", {})])).toEqual({ from: null, rows: [], sizeDelta: null });
  });

  it("uses the listing's own permissions when the portal does not list its version", () => {
    const c = versionChanges({ version: "0.2.0", capabilities: [{ id: "notify" }] }, [v("0.1.0", { capabilities: [] })]);
    expect(c.rows.map((r) => r.what)).toEqual(["notify"]);
    expect(sizeWords(0)).toBe("same size");
    expect(sizeWords(-512)).toBe("−0.5 KB");
  });
});

describe("ownSubmissionNote", () => {
  it("speaks only to the person who submitted it, and never blocks", () => {
    expect(ownSubmissionNote({ requestedBy: "u_me" }, "u_me")).toContain("You can approve it yourself");
    expect(ownSubmissionNote({ requestedBy: "u_other" }, "u_me")).toBeNull();
    expect(ownSubmissionNote({ requestedBy: "u_me" }, undefined)).toBeNull();
  });
});


it("recovers a temporarily unreadable manifest comparison in the current listing review", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const listing = { packageId: "fixture.notes", version: "2.0.0", capabilities: [], size: 2000 };
  const versions = [v("1.0.0", { capabilities: [] }), v("2.0.0", { capabilities: [{ id: "notify" }] }, 2000)];
  let release!: (value: typeof versions) => void;
  const pending = new Promise<typeof versions>(resolve => { release = resolve; });
  const load = vi.fn().mockRejectedValueOnce(new Error("Fixture manifest read interrupted")).mockReturnValueOnce(pending);
  try {
    await act(() => render(h(ChangesCard, { listing, load }), root));
    await vi.waitFor(() => expect(root.textContent).toContain("The versions of this app could not be read"));
    const retry = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry version comparison");
    expect(retry, "unavailable comparison can be retried directly").toBeDefined();
    expect(root.textContent).not.toContain("No earlier version");
    await act(() => { retry?.click(); retry?.click(); });
    expect(load.mock.calls).toEqual([["fixture.notes"], ["fixture.notes"]]);
    expect(root.textContent).toContain("Reading the version before");
    await act(async () => { release(versions); await pending; });
    await vi.waitFor(() => expect(root.textContent).toContain("Changes from 1.0.0"));
    expect(root.textContent).toContain("notify");
    expect(root.textContent).not.toContain("The versions of this app could not be read");
    await act(() => retry?.click());
    expect(load).toHaveBeenCalledTimes(2);
  } finally {
    release(versions);
    await act(() => render(null, root));
    root.remove();
  }
});

it("shows a listing's declared connection changes without implying availability", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const listing = { packageId: "fixture.review", version: "2.0.0", capabilities: [], size: 2000 };
  const version = (version: string, connections: Record<string, unknown>) =>
    v(version, reviewManifest(version, connections));
  const load = vi.fn(async () => [
    version("1.0.0", { provides: [{ id: "review.notes", version: "1.0.0" }], consumes: [{ id: "voice.session", range: "^1.0.0", optional: true }] }),
    version("2.0.0", { provides: [{ id: "review.notes", version: "1.1.0" }], consumes: [{ id: "voice.session", range: "^2.0.0", optional: false }] }),
  ]);
  try {
    await act(() => render(h(ChangesCard, { listing, load }), root));
    await vi.waitFor(() => expect(root.textContent).toContain("Changes from 1.0.0"));
    expect(root.textContent).toContain("Declared app connections");
    expect(root.textContent).toContain("review.notes");
    expect(root.textContent).toContain("Offered version: 1.0.0 → 1.1.0");
    expect(root.textContent).toContain("voice.session");
    expect(root.textContent).toContain("Used range: ^1.0.0 → ^2.0.0");
    expect(root.textContent).toContain("Optional → required");
    expect(root.textContent).toContain("It gives no permission, and nobody has checked that a connection works.");
    expect(load.mock.calls).toEqual([[listing.packageId]]);
    expect(root.querySelector("button")).toBeNull();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("marks missing current manifest data unverified without presenting an app connection as removed", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const listing = { packageId: "fixture.review", version: "2.0.0", capabilities: [{ id: "notify" }], size: 2000 };
  const load = vi.fn(async () => [v("1.0.0", reviewManifest("1.0.0", { consumes: [{ id: "voice.session", range: "^1.0.0" }] }))]);
  try {
    await act(() => render(h(ChangesCard, { listing, load }), root));
    await vi.waitFor(() => expect(root.textContent).toContain("App connection changes could not be verified from both manifests."));
    expect(root.textContent).toContain("notify");
    expect(root.textContent).not.toContain("voice.session");
    expect(root.querySelector('[aria-label="Declared app connections"]')).toBeNull();
    expect(load.mock.calls).toEqual([[listing.packageId]]);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
