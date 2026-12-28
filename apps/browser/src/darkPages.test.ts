// @vitest-environment happy-dom
// Dark websites, the Browser's half: which pages are given the script and which never are, and the rule kept for a site.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";

const h = vi.hoisted(() => ({
  evals: [] as { id: string; what: string }[], kv: new Map<string, unknown>(), hear: [] as ((e: unknown) => void)[], mode: "colours" as unknown, defer: undefined as undefined | ((what: string) => Promise<unknown> | undefined), colour: [] as [string, boolean][], said: [] as string[], undo: undefined as undefined | (() => void),
}));
const plain = { private: false, agent: false };
vi.mock("./state", () => ({ tabs: signal({ tabs: [], activeId: null }), settings: signal({ labsDarkPages: false }) }));
vi.mock("./pages", () => ({ pages: signal({}), pageColorAgain: (id: string, read: boolean) => { h.colour.push([id, read]); } }));
vi.mock("./live", () => ({ quietToast: (t: string, a?: { run(): void }) => { h.said.push(t); h.undo = a?.run; } }));
vi.mock("./webview", () => ({ wv: {
  onEvent: (fn: (e: unknown) => void) => { h.hear.push(fn); return () => { h.hear.splice(h.hear.indexOf(fn), 1); }; },
  eval: async (id: string, s: string) => {
    const what = /t\.(state|stop|pause|resume)\(/.exec(s)?.[1] ?? (s.includes("contentType") ? "install" : "letGo");
    h.evals.push({ id, what });
    const delayed = h.defer?.(what);
    if (delayed) return delayed;
    return what === "install" ? { mode: "wait" } : what === "state" ? { mode: h.mode } : true;
  },
} }));
vi.mock("./mini", () => ({ mini: {
  theme: "dark", context: { workspace: "w" }, on: () => () => {},
  kv: { get: async (k: string) => h.kv.get(k), set: async (k: string, v: unknown) => { h.kv.set(k, v); }, compareExchange: async (k: string, _o: unknown, v: unknown) => { h.kv.set(k, v); return true; } },
} }));

const { settings, tabs } = await import("./state");
const { pages } = await import("./pages");
const lab = await import("./darkPagesLab");
const dark = await import("./darkPages");
const put = (list: object[]) => { (tabs as unknown as { value: unknown }).value = { tabs: list, activeId: "a" }; (pages as unknown as { value: unknown }).value = Object.fromEntries(list.map((t) => [(t as { id: string }).id, { wvId: `w-${(t as { id: string }).id}`, loading: false }])); };
const turn = (on: boolean) => { (settings as unknown as { value: unknown }).value = { labsDarkPages: on }; };
vi.useFakeTimers();
const settle = () => vi.advanceTimersByTimeAsync(100);
const tell = (id: string, event: string, url?: string) => { for (const fn of h.hear) fn({ type: "webview.event", id, event, ...(url ? { url } : {}) }); };
const done = (id: string) => h.evals.filter((e) => e.id === `w-${id}`).map((e) => e.what);
const news = { id: "a", url: "https://news.example/a", ...plain };
let stop: () => void = () => {};

beforeEach(() => {
  stop(); dark.resetDarkPagesForTests();
  h.evals = []; h.kv.clear(); h.mode = "colours"; h.defer = undefined; h.colour = []; h.said = []; h.undo = undefined;
  turn(true); lab.miniIsDark.value = true; put([news]);
});

describe("which pages", () => {
  it("turns the person's own web pages, learns what each is, and reads the bar's colour after", async () => {
    stop = dark.startDarkPages(); await settle();
    expect(done("a").slice(0, 2)).toEqual(["install", "state"]);
    expect(lab.darkModes.value).toEqual({ a: "colours" });
    expect(h.colour).toEqual([["a", true]]);
  });
  it("never touches a private tab, an Agent's tab or a page that is not on the web", async () => {
    put([{ ...news, private: true }, { ...news, id: "b", agent: true }, { ...news, id: "c", url: "mini://history" }]);
    stop = dark.startDarkPages(); await settle();
    for (const id of ["a", "b", "c"]) tell(`w-${id}`, "loading", "https://news.example/a");
    await settle();
    expect(h.evals).toEqual([]);
    expect(lab.darkStart({ ...news, private: true } as never)).toEqual({});
    expect(lab.darkStart({ ...news, agent: true } as never)).toEqual({});
  });
  it("does nothing while Mini is light, and takes the pages back when it turns light", async () => {
    lab.miniIsDark.value = false;
    stop = dark.startDarkPages(); await settle();
    expect(h.evals).toEqual([]);
    expect(lab.darkStart(news as never)).toEqual({});
    lab.miniIsDark.value = true; await settle();
    expect(done("a")).toContain("install");
    lab.miniIsDark.value = false; await settle();
    expect(done("a").at(-1)).toBe("stop");
    expect(lab.darkModes.value).toEqual({});
  });
  it("takes every page back when the switch goes off", async () => {
    stop = dark.startDarkPages(); await settle();
    turn(false); await settle();
    expect(done("a").at(-1)).toBe("stop");
    const n = h.evals.length;
    lab.miniIsDark.value = false;
    tell("w-a", "loaded"); await settle();
    expect(h.evals.length).toBe(n);
  });
  it("gives each new document the script once, as it starts to arrive", async () => {
    stop = dark.startDarkPages(); await settle();
    h.evals = [];
    tell("w-a", "loading", "https://news.example/b"); tell("w-a", "navigated", "https://news.example/b");
    await settle();
    expect(done("a").filter((w) => w === "install")).toHaveLength(1);
    // Moving within the page is the same document.
    tell("w-a", "navigated", "https://news.example/b#2"); await settle();
    expect(done("a").filter((w) => w === "install")).toHaveLength(1);
  });
  it("a missing old install receipt cannot remove a newer install on the same document", async () => {
    let finish!: (v: unknown) => void;
    h.defer = (what) => what === "install" ? new Promise((resolve) => { finish = resolve; }) : undefined;
    stop = dark.startDarkPages(); await settle();
    expect(done("a")).toEqual(["install"]);
    h.defer = undefined;
    turn(false); await settle();
    turn(true); await settle();
    expect(done("a").filter((w) => w === "install")).toHaveLength(2);
    expect(lab.darkModes.value).toEqual({ a: "colours" });
    finish(null); await settle();
    tell("w-a", "loaded"); await settle();
    expect(done("a").filter((w) => w === "install")).toHaveLength(2);
    expect(lab.darkModes.value).toEqual({ a: "colours" });
  });
  it("an old poll cannot tint the bar while a newer install is waiting", async () => {
    let old!: (v: unknown) => void, fresh!: (v: unknown) => void;
    h.defer = (what) => what === "state" ? new Promise((resolve) => { old = resolve; }) : undefined;
    stop = dark.startDarkPages(); await settle();
    expect(done("a")).toEqual(["install", "state"]);
    h.defer = undefined;
    turn(false); await settle();
    h.defer = (what) => what === "install" ? new Promise((resolve) => { fresh = resolve; }) : undefined;
    turn(true); await settle();
    expect(lab.darkModes.value).toEqual({ a: "wait" });
    h.colour = [];
    old({ mode: "filter" }); await settle();
    expect(lab.darkModes.value).toEqual({ a: "wait" });
    expect(h.colour).toEqual([]);
    h.defer = undefined;
    fresh({ mode: "wait" }); await settle();
    expect(lab.darkModes.value).toEqual({ a: "colours" });
    expect(h.colour).toEqual([["a", true]]);
  });
  it("an observed Off then On before reconciliation still retires the old poll", async () => {
    let old!: (v: unknown) => void, fresh!: (v: unknown) => void;
    h.defer = (what) => what === "state" ? new Promise((resolve) => { old = resolve; }) : undefined;
    stop = dark.startDarkPages(); await settle();
    h.defer = (what) => what === "install" ? new Promise((resolve) => { fresh = resolve; }) : undefined;
    turn(false); turn(true); await settle();
    expect(done("a").filter((w) => w === "install")).toHaveLength(2);
    expect(lab.darkModes.value).toEqual({ a: "wait" });
    old({ mode: "filter" }); await settle();
    expect(lab.darkModes.value).toEqual({ a: "wait" });
    expect(h.colour).toEqual([]);
    h.defer = undefined; fresh({ mode: "wait" }); await settle();
    expect(lab.darkModes.value).toEqual({ a: "colours" });
  });
  it("a delayed loaded probe cannot reinstall after the switch was reopened", async () => {
    stop = dark.startDarkPages(); await settle();
    let old!: (v: unknown) => void;
    h.defer = (what) => what === "state" ? new Promise((resolve) => { old = resolve; }) : undefined;
    tell("w-a", "loaded");
    h.defer = undefined;
    turn(false); await settle();
    turn(true); await settle();
    expect(done("a").filter((w) => w === "install")).toHaveLength(2);
    old(null); await settle();
    expect(done("a").filter((w) => w === "install")).toHaveLength(2);
    expect(lab.darkModes.value).toEqual({ a: "colours" });
  });
  it("a delayed stop cannot recolour a newer still-wanted install", async () => {
    stop = dark.startDarkPages(); await settle();
    let old!: (v: unknown) => void;
    h.defer = (what) => what === "stop" ? new Promise((resolve) => { old = resolve; }) : undefined;
    turn(false); await settle();
    h.defer = undefined;
    turn(true); await settle();
    h.colour = [];
    old(true); await settle();
    expect(h.colour).toEqual([]);
    expect(lab.darkModes.value).toEqual({ a: "colours" });
  });
  it("under a filter the page can't say its colour, so Mini's bar keeps its own", async () => {
    h.mode = "filter";
    stop = dark.startDarkPages(); await settle();
    expect(h.colour).toEqual([["a", false]]);
  });
  it("believes nothing odd a page answers", async () => {
    h.mode = "<script>";
    stop = dark.startDarkPages(); await settle();
    expect(lab.darkModes.value).toEqual({});
  });
});

describe("a site as it was made", () => {
  it("is kept for the site, reaches its other pages, and can be undone", async () => {
    put([news, { ...news, id: "b", url: "https://news.example/b" }, { ...news, id: "c", url: "https://other.example/" }]);
    stop = dark.startDarkPages(); await settle();
    h.evals = [];
    await dark.setSiteDark("a", false); await settle();
    expect(h.kv.get("browser.plainSites")).toEqual({ "news.example": true });
    expect([done("a"), done("b"), done("c").includes("stop")]).toEqual([["stop"], ["stop"], false]);
    expect(h.said).toEqual(["news.example always shows as its site made it"]);
    expect(lab.darkStart(news as never)).toEqual({});
    h.undo?.(); await settle();
    expect(h.kv.get("browser.plainSites")).toEqual({});
    expect(done("a")).toContain("install");
  });
  it("holds the next time, and the page is let out from behind Mini's ground at once", async () => {
    h.kv.set("browser.plainSites", { "news.example": true, "BAD KEY": true });
    stop = dark.startDarkPages(); await settle();
    tell("w-a", "loading", "https://news.example/a"); await settle();
    expect(done("a")).toEqual(["letGo"]);
  });
  it("a private tab writes no rule", async () => {
    put([{ ...news, private: true }]);
    await dark.setSiteDark("a", false);
    expect(h.kv.size).toBe(0);
  });
});

it("prints a page as its site made it, also when printing fails", async () => {
  stop = dark.startDarkPages(); await settle();
  h.evals = [];
  expect(await dark.forPrint("a", async () => { h.evals.push({ id: "w-a", what: "print" }); return 7; })).toBe(7);
  expect(done("a")).toEqual(["pause", "print", "resume"]);
  h.evals = [];
  await expect(dark.forPrint("a", async () => { throw new Error("no"); })).rejects.toThrow("no");
  expect(done("a")).toEqual(["pause", "resume"]);
});
