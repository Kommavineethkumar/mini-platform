// @vitest-environment happy-dom
// Prompt 46: the private workshop. One team (synthetic people), one disposable catalog, the Triage template.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { patchCapability, setFile, toggleCapability } from "../src/core/edit";
import { unzipStored } from "../src/core/zip";
import { block } from "../src/core/visual";
import type { Draft } from "../src/core/types";
import {
  PrivateCatalog,
  appFromTemplate,
  WorkshopError,
  compareVersions,
  diffCapabilities,
  fixturePreviewConfig,
  freezeDraft,
  runOnFixture,
  sha256Hex,
  type Fixture,
} from "../src/core/workshop";

// The word a host path starts with, as the manifest and the calls write it.
const WS = "${workspace}";

const TEAM = { asha: "member", ben: "maintainer", cy: "member", dee: "viewer" } as const;

/** Synthetic tickets: the fixture the author runs and teammates try. */
const TICKETS: Fixture = {
  name: "five synthetic tickets",
  steps: [
    { action: "triage.score.v1", input: { items: [{ title: "Login loops on Safari", impact: 5, effort: 2 }, { title: "Typo on pricing page", impact: 1, effort: 1 }, { title: "Export times out", impact: 4, effort: 4 }] } },
    { action: "triage.save.v1", input: { items: [{ title: "Login loops on Safari", impact: 5, effort: 2 }] } },
  ],
};

/** A project member turns the Triage template into the team's own app. */
const triageApp = (version = "1.0.0"): Draft =>
  appFromTemplate("triage", { id: "com.support.triage", name: "Support triage", description: "Rank this week's support tickets by impact over effort.", publisherId: "support", publisherName: "Support team", version });

const code = (e: unknown) => (e instanceof WorkshopError ? e.code : String(e));
async function rejects(p: Promise<unknown> | (() => unknown), c: string) {
  try {
    await (typeof p === "function" ? p() : p);
  } catch (e) {
    expect(code(e)).toBe(c);
    return;
  }
  throw new Error(`expected ${c}`);
}

async function submitted(cat: PrivateCatalog, d: Draft, author = "asha") {
  const run = await runOnFixture(d, TICKETS);
  return cat.submit(await freezeDraft(d, author, run));
}

let cat: PrivateCatalog;
beforeEach(() => {
  let t = 1_700_000_000_000;
  cat = new PrivateCatalog("Support", TEAM, () => (t += 1000));
});
afterEach(() => cat.dispose());

describe("the author: template → fixture run → frozen draft", () => {
  it("keeps the template's actions and capabilities, with a visual view Builder can package", () => {
    const d = triageApp();
    expect(d.visual?.blocks.map((b) => b.kind)).toEqual(["Hero", "Card"]);
    expect(d.files.worker).toContain('"triage.score.v1"');
    expect(d.files.worker).not.toMatch(/import|defineWorker/);
    expect(d.capabilities.map((c) => c.id)).toEqual(["storage.kv", "host.fs"]);
  });

  it("runs the triage app on fixture data in the preview", async () => {
    const run = await runOnFixture(triageApp(), TICKETS);
    expect(run.passed).toBe(true);
    expect((run.steps[0].output as any).ranked.map((t: any) => t.title)).toEqual(["Login loops on Safari", "Typo on pricing page", "Export times out"]);
    expect(run.steps[1].output).toEqual({ path: "triage.md", count: 1 });
  });

  it("will not freeze a draft whose fixture run failed", async () => {
    const broken = setFile(triageApp(), "worker", triageApp().files.worker.replace("Nothing to save", "x").replace('"triage.save.v1"(input, ctx) {', '"triage.save.v1"(input, ctx) { throw new Error("boom");'));
    const run = await runOnFixture(broken, TICKETS);
    expect(run.passed).toBe(false);
    expect(run.steps[1]).toMatchObject({ ok: false, error: expect.stringContaining("boom") });
    await rejects(freezeDraft(broken, "asha", run), "fixture.failed");
  });

  it("freezes the exact package bytes, hashed, and later edits do not change the submission", async () => {
    const d = triageApp();
    const sub = await submitted(cat, d);
    const f = sub.frozen;
    expect(f.sha256).toBe(await sha256Hex(f.bytes));
    expect(Object.isFrozen(f) && Object.isFrozen(f.draft) && Object.isFrozen(f.capabilities)).toBe(true);
    d.name = "Edited after submit";
    d.capabilities.push({ id: "net.fetch", reason: "x", hosts: ["*"] });
    expect(f.name).toBe("Support triage");
    expect(f.capabilities.map((c) => c.id)).toEqual(["storage.kv", "host.fs"]);
    expect(() => (f.draft.capabilities as any).push({ id: "vault", reason: "" })).toThrow();
  });

  it("viewers cannot submit, and one pending submission per app", async () => {
    const run = await runOnFixture(triageApp(), TICKETS);
    await rejects(async () => cat.submit(await freezeDraft(triageApp(), "dee", run)), "forbidden");
    await rejects(async () => cat.submit(await freezeDraft(triageApp(), "mallory", run)), "not_in_team");
    await submitted(cat, triageApp());
    await rejects(submitted(cat, triageApp("1.0.1"), "cy"), "already_pending");
  });
});

describe("review shows the version, package contents and capabilities; only approval reaches the catalog", () => {
  it("shows the maintainer what is being approved", async () => {
    const sub = await submitted(cat, triageApp());
    const v = cat.reviewView(sub.id, "ben");
    expect(v).toMatchObject({ name: "Support triage", version: "1.0.0", approvedVersion: null, author: "asha", sha256: sub.frozen.sha256 });
    expect(v.contents.map((c) => c.path)).toEqual(Object.keys(unzipStored(sub.frozen.bytes)).sort());
    expect(v.contents.map((c) => c.path)).toEqual(expect.arrayContaining(["manifest.json", "worker.js", "ui/index.html"]));
    expect(v.capabilities.map((c) => [c.id, c.change])).toEqual([["storage.kv", "new"], ["host.fs", "new"]]);
    expect(v.capabilities[1].sentence).toMatch(/workspace/i);
    expect(v.mustAcknowledge).toEqual(["storage.kv", "host.fs"]);
    expect(v.fixtureRun.passed).toBe(true);
    expect(() => cat.reviewView(sub.id, "cy")).toThrow(/maintainer/);
  });

  it("nothing is installable or listed before approval", async () => {
    const sub = await submitted(cat, triageApp());
    expect(cat.listing("cy")).toEqual([]);
    await rejects(cat.install("com.support.triage", "cy"), "not_approved");
    expect(cat.installed("cy")).toEqual({});
    expect(sub.status).toBe("pending");
  });

  it("the gate: maintainer only, not the author, every new permission acknowledged, bytes unchanged", async () => {
    const sub = await submitted(cat, triageApp());
    await rejects(cat.decide(sub.id, "cy", { decision: "approve", acknowledged: ["storage.kv", "host.fs"] }), "forbidden");
    const own = new PrivateCatalog("Solo", { ben: "maintainer" });
    const ownSub = await submitted(own, triageApp(), "ben");
    await rejects(own.decide(ownSub.id, "ben", { decision: "approve", acknowledged: ["storage.kv", "host.fs"] }), "self_review");
    await rejects(cat.decide(sub.id, "ben", { decision: "approve", acknowledged: ["storage.kv"] }), "acknowledge_required");
    expect(cat.listing("ben")).toEqual([]);
    const ok = await cat.decide(sub.id, "ben", { decision: "approve", acknowledged: ["storage.kv", "host.fs"] });
    expect(ok.status).toBe("approved");
    expect(cat.listing("dee")).toEqual([expect.objectContaining({ appId: "com.support.triage", version: "1.0.0", approvedBy: "ben", sha256: sub.frozen.sha256 })]);
    await rejects(cat.decide(sub.id, "ben", { decision: "reject", reason: "late" }), "not_pending");
  });

  it("refuses bytes that changed after submission", async () => {
    // Build a frozen-looking draft whose bytes were swapped after hashing.
    const run = await runOnFixture(triageApp(), TICKETS);
    const real = await freezeDraft(triageApp(), "asha", run);
    const bytes = real.bytes.slice();
    bytes[bytes.length - 30] ^= 0xff;
    const forged = Object.freeze({ ...real, bytes });
    const sub = cat.submit(forged);
    await rejects(cat.decide(sub.id, "ben", { decision: "approve", acknowledged: ["storage.kv", "host.fs"] }), "tampered");
    expect(cat.listing("ben")).toEqual([]);
  });

  it("installing the approved build hands the shell its normal install message", async () => {
    const sub = await submitted(cat, triageApp());
    await cat.decide(sub.id, "ben", { decision: "approve", acknowledged: ["storage.kv", "host.fs"] });
    const r = await cat.install("com.support.triage", "cy");
    expect(r.version).toBe("1.0.0");
    expect(r.message).toMatchObject({ type: "mini.builder.install", name: "Support triage" });
    const bytes = Uint8Array.from(atob(r.message.base64), (ch) => ch.charCodeAt(0));
    expect(await sha256Hex(bytes)).toBe(sub.frozen.sha256);
    expect(cat.installed("cy")).toEqual({ "com.support.triage": "1.0.0" });
    await rejects(cat.install("com.support.triage", "dee"), "forbidden");
  });
});

describe("a teammate tries the app without installing an unapproved draft", () => {
  it("boots the pending draft in the sandboxed preview with fixture data and installs nothing", async () => {
    const sub = await submitted(cat, triageApp());
    const api = cat.tryOut(sub.id, "cy");
    const out: any = await api.run("triage.score.v1", TICKETS.steps[0].input);
    expect(out.ranked[0].title).toBe("Login loops on Safari");
    await api.run("triage.save.v1", TICKETS.steps[1].input);
    expect(api.state.fs.get("triage.md")).toContain("Login loops on Safari");
    expect(cat.installed("cy")).toEqual({});
    expect(cat.listing("cy")).toEqual([]);
    expect(sub.status).toBe("pending");
    // A viewer may try too; a stranger may not.
    expect(() => cat.tryOut(sub.id, "dee")).not.toThrow();
    expect(() => cat.tryOut(sub.id, "mallory")).toThrow(/not on the Support team/);
  });
});

describe("previews can't reach live project data", () => {
  const LIVE = "https://portal.example.internal/api/v1/projects/p1/tickets";
  let realFetch: typeof fetch;
  beforeEach(() => {
    realFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => new Response("live data")) as unknown as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  /** A draft that tries hard: lists the Portal host, its declared scoring action fetches it, and a button is bound to a connected Portal action. */
  function greedy(): Draft {
    let d = patchCapability(toggleCapability(triageApp("2.0.0"), "net.fetch", true), "net.fetch", { hosts: ["portal.example.internal"], reason: "Read live tickets" });
    const live = `async "triage.score.v1"(input, ctx) {\n    if (input && input.live) return await ctx.cap("net.fetch", "request", { method: "GET", url: ${JSON.stringify(LIVE)} });`;
    expect(d.files.worker).toContain(`async "triage.score.v1"(input) {`);
    d = setFile(d, "worker", d.files.worker.replace(`async "triage.score.v1"(input) {`, live));
    d = toggleCapability(d, "actions.invoke", true);
    return { ...d, visual: { ...d.visual!, blocks: [...d.visual!.blocks, { ...block("Button"), action: "portal.tickets.list.v1" }] } };
  }

  it("has no host URL, token or real workspace in its settings", () => {
    const cfg = fixturePreviewConfig(greedy(), { kv: {} });
    const flat = JSON.stringify(cfg);
    expect(flat).not.toMatch(/token|hostUrl|Bearer/i);
    expect(cfg.context.workspace).toBe("local:preview");
    expect(cfg.endpointUp).toBe(false);
  });

  it("answers a fetch of the Portal with the pretend 503, and connected actions with simulated data, never calling fetch", async () => {
    const sub = await submitted(cat, greedy());
    const api = cat.tryOut(sub.id, "cy");
    expect(await api.run("triage.score.v1", { live: true })).toMatchObject({ status: 503 });
    expect(await api.run("portal.tickets.list.v1", {})).toMatchObject({ sample: true });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

describe("maintaining the app: v2", () => {
  async function v1Approved() {
    const s = await submitted(cat, triageApp("1.0.0"));
    await cat.decide(s.id, "ben", { decision: "approve", acknowledged: ["storage.kv", "host.fs"] });
    await cat.install("com.support.triage", "cy");
  }
  const v2WithFetch = () => patchCapability(toggleCapability(triageApp("2.0.0"), "net.fetch", true), "net.fetch", { hosts: ["tickets.example.internal"], reason: "Pull this week's tickets" });

  it("a new permission on v2 requires fresh review, named explicitly", async () => {
    await v1Approved();
    const s = await submitted(cat, v2WithFetch());
    const v = cat.reviewView(s.id, "ben");
    expect(v.approvedVersion).toBe("1.0.0");
    expect(v.capabilities.map((c) => [c.id, c.change])).toEqual([["storage.kv", "unchanged"], ["host.fs", "unchanged"], ["net.fetch", "new"]]);
    expect(v.mustAcknowledge).toEqual(["net.fetch"]);
    // v1's approval does not carry over: re-acknowledging only v1's permissions is refused.
    await rejects(cat.decide(s.id, "ben", { decision: "approve", acknowledged: ["storage.kv", "host.fs"] }), "acknowledge_required");
    expect(cat.listing("cy")[0].version).toBe("1.0.0");
    expect((await cat.install("com.support.triage", "cy")).version).toBe("1.0.0");
    await cat.decide(s.id, "ben", { decision: "approve", acknowledged: ["net.fetch"] });
    expect((await cat.install("com.support.triage", "cy")).version).toBe("2.0.0");
  });

  it("a widened permission counts as changed (read-only folder → read and change)", () => {
    const { lines } = diffCapabilities([{ id: "host.fs", reason: "", roots: [WS], mode: "rw" }], [{ id: "host.fs", reason: "", roots: [WS], mode: "r" }]);
    expect(lines[0].change).toBe("changed");
  });

  it("a failed review leaves v1 intact and tells the author why", async () => {
    await v1Approved();
    const before = cat.listing("ben");
    const s = await submitted(cat, v2WithFetch());
    await rejects(cat.decide(s.id, "ben", { decision: "reject", reason: "   " }), "reason_required");
    await cat.decide(s.id, "ben", { decision: "reject", reason: "net.fetch to tickets.example.internal is not needed; paste tickets instead." });
    expect(cat.listing("ben")).toEqual(before);
    expect(cat.installed("cy")).toEqual({ "com.support.triage": "1.0.0" });
    expect((await cat.install("com.support.triage", "cy")).version).toBe("1.0.0");
    expect(cat.mySubmissions("asha").at(-1)).toMatchObject({ version: "2.0.0", status: "rejected", decision: { by: "ben", reason: expect.stringContaining("paste tickets instead") } });
    // The author fixes it and resubmits as a new frozen build.
    const fixed = await submitted(cat, triageApp("2.0.1"));
    expect(cat.reviewView(fixed.id, "ben").mustAcknowledge).toEqual([]);
  });

  it("versions must move forward", async () => {
    await v1Approved();
    await rejects(submitted(cat, triageApp("1.0.0")), "version.not_newer");
    expect(compareVersions("1.10.0", "1.9.9")).toBe(1);
    expect(() => compareVersions("1.0", "1.0.0")).toThrow(WorkshopError);
  });

  it("the author can withdraw a pending draft; nobody else can", async () => {
    const s = await submitted(cat, triageApp());
    expect(() => cat.withdraw(s.id, "ben")).toThrow(/author/);
    cat.withdraw(s.id, "asha");
    expect(cat.pending()).toEqual([]);
    await rejects(cat.decide(s.id, "ben", { decision: "approve", acknowledged: [] }), "not_pending");
  });
});
