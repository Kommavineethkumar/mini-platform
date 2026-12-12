// @vitest-environment happy-dom
// Half-remembered, the sentence saying why (labs.recall; command.html#recall: "The best match is restored in place with a
// sentence saying why"): the toast that says a layout or a thing came back repeats which clues it fit and missed, the
// words its result showed, from the clue form, the sketch, a typed row, and from the floating palette through the main
// window. A command without the sentence, or with a tail that is not one, runs the same and says no reason.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, paletteOpen, paletteSeed, toasts, winW } from "../state/store";
import { columns, type ShellLayout } from "../state/layout";
import { layoutMode } from "../state/layoutModeModel";
import { usageInfo } from "../state/usage";
import { labRecall } from "../state/labs";
import { RECALL_KEY, captureRecall, emptyRecall, noteRecall, type RecallRecord } from "../state/layoutRecall";
import { __resetRecallForTests } from "../state/layoutRecallStore";
import { withWhy } from "../state/recallWhy";
import { runCommand } from "./commands";
import { recallHereCommand } from "./recallCommands";
import { Palette } from "./Palette";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), invoke: async () => ({ status: "ok", invocation: "i", output: {} }), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../state/desktopBridge", async (orig) => ({ ...(await orig<typeof import("../state/desktopBridge")>()), dispatchPalettePayload: vi.fn(), closeFloatingPalette: vi.fn() }));

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const NAMES: Record<string, string> = { "dev.mini.reader": "Reader", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal", "dev.mini.browser": "Browser" };
const PDF = "/Users/me/Downloads/q3-report.pdf";
const must = <T>(v: T | null | undefined, what: string): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};
// Two hours ago: the PDF left of Notes. An hour ago: Notes left of a web page.
const seed = () => {
  let r: RecallRecord = emptyRecall;
  const ls: { l: ShellLayout; at: number; id: string }[] = [
    { l: { mode: 2, items: [{ id: "p", appId: "dev.mini.reader", viewId: "main", slot: "pane", params: { path: PDF } }, { id: "n", appId: "dev.mini.notes", viewId: "main", slot: "pane" }] }, at: Date.now() - 2 * 3_600_000, id: "rc1" },
    { l: { mode: 2, items: [{ id: "n", appId: "dev.mini.notes", viewId: "main", slot: "pane" }, { id: "w", appId: "dev.mini.browser", viewId: "main", slot: "pane", params: { url: "https://atlas.example.com/plan" } }] }, at: Date.now() - 3_600_000, id: "rc2" },
  ];
  for (const x of ls) {
    const e = must(captureRecall(x.l, { maxCols: 3, now: x.at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: x.id }), "entry");
    r = noteRecall(r, e, x.at);
  }
  localStorage.setItem(RECALL_KEY, JSON.stringify(r));
};

let root: HTMLElement;
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'), "palette field");
const option = (text: string) => [...root.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes(text));
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const key = async (el: Element, k: string, shiftKey = false) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true, cancelable: true })); }); };
const chip = (group: string, text: string) => must([...root.querySelectorAll<HTMLButtonElement>(`[data-group="${group}"] .rcl-chip`)].find((b) => b.textContent?.startsWith(text)), `chip ${text}`);
const toastText = (start: string) => must(toasts.value.find((x) => x.text.startsWith(start)), `toast ${start}`).text;
// The clock as recallWhen writes it here ("today, 11:00 AM" or "today 11 AM", by locale): only what follows is checked.
const WHEN = "today[^.]*";
const cols = () => columns(layout.value).map((c) => c.appId);
async function open(query: string, standalone = false) {
  act(() => render(h(Palette, standalone ? { standalone: true } : {}), root));
  await flush();
  const el = field(); el.value = query;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
}
async function hover(row: HTMLElement) { await act(async () => { row.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); }); }

beforeEach(() => {
  // Midday, so "two hours ago" is still today; only the clock is held, timers run as usual.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 9, 12, 0));
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  __resetRecallForTests();
  seed();
  winW.value = 1400;
  apps.value = [app("dev.mini.reader", "Reader"), app("dev.mini.notes", "Notes"), app("dev.mini.term", "Terminal"), app("dev.mini.browser", "Browser")];
  layout.value = { mode: 1, items: [{ id: "t", appId: "dev.mini.term", viewId: "main", slot: "pane" }] };
  layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  focusedId.value = null; paletteOpen.value = false; paletteSeed.value = ""; labRecall.value = false; apps.value = []; layout.value = { mode: 1, items: [] };
  __resetRecallForTests(); vi.unstubAllGlobals(); vi.clearAllMocks(); vi.useRealTimers();
});

describe("Half-remembered: the sentence saying why", () => {
  it("a thing opened from the sketch says which clues it fit, and Undo still works", async () => {
    labRecall.value = true;
    await open("the pdf left of notes");
    await hover(must(option("Open again: Reader, q3-report.pdf"), "things row"));
    await key(field(), "Tab");
    expect(root.querySelector(".rsk")).not.toBeNull();
    await key(must(root.querySelector(".rsk .rcl-list"), "list"), "Enter");
    await flush();
    expect(cols()).toEqual(["dev.mini.term", "dev.mini.reader"]);
    const text = toastText("Opened Reader, q3-report.pdf");
    // The moment is said once, by the toast; the reason adds what it fit.
    expect(text).toMatch(new RegExp(`^Opened Reader, q3-report\\.pdf, from ${WHEN}\\. It fit left of Notes\\.$`));
    expect(text.match(/today/gi)?.length).toBe(1);
    act(() => { must(toasts.value.find((x) => x.text === text)?.onAction, "undo")(); });
    expect(cols()).toEqual(["dev.mini.term"]);
  });

  it("a layout brought back from the clue form says which clues it fit and how sure", async () => {
    labRecall.value = true;
    await open("layouts i had");
    await act(async () => { must(option("Layouts I had…"), "clue row").click(); });
    await act(async () => { chip("rcl-apps", "Browser").click(); });
    await key(chip("rcl-apps", "Browser"), "s");
    const first = must(root.querySelector<HTMLElement>(".rcl .rcl-opt .why"), "why").textContent ?? "";
    expect(first).toContain("Sure: Browser.");
    await key(must(root.querySelector(".rcl .rcl-list"), "list"), "Enter");
    await flush();
    expect(cols()).toEqual(["dev.mini.notes", "dev.mini.browser"]);
    expect(toastText("Brought back")).toMatch(new RegExp(`^Brought back Notes, Browser from ${WHEN}\\. It fit Browser for sure\\.$`));
  });

  it("with no clue picked, the toast says no reason", async () => {
    labRecall.value = true;
    await open("layouts i had");
    await act(async () => { must(option("Layouts I had…"), "clue row").click(); });
    await key(must(root.querySelector(".rcl .rcl-list"), "list"), "Enter");
    await flush();
    expect(toastText("Brought back")).not.toContain("It fit");
  });

  it("a typed row says what its line said", async () => {
    labRecall.value = true;
    await open("browser");
    const row = must(option("Bring back this layout"), "layout row");
    await hover(row);
    await key(field(), "Enter");
    await flush();
    expect(cols()).toEqual(["dev.mini.notes", "dev.mini.browser"]);
    expect(toastText("Brought back")).toContain(". It fit Browser");
  });

  it("Shift+Return on a typed Things I had row opens it here and still says why", async () => {
    labRecall.value = true;
    focusedId.value = "t";
    await open("the pdf left of notes");
    await hover(must(option("Open again: Reader, q3-report.pdf"), "things row"));
    await key(field(), "Enter", true);
    await flush();
    expect(cols()).toEqual(["dev.mini.reader"]);
    expect(toastText("Opened Reader, q3-report.pdf here, in place of Terminal")).toContain(". It fit left of Notes");
  });

  it("from the floating palette the sentence rides to the main window, which says it", async () => {
    labRecall.value = false;
    const client = await import("../api/client");
    const settings = vi.spyOn(client.api, "coreSettings").mockResolvedValue({ labs: { recall: true } } as never);
    await open("the pdf left of notes", true);
    await open("the pdf left of notes", true);
    await act(async () => { must(option("Layouts I had…"), "clue row").click(); });
    await key(must(root.querySelector(".rsk .rcl-list"), "list"), "Enter");
    await flush();
    // Nothing opened in the floating palette's own window.
    expect(cols()).toEqual(["dev.mini.term"]);
    const bridge = await import("../state/desktopBridge");
    const sent = must(vi.mocked(bridge.dispatchPalettePayload).mock.calls[0]?.[0], "payload") as { command: string };
    expect(sent.command).toMatch(/^recall:thing:rc1\/0#It%20fit%20left%20of%20Notes/);
    // The main window runs it.
    act(() => render(null, root));
    await act(async () => { expect(runCommand(sent.command)).toBe(true); });
    await flush();
    expect(cols()).toEqual(["dev.mini.term", "dev.mini.reader"]);
    expect(toastText("Opened Reader, q3-report.pdf")).toContain(". It fit left of Notes");
    settings.mockRestore();
  });

  it("a command with no sentence, or a tail that is not one, opens the same and says no reason", async () => {
    labRecall.value = true;
    await act(async () => { expect(runCommand(`recall:rc2#${encodeURIComponent("Open the Vault now")}`)).toBe(true); });
    await flush();
    expect(cols()).toEqual(["dev.mini.notes", "dev.mini.browser"]);
    expect(toastText("Brought back")).toMatch(new RegExp(`^Brought back Notes, Browser from ${WHEN}\\.$`));
    toasts.value = [];
    focusedId.value = cols().length ? columns(layout.value)[0]!.id : null;
    await act(async () => { runCommand(recallHereCommand(withWhy("recallThing:rc1/0", "It fit left of Notes."))); });
    await flush();
    expect(toastText("Opened Reader, q3-report.pdf here")).toMatch(new RegExp(`from ${WHEN}\\. It fit left of Notes\\.$`));
  });
});
