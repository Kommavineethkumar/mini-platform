// @vitest-environment happy-dom
// Page updates on the paired phone, the computer's side (state/phoneUpdates.ts): asked for and published only while a phone that may
// read is paired and Mini is unlocked; "seen" on a phone is the Browser's own, and never more than the person had in front of them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InvokeRequest, InvokeResponse } from "@mini/types";
import { UPDATES_STATUS, parseUpdatesDigest, placeMark, updatesItem } from "../../../../apps/remote/src/pageupdates";

const h = vi.hoisted(() => ({ locked: null as unknown as { value: boolean }, context: null as unknown as { value: { workspace: string } }, taps: new Set<(e: unknown) => void>(), openView: vi.fn() }));
vi.mock("./audience", async () => { const { signal } = await import("@preact/signals"); h.locked = signal(false); return { lockedNow: h.locked }; });
vi.mock("./store", async () => { const { signal } = await import("@preact/signals"); h.context = signal({ workspace: "ws1" }); return { activeContext: h.context, eventTaps: h.taps, openView: h.openView }; });
vi.mock("../api/client", () => ({ api: { invoke: vi.fn() }, req: vi.fn(), explain: (e: unknown) => (e as Error).message }));
const { LOOK_EVERY_MS, SETTLE_MS, WAITING_MS, __resetPhoneUpdatesForTests, phoneUpdatesDigest, takeUpdatesFromPhone, wirePhoneUpdates } = await import("./phoneUpdates");

const NOW = new Date(2026, 11, 24, 12, 0).getTime(), BROWSER = "dev.mini.browser", P = placeMark("ws1");
interface Row { id: string; title: string; what: string; site: string; at: number; link?: string }
let news: Record<string, Row[]>, on: boolean, phones: { devices: object[]; deviceTtlMinutes?: number; scope?: string; active?: boolean } | null, asked: InvokeRequest[], beforeSeen: (() => void) | undefined, fails: string;
const row = (id: string, at: number, over: object = {}): Row => ({ id, title: `Page ${id}`, what: "“New”", site: `${id}.example`, at, link: `https://${id}.example/`, ...over });
const invoke = async (r: InvokeRequest): Promise<InvokeResponse> => {
  asked.push(r);
  if (fails === r.action) return { status: "error", error: { code: "x", message: "It kept changing. Try again." }, invocation: "i" } as unknown as InvokeResponse;
  const ws = (r.context as { workspace: string }).workspace, input = r.input as { ids: string[]; upTo: number };
  if (r.action === "browser.watch.seen.v1") { news[ws] = (news[ws] ?? []).filter((u) => !(input.ids.includes(u.id) && u.at <= input.upTo)); return { status: "ok", output: { changed: input.ids.length }, invocation: "i" } as InvokeResponse; }
  const out = { status: "ok", output: { on, updates: on ? structuredClone(news[ws] ?? []) : [], more: 0, quietUntil: null }, invocation: "i" } as InvokeResponse;
  beforeSeen?.(); beforeSeen = undefined;
  return out;
};
const settle = (ms = 20) => vi.advanceTimersByTimeAsync(ms);
const event = (e: object) => { for (const f of h.taps) f(e); return settle(SETTLE_MS + 20); };
const phone = (params: object) => { takeUpdatesFromPhone({ updates: 1, ...params }); return settle(); };
const ids = () => phoneUpdatesDigest.value?.items.map((u) => u.id);
const seenCalls = () => asked.filter((r) => r.action === "browser.watch.seen.v1").map((r) => r.input);
const pair = async (scope = "full") => { phones = { devices: [{ id: "p", pairedAt: Date.now() }], deviceTtlMinutes: 240, scope }; await event({ type: "remote.state", reason: "device_paired" }); };

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW });
  h.locked.value = false; h.context.value = { workspace: "ws1" }; h.openView.mockClear();
  asked = []; phones = null; on = true; fails = ""; beforeSeen = undefined;
  news = { ws1: [row("a", NOW - 1000), row("b", NOW - 2000, { link: undefined })], ws2: [row("c", NOW - 3000)] };
  wirePhoneUpdates({ phones: async () => { if (!phones) throw new Error("none"); return phones; }, invoke });
  // Wired once for the file: the timer of the look belongs to this test's clock.
  h.context.value = { workspace: "ws0" }; h.context.value = { workspace: "ws1" };
  await settle();
});
afterEach(() => { phones = null; __resetPhoneUpdatesForTests(); vi.useRealTimers(); });

describe("what is published", () => {
  it("nothing, and nothing is asked, with no phone that may read it", async () => {
    await settle(3 * LOOK_EVERY_MS);
    await event({ type: "sidebar.changed", appId: BROWSER });
    for (const scope of ["approvals_only", "selected_apps"]) await pair(scope);
    expect(asked).toEqual([]);
    expect(phoneUpdatesDigest.value).toBeNull();
  });
  it("the list as the Browser gives it, once a phone is paired, and again when the Browser's rows change", async () => {
    await pair();
    expect(phoneUpdatesDigest.value).toEqual({ v: 1, place: P, items: [row("a", NOW - 1000), { ...row("b", NOW - 2000), link: undefined }].map((u) => JSON.parse(JSON.stringify(u))), more: 0, last: null });
    // What the phone reads back is the same, and the workspace is not named.
    expect(parseUpdatesDigest(JSON.parse(JSON.stringify(updatesItem(phoneUpdatesDigest.value!).updates)))).toEqual(phoneUpdatesDigest.value);
    expect(JSON.stringify(phoneUpdatesDigest.value)).not.toContain("ws1");
    expect(UPDATES_STATUS).toBe("core.pageupdates");
    const before = asked.length;
    news.ws1!.unshift(row("d", NOW));
    await event({ type: "sidebar.changed", appId: "dev.mini.notes" });
    expect(asked.length).toBe(before);
    await event({ type: "sidebar.changed", appId: BROWSER });
    expect(ids()).toEqual(["d", "a", "b"]);
  });
  it("reaches a phone that may only read, and goes when the last phone's time is over", async () => {
    await pair("read_only");
    expect(ids()).toEqual(["a", "b"]);
    await settle(241 * 60_000);
    expect(phoneUpdatesDigest.value).toBeNull();
  });
  it("finds a phone that may only read soon after it paired, while its code is waited for", async () => {
    phones = { devices: [], scope: "read_only", active: true };
    await event({ type: "remote.state", reason: "pairing" });
    expect(asked).toEqual([]);
    phones = { devices: [{ id: "p", pairedAt: Date.now() }], deviceTtlMinutes: 240, scope: "read_only", active: true };
    await settle(WAITING_MS);
    expect(ids()).toEqual(["a", "b"]);
  });
  it("goes when the phone is let go of", async () => {
    await pair();
    phones = { devices: [], scope: "full" };
    await event({ type: "remote.state", reason: "pairing" });
    expect(phoneUpdatesDigest.value).toBeNull();
  });
  it("only that there is news while Mini is locked, and nothing is asked", async () => {
    await pair();
    h.locked.value = true;
    const before = asked.length;
    await settle(3 * LOOK_EVERY_MS);
    await phone({ kind: "look" });
    await phone({ kind: "seen", place: P, marks: [{ id: "a", upTo: NOW }] });
    await phone({ kind: "open", place: P, id: "a", cmd: "c1" });
    expect(asked.length).toBe(before);
    expect(h.openView).not.toHaveBeenCalled();
    expect(phoneUpdatesDigest.value).toEqual({ v: 1, place: P, items: [], more: 0, locked: true, last: null });
    h.locked.value = false;
    await settle();
    expect(ids()).toEqual(["a", "b"]);
  });
  it("nothing once the person turned it off", async () => {
    await pair();
    on = false;
    await event({ type: "app.settings", appId: BROWSER, settings: {} });
    expect(phoneUpdatesDigest.value).toBeNull();
  });
  it("of the workspace in front, and lets go of another one's at once", async () => {
    await pair();
    h.context.value = { workspace: "ws2" };
    expect(phoneUpdatesDigest.value).toBeNull();
    await settle();
    expect([ids(), phoneUpdatesDigest.value?.place]).toEqual([["c"], placeMark("ws2")]);
  });
});

describe("what a phone says", () => {
  it("marks pages as seen in the Browser, for every phone and the computer", async () => {
    await pair();
    await phone({ kind: "seen", place: P, marks: [{ id: "a", upTo: NOW - 1000 }, { id: "gone", upTo: NOW }] });
    expect(seenCalls()).toEqual([{ ids: ["a"], upTo: NOW - 1000 }]);
    expect(ids()).toEqual(["b"]);
    // The same mark from the other phone, a moment later: nothing more to do.
    await phone({ kind: "seen", place: P, marks: [{ id: "a", upTo: NOW - 1000 }] });
    expect(seenCalls()).toHaveLength(1);
  });
  it("leaves a page new that changed after the phone showed it", async () => {
    await pair();
    news.ws1![0]!.at = NOW + 60_000;
    await phone({ kind: "seen", place: P, marks: [{ id: "a", upTo: NOW - 1000 }, { id: "b", upTo: NOW - 2000 }] });
    expect(seenCalls()).toEqual([{ ids: ["b"], upTo: NOW - 2000 }, { ids: ["a"], upTo: NOW - 1000 }]);
    expect(ids()).toEqual(["a"]);
  });
  it("does not trust a phone's clock: news counts as seen only as far as the Browser found it", async () => {
    await pair();
    await phone({ kind: "seen", place: P, marks: [{ id: "a", upTo: NOW + 9e9 }] });
    expect(seenCalls()).toEqual([{ ids: ["a"], upTo: NOW - 1000 }]);
  });
  it("marks nothing in a workspace the phone was not shown", async () => {
    await pair();
    h.context.value = { workspace: "ws2" };
    await settle();
    await phone({ kind: "seen", place: P, marks: [{ id: "c", upTo: NOW }] });
    await phone({ kind: "open", place: P, id: "c", cmd: "c1" });
    expect(seenCalls()).toEqual([]);
    expect(h.openView).not.toHaveBeenCalled();
    expect(phoneUpdatesDigest.value?.last).toEqual({ cmd: "c1", ok: false, say: "It is no longer in this list." });
  });
  it("opens a page of the list here once, by the watch's id", async () => {
    await pair();
    await phone({ kind: "open", place: P, id: "b", cmd: "c1" });
    await phone({ kind: "open", place: P, id: "b", cmd: "c1" });
    expect(h.openView.mock.calls).toEqual([[{ appId: BROWSER, viewId: "main", params: { update: "b" } }]]);
    expect(phoneUpdatesDigest.value?.last).toEqual({ cmd: "c1", ok: true, say: "Page b is open on your computer." });
  });
  it("finds a phone that looks before the computer heard of it, and says when a mark was not kept", async () => {
    phones = { devices: [{ id: "p", pairedAt: Date.now() }], scope: "full" };
    await phone({ kind: "look" });
    expect(ids()).toEqual(["a", "b"]);
    fails = "browser.watch.seen.v1";
    await phone({ kind: "seen", place: P, marks: [{ id: "a", upTo: NOW }] });
    expect(phoneUpdatesDigest.value?.last).toMatchObject({ ok: false, say: "It kept changing. Try again." });
  });
  it("reads nothing else", async () => {
    await pair();
    for (const bad of [{}, { kind: "seen", place: P }, { kind: "seen", place: P, marks: [{ id: "a" }] }, { kind: "open", place: P, id: "a b", cmd: "c" }, { kind: "remove", place: P, id: "a" }]) await phone(bad);
    expect(seenCalls()).toEqual([]);
    expect(h.openView).not.toHaveBeenCalled();
  });
});
