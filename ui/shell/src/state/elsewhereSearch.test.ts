// Looking for a page in another workspace (labs.pagesacross): what is asked, what is left out, and the check before one opens.
import { describe, expect, it, vi } from "vitest";
import type { ActionInfo, InvokeRequest, InvokeResponse } from "@mini/types";
import { SEARCH_SOURCE_TIMEOUT_MS } from "./crossSearch";
import { BOOKMARKS_READ, ELSEWHERE_MAX, HISTORY_READ, TABS_READ, addressForHere, checkElsewhere, lookElsewhere, lookIn, type LookIn, type PageHit } from "./elsewhereSearch";

const B = "dev.mini.browser";
const act = (id: string, more: Partial<ActionInfo> = {}) => ({ id, appId: B, appName: "Browser", title: id, sideEffect: "none", input: {}, ...more }) as ActionInfo;
const ACTIONS = [act(TABS_READ), act(BOOKMARKS_READ), act(HISTORY_READ)];
const work: LookIn = { context: { workspace: "w" }, label: "Work", actions: ACTIONS };
const home: LookIn = { context: { workspace: "h" }, label: "Home", actions: ACTIONS };
const answers = (by: Record<string, unknown>) => vi.fn(async (r: InvokeRequest): Promise<InvokeResponse> => {
  const out = by[`${r.context?.workspace}:${r.action}`] ?? by[r.action];
  if (out instanceof Error) throw out;
  return { status: "ok", invocation: "i", output: out ?? {} } as InvokeResponse;
});
const page = (id: string, path: string, more = {}) => ({ id, title: `Invoice ${id}`, url: `https://a.test/${path}`, ...more });

describe("looking in one workspace", () => {
  it("asks its Browser's three reads and nothing else, with that workspace's address", async () => {
    const invoke = answers({});
    await lookIn({ ...work, actions: [...ACTIONS, act("notes.search.v1", { appId: "dev.mini.notes" })] }, "invoice", invoke);
    expect(invoke.mock.calls.map(([r]) => [r.action, r.context?.workspace]).sort()).toEqual([[BOOKMARKS_READ, "w"], [HISTORY_READ, "w"], [TABS_READ, "w"]]);
  });
  it("never calls an action that is not read-only, or that another app offers under the name", async () => {
    const invoke = answers({});
    const r = await lookIn({ ...work, actions: [act(TABS_READ, { sideEffect: "local" }), act(BOOKMARKS_READ, { appId: "x.other" })] }, "invoice", invoke);
    expect(invoke).not.toHaveBeenCalled();
    expect(r).toMatchObject({ hits: [], missed: true });
  });
  it("lists open tabs, bookmarks and visits, each address once, open first", async () => {
    const r = await lookIn(work, "invoice", answers({
      [TABS_READ]: { tabs: [page("t", "1"), { id: "o", title: "Other", url: "https://o.test" }] },
      [BOOKMARKS_READ]: { bookmarks: [page("b", "1"), page("c", "2")] },
      [HISTORY_READ]: { entries: [page("v", "1"), page("x", "2"), page("y", "3")] },
    }));
    expect(r.hits.map((h) => [h.kind, h.url])).toEqual([["tab", "https://a.test/1"], ["bookmark", "https://a.test/2"], ["history", "https://a.test/3"]]);
    expect(r.hits.every((h) => h.workspace === "w")).toBe(true);
    expect(r.missed).toBe(false);
  });
  it("leaves out private tabs and bookmarks, the Agent's tabs and visits, and what is not a web page", async () => {
    const r = await lookIn(work, "invoice", answers({
      [TABS_READ]: { tabs: [page("p", "1", { private: true }), page("a", "2", { agent: true }), { id: "n", title: "Invoice", url: "mini://newtab" }] },
      [BOOKMARKS_READ]: { bookmarks: [page("b", "3", { private: true }), page("m", "2")] },
      [HISTORY_READ]: { entries: [page("v", "4", { by: "agent" })] },
    }));
    // The page the Agent has open is still the person's bookmark.
    expect(r.hits.map((h) => h.id)).toEqual([`bookmark:${B}:m`]);
  });
  it("keeps to a few rows", async () => {
    const r = await lookIn(work, "invoice", answers({ [TABS_READ]: { tabs: Array.from({ length: 30 }, (_, i) => page(`t${i}`, String(i))) } }));
    expect(r.hits).toHaveLength(ELSEWHERE_MAX);
  });
  it("gives up on an app that is slow, keeps what did answer and says something was missed", async () => {
    vi.useFakeTimers();
    try {
      const invoke = vi.fn((r: InvokeRequest) => (r.action === HISTORY_READ ? new Promise<InvokeResponse>(() => {}) : Promise.resolve({ status: "ok", invocation: "i", output: r.action === TABS_READ ? { tabs: [page("t", "1")] } : {} } as InvokeResponse)));
      const p = lookIn(work, "invoice", invoke);
      await vi.advanceTimersByTimeAsync(SEARCH_SOURCE_TIMEOUT_MS + 1);
      expect(await p).toMatchObject({ missed: true, hits: [{ kind: "tab" }] });
    } finally { vi.useRealTimers(); }
  });
  it("one workspace that fails does not take the others with it", async () => {
    const r = await lookElsewhere([work, home], "invoice", answers({ [`w:${TABS_READ}`]: new Error("off"), [`h:${TABS_READ}`]: { tabs: [page("t", "1")] } }));
    expect(r.map((f) => [f.label, f.hits.length, f.missed])).toEqual([["Work", 0, true], ["Home", 1, false]]);
  });
});

describe("before one opens", () => {
  const hit = (o: Partial<PageHit>): PageHit => ({ id: "x", kind: "tab", title: "Invoice", appId: B, ref: "t", url: "https://a.test/1", workspace: "w", ...o });
  it("asks that workspace whether the tab is still there", async () => {
    const invoke = answers({ [`w:${TABS_READ}`]: { tabs: [page("t", "1")] } });
    expect(await checkElsewhere(hit({}), work, invoke)).toEqual({ ok: true, target: { appId: B, params: { tabId: "t" } } });
    expect(invoke.mock.calls[0]?.[0].context).toEqual({ workspace: "w" });
  });
  it("says a closed tab is gone, and opens nothing it could not check", async () => {
    expect(await checkElsewhere(hit({}), work, answers({ [TABS_READ]: { tabs: [] } }))).toMatchObject({ ok: false, gone: true });
    expect(await checkElsewhere(hit({}), work, answers({ [TABS_READ]: new Error("off") }))).toMatchObject({ ok: false });
  });
  it("refuses a hit of a workspace that is not the one it is opened in, or no longer the person's", async () => {
    const invoke = answers({ [TABS_READ]: { tabs: [page("t", "1")] } });
    expect(await checkElsewhere(hit({}), home, invoke)).toMatchObject({ ok: false });
    expect(await checkElsewhere(hit({ kind: "history" }), undefined, invoke)).toMatchObject({ ok: false });
    expect(await checkElsewhere(hit({ appId: "x.other" }), work, invoke)).toMatchObject({ ok: false });
    expect(invoke).not.toHaveBeenCalled();
  });
  it("opens a visit in the profile it was made in, and a bookmark as its workspace does", async () => {
    const at = async (o: Partial<PageHit>) => { const r = await checkElsewhere(hit(o), work, answers({})); return r.ok && r.target.params; };
    expect(await at({ kind: "history" })).toEqual({ url: "https://a.test/1", historyProfile: null });
    expect(await at({ kind: "history", profile: "project-k" })).toEqual({ url: "https://a.test/1", historyProfile: "project-k" });
    expect(await at({ kind: "bookmark" })).toEqual({ url: "https://a.test/1" });
    expect(await at({ kind: "bookmark", url: "javascript:alert(1)" })).toBe(false);
  });
  it("opens here only a bookmark or a personal visit, by a cleaned address", () => {
    expect(addressForHere(hit({}))).toBeNull();
    expect(addressForHere(hit({ kind: "history", profile: "project-k" }))).toBeNull();
    expect(addressForHere(hit({ kind: "history", url: "https://me:pw@a.test/1" }))).toBe("https://a.test/1");
  });
});
