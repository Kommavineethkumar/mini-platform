// @vitest-environment happy-dom
// Look again (Labs), round sixty-four: a sign-in form drawn by a web component. The live watcher (lookAgainPageSignIn.ts) runs the
// real page script (PASSWORD_STATE_SCRIPT) against a page whose password box sits inside an open shadow root: once the box holds text
// and the page goes on by itself, or the component goes away, the site is listed and what was kept of it is forgotten. Only the
// state number leaves the page.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import type { SnapshotKv } from "./core/lookAgain";
import { SIGNED_IN_KV_KEY } from "./core/lookAgainSignedIn";
import { DEFAULT_SETTINGS, type Settings, type Tab, type TabsState } from "./core/types";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const tabs = signal<TabsState>({ tabs: [], groups: [], activeId: null, rev: 0 });
const ready = signal(false);
vi.mock("./state", () => ({ settings, tabs, ready }));
vi.mock("./mini", () => ({ mini: { kv: {} } }));

const L = await import("./lookAgain");
const P = await import("./lookAgainPageSignIn");

function memKv() {
  const m = new Map<string, unknown>();
  const kv: SnapshotKv & { m: Map<string, unknown> } = {
    m,
    async get<T>(k: string) { return (m.has(k) ? JSON.parse(JSON.stringify(m.get(k))) : undefined) as T | undefined; },
    async set(k, v) { m.set(k, JSON.parse(JSON.stringify(v))); },
    async delete(k) { m.delete(k); },
    async list(prefix = "") { return [...m.keys()].filter((k) => k.startsWith(prefix)); },
  };
  return kv;
}

const tab = (over: Partial<Tab> = {}): Tab => ({ id: "t1", url: "https://club.example/members", title: "Members", private: false, agent: false, ...over } as Tab);
const stored = () => (kv.m.get(SIGNED_IN_KV_KEY) as { sites: { host: string; by?: string }[] } | undefined)?.sites;
const flush = async () => { await vi.runAllTimersAsync(); };

let kv: ReturnType<typeof memKv>;
let answers: unknown[];
let stop: () => void;

/** A sign-in form drawn by a web component: its password box is inside the component's open shadow root. */
function signInComponent(): HTMLInputElement {
  const host = document.createElement("club-sign-in");
  document.body.appendChild(host);
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<form><input name="member"><input type="password" name="pin"></form>`;
  const box = root.querySelector<HTMLInputElement>("input[type=password]");
  if (!box) throw new Error("missing box");
  return box;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-12T10:00:00Z"));
  kv = memKv();
  L.resetSnapshotsForTests(kv);
  settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
  tabs.value = { tabs: [tab()], groups: [], activeId: "t1", rev: 1 };
  answers = [];
  P.resetPageSignIns();
  stop = P.startPageSignIns(() => true, {
    tab: () => tabs.peek().tabs.find((t) => t.id === tabs.peek().activeId) ?? null,
    shown: () => true,
    // The page runs the script it is sent, as the engine's evaluate does.
    ask: (_tabId, script) => { const a: unknown = new Function(`return ${script}`)(); answers.push(a); return Promise.resolve(a); },
    signedIn: (tabId, host) => { void L.noteSignedIn(tabId, host, "page"); },
  }, () => () => {});
});
afterEach(() => { stop(); vi.useRealTimers(); document.body.innerHTML = ""; });

const look = async () => { await P.checkPageSignIn(); await flush(); };

describe("a sign-in form inside a web component", () => {
  it("lists the site once the page goes on by itself after the box held text, and forgets what was kept", async () => {
    await L.snapshots().record({ url: "https://club.example/news", text: "kept before signing in" });
    const box = signInComponent();
    await look();
    box.value = "4417-secret";
    await look();
    expect(answers).toEqual([1, 2]);
    expect(JSON.stringify(answers)).not.toContain("4417");
    P.pageLeftBy("t1", "page");
    await flush();
    expect(stored()?.map((s) => [s.host, s.by])).toEqual([["club.example", "page"]]);
    expect(await L.snapshots().read("https://club.example/news")).toBeUndefined();
  });

  it("lists the site when the component that held text goes away without a load", async () => {
    signInComponent().value = "x";
    await look();
    document.body.innerHTML = "<main>Welcome back</main>";
    await look();
    expect(stored()?.map((s) => s.host)).toEqual(["club.example"]);
  });

  it("notes nothing when the person leaves with the Browser's own controls, or the box is emptied first", async () => {
    const box = signInComponent();
    box.value = "x";
    await look();
    P.pageLeftBy("t1", "browser");
    await flush();
    box.value = "y";
    await look();
    box.value = "";
    await look();
    P.pageLeftBy("t1", "page");
    await flush();
    expect(stored()).toBeUndefined();
  });
});
