// @vitest-environment happy-dom
// Sites that wait while you focus (Labs): the row, the editor, the running block and the kept pages, over Focus's real worker.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";
import { host } from "./labHost";
import { STARTERS } from "../src/waitingSites";
import manifest from "../manifest.json";

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labHost")).host.mini }));
const { App } = await import("../src/App");
const { watchSitesSwitch } = await import("../src/sitesSwitch");

const T = new Date(2026, 5, 3, 10).getTime(), MIN = 60_000;
let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 4; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const buttons = () => [...root.querySelectorAll<HTMLButtonElement>("button")];
const find = (name: string) => buttons().find((b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name);
const press = async (name: string) => { const b = find(name); if (!b) throw new Error(`No button ${name}: ${buttons().map((x) => x.textContent).join(" | ")}`); await act(async () => { b.focus(); b.click(); }); await flush(); };
const field = () => { const i = root.querySelector<HTMLInputElement>("input[aria-label='Add a site']"); if (!i) throw new Error("No field"); return i; };
const type = async (text: string) => { const i = field(); await act(async () => { i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); }); await act(async () => { i.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); }); await flush(); };
const turn = async (on: boolean) => { await act(async () => { host.emit("command", { name: "labs.siteswait", args: { on } }); }); await flush(); };
const open = async () => { await act(async () => { render(<App />, root); }); await flush(); };
const line = () => root.querySelector(".sites-row .lab-line")?.textContent;
const ticked = () => [...root.querySelectorAll(".sites-chips [aria-pressed='true']")].map((c) => c.textContent);
const stored = () => host.store().get("focus.sites") as { sites: string[]; open?: unknown } | undefined;

type Own = Record<string, (i: object, c: WorkerCtx) => Promise<unknown>>;
const as = (actor: object, action: string, input: object = {}, task?: string) =>
  (worker as unknown as Own)[action]?.(input, { actor, task, context: { ...host.state.context }, settings: {}, log: () => {}, invoke: async () => ({}), cap: host.mini.cap } as unknown as WorkerCtx);
const BROWSER = { kind: "app", appId: "dev.mini.browser" };
const now = () => as(BROWSER, "focus.sites.now.v1");
const keep = (id: string, over: object = {}) => as(BROWSER, "focus.sites.keep.v1", { id, url: `https://youtube.com/${id}`, title: `Film ${id}`, ...over });
const start = (title = "Write the plan") => as({ kind: "user" }, "focus.session.start.v1", { title });
const control = async (name: string) => { await as({ kind: "user" }, `focus.session.${name}.v1`); await flush(); };

let stop = () => {};
beforeEach(() => {
  host.reset(); vi.useFakeTimers({ toFake: ["Date"], now: T });
  stop = watchSitesSwitch();
  root = document.createElement("div"); document.body.append(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); stop(); vi.useRealTimers(); });

describe("the switch", () => {
  it("off: nothing is drawn, read or stored, also of what was chosen before", async () => {
    host.store().set("focus.sites", { sites: ["youtube.com"] }); host.store().set("focus.sitesKept", [{ id: "a", url: "https://youtube.com/", title: "", at: T }]);
    const cap = vi.spyOn(host.mini, "cap");
    await open();
    expect(root.textContent).not.toMatch(/wait|Kept/);
    expect(cap.mock.calls.filter(([, , a]) => String((a as { key?: string }).key).startsWith("focus.sites"))).toEqual([]);
    cap.mockRestore();
  });
  it("on: what a press in the editor brings comes into sight, also below the plan's card", async () => {
    const shown: string[] = [], was = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function () { shown.push(`${this.className || this.tagName} ${this.textContent?.includes("like example.com.") ? "problem" : ""}`.trim()); };
    try {
      await open(); await turn(true);
      await press("Choose sites that wait while you focus");
      expect(shown).toContain("sites-edit");
      await type("not a site");
      expect(shown).toContain("sites-edit problem");
    } finally { Element.prototype.scrollIntoView = was; }
  });
  it("off again while the editor is open: it goes, and the list stays for next time", async () => {
    await open(); await turn(true);
    await press("Choose sites that wait while you focus"); await type("example.com");
    await turn(false);
    expect(root.querySelector(".sites-edit, .sites-row")).toBeNull();
    expect(stored()).toEqual({ sites: ["example.com"] });
    await turn(true);
    expect(line()).toBe("Sites that wait: example.com.");
  });
  it("its actions say who they answer", () => {
    for (const id of ["focus.sites.now.v1", "focus.sites.keep.v1"]) expect(manifest.actions.find((a) => a.id === id)?.description).toMatch(/never (an|from an) agent or another app/);
  });
});

describe("choosing the sites", () => {
  beforeEach(async () => { await open(); await turn(true); });

  it("starts with none chosen; a site is one press on and one press off, in sight until Done", async () => {
    expect(stored()).toBeUndefined();
    await press("Choose sites that wait while you focus");
    expect(ticked()).toEqual([]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Add a site");
    await press("youtube.com"); await type("https://www.example.com/a/b?c"); await type("x.com");
    const chips = () => [...root.querySelectorAll(".sites-chips .chip")].map((c) => c.textContent), order = chips();
    // What was typed stands before what is only offered, and a press moves nothing.
    expect(order).toEqual(["example.com", ...STARTERS]);
    expect(ticked()).toEqual(["example.com", "youtube.com", "x.com"]);
    expect(stored()).toEqual({ sites: ["youtube.com", "example.com", "x.com"] });
    await press("example.com");
    expect(ticked()).toEqual(["youtube.com", "x.com"]);
    expect(chips()).toEqual(order);
    await press("example.com"); await press("Done");
    expect(line()).toBe("Sites that wait: youtube.com, x.com and example.com.");
    expect(document.activeElement?.textContent).toBe("Change");
    expect(root.querySelectorAll(".cta")).toHaveLength(1);
    // The next time the editor opens, the person's own sites come first and what is only offered after them.
    await press("Change the sites that wait");
    expect(chips()).toEqual(["youtube.com", "x.com", "example.com", ...STARTERS.filter((s) => s !== "youtube.com" && s !== "x.com")]);
  });

  it("says plainly what is no site, keeps the words, and takes back the note as they change", async () => {
    await press("Choose sites that wait while you focus"); await type("not a site");
    expect(root.querySelector("[role=alert]")?.textContent).toBe("Type a site’s address, like example.com.");
    const input = field();
    expect([input.value, input.getAttribute("aria-invalid")]).toEqual(["not a site", "true"]);
    await act(async () => { input.value = "example"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(root.querySelector("[role=alert]")).toBeNull();
    expect(stored()).toBeUndefined();
  });

  it("puts a site back as it was when it could not be saved, and says so", async () => {
    await press("Choose sites that wait while you focus");
    host.state.failKeys = /focus\.sites$/;
    await press("reddit.com");
    expect(ticked()).toEqual([]);
    expect(root.querySelector("[role=alert]")?.textContent).toContain("could not be saved");
  });

  it("follows a second Focus window", async () => {
    await press("Choose sites that wait while you focus"); await press("youtube.com"); await press("Done");
    await act(async () => { host.store().set("focus.sites", { sites: ["news.example"] }); host.emit("storage.changed", { appId: "dev.mini.focus", workspace: "local:one", key: "focus.sites" }); });
    await flush();
    expect(line()).toBe("Sites that wait: news.example.");
  });
});

describe("while a block runs", () => {
  beforeEach(async () => { host.store().set("focus.sites", { sites: ["youtube.com", "x.com"] }); await open(); await turn(true); });
  const island = () => vi.spyOn(host.mini, "cap");

  it("the Browser hears which wait and until when; a pause opens them, and going on has them wait again", async () => {
    expect(await now()).toEqual({});
    await start(); await flush();
    expect(line()).toBe("youtube.com and x.com wait until the block ends.");
    expect(await now()).toEqual({ waits: { startedAt: T, until: T + 25 * MIN, title: "Write the plan", sites: ["youtube.com", "x.com"] } });
    vi.setSystemTime(T + 5 * MIN); await control("pause");
    expect(line()).toBe("youtube.com and x.com are open while the block is paused.");
    expect(await now()).toEqual({});
    vi.setSystemTime(T + 15 * MIN); await control("resume"); await control("extend");
    expect(await now()).toMatchObject({ waits: { until: T + 40 * MIN } });
    await control("cancel");
    expect(await now()).toEqual({});
  });

  it("wait again when a cancelled block is brought back, and what was kept waits with it", async () => {
    await start(); await keep("one"); await control("cancel");
    expect(await now()).toEqual({});
    await press("Bring back Write the plan");
    expect(await now()).toMatchObject({ waits: { until: T + 25 * MIN } });
    expect(root.querySelector(".kept-pages")).toBeNull();
    await control("complete");
    expect(root.querySelector(".kept-pages h3")?.textContent).toBe("Kept for you: 1 page");
  });

  it("ended sooner, before the next event, they wait only until the new end", async () => {
    await start(); await flush();
    await as({ kind: "user" }, "focus.session.extend.v1", { endsAt: new Date(T + 20 * MIN).toISOString() }); await flush();
    expect(await now()).toMatchObject({ waits: { until: T + 20 * MIN } });
    vi.setSystemTime(T + 20 * MIN);
    expect(await now()).toEqual({});
  });

  it("one press leaves them open for this block, and says Focus's line again so the Browser looks", async () => {
    await start(); await flush();
    vi.setSystemTime(T + 3 * MIN + 1000);
    const cap = island();
    await press("Open them now");
    expect(await now()).toEqual({});
    expect(line()).toBe("youtube.com and x.com stay open for this block.");
    // The words Mini reads the timer from (ui/shell/src/state/focusDimModel.ts `focusAppTimer`).
    expect(cap.mock.calls.filter(([id]) => id === "notify").map(([, op, a]) => [op, a])).toEqual([["island", { state: "working", text: "Focus · 22m left" }]]);
    cap.mockRestore();
    expect(document.activeElement?.textContent).toBe("Let them wait");
    await press("Let them wait");
    expect(await now()).toHaveProperty("waits");
    await press("Open them now"); await control("complete"); await start(); await flush();
    expect(await now()).toHaveProperty("waits");
    expect(line()).toContain("wait until");
  });

  it("one press before Start leaves them open for the next block, not the one after, and says nothing to the Browser yet", async () => {
    const cap = island();
    await press("Leave open this time");
    expect(cap.mock.calls.filter(([id]) => id === "notify")).toEqual([]);
    cap.mockRestore();
    expect(line()).toBe("Open for the next block: youtube.com and x.com.");
    vi.setSystemTime(T + MIN); await start();
    expect(await now()).toEqual({});
    await flush();
    expect(line()).toContain("stay open for this block");
    await control("complete");
    expect(line()).toBe("Sites that wait: youtube.com and x.com.");
    vi.setSystemTime(T + 40 * MIN); await start();
    expect(await now()).toHaveProperty("waits");
  });

  it("does nothing at all with an empty list, and shows no line in the block", async () => {
    host.store().delete("focus.sites"); await start(); await turn(false); await turn(true);
    expect(await now()).toEqual({});
    expect(root.querySelector(".sites-row")).toBeNull();
    expect(root.textContent).not.toContain("Choose sites");
  });
});

describe("kept for you", () => {
  beforeEach(async () => { host.store().set("focus.sites", { sites: ["youtube.com"] }); await open(); await turn(true); await start(); });
  const rows = () => [...root.querySelectorAll(".kept-pages li .kept-name")].map((r) => r.textContent);

  it("is said only once the block is over, newest first, and Open takes a page to the Browser and off the list", async () => {
    await keep("one"); await keep("two", { title: "" }); await flush();
    expect(root.querySelector(".kept-pages")).toBeNull();
    await control("complete");
    expect(root.querySelector(".kept-pages h3")?.textContent).toBe("Kept for you: 2 pages");
    expect(rows()).toEqual(["youtube.com/two", "Film one"]);
    await press("Open Film one");
    expect(host.state.opened).toEqual([{ app: "dev.mini.browser", view: "main", params: { url: "https://youtube.com/one" } }]);
    expect(rows()).toEqual(["youtube.com/two"]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Open youtube.com/two");
    await press("Open youtube.com/two");
    expect(root.querySelector(".kept-pages")).toBeNull();
    expect(host.store().has("focus.sitesKept")).toBe(false);
  });

  it("also after a cancel, and nothing is said when nothing waited", async () => {
    await control("cancel");
    expect(root.querySelector(".kept-pages")).toBeNull();
    await start(); await keep("one"); await control("cancel");
    expect(root.querySelector(".kept-pages h3")?.textContent).toBe("Kept for you: 1 page");
  });

  it("comes after what a finished block asks about its Board task", async () => {
    const s = host.store().get("focus.session") as { startedAt: string };
    host.store().set("focus.taskLink", { startedAt: s.startedAt, taskId: "tsk_1", place: { workspace: "local:one" } });
    await act(async () => { host.emit("storage.changed", { appId: "dev.mini.focus", workspace: "local:one", key: "focus.taskLink" }); });
    await keep("one"); await control("complete");
    expect([...root.querySelectorAll(".cta, .done-row, .task-after, .kept-pages, .sites-row")].map((e) => [...e.classList].at(-1) === "next-card" ? "kept-pages" : [...e.classList].at(-1))).toEqual(["done-row", "task-after", "kept-pages", "cta", "sites-row"]);
    expect(root.querySelectorAll(".btn.primary")).toHaveLength(1);
  });

  it("clears in one press, with a way back", async () => {
    await keep("one"); await keep("two"); await control("complete");
    await press("Clear the kept pages");
    expect(root.querySelector(".kept-pages")?.textContent).toBe("Cleared 2 pages. Undo");
    expect(host.store().has("focus.sitesKept")).toBe(false);
    expect(document.activeElement?.textContent).toBe("Undo");
    await press("Undo");
    expect(rows()).toEqual(["Film two", "Film one"]);
  });

  it("shows a few and the rest on a press", async () => {
    for (let i = 0; i < 8; i++) await keep(`p${i}`);
    await control("complete");
    expect(rows()).toHaveLength(4);
    await press("Show 4 more");
    expect(rows()).toHaveLength(8);
  });

  it("goes after a day, from the device too", async () => {
    await keep("one"); await control("complete");
    vi.setSystemTime(T + 25 * 60 * MIN);
    await turn(false); await turn(true);
    expect(root.querySelector(".kept-pages")).toBeNull();
    expect(host.store().has("focus.sitesKept")).toBe(false);
  });

  it("is per workspace", async () => {
    await keep("one"); await control("complete");
    await act(async () => { host.setContext({ workspace: "local:two" }); }); await flush();
    expect(root.querySelector(".kept-pages")).toBeNull();
    expect(root.textContent).toContain("Choose sites that wait");
  });
});

describe("who may ask", () => {
  beforeEach(async () => { host.store().set("focus.sites", { sites: ["youtube.com"] }); await start(); });
  it.each([
    ["an agent", { kind: "agent", appId: "dev.mini.agent", runId: "r" }, "r"], ["an outside assistant", { kind: "external", agentId: "a" }, undefined], ["another app", { kind: "app", appId: "dev.mini.notes" }, undefined],
    ["an agent inside the Browser", { kind: "agent", appId: "dev.mini.browser", runId: "r" }, undefined], ["the Browser on an agent's task", BROWSER, "r"], ["the person's own agent run", { kind: "user" }, "r"],
  ])("%s is refused, and nothing is kept", async (_, actor, task) => {
    await expect(as(actor, "focus.sites.now.v1", {}, task)).rejects.toMatchObject({ code: "forbidden" });
    await expect(as(actor, "focus.sites.keep.v1", { id: "a", url: "https://youtube.com/" }, task)).rejects.toMatchObject({ code: "forbidden" });
    expect(host.store().has("focus.sitesKept")).toBe(false);
  });
  it("the Browser keeps a page only while a block runs, takes it back when it was opened, and hands over nothing else", async () => {
    expect(await keep("one")).toEqual({ kept: true });
    expect(await as(BROWSER, "focus.sites.keep.v1", { id: "one", opened: true })).toEqual({ kept: false });
    expect(host.store().has("focus.sitesKept")).toBe(false);
    await expect(as(BROWSER, "focus.sites.keep.v1", { id: "one", url: "javascript:alert(1)" })).rejects.toMatchObject({ code: "invalid_input" });
    await control("pause");
    expect(await keep("two")).toEqual({ kept: false });
    await expect(as(BROWSER, "focus.sites.now.v1", { expectedWorkspace: "local:other" })).rejects.toThrow("Workspace changed");
  });
});
