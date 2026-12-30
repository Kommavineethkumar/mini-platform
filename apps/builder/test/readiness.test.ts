// Readiness and least privilege: the score, each check, and the colour scan behind one of them.
import { describe, expect, it } from "vitest";
import { commit, withApp } from "../src/core/app/history";
import { BLUEPRINTS, draftOf } from "../src/core/blueprints";
import { hardcodedColors } from "../src/core/css";
import { patchCapability, setFile, toggleCapability, toggleSurface } from "../src/core/edit";
import { draftToManifest } from "../src/core/generate";
import { checkReadiness, readiness, workerHandlers, type ReadinessInput } from "../src/core/readiness";
import { applyFix, validateDraft } from "../src/core/validate";
import type { Draft } from "../src/core/types";

const check = (d: Draft, id: string) => readiness(d).checks.find((c) => c.id === id)!;
const input = (d: Draft, over: Partial<ReadinessInput> = {}): ReadinessInput => ({ manifest: draftToManifest(d) as never, capabilities: d.capabilities, worker: d.files.worker, view: d.files.view, styles: d.files.styles, ...over });

describe("readiness score", () => {
  it.each(BLUEPRINTS.map((b) => b.id))("%s is ready as shipped, with every surface on too", (id) => {
    const r = readiness(draftOf(id));
    expect(r.checks.filter((c) => c.status === "fail").map((c) => c.detail)).toEqual([]);
    expect(r.score).toBeGreaterThanOrEqual(90);
    expect(r.label).toBe("Ready");
    const all = readiness({ ...draftOf(id), surfaces: [...BLUEPRINTS.find((b) => b.id === id)!.offers] });
    expect(all.checks.filter((c) => c.status === "fail")).toEqual([]);
  });

  it("judges an app made in the chat by its own page and manifest, not by the files of the template its draft started from", async () => {
    const html = `<!doctype html><html lang="en"><head><title>Orders</title></head><body><h1>Orders</h1><ul id="list"></ul>
<script type="application/json" data-mini-tables>{"orders":{"one":"order","title":"who","fields":{"who":"text!","paid":"yesno"}}}</script>
<script>document.getElementById("list").textContent = mini.table("orders").all().length;</script></body></html>`;
    const d = withApp(draftOf("focus"), await commit(undefined, { html, header: { name: "Orders", description: "Orders.", icon: "list", permissions: ["storage.kv"] }, ask: "Orders", status: "done", reply: "", at: 1 }));
    // Its records are actions and a widget that Builder answers itself.
    expect((draftToManifest(d).actions as unknown[]).length).toBeGreaterThan(3);
    const r = readiness(d);
    expect(r.checks.filter((c) => c.status !== "pass").map((c) => c.detail)).toEqual([]);
    expect(r.score).toBe(100);
    expect(r.checks.map((c) => c.id)).toContain("caps.wide");
  });

  it("has seven checks, drops with each problem and never goes below zero", () => {
    const clean = readiness(draftOf("live"));
    expect(clean).toMatchObject({ score: 100, label: "Ready" });
    expect(clean.checks.map((c) => c.id)).toEqual(["caps.unused", "caps.wide", "caps.reasons", "actions.side-effect", "widgets.parity", "handlers.parity", "styles.tokens"]);
    const one = readiness(toggleCapability(draftOf("live"), "model", true));
    expect(one.score).toBeLessThan(100);
    const wreck = checkReadiness({ manifest: { views: [{}], actions: [{ id: "a.b.v1", handler: "worker" }], widgets: [{ id: "w", title: "W", action: "nope.v1" }] }, capabilities: [{ id: "net.fetch", reason: "", hosts: ["*"] }, { id: "host.pty", reason: "" }], worker: "", view: "", styles: "a { color: #fff; }" });
    expect(wreck.label).toBe("Needs work");
    expect(wreck.score).toBeGreaterThanOrEqual(0);
    expect(wreck.checks.every((c) => c.status !== "pass")).toBe(true);
  });
});

describe("least privilege", () => {
  it("flags a capability the code never uses, with a one-click removal", () => {
    const d = toggleCapability(draftOf("live"), "host.fs", true);
    const c = check(d, "caps.unused");
    expect(c).toMatchObject({ status: "warn", detail: "Files (read) is asked for, but the code never uses it.", fix: { kind: "removeCapability", id: "host.fs" } });
    expect(check(applyFix(d, c.fix!), "caps.unused").status).toBe("pass");
  });
  it("lists each one when several are unused", () => {
    const c = check(toggleCapability(toggleCapability(draftOf("live"), "model", true), "vault", true), "caps.unused");
    expect(c.detail).toBe("2 things to look at.");
    expect(c.items).toHaveLength(2);
  });
  it("does not count the view's code when the view is off", () => {
    const d = toggleSurface(draftOf("focus"), "main", false); // notify is only used by the view
    expect(check(d, "caps.unused").detail).toContain("Notifications");
  });
  it("fails a wildcard host, a missing host list and the whole home folder; warns on unused write access", () => {
    const watch = draftOf("watch");
    expect(check(watch, "caps.wide").status).toBe("pass");
    const wild = check(patchCapability(watch, "net.fetch", { hosts: ["*", "example.com"] }), "caps.wide");
    expect(wild).toMatchObject({ status: "fail", fix: { kind: "setHosts", hosts: ["example.com"] } });
    expect(check(patchCapability(watch, "net.fetch", { hosts: [] }), "caps.wide").detail).toContain("any website");
    const triage = draftOf("triage");
    expect(check(patchCapability(triage, "host.fs", { roots: ["${home}"] }), "caps.wide").status).toBe("fail");
    const readOnly = setFile(setFile(triage, "worker", triage.files.worker.replace(/"write"/g, '"read"')), "view", triage.files.view);
    expect(check(readOnly, "caps.wide")).toMatchObject({ status: "warn", fix: { kind: "setMode", mode: "r" } });
  });
  it("warns about a sensitive permission even when it is used", () => {
    const d = setFile(toggleCapability(draftOf("live"), "host.pty", true), "worker", `${draftOf("live").files.worker}\n// ctx.cap("host.pty", "open")`);
    expect(check(d, "caps.unused").status).toBe("pass");
    expect(check(d, "caps.wide")).toMatchObject({ status: "warn" });
    expect(check(d, "caps.wide").detail).toContain("host.pty is a sensitive permission");
  });
  it("fails a permission with no reason", () => {
    expect(check(patchCapability(draftOf("live"), "storage.kv", { reason: " " }), "caps.reasons")).toMatchObject({ status: "fail" });
  });
});

describe("actions and widgets", () => {
  const d = draftOf("live");
  const m = draftToManifest(d) as any;
  const got = (over: Partial<ReadinessInput>, id: string) => checkReadiness(input(d, over)).checks.find((c) => c.id === id)!;

  it("fails an action with a missing or unknown sideEffect", () => {
    const actions = m.actions.map((a: any, i: number) => (i === 0 ? { ...a, sideEffect: undefined } : i === 1 ? { ...a, sideEffect: "maybe" } : a));
    const c = got({ manifest: { ...m, actions } }, "actions.side-effect");
    expect(c.status).toBe("fail");
    expect(c.items).toHaveLength(2);
    expect(c.items[0]).toContain("pulse.items.list.v1 has no sideEffect");
    expect(got({}, "actions.side-effect").detail).toBe("All 5 actions are classified.");
  });

  it("fails a widget whose handler is missing from the worker", () => {
    const worker = d.files.worker.replace('"pulse.widget.done.v1"', '"pulse.widget.gone.v1"');
    expect(got({ worker }, "widgets.parity").detail).toBe("The widget done has no handler: the worker does not answer pulse.widget.done.v1.");
    expect(got({ worker }, "handlers.parity")).toMatchObject({ status: "fail" });
    expect(got({ worker }, "handlers.parity").items.join(" ")).toContain("pulse.widget.gone.v1, which the manifest does not declare");
  });

  it("fails a widget that names no action of the app, or one that changes things", () => {
    expect(got({ manifest: { ...m, widgets: [{ ...m.widgets[0], action: "other.v1" }] } }, "widgets.parity").detail).toContain("not one of the app's actions");
    const actions = m.actions.map((a: any) => (a.id === "pulse.widget.open.v1" ? { ...a, sideEffect: "local" } : a));
    expect(got({ manifest: { ...m, actions } }, "widgets.parity").items.concat(got({ manifest: { ...m, actions } }, "widgets.parity").detail).join(" ")).toContain("sideEffect must be none");
  });

  it("warns when a widget handler returns no kind, or the widget has no preview; fails a bad preview", () => {
    const worker = d.files.worker.replace(/return \{ kind: "metric"[^\n]*/, "return { value: done };");
    expect(got({ worker }, "widgets.parity")).toMatchObject({ status: "warn" });
    expect(got({ worker }, "widgets.parity").detail).toContain("does not return a kind");
    const noPreview = m.widgets.map((w: any) => ({ ...w, preview: undefined }));
    expect(got({ manifest: { ...m, widgets: noPreview } }, "widgets.parity").status).toBe("warn");
    const bad = [{ ...m.widgets[0], preview: { kind: "stat" } }];
    expect(got({ manifest: { ...m, widgets: bad } }, "widgets.parity").status).toBe("fail");
  });

  it("does not call a switched-off surface's handler a stray", () => {
    const off = toggleSurface(d, "widget", false);
    expect(check(off, "handlers.parity").status).toBe("pass");
    expect(check(off, "widgets.parity").detail).toBe("There are no widgets.");
    expect(checkReadiness(input(off)).checks.find((c) => c.id === "handlers.parity")!.status).toBe("warn"); // without knownActions they are strays
  });

  it("reads handler names from every way of writing the table", () => {
    expect(workerHandlers(`defineWorker({ async "a.b.v1"(i) {}, 'c.d.v2': async () => {}, "e.f.v10": fn, other: 1 }); call("x.y.v1");`)).toEqual(["a.b.v1", "c.d.v2", "e.f.v10"]);
  });
});

describe("hard-coded colours", () => {
  it("finds hex, rgb and hsl in values, with the line, and ignores selectors, comments and tokens", () => {
    const css = "/* #abc in a comment\n   stays quiet */\n#main { color: var(--ink); }\n.a { color: #FFF; background: rgba(0, 0, 0, .5);\n  border: 1px solid hsl(210 50% 40%); }\n.b { content: \"#\"; grid-area: a1b2c3; }\n.c { fill: #12345678 }";
    expect(hardcodedColors(css)).toEqual([
      { line: 4, value: "#FFF", property: "color" },
      { line: 4, value: "rgba(0, 0, 0, .5)", property: "background" },
      { line: 5, value: "hsl(210 50% 40%)", property: "border" },
      { line: 7, value: "#12345678", property: "fill" },
    ]);
    for (const b of BLUEPRINTS) expect(hardcodedColors(draftOf(b.id).files.styles), b.id).toEqual([]);
  });

  it("the readiness check and the problems list both name the line", () => {
    const d = setFile(draftOf("live"), "styles", `${draftOf("live").files.styles}\n.x { color: #ff0000; }\n`);
    const c = check(d, "styles.tokens");
    expect(c).toMatchObject({ status: "warn" });
    expect(c.detail).toMatch(/^Line \d+: color uses #ff0000\./);
    const issue = validateDraft(d).find((i) => i.code === "styles.color")!;
    expect(issue).toMatchObject({ severity: "warn", path: "files.styles" });
    expect(issue.message).toContain("#ff0000");
    expect(check(toggleSurface(d, "main", false), "styles.tokens").detail).toBe("There is no view to style.");
  });
});
