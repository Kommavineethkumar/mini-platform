import { describe, expect, it } from "vitest";
import { BLUEPRINTS, draftOf } from "../src/core/blueprints";
import { patchCapability, setFile, toggleCapability, toggleSurface } from "../src/core/edit";
import { applyFix, canExport, counts, fixSemver, isReservedId, manifestProblems, suggestId, validateDraft } from "../src/core/validate";
import { draftToManifest } from "../src/core/generate";
import type { Draft, Issue } from "../src/core/types";

const codes = (d: Draft) => validateDraft(d).map((i) => i.code);
const find = (d: Draft, code: string): Issue => {
  const i = validateDraft(d).find((x) => x.code === code);
  if (!i) throw new Error(`no ${code} in ${JSON.stringify(codes(d))}`);
  return i;
};

describe("a fresh blueprint", () => {
  it.each(BLUEPRINTS.map((b) => b.id))("%s has no errors and no warnings", (id) => {
    const issues = validateDraft(draftOf(id));
    expect(issues.filter((i) => i.severity !== "hint"), JSON.stringify(issues)).toEqual([]);
    expect(canExport(issues)).toBe(true);
  });
});

describe("the reserved dev.mini.* namespace", () => {
  it("is a live warning with a one-click replacement", () => {
    const d = { ...draftOf("focus"), id: "dev.mini.focus" };
    const w = find(d, "id.reserved");
    expect(w.severity).toBe("warn");
    expect(w.message).toContain("dev.mini.*");
    expect(w.fix).toEqual({ kind: "set", field: "id", value: "com.acme.focus", label: "Use com.acme.focus" });
    expect(applyFix(d, w.fix!).id).toBe("com.acme.focus");
    expect(codes(applyFix(d, w.fix!))).not.toContain("id.reserved");
    expect(canExport(validateDraft(d))).toBe(true); // a warning, not an error: the person decides
  });
  it("matches the host's rule exactly", () => {
    for (const yes of ["dev.mini", "dev.mini.notes", "DEV.MINI.Notes", " dev.mini.x "]) expect(isReservedId(yes), yes).toBe(true);
    for (const no of ["mini", "dev.minimal.notes", "dev.mini-x.notes", "com.dev.mini.notes", "dev.mini.", "", "com.acme.focus"]) expect(isReservedId(no), no).toBe(false);
  });
  it("also warns about a reserved publisher id", () => {
    const d = { ...draftOf("focus"), publisherId: "dev.mini" };
    expect(find(d, "publisher.reserved").fix).toMatchObject({ field: "publisherId", value: "acme" });
  });
  it("suggests an id from the name that is never reserved", () => {
    expect(suggestId({ name: "Quick commands", publisherId: "acme" })).toBe("com.acme.quickcommands");
    expect(suggestId({ name: "X", publisherId: "dev.mini" })).toBe("com.acme.x");
  });
});

describe("id, name and version", () => {
  it("rejects a malformed id and offers a good one", () => {
    for (const bad of ["", "focus", "Com.Acme.Focus", "com acme focus", "a.", "x".repeat(101)]) {
      const issues = validateDraft({ ...draftOf("focus"), id: bad });
      expect(issues.some((i) => i.path === "id" && i.severity === "error"), JSON.stringify(bad)).toBe(true);
    }
    expect(find({ ...draftOf("focus"), id: "focus" }, "id.format").fix).toMatchObject({ kind: "set", field: "id" });
  });
  it("wants semver and repairs near misses", () => {
    for (const bad of ["1", "1.0", "v1.2.3", "one", ""]) expect(codes({ ...draftOf("focus"), version: bad }), bad).toContain("version.semver");
    for (const good of ["0.1.0", "1.2.3", "1.0.0-beta.1", "1.0.0+build.5"]) expect(codes({ ...draftOf("focus"), version: good }), good).not.toContain("version.semver");
    expect(fixSemver("1.2")).toBe("1.2.0");
    expect(fixSemver("v3")).toBe("3.0.0");
    expect(fixSemver("nope")).toBe("0.1.0");
    expect(applyFix({ ...draftOf("focus"), version: "2.1" }, find({ ...draftOf("focus"), version: "2.1" }, "version.semver").fix!).version).toBe("2.1.0");
  });
  it("requires a name and a publisher, and nudges a description", () => {
    expect(codes({ ...draftOf("focus"), name: " " })).toContain("name.required");
    expect(codes({ ...draftOf("focus"), publisherName: "" })).toContain("publisher.required");
    expect(find({ ...draftOf("focus"), description: "" }, "description.empty").severity).toBe("warn");
    expect(codes({ ...draftOf("focus"), description: "x".repeat(400) })).toContain("description.long");
  });
});

describe("capability reasons", () => {
  it("an empty reason is an error, except for the ones granted without a prompt (a warning)", () => {
    let d = patchCapability(draftOf("watch"), "net.fetch", { reason: "" });
    expect(find(d, "cap.reason")).toMatchObject({ severity: "error", path: "capabilities[1].reason" });
    d = patchCapability(draftOf("focus"), "storage.kv", { reason: "  " });
    expect(find(d, "cap.reason").severity).toBe("warn");
  });
  it("fixes it with a sensible sentence", () => {
    const d = patchCapability(draftOf("watch"), "schedule", { reason: "" });
    const fixed = applyFix(d, find(d, "cap.reason").fix!);
    expect(fixed.capabilities.find((c) => c.id === "schedule")!.reason).toBe("Run on time while Mini is open.");
    expect(codes(fixed)).not.toContain("cap.reason");
  });
  it("flags a very long reason", () => {
    expect(codes(patchCapability(draftOf("focus"), "notify", { reason: "x".repeat(250) }))).toContain("cap.reason-long");
  });
});

describe("capability constraints and least privilege", () => {
  it("net.fetch needs hosts, and not a wildcard", () => {
    expect(find(patchCapability(draftOf("watch"), "net.fetch", { hosts: [] }), "cap.hosts-empty").severity).toBe("error");
    const wide = patchCapability(draftOf("watch"), "net.fetch", { hosts: ["*", "example.com"] });
    const w = find(wide, "cap.hosts-wide");
    expect(w.severity).toBe("warn");
    expect(applyFix(wide, w.fix!).capabilities.find((c) => c.id === "net.fetch")!.hosts).toEqual(["example.com"]);
    const url = patchCapability(draftOf("watch"), "net.fetch", { hosts: ["https://example.com/path"] });
    const f = find(url, "cap.hosts-format");
    expect(applyFix(url, f.fix!).capabilities.find((c) => c.id === "net.fetch")!.hosts).toEqual(["example.com"]);
  });
  it("host.fs read-write that the code never writes gets a read-only tip", () => {
    const d = patchCapability(draftOf("triage"), "host.fs", { mode: "rw" });
    expect(codes(d)).not.toContain("cap.fs-rw-unused"); // triage writes triage.md
    const readOnly = setFile(d, "worker", d.files.worker.replace('"write"', '"read"'));
    const tip = find(readOnly, "cap.fs-rw-unused");
    expect(tip.severity).toBe("hint");
    expect(applyFix(readOnly, tip.fix!).capabilities.find((c) => c.id === "host.fs")!.mode).toBe("r");
  });
  it("warns about the whole home folder", () => {
    expect(codes(patchCapability(draftOf("triage"), "host.fs", { roots: ["${home}"] }))).toContain("cap.roots-wide");
  });
  it("tells the person about a sensitive permission", () => {
    expect(codes(toggleCapability(draftOf("focus"), "host.pty", true))).toContain("cap.sensitive");
  });
});

describe("what the code uses against what the manifest asks for", () => {
  it("an undeclared capability the code uses is an error with a fix", () => {
    const d = toggleCapability(draftOf("focus"), "notify", false);
    const e = find(d, "cap.missing");
    expect(e).toMatchObject({ severity: "error", fix: { kind: "addCapability", id: "notify" } });
    expect(codes(applyFix(d, e.fix!))).not.toContain("cap.missing");
  });
  it("a declared capability nothing uses is a tip to remove it", () => {
    const d = toggleCapability(draftOf("focus"), "model", true);
    const tip = find(d, "cap.unused");
    expect(tip.severity).toBe("hint");
    expect(applyFix(d, tip.fix!).capabilities.some((c) => c.id === "model")).toBe(false);
  });
});

describe("surfaces and code", () => {
  it("needs a place to show up", () => {
    let d = draftOf("triage");
    d = toggleSurface(toggleSurface(d, "main", false), "skill", false);
    expect(find(d, "surfaces.none").fix).toEqual({ kind: "addSurface", surface: "main", label: "Turn on the main view" });
  });
  it("a palette command needs the main view", () => {
    const d = toggleSurface(draftOf("quick"), "main", false);
    const e = find(d, "surface.needs-view");
    expect(applyFix(d, e.fix!).surfaces).toContain("main");
    expect(codes(d)).toContain("manifest.action-view");
  });
  it("the worker must handle every worker action in the manifest", () => {
    const d = draftOf("focus");
    const broken = setFile(d, "worker", d.files.worker.replace('"focus.notes.save.v1"', '"focus.notes.other.v1"'));
    expect(find(broken, "worker.action-missing").message).toContain("focus.notes.save.v1");
    expect(codes(setFile(d, "worker", "export const nope = 1;"))).toContain("worker.export");
    expect(codes(setFile(d, "worker", ""))).toContain("worker.empty");
  });
  it("warns when the view calls an action the manifest does not have", () => {
    const d = draftOf("focus");
    expect(find(setFile(d, "view", d.files.view + '\nmini.call("focus.nope.v1", {});'), "view.unknown-action").severity).toBe("warn");
  });
  it("a UI command with no handler in the view is flagged", () => {
    const d = draftOf("quick");
    expect(codes(setFile(d, "view", d.files.view.replace('mini.handle("quick.copy.v1"', 'mini.handle("quick.other.v1"')))).toContain("view.handler-missing");
  });
  it("checks the skill's front matter and size", () => {
    const d = toggleSurface(draftOf("focus"), "skill", true);
    expect(codes(d)).not.toContain("skill.frontmatter");
    expect(codes(setFile(d, "skill", "just text"))).toContain("skill.frontmatter");
    expect(codes(setFile(d, "skill", "---\nname: a\ndescription: b\n---\n" + "x".repeat(70_000)))).toContain("skill.size");
  });
});

describe("the manifest contract", () => {
  it("reports what the host would reject, naming the field", () => {
    const p = manifestProblems({ schema: "x", id: "bad", name: "", version: "1", publisher: {}, views: [{ id: "m" }], entry: {}, actions: [{ id: "nope", sideEffect: "x", handler: "y" }], capabilities: [{ id: "teleport" }] });
    expect(p.map((i) => i.code)).toEqual(expect.arrayContaining(["manifest.schema", "manifest.id", "manifest.name", "manifest.version", "manifest.publisher", "manifest.entry-ui", "manifest.action-id", "manifest.side-effect", "manifest.handler", "manifest.capability"]));
    expect(p.find((i) => i.code === "manifest.capability")!.path).toBe("capabilities[0].id");
  });
  it("accepts every generated manifest", () => {
    for (const b of BLUEPRINTS) expect(manifestProblems(draftToManifest(draftOf(b.id))), b.id).toEqual([]);
  });
  it("widgets need a side-effect-free action and a sane refresh", () => {
    const m: any = draftToManifest(draftOf("focus"));
    m.widgets[0].refreshSec = 5;
    m.actions.find((a: any) => a.id === "focus.widget.today.v1").sideEffect = "local";
    expect(manifestProblems(m).map((i) => i.code)).toEqual(expect.arrayContaining(["manifest.widget-effect", "manifest.widget-refresh"]));
  });
});

describe("summary helpers", () => {
  it("counts, sorts errors first, and gates export on errors only", () => {
    const d = { ...draftOf("watch"), id: "dev.mini.w", version: "x", description: "" };
    const issues = validateDraft(d);
    expect(issues[0]!.severity).toBe("error");
    const c = counts(issues);
    expect(c.error).toBeGreaterThan(0);
    expect(c.warn).toBeGreaterThanOrEqual(2);
    expect(canExport(issues)).toBe(false);
    const rank = { error: 0, warn: 1, hint: 2 };
    expect(issues.map((i) => rank[i.severity])).toEqual([...issues.map((i) => rank[i.severity])].sort());
  });
});
