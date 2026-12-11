// BLD-15 and BLD-16: what changed since the version before, read from the two manifests, and the note on one's own submission.
import { describe, expect, it } from "vitest";
import { compareVersions, manifestChanges, ownSubmissionNote, previousVersion, sizeWords, versionChanges } from "./listingChanges";
import type { PackageVersion } from "./types";

const v = (version: string, manifest: unknown, size = 1000): PackageVersion => ({ version, manifest, sha256: "x", size });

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
