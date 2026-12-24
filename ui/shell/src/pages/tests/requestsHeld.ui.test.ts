// @vitest-environment happy-dom
// Round two hundred and ninety-eight: the Requests page never loses a request it showed. The page reads the host's newest 200
// requests (its default for that read) and read them again on every request.created and request.decided, putting the read in
// place of what it showed; so with 200 decided on the Decided tab, a new request arriving pushed the oldest out of the read and
// its row vanished, and a request picked far down left the detail. Round two hundred and ninety-five fixed the same thing in
// Activity. Now each read is merged into what the page holds by id (`mergeRequests`): the read's requests in their place, a held
// request past a full read kept with its very object, and a read that is not full taken as the whole list.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, options, render, type VNode } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";
import { api } from "../../api/client";
import { RequestsPage } from "../requests";
import { mergeRequests, REQUESTS_READ_MAX } from "../requests/logic";
import { pendingRequests } from "../../state";
import type { PageProps } from "../common/shell";

const MIN = 60_000;
const T0 = Date.now() - 3 * 86_400_000;
/** Decided request `i`, made `i` minutes after T0 (so a higher `i` is newer), decided a second later. */
const req = (i: number, o: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: `req_${i}`, kind: "action", action: "notes.create.v1", actor: { kind: "agent", runId: `run_${i}`, appId: "dev.mini.agent" },
  appId: "dev.mini.notes", summary: `Request ${i}`, detail: {}, risk: "low", status: i % 3 ? "allowed" : "denied",
  decision: i % 3 ? "allow_once" : "deny", limits: {}, createdAt: T0 + i * MIN, decidedAt: T0 + i * MIN + 1000, expiresAt: T0 + i * MIN + 60_000,
  routedTo: "user", decidedBy: "you", ...o,
}) as ApprovalRequest;
/** A waiting request `i`, made now, expiring in ten minutes. */
const waitingReq = (i: number, at = Date.now()): ApprovalRequest =>
  req(i, { status: "pending", decision: undefined, decidedAt: undefined, decidedBy: undefined, createdAt: at, expiresAt: Date.now() + 10 * MIN });

/** The host's store: every request ever made. */
let store: ApprovalRequest[] = [];
let readsDone = 0;
/** As the host reads them: newest first, at most `REQUESTS_READ_MAX`, the waiting ones alone for `pending`. */
const hostRead = (status: string) => structuredClone(store.filter((r) => status !== "pending" || r.status === "pending")
  .sort((a, b) => b.createdAt - a.createdAt).slice(0, REQUESTS_READ_MAX));

let root: HTMLElement;
let rowsDrawn = 0;
const before = options.diffed;
beforeEach(() => {
  readsDone = 0;
  vi.spyOn(api, "requests").mockImplementation(async (status = "pending") => { const r = hostRead(status); readsDone++; return r; });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
  root = document.createElement("div"); document.body.appendChild(root);
  rowsDrawn = 0;
  options.diffed = (v: VNode) => { if (v.type === "button" && (v.props as Record<string, unknown>).class === "row") rowsDrawn++; before?.(v); };
});
afterEach(() => { options.diffed = before; act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); pendingRequests.value = []; });

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
/** Wait, a task at a time and for at most `ms`, until `done`. */
const until = async (done: () => boolean, ms = 5000) => { const end = Date.now() + ms; while (!done() && Date.now() < end) await flush(); expect(done()).toBe(true); };
const rows = () => [...root.querySelectorAll<HTMLButtonElement>("button.row")];
/** Each row's summary, the second line of its words. */
const summaries = () => rows().map((b) => b.children[1]?.children[1]?.textContent ?? "");
const tab = (name: string) => [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === name);
const detailTitle = () => root.querySelector("h2.t-title")?.textContent ?? "";
const page = () => h(RequestsPage, { navigate() {}, openApp() {}, toast() {}, params: {} } as unknown as PageProps);
/** A live change as the shell hears it: the store's read of what waits again, which reads the page again; waits for that read. */
const live = async () => {
  const n = readsDone;
  act(() => { pendingRequests.value = hostRead("pending"); });
  await until(() => readsDone > n);
  await flush(); await flush();
};
/** The page open on Decided with every decided row drawn. */
const openDecided = async (n: number) => {
  act(() => { render(page(), root); });
  await until(() => tab("Decided") !== undefined && readsDone > 0);
  act(() => { tab("Decided")?.click(); });
  await until(() => rows().length === n);
};
/** Every summary once, and those of `was` all still there. */
const keptAll = (was: string[]) => {
  const now = summaries();
  expect(new Set(now).size).toBe(now.length);
  expect(was.filter((s) => !now.includes(s))).toEqual([]);
};

describe("merging a read of the requests into those the page holds", () => {
  const read = (ids: number[]) => ids.map((i) => req(i));
  const full = (from: number) => read(Array.from({ length: REQUESTS_READ_MAX }, (_, k) => from - k));

  it("takes a read that is not full as the whole list, so a request the host no longer has goes", () => {
    const held = read([5, 4, 3, 2, 1]);
    const next = read([5, 3, 1]);
    expect(mergeRequests(held, next)).toBe(next);
    expect(mergeRequests(undefined, next)).toBe(next);
    expect(mergeRequests([], full(300))).toHaveLength(REQUESTS_READ_MAX);
  });

  it("keeps a held request past a full read, with its very object, newest first and each once", () => {
    const held = full(300); // 300 down to 101
    const next = full(305); // 305 down to 106: 101 to 105 pushed out
    const out = mergeRequests(held, next);
    expect(out).toHaveLength(REQUESTS_READ_MAX + 5);
    expect(out.map((r) => r.id)).toEqual(Array.from({ length: REQUESTS_READ_MAX + 5 }, (_, k) => `req_${305 - k}`));
    for (const r of out.slice(REQUESTS_READ_MAX)) expect(held).toContain(r);
    // The read's requests are the read's (a decision changes one), never the held ones.
    for (const r of out.slice(0, REQUESTS_READ_MAX)) expect(next).toContain(r);
    // The same read again changes nothing held.
    expect(mergeRequests(out, next)).toEqual(out);
  });

  it("drops a held request newer than a full read's oldest that the read lacks, as the host no longer has it", () => {
    const held = full(300);
    const next = full(301).filter((r) => r.id !== "req_250");
    next.push(req(100)); // still full
    const out = mergeRequests(held, next);
    expect(out.map((r) => r.id)).not.toContain("req_250");
    expect(new Set(out.map((r) => r.id)).size).toBe(out.length);
  });

  it("keeps a held waiting request past a full read only while what waits still lists it, as that read has it", () => {
    const old = { ...req(50), status: "pending", decision: undefined } as ApprovalRequest;
    const held = [...full(300), old];
    const next = full(310);
    const again = { ...old, summary: "Request 50, as the store has it" };
    expect(mergeRequests(held, next, [again]).at(-1)).toBe(again);
    expect(mergeRequests(held, next, []).map((r) => r.id)).not.toContain("req_50");
  });
});

describe("the Requests page, with more requests than one read brings", () => {
  it("shows every request that waits, the oldest too, from the first read on", async () => {
    store = Array.from({ length: 400 }, (_, i) => waitingReq(i, Date.now() - (400 - i) * 1000));
    pendingRequests.value = structuredClone(store);
    act(() => { render(page(), root); });
    await until(() => rows().length === 400);
    expect(root.querySelector("h1")?.nextElementSibling?.textContent).toContain("400");
    expect(summaries()).toContain("Request 0");
  });

  it("keeps every decided row it showed when a new request arrives and is decided, drawing no old row again", async () => {
    store = Array.from({ length: REQUESTS_READ_MAX }, (_, i) => req(i + 1));
    await openDecided(REQUESTS_READ_MAX);
    const shown = summaries();
    expect(shown).toHaveLength(REQUESTS_READ_MAX);
    // A request arrives: the host's newest 200 no longer hold the oldest decided one, which stays on the page.
    store.push(waitingReq(1000));
    rowsDrawn = 0;
    await live();
    expect(rows()).toHaveLength(REQUESTS_READ_MAX);
    keptAll(shown);
    expect(rowsDrawn).toBe(0);
    // It is decided: one more row, on top, and every row shown before still there, once.
    store = store.map((r) => (r.id === "req_1000" ? { ...r, status: "allowed", decision: "allow_once", decidedAt: Date.now(), decidedBy: "you" } as ApprovalRequest : r));
    rowsDrawn = 0;
    await live();
    await until(() => rows().length === REQUESTS_READ_MAX + 1);
    expect(summaries()[0]).toBe("Request 1000");
    keptAll(shown);
    // The new row, and the row that was first, which no longer shows on the right; no other.
    expect(rowsDrawn).toBeLessThanOrEqual(2);
  });

  it("keeps the rows shown as many arrive one after another, each once", async () => {
    store = Array.from({ length: REQUESTS_READ_MAX }, (_, i) => req(i + 1));
    await openDecided(REQUESTS_READ_MAX);
    const shown = summaries();
    for (let k = 0; k < 25; k++) {
      const at = Date.now() + k;
      store.push({ ...waitingReq(2000 + k, at), status: "denied", decision: "deny", decidedAt: at, decidedBy: "you" } as ApprovalRequest);
      await live();
    }
    await until(() => rows().length === REQUESTS_READ_MAX + 25);
    keptAll(shown);
    expect(summaries().slice(0, 25)).toEqual(Array.from({ length: 25 }, (_, k) => `Request ${2024 - k}`));
  });

  it("keeps a request picked far down on the right when newer ones push it out of the read", async () => {
    store = Array.from({ length: REQUESTS_READ_MAX }, (_, i) => req(i + 1));
    await openDecided(REQUESTS_READ_MAX);
    const last = rows().at(-1);
    expect(last).toBeDefined();
    act(() => { last?.click(); });
    expect(detailTitle()).toBe("Request 1");
    for (let k = 0; k < 3; k++) { store.push(waitingReq(3000 + k, Date.now() + k)); await live(); }
    expect(detailTitle()).toBe("Request 1");
    expect(rows().at(-1)?.getAttribute("aria-current")).toBe("true");
  });

  it("lets go of what the host no longer has once a read is not full", async () => {
    store = Array.from({ length: 30 }, (_, i) => req(i + 1));
    await openDecided(30);
    store = store.filter((r) => r.id !== "req_7");
    await live();
    await until(() => rows().length === 29);
    expect(summaries()).not.toContain("Request 7");
  });

  it("keeps an older request still waiting on Waiting, and lets it go once it no longer waits", async () => {
    // One waiting request older than the newest 200: the page's own read never brings it, but what waits does.
    store = [waitingReq(5, T0 + 5 * MIN), ...Array.from({ length: REQUESTS_READ_MAX }, (_, i) => req(i + 10))];
    act(() => { pendingRequests.value = hostRead("pending"); });
    act(() => { render(page(), root); });
    await until(() => readsDone > 0);
    await flush();
    // The page's read does not reach it, and the shell's read of what waits does.
    expect(summaries()).toContain("Request 5");
    // A Waiting list that showed a request keeps it while it waits.
    store = [...Array.from({ length: REQUESTS_READ_MAX - 1 }, (_, i) => req(i + 10)), waitingReq(5, T0 + 5 * MIN)];
    await live();
    await until(() => summaries().includes("Request 5"));
    store.push(req(900), req(901));
    await live();
    expect(summaries()).toEqual(["Request 5"]);
    store = store.map((r) => (r.id === "req_5" ? { ...r, status: "allowed", decision: "allow_once", decidedAt: Date.now() } as ApprovalRequest : r));
    await live();
    await until(() => rows().length === 0);
  });
});
