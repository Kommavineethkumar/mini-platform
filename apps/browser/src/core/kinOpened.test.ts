// Kin, a link from another app: a tab opened by `open.url` names the row it was followed from (core/kinOpened.ts).
import { describe, expect, it } from "vitest";
import { checkEntryKin } from "@mini/types";
import { isOpenedBy, openedByLinkOf, openedByOf } from "./kinOpened";
import { buildEntries } from "./sidebar";
import { emptyTabs, restoreTabs, tabsReducer as r, type TabAction } from "./tabs";
import type { TabsState } from "./types";

const SELF = "dev.mini.browser";
const TERM = "dev.mini.terminal";
const session = { appId: TERM, id: "s1" };
const intent = (data: Record<string, unknown>, from?: string) => ({ intent: "open.url", data: { url: "https://a.example/", ...data }, ...(from ? { from } : {}) });
const open = (s: TabsState, id: string, extra: Record<string, unknown> = {}) =>
  r(s, { type: "open", id, url: `https://${id}.example/`, title: `Title ${id}`, now: 1000, ...extra } as TabAction);
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };

describe("which row a link names", () => {
  it("takes the row only with the sender the host stamped", () => {
    expect(openedByOf(intent({ kinFrom: "s1" }, TERM), SELF)).toEqual(session);
    expect(openedByOf(intent({ kinFrom: "s1" }), SELF)).toBeUndefined(); // a bare id names nobody's row
    expect(openedByOf(intent({}, TERM), SELF)).toBeUndefined();
  });

  it("only for open.url, never for an id the contract refuses or the Browser's own app", () => {
    expect(openedByOf({ intent: "share.url", data: { url: "https://a.example/", kinFrom: "s1" }, from: TERM }, SELF)).toBeUndefined();
    expect(openedByOf(intent({ kinFrom: "x".repeat(201) }, TERM), SELF)).toBeUndefined();
    expect(openedByOf(intent({ kinFrom: 42 }, TERM), SELF)).toBeUndefined();
    expect(openedByOf(intent({ kinFrom: "t1" }, SELF), SELF)).toBeUndefined();
    expect(openedByOf(null, SELF)).toBeUndefined();
    expect(openedByOf("open.url", SELF)).toBeUndefined();
  });

  it("checks a kept value's shape", () => {
    expect(isOpenedBy(session)).toBe(true);
    expect(isOpenedBy({ appId: TERM })).toBe(false);
    expect(isOpenedBy({ appId: " ", id: "s1" })).toBe(false);
    expect(isOpenedBy({ ...session, url: "https://a.example/" })).toBe(false);
    expect(isOpenedBy("s1")).toBe(false);
  });
});

describe("the tab keeps it", () => {
  it("on a tab the person opens, never on a private or agent tab", () => {
    expect(must(open(emptyTabs(), "t1", { openedBy: session }).tabs[0]).openedBy).toEqual(session);
    expect(must(open(emptyTabs(), "t1", { openedBy: session, private: true }).tabs[0]).openedBy).toBeUndefined();
    expect(must(open(emptyTabs(), "t1", { openedBy: session, agent: true }).tabs[0]).openedBy).toBeUndefined();
    expect(must(open(emptyTabs(), "t1", { openedBy: { appId: TERM } }).tabs[0]).openedBy).toBeUndefined();
  });

  it("keeps only the two ids, and survives a reload", () => {
    const s = open(emptyTabs(), "t1", { openedBy: { ...session, title: "zsh" } });
    expect(must(s.tabs[0]).openedBy).toBeUndefined(); // an extra field is not a link the Browser wrote
    const kept = open(emptyTabs(), "t1", { openedBy: session });
    expect(must(restoreTabs(JSON.parse(JSON.stringify(kept)), "shared").tabs[0]).openedBy).toEqual(session);
    const bad = { tabs: [{ id: "t1", url: "https://a.example/", openedBy: { appId: TERM, id: 5 } }] };
    expect(must(restoreTabs(bad, "shared").tabs[0]).openedBy).toBeUndefined();
  });
});

describe("the row says where it came from", () => {
  it("publishes an opened link to the other app's row, which the contract takes unchanged", () => {
    const e = must(buildEntries(open(emptyTabs(), "t1", { openedBy: session }), { now: 1000 }).find((x) => x.id === "t1"));
    expect(e.from).toEqual([{ rel: "opened", id: "s1", appId: TERM }]);
    const check = checkEntryKin(e);
    expect(check.ok && check.from).toEqual(e.from);
  });

  it("follows a tab's own opener, and a tab opened from it names its opener tab, not the session", () => {
    let s = open(emptyTabs(), "t1", { openedBy: session });
    s = open(s, "t2", { parentId: "t1" });
    const es = buildEntries(s, { now: 1000 });
    expect(must(es.find((x) => x.id === "t2")).from).toEqual([{ rel: "opened", id: "t1" }]);
  });

  it("never on a private tab, even one restored with a link", () => {
    const raw = { tabs: [{ id: "p1", url: "https://a.example/", private: true, openedBy: session }] };
    const s = restoreTabs(raw, "private");
    expect(openedByLinkOf(must(s.tabs[0]))).toBeUndefined();
    expect(must(buildEntries(s, { now: 1000 }).find((x) => x.id === "p1")).from).toBeUndefined();
  });
});
