import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { checkManifest } from "@mini/sdk/vite";
import { validateSurfaces } from "@mini/types";
import type { WorkerCtx } from "@mini/sdk/worker";
import manifest from "../manifest.json";
import worker from "../src/worker";
import {
  applyFocusInput, categorizeActions, connExplain, disconnectedMessage, friendlyError, isUnreachable, pillState, coerceForm, deviceName, iconDataUrl, initialValues, layoutFor, liveStatus, needsConfirm, normalizePref,
  normalizeSnapshot, pairCodeFrom, resolveTarget, schemaFields, shortcutsWidget, statusLine, stripPairCode, summarize, togglePin,
  PINS_KEY, SUMMARY_KEY, STATUS_MAX_CHARS,
  controllableApps,
} from "../src/model";
import { ICONS } from "@mini/kit";
import { AGENT, NOTES, REMOTE, TERMINAL, snapshot } from "./fixtures";
import { splitScrub } from "../src/ui/TouchBar";

function ctx(store = new Map<string, unknown>()) {
  const c: WorkerCtx = {
    actor: { kind: "user" }, context: { workspace: "local:one" }, settings: {}, log() {},
    invoke: async () => { throw new Error("unexpected"); },
    async cap(cap: string, op: string, args: any): Promise<any> {
      if (cap !== "storage.kv") throw new Error(`unexpected ${cap}`);
      if (op === "get") return { value: store.get(args.key) };
      if (op === "set") { store.set(args.key, args.value); return {}; }
      throw new Error(`unexpected ${op}`);
    },
  };
  return Object.assign(c, { store });
}

describe("manifest", () => {
  it("is valid and declares the Remote contract", () => {
    expect(checkManifest(manifest)).toEqual([]);
    expect(validateSurfaces(manifest as never, manifest.capabilities.map((c) => c.id))).toBeNull();
    expect(manifest).toMatchObject({ id: "dev.mini.remote", name: "Remote", version: expect.stringMatching(/^1\.\d+\.\d+$/), category: "productivity", entry: { ui: "ui/index.html", worker: "worker.js" }, roles: ["desktop", "server"] });
    expect(manifest.views[0]).toMatchObject({ id: "main", keepAlive: true, default: "dock", slots: ["dock", "pane", "full-page", "sidebar-panel", "window"] });
    expect(manifest.capabilities.map((c) => c.id).sort()).toEqual(["actions.invoke", "activity.read", "notify", "shell.views", "storage.kv"]);
    const fx = Object.fromEntries(manifest.actions.map((a) => [a.id, [a.handler, a.sideEffect]]));
    expect(fx).toEqual({ "remote.focus.v1": ["ui", "local"], "remote.launcher.buttons.v1": ["worker", "none"], "remote.launcher.search.v1": ["worker", "none"], "remote.pages.list.v1": ["worker", "none"], "remote.pin.v1": ["worker", "local"], "remote.status.v1": ["worker", "none"], "remote.widget.status.v1": ["worker", "none"] });
    expect(manifest.topbar.actions[0]).toMatchObject({ id: "follow", icon: "cursor", action: "remote.focus.v1", input: { followActive: true } });
    expect(manifest.surfaces[0]).toMatchObject({ type: "status", action: "remote.status.v1", placement: ["topbar", "sidebar-footer"], defaultOn: false, refreshSec: 10, needs: ["storage.kv"] });
    expect(checkWidgetData(manifest.widgets[0].preview)).toBeNull();
    expect(manifest.settings.map((s) => [s.key, s.default])).toEqual([["followActiveByDefault", true], ["showTopbarActivities", true], ["hapticFeedback", true], ["requestDetails", true], ["labsPocket", false]]);
    expect(ICONS[manifest.topbar.actions[0].icon as keyof typeof ICONS]).toBeTruthy();
  });
});

describe("Touch Bar target", () => {
  it("follows the active app and never targets Remote itself", () => {
    const s = snapshot();
    expect(resolveTarget(s, { appId: null, followActive: true })).toMatchObject({ app: { id: "dev.mini.notes" }, following: true });
    const self = snapshot({}, { activeAppId: "dev.mini.remote", openViews: [{ id: "r", appId: "dev.mini.remote", viewId: "main", slot: "window", focused: true }, { id: "t", appId: "dev.mini.terminal", viewId: "main", slot: "pane", focused: false }] });
    expect(resolveTarget(self, { appId: null, followActive: true }).app?.id).toBe("dev.mini.terminal");
    expect(resolveTarget(self, { appId: "dev.mini.remote", followActive: false }).app?.id).toBe("dev.mini.terminal");
    const none = snapshot({}, { activeAppId: null, openViews: [] });
    expect(resolveTarget(none, { appId: null, followActive: true }).app?.id).toBe("dev.mini.agent");
  });

  it("stays on a pinned app while it is installed, then falls back to following", () => {
    const s = snapshot();
    expect(resolveTarget(s, { appId: "dev.mini.terminal", followActive: false })).toMatchObject({ app: { id: "dev.mini.terminal" }, following: false });
    expect(resolveTarget(s, { appId: "dev.mini.gone", followActive: false })).toMatchObject({ app: { id: "dev.mini.notes" }, following: true });
  });

  it("applies remote.focus.v1 input", () => {
    const p = normalizePref(undefined);
    expect(p).toEqual({ appId: null, followActive: true });
    const locked = applyFocusInput(p, { appId: "dev.mini.notes" });
    expect(locked).toEqual({ appId: "dev.mini.notes", followActive: false });
    expect(applyFocusInput(locked, { followActive: true })).toEqual({ appId: "dev.mini.notes", followActive: true });
    expect(applyFocusInput(locked, { appId: null })).toEqual({ appId: null, followActive: true });
    expect(applyFocusInput(p, { appId: "dev.mini.remote" })).toEqual(p);
    expect(normalizePref({ appId: "dev.mini.remote", followActive: false })).toEqual({ appId: null, followActive: true });
    expect(applyFocusInput(p, { followSource: "relay" })).toEqual({ appId: null, followActive: true, followSource: "relay" });
    expect(applyFocusInput({ appId: null, followActive: true, followSource: "relay" }, { followSource: "host" })).toEqual({ appId: null, followActive: true });
  });

  it("lets Touch Bar choose between following the host machine or Mini Relay app views", () => {
    const s = snapshot({
      relayShell: {
        relaySession: "mrs_1",
        activeAppId: "dev.mini.terminal",
        focusedItemId: "rv1",
        openViews: [{ id: "rv1", appId: "dev.mini.terminal", viewId: "main", slot: "pane", title: "Relay zsh", focused: true }],
        followHostApps: false,
      },
    });
    expect(resolveTarget(s, { appId: null, followActive: true })).toMatchObject({
      app: { id: "dev.mini.notes" },
      following: true,
      source: "host",
    });
    expect(resolveTarget(s, { appId: null, followActive: true, followSource: "relay" })).toMatchObject({
      app: { id: "dev.mini.terminal" },
      following: true,
      source: "relay",
    });
    // Falls back to host source when no Relay session is active.
    expect(resolveTarget(snapshot(), { appId: null, followActive: true, followSource: "relay" })).toMatchObject({
      app: { id: "dev.mini.notes" },
      following: true,
      source: "host",
    });
  });
});

describe("action layout", () => {
  it("splits top-bar, pinned, one-tap and input actions and hides widget feeds", () => {
    const l = categorizeActions(NOTES, { "dev.mini.notes": ["notes.purge.v1"] });
    expect(l.topbar.map((t) => t.topbar.id)).toEqual(["new"]);
    expect(l.topbar[0].action?.id).toBe("notes.create.v1");
    expect(l.pinned.map((a) => a.id)).toEqual(["notes.purge.v1"]);
    expect(l.quick.map((a) => a.id)).toEqual(["notes.sync.v1"]);
    expect(l.inputs.map((a) => a.id)).toEqual(["notes.create.v1", "notes.search.v1"]);
    expect(l.all.map((a) => a.id)).not.toContain("notes.widget.pinned.v1");
    expect(categorizeActions(null).all).toEqual([]);
  });

  it("puts shown top-bar actions first and leaves bar actions out of the one-tap list", () => {
    const l = categorizeActions(TERMINAL, {});
    expect(l.topbar.map((t) => [t.topbar.id, !!t.topbar.hidden])).toEqual([["tab", false], ["clear", true]]);
    expect(l.quick).toEqual([]);
  });

  it("asks first for an action made for an agent, and runs one the app describes at once", () => {
    const act = (id: string, previewed?: boolean) => ({ id, title: id, sideEffect: "local" as const, handler: "worker" as const, input: { type: "object", properties: { triggerId: { type: "string" } } }, ...(previewed === undefined ? {} : { previewed }) });
    const l = categorizeActions({ ...NOTES, topbarActions: [], actions: [act("fire", false), act("stop", true), act("older.host")] }, {});
    expect(l.inputs.map((a) => a.id)).toEqual(["fire"]);
    expect(l.quick.map((a) => a.id)).toEqual(["stop", "older.host"]);
  });

  it("sets actions that only read apart, unless they are pinned", () => {
    const read = (id: string, title: string, handler: "worker" | "ui") => ({ id, title, sideEffect: "none" as const, handler });
    const app = { ...NOTES, actions: [...NOTES.actions, read("notes.list.v1", "List notes", "worker"), read("notes.open.v1", "Read the open note", "ui"), read("notes.search.open.v1", "Open search", "ui")] };
    const l = categorizeActions(app, {});
    expect(l.readers.map((a) => a.id)).toEqual(["notes.list.v1", "notes.open.v1"]);
    expect(l.quick.map((a) => a.id)).toEqual(["notes.sync.v1", "notes.purge.v1", "notes.search.open.v1"]);
    const { shown, more } = splitScrub(l);
    expect(shown.some((x) => x.kind === "quick" && x.action.id === "notes.list.v1")).toBe(false);
    expect(more.map((x) => x.kind !== "topbar" && x.action.id).slice(-2)).toEqual(["notes.list.v1", "notes.open.v1"]);
    expect(categorizeActions(app, { [app.id]: ["notes.list.v1"] }).pinned.map((a) => a.id)).toEqual(["notes.list.v1"]);
  });

  it("keeps what was written for agents or for tidying up off the bar, and starts with the word people come with", () => {
    const act = (id: string, title: string) => ({ id, title, sideEffect: "local" as const, handler: "worker" as const, input: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } });
    const app = { ...NOTES, id: "x", topbarActions: [], actions: [act("bot", "Create an agent bot"), act("state", "Read or update bot state"), act("undo", "Take back an import of recipes"), act("ask", "Ask Mini's agent"), act("off", "Delete a dish")] } as unknown as typeof NOTES;
    const l = categorizeActions(app);
    expect(l.everyday.map((a) => a.id)).toEqual(["ask", "bot"]);
    // Still there, in More and in the full list.
    expect(l.all).toHaveLength(5);
  });

  it("leads with what a person would start with, and keeps the rest for More", () => {
    const one = (id: string, title: string, o: object = {}) => ({ id, title, sideEffect: "local" as const, handler: "worker" as const, input: { type: "object", properties: {} }, ...o });
    const needs = (...keys: string[]) => ({ input: { type: "object", required: keys, properties: Object.fromEntries(keys.map((k) => [k, { type: "string" }])) } });
    const actions = [
      one("remind", "Send the morning reminder"), one("see", "See one bill", { sideEffect: "none", ...needs("name") }), one("change", "Change a bill", needs("id")),
      one("paid", "Mark a bill as paid", needs("name")), one("empty", "Empty the bin", { sideEffect: "destructive" }), one("add", "Add a bill", needs("name", "amount")),
      one("undo", "Undo a run", needs("runId")), one("many", "Add several bills", { input: { type: "object", required: ["bills"], properties: { bills: { type: "array" } } } }), one("tab", "Open a new tab", { handler: "ui" }),
    ];
    const app = { ...NOTES, id: "x", topbarActions: [], widgets: [], actions };
    const { shown, more } = splitScrub(categorizeActions(app, {}));
    const ids = (list: typeof shown) => list.map((x) => (x.kind === "topbar" ? x.entry.topbar.id : x.action.id));
    expect(ids(shown)).toEqual(["add", "tab", "paid", "remind"]);
    // Nothing is lost: the bar and More hold every one of them, and so does the deck's list, in the same order.
    expect([...ids(shown), ...ids(more)].sort()).toEqual(actions.map((a) => a.id).sort());
    expect(categorizeActions(app, {}).all.map((a) => a.id).slice(0, 4)).toEqual(["add", "tab", "paid", "remind"]);
    // A pin goes before all of it, whatever it does.
    expect(ids(splitScrub(categorizeActions(app, { x: ["empty"] })).shown)[0]).toBe("empty");
  });

  it("asks before destructive, external and confirm actions", () => {
    expect(needsConfirm({ sideEffect: "destructive" })).toMatch(/can't be undone/);
    expect(needsConfirm({ sideEffect: "external" })).toMatch(/outside Mini/);
    expect(needsConfirm({ sideEffect: "local" })).toBeNull();
    expect(needsConfirm({ sideEffect: "local" }, { confirm: "Clear the screen?" })).toBe("Clear the screen?");
  });

  it("pins and unpins, capped per app", () => {
    let p = togglePin({}, "a", "x.v1");
    p = togglePin(p, "a", "y.v1");
    expect(p).toEqual({ a: ["x.v1", "y.v1"] });
    expect(togglePin(p, "a", "x.v1", true)).toEqual(p);
    expect(togglePin(togglePin(p, "a", "x.v1"), "a", "y.v1")).toEqual({});
    let many = {};
    for (let i = 0; i < 12; i++) many = togglePin(many, "a", `a${i}.v1`);
    expect(() => togglePin(many, "a", "z.v1")).toThrow(/At most 12/);
  });
});

describe("schema forms", () => {
  const schema = {
    type: "object",
    properties: {
      title: { type: "string", minLength: 2, maxLength: 20 },
      count: { type: "integer", minimum: 1, maximum: 10, default: 3 },
      ratio: { type: "number" },
      done: { type: "boolean" },
      mode: { type: "string", enum: ["fast", "slow"] },
      meta: { type: "object" },
      prompt: { type: "string" },
      maybe: { type: ["string", "null"] },
    },
    required: ["mode", "title"],
  };

  it("builds fields with required first", () => {
    const f = schemaFields(schema);
    expect(f.map((x) => [x.key, x.type, x.required])).toEqual([
      ["title", "string", true], ["mode", "enum", true], ["count", "integer", false], ["ratio", "number", false], ["done", "boolean", false],
      ["meta", "json", false], ["prompt", "text", false], ["maybe", "string", false],
    ]);
    expect(f.find((x) => x.key === "mode")!.options).toEqual(["fast", "slow"]);
    expect(initialValues(f)).toMatchObject({ count: "3", done: false, title: "" });
  });

  it("validates and coerces", () => {
    const f = schemaFields(schema);
    const bad = coerceForm(f, { title: "x", mode: "", count: "2.5", ratio: "abc", meta: "{", done: false });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.errors).sort()).toEqual(["count", "meta", "mode", "ratio", "title"]);
    expect(coerceForm(f, { title: "ok", mode: "warp" })).toMatchObject({ ok: false, errors: { mode: expect.stringMatching(/one of/) } });
    expect(coerceForm(f, { title: "ok", mode: "fast", count: "11" })).toMatchObject({ ok: false, errors: { count: expect.stringMatching(/at most 10/) } });
    const good = coerceForm(f, { title: " Plan ", mode: "slow", count: "4", ratio: "0.5", done: true, meta: '{"a":1}', prompt: "hi\n", maybe: "" });
    expect(good).toEqual({ ok: true, input: { title: "Plan", mode: "slow", count: 4, ratio: 0.5, done: true, meta: { a: 1 }, prompt: "hi\n" } });
  });
});

describe("live status and layout", () => {
  it("shows agent runs, activities, sessions and view subtitles", () => {
    const s = snapshot({ agentRuns: [{ id: "r1", title: "Fix tests", status: "running", steps: 3 }], sessions: [{ id: "p1", appId: "dev.mini.terminal", title: "zsh", kind: "pty", status: "running", startedAt: 1 }, { id: "p2", appId: "dev.mini.terminal", title: "bash", kind: "pty", status: "running", startedAt: 2 }] });
    expect(liveStatus(s, AGENT)).toMatchObject({ kind: "agent", text: "Step 3", run: { id: "r1" } });
    expect(liveStatus(s, TERMINAL)).toMatchObject({ kind: "sessions", text: "2 shells running" });
    expect(liveStatus(s, NOTES)).toMatchObject({ kind: "view", text: "Groceries" });
    const withAct = snapshot({}, { activities: [{ key: "dev.mini.notes/sync", appId: "dev.mini.notes", appName: "Notes", id: "sync", kind: "progress", title: "Syncing", progress: 0.5, compact: { text: "Sync 50%" } }] });
    expect(liveStatus(withAct, NOTES)).toMatchObject({ kind: "activity", text: "Sync 50%", progress: 0.5 });
  });

  it("picks strip, deck or mobile", () => {
    expect(layoutFor({ slot: "dock", width: 1200, height: 600 })).toBe("strip");
    expect(layoutFor({ slot: "pane", width: 900, height: 160 })).toBe("strip");
    expect(layoutFor({ slot: "pane", width: 900, height: 700, stripPref: true })).toBe("strip");
    expect(layoutFor({ slot: "pane", width: 900, height: 700 })).toBe("deck");
    expect(layoutFor({ slot: "sidebar-panel", width: 320, height: 700 })).toBe("deck");
    expect(layoutFor({ slot: "window", width: 500, height: 700 })).toBe("mobile");
    expect(layoutFor({ slot: null, width: 1200, height: 900, link: true })).toBe("mobile");
  });

  it("normalizes partial snapshots and renders icons only as image data", () => {
    const s = normalizeSnapshot({ apps: [{ id: "x" }], shell: { agentMode: "bogus" } });
    expect(s.apps[0]).toMatchObject({ id: "x", name: "x", actions: [], widgets: [] });
    expect(s.shell.agentMode).toBe("ask");
    expect(iconDataUrl('<svg viewBox="0 0 16 16"><path d="M0 0"/></svg>')).toMatch(/^data:image\/svg\+xml;utf8,%3Csvg/);
    expect(iconDataUrl("<script>alert(1)</script>")).toBeNull();
    expect(iconDataUrl(`<svg>${"x".repeat(9000)}</svg>`)).toBeNull();
  });
});

describe("pairing links", () => {
  it("reads and strips the pairing code", () => {
    expect(pairCodeFrom({ hash: "#pair=AB12", search: "" })).toBe("AB12");
    expect(pairCodeFrom({ hash: "#code=ZZ", search: "" })).toBe("ZZ");
    expect(pairCodeFrom({ hash: "", search: "?pair=Q1" })).toBe("Q1");
    expect(pairCodeFrom({ hash: "", search: "" })).toBeNull();
    expect(stripPairCode({ pathname: "/remote/rs_1", search: "?pair=Q1&x=1", hash: "#pair=AB" })).toBe("/remote/rs_1?x=1");
  });
  it("names the phone from its browser", () => {
    expect(deviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1")).toBe("Mobile Safari");
    expect(deviceName("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36")).toBe("Android Chrome");
    expect(deviceName("")).toBe("Mobile Remote");
  });
});

describe("worker", () => {
  it("remote.pin.v1 pins and unpins per app in storage.kv", async () => {
    const c = ctx();
    expect(await worker["remote.pin.v1"]({ appId: "dev.mini.notes", actionId: "notes.sync.v1" }, c)).toEqual({ pinnedActions: ["notes.sync.v1"] });
    expect(await worker["remote.pin.v1"]({ appId: "dev.mini.notes", actionId: "notes.create.v1", pinned: true }, c)).toEqual({ pinnedActions: ["notes.sync.v1", "notes.create.v1"] });
    expect(await worker["remote.pin.v1"]({ appId: "dev.mini.terminal", actionId: "terminal.start.v1" }, c)).toEqual({ pinnedActions: ["terminal.start.v1"] });
    expect(await worker["remote.pin.v1"]({ appId: "dev.mini.notes", actionId: "notes.sync.v1", pinned: false }, c)).toEqual({ pinnedActions: ["notes.create.v1"] });
    expect(c.store.get(PINS_KEY)).toEqual({ "dev.mini.notes": ["notes.create.v1"], "dev.mini.terminal": ["terminal.start.v1"] });
    await expect(worker["remote.pin.v1"]({ appId: "", actionId: "x.v1" }, c)).rejects.toThrow(/appId/);
    await expect(worker["remote.pin.v1"]({ appId: "dev.mini.notes", actionId: "x.v1", pinned: "yes" as never }, c)).rejects.toThrow(/pinned/);
    await expect(worker["remote.pin.v1"]({ appId: "dev.mini.remote", actionId: "remote.status.v1" }, c)).rejects.toThrow(/own actions/);
  });

  it("remote.status.v1 is a valid status line of at most 24 characters", async () => {
    const kitIcon = (n: string) => n in ICONS;
    const tints = [undefined, "accent", "ok", "warn", "danger"];
    const check = (o: { text: string; icon: string; tint?: string; tooltip?: string }) => {
      expect([...o.text].length).toBeGreaterThan(0);
      expect([...o.text].length).toBeLessThanOrEqual(STATUS_MAX_CHARS);
      expect(o.text).not.toContain("\n");
      expect(kitIcon(o.icon)).toBe(true);
      expect(tints).toContain(o.tint);
    };
    const c = ctx();
    const empty = await worker["remote.status.v1"]({}, c);
    expect(empty).toMatchObject({ text: "Remote ready", icon: "keyboard" });
    check(empty);
    const long = summarize(snapshot({ apps: [{ ...NOTES, name: "A Remarkably Long Application Name Indeed" }] }), { app: { ...NOTES, name: "A Remarkably Long Application Name Indeed" }, following: true, source: "host" }, {});
    c.store.set(SUMMARY_KEY, long);
    const named = await worker["remote.status.v1"]({}, c);
    check(named);
    expect(named.text.startsWith("Remote · A Remarkably")).toBe(true);
    c.store.set(SUMMARY_KEY, { ...long, needs: 12345 });
    const needs = await worker["remote.status.v1"]({}, c);
    check(needs);
    expect(needs).toMatchObject({ text: "12345 need you", icon: "bell", tint: "warn" });
    c.store.set(SUMMARY_KEY, { ...long, needs: 1 });
    expect((await worker["remote.status.v1"]({}, c)).text).toBe("1 needs you");
    c.store.set(SUMMARY_KEY, { ...long, devices: 2 });
    const paired = await worker["remote.status.v1"]({}, c);
    check(paired);
    expect(paired).toMatchObject({ icon: "qr", tint: "ok" });
    for (let n = 0; n < 40; n++) check(statusLine({ ...long, focusedAppName: "x".repeat(n), needs: n % 3 === 0 ? 10 ** (n % 9) : 0 }));
  });

  it("remote.widget.status.v1 returns valid WidgetData for pins, needs and the empty state", async () => {
    const c = ctx();
    const empty = await worker["remote.widget.status.v1"]({}, c);
    expect(checkWidgetData(empty)).toBeNull();
    expect(empty.kind).toBe("empty");
    c.store.set(PINS_KEY, { "dev.mini.notes": ["notes.sync.v1", "notes.create.v1"] });
    c.store.set(SUMMARY_KEY, summarize(snapshot({ requests: [{ id: "q", kind: "action", summary: "Send mail", risk: "medium", actor: { kind: "agent" }, createdAt: 1, expiresAt: 2 }] }), { app: NOTES, following: true, source: "host" }, { "dev.mini.notes": ["notes.sync.v1", "notes.create.v1"] }));
    const w = await worker["remote.widget.status.v1"]({}, c);
    expect(checkWidgetData(w)).toBeNull();
    expect(w).toMatchObject({ kind: "list", items: [{ title: "1 needs you", tint: "warn" }, { title: "Sync notes", subtitle: "Notes", action: { id: "notes.sync.v1" } }, { title: "Create a note" }] });
    expect([...(w.glance?.text ?? "")].length).toBeLessThanOrEqual(24);
    const many: Record<string, string[]> = {};
    for (let a = 0; a < 10; a++) many[`app${a}`] = Array.from({ length: 12 }, (_, i) => `x${i}.v1`);
    expect(checkWidgetData(shortcutsWidget(many, null))).toBeNull();
  });
});

describe("connection wording", () => {
  it("turns raw network failures into a cause and a next step, and keeps host-written messages", () => {
    for (const raw of [new TypeError("Failed to fetch"), new Error("Load failed"), new Error("NetworkError when attempting to fetch resource."), new Error("")]) {
      expect(friendlyError(raw)).toMatch(/^Can't reach your computer\./);
    }
    expect(friendlyError(Object.assign(new Error("Request failed (429)"), { status: 429 }))).toMatch(/^Too many tries/);
    expect(friendlyError(Object.assign(new Error("boom"), { status: 502 }))).toMatch(/^Mini hit a problem/);
    expect(friendlyError(new Error("Request failed (404)"))).toMatch(/^Mini couldn't finish that/);
    expect(friendlyError(new Error("That code is not valid."))).toBe("That code is not valid.");
  });
  it("says why a phone was disconnected and what to do", () => {
    expect(disconnectedMessage("expired")).toMatch(/access has ended/);
    expect(disconnectedMessage("stopped")).toMatch(/stopped on your computer/);
    expect(disconnectedMessage("revoked")).toMatch(/disconnected from Mini on your computer/);
    for (const r of ["expired", "stopped", "revoked", undefined, "other"]) expect(disconnectedMessage(r)).not.toMatch(/[!]/);
  });
  it("maps the five connection states onto the kit's three and explains every one that is not live", () => {
    expect(["live", "connecting", "reconnecting", "offline", "unpaired"].map((c) => pillState(c as never))).toEqual(["live", "reconnecting", "reconnecting", "offline", "offline"]);
    expect(connExplain("live")).toBeNull();
    expect(connExplain("unpaired")).toBeNull();
    expect(connExplain("connecting")?.title).toMatch(/Connecting/);
    expect(connExplain("reconnecting")?.message).toMatch(/What you press now may not get through/);
    expect(connExplain("offline")?.message).toMatch(/Check that Mini is open/);
    expect(connExplain("offline", "Mini couldn't finish that.")?.message).toBe("Mini couldn't finish that.");
  });
  it("tells a host that could not be reached from a host that answered, even to refuse", () => {
    for (const e of [new TypeError("Failed to fetch"), new Error("Load failed"), new Error("")]) expect(isUnreachable(e)).toBe(true);
    for (const e of [Object.assign(new Error("That code is not valid."), { status: 400 }), Object.assign(new Error("Too many tries"), { status: 429 }), new Error("That code is not valid.")]) expect(isUnreachable(e)).toBe(false);
  });
});

describe("apps to control", () => {
  it("leaves out Remote and a theme, which has nothing to press", () => {
    const theme = { ...NOTES, id: "dev.mini.theme-dusk", name: "Dusk", views: [], actions: [], topbarActions: [], widgets: [], settingsSchema: [] };
    expect(controllableApps(snapshot({ apps: [NOTES, REMOTE, theme] })).map((a) => a.name)).toEqual(["Notes"]);
  });
});
