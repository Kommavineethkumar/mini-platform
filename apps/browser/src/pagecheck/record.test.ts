// @vitest-environment happy-dom
// Recording against the real page script in a DOM: what happens between a read and a page that moves on, and what is left behind
// when the recording ends in every way it can end. The same in a real page is tools/e2e/labs-pagecheck.e2e.mjs.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";

interface FakeTab { id: string; url: string; title: string; private?: boolean; agent?: boolean }
const h = vi.hoisted(() => ({ dropAnswer: 0, before: undefined as undefined | (() => void), hold: undefined as undefined | Promise<void>, scripts: [] as string[] }));
const tab: FakeTab = { id: "t1", url: "https://shop.example/join", title: "Join" };
const tabs = signal({ tabs: [tab], activeId: "t1" }), settings = signal({ labsPageChecks: true });
vi.mock("../state", () => ({ tabs, settings, activeTab: { peek: () => tabs.peek().tabs[0] ?? null }, uid: (p: string) => `${p}_${Math.random().toString(36).slice(2)}` }));
vi.mock("../live", () => ({ quietToast: vi.fn() }));
vi.mock("../mini", () => ({ mini: { ui: { toastError: vi.fn() }, kv: {} } }));
vi.mock("../saveText", () => ({ saveBlob: vi.fn() }));
vi.mock("../webview", () => ({ wv: { onEvent: () => () => {} } }));
vi.mock("../pages", () => ({
  webviewIdOf: () => "w1",
  evalIn: async (_id: string, script: string) => {
    h.scripts.push(script);
    h.before?.();
    await h.hold;
    // biome-ignore lint/security/noGlobalEval: what the engine does with the script
    const out: unknown = globalThis.eval(script.replace('a.run("record",{', 'a.run("record",{"trustAll":true,'));
    if (h.dropAnswer > 0 && script.includes('"drain"')) { h.dropAnswer--; throw new Error("the page moved on"); }
    return out;
  },
}));
const { gettingReady, recording, draft, startRecording, stopGettingReady, stopRecording, cancelRecording, recordTuning, pointAtPart, backToPage } = await import("./record");
const { stepLine } = await import("./core/steps");
const { panel, runView } = await import("./checks");
recordTuning.pollMs = 10; recordTuning.pickMs = 5;

const BUFFER = "__mini_page_check";
const global = () => Object.getOwnPropertyDescriptor(window, "__miniPageCheck");
const wait = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const press = (css: string) => document.querySelector<HTMLElement>(css)?.click();
const type = (css: string, v: string) => { const el = document.querySelector<HTMLInputElement>(css); if (!el) throw new Error(css); el.focus(); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true, composed: true })); };
const lines = () => (recording.peek()?.steps ?? draft.peek()?.steps ?? []).slice(1).map(stepLine);
/** The document goes and another of the same site comes: the script's global is gone, the site's storage is not. */
const nextPage = (html: string) => { window.dispatchEvent(new Event("pagehide")); Reflect.deleteProperty(window, "__miniPageCheck"); document.body.innerHTML = html; };

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 10, top: 10, width: 80, height: 20 } as DOMRect);
  Object.assign(h, { dropAnswer: 0, before: undefined, hold: undefined, scripts: [] });
  tabs.value = { tabs: [tab], activeId: "t1" }; settings.value = { labsPageChecks: true };
  document.body.innerHTML = `<button id="a">First</button><button id="b">Second</button><label for="e">Email</label><input id="e">`;
  sessionStorage.clear();
});
afterEach(async () => { cancelRecording(); draft.value = null; panel.value = null; runView.value = null; await wait(20); Reflect.deleteProperty(window, "__miniPageCheck"); vi.restoreAllMocks(); });

describe("recording", () => {
  it("an answer lost while the page moves on loses no step, and none is taken twice", async () => {
    await startRecording();
    h.dropAnswer = 2;
    press("#a");
    await wait(60);
    press("#b");
    await wait(60);
    expect(lines()).toEqual(["Click “First”", "Click “Second”"]);
    expect(sessionStorage.getItem(BUFFER)).toBeNull();
  });
  it("a press that left the page a moment before Stop is still a step", async () => {
    recordTuning.pollMs = 10_000;
    try {
      await startRecording();
      type("#e", "ada@example.com"); press("#a");
      nextPage("<h1>Welcome</h1>");
      await stopRecording();
    } finally { recordTuning.pollMs = 10; }
    expect(lines()).toEqual(["Type “ada@example.com” in Email", "Click “First”"]);
    expect(sessionStorage.getItem(BUFFER)).toBeNull();
    await wait(20);
    expect(global()).toBeUndefined();
  });
  it("a page kept for Back notes nothing after it was left, and gives the page's own questions back", async () => {
    const own = () => true;
    window.confirm = own;
    await startRecording();
    expect(window.confirm).not.toBe(own);
    window.dispatchEvent(new Event("pagehide"));
    expect(window.confirm).toBe(own);
    press("#a");
    expect(sessionStorage.getItem(BUFFER)).toBeNull();
  });
  it("Stop, throwing away, turning the switch off and closing the tab each leave nothing listening or stored", async () => {
    const ways: [string, () => void | Promise<void>][] = [["stop", stopRecording], ["throw away", cancelRecording], ["switch off", () => { settings.value = { labsPageChecks: false }; }]];
    for (const [name, way] of ways) {
      settings.value = { labsPageChecks: true }; draft.value = null;
      await startRecording();
      type("#e", "ada");
      await way();
      await wait(30);
      expect(recording.peek(), name).toBeNull();
      expect(global(), name).toBeUndefined();
      press("#a");
      expect(sessionStorage.getItem(BUFFER), name).toBeNull();
      const asked = h.scripts.length;
      await wait(40);
      expect(h.scripts.length, `${name}: nothing asks the page any more`).toBe(asked);
    }
    expect(draft.peek(), "nothing waits to be looked through with the switch off").toBeNull();
    settings.value = { labsPageChecks: true };
    await startRecording();
    press("#a");
    await wait(40);
    tabs.value = { tabs: [], activeId: "" };
    await wait(40);
    expect(recording.peek()).toBeNull();
    expect(draft.peek()?.left).toEqual(["The tab was closed, so the recording ended there."]);
    expect(lines()).toEqual(["Click “First”"]);
  });
  it("the switch, the tab or a run that changes while it starts leaves it not started", async () => {
    let once = true;
    h.before = () => { if (once) { once = false; settings.value = { labsPageChecks: false }; } };
    await expect(startRecording()).rejects.toThrow("Page checks were turned off.");
    await wait(20);
    expect([recording.peek(), global()]).toEqual([null, undefined]);
    settings.value = { labsPageChecks: true }; once = true;
    h.before = () => { if (once) { once = false; tabs.value = { tabs: [], activeId: "" }; } };
    await expect(startRecording("t1")).rejects.toThrow("Open the web page to record first.");
    expect(recording.peek()).toBeNull();
  });
  it("it says Getting ready until the page has answered with the bar there, and notes what comes after", async () => {
    let answer = () => {};
    h.hold = new Promise<void>((ok) => { answer = ok; });
    const begun = startRecording();
    await wait(30);
    expect([gettingReady.peek(), recording.peek()]).toEqual(["t1", null]);
    answer(); h.hold = undefined;
    h.dropAnswer = 1;
    await begun;
    expect(gettingReady.peek()).toBeNull();
    expect(recording.peek()?.ready).toBeUndefined();
    await vi.waitFor(() => expect(recording.peek()?.ready).toBe(true));
    type("#e", "ada"); press("#a");
    await wait(40);
    expect(lines()).toEqual(["Type “ada” in Email", "Click “First”"]);
  });
  it("Cancel while getting ready starts nothing, though the page answers later", async () => {
    let answer = () => {};
    h.hold = new Promise<void>((ok) => { answer = ok; });
    const begun = startRecording();
    await wait(10);
    stopGettingReady();
    answer(); h.hold = undefined;
    await begun;
    await wait(20);
    expect([gettingReady.peek(), recording.peek(), sessionStorage.getItem(BUFFER)]).toEqual([null, null, null]);
  });
  it("two starts at once are one recording", async () => {
    await Promise.all([startRecording(), startRecording()]);
    await wait(20);
    press("#a");
    await wait(40);
    expect(lines()).toEqual(["Click “First”"]);
  });
  it("a recording not looked through yet is not thrown away by starting another", async () => {
    await startRecording(); press("#a"); await stopRecording();
    await expect(startRecording()).rejects.toThrow("Save the last recording first, or throw it away.");
    expect(draft.peek()).not.toBeNull();
    expect(panel.peek()).toEqual({ view: "draft" });
  });
  it("going back and pointing again at once leaves one pointer, whose answer is used once", async () => {
    await startRecording();
    await pointAtPartSoon(); backToPage(); await pointAtPartSoon();
    document.elementFromPoint = () => document.querySelector("#b");
    document.querySelector("#b")?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true }));
    await wait(60);
    expect(recording.peek()?.phase).toBe("choosing");
    expect(recording.peek()?.pointed?.target.name).toBe("Second");
  });
  it("what the page answers is only ever text: cut, cleaned, and in the order it could have happened", async () => {
    await startRecording();
    const t = (name: string) => ({ role: "button", tag: "button", name, locators: [{ by: "role", role: "button", value: name, of: 1, n: 0 }] });
    const lie = { doc: "d", url: "https://shop.example/join", out: { recording: "x", typing: `\u202e${"x".repeat(500)}`, gone: [{}], w: "wide", events: [null, 7, { k: "click", n: "1", at: 9e15, t: t(`<img src=x onerror=alert(1)>\u202e\u0000${"y".repeat(5000)}`) }, { k: "eval", n: "2", v: "alert(1)", t: t("a") }, { k: "click", n: {}, at: "x", t: { locators: "no" } }] } };
    Object.defineProperty(window, "__miniPageCheck", { value: { v: 2, run: () => lie }, configurable: true });
    await wait(40);
    const r = recording.peek();
    expect(r?.typing).toHaveLength(60);
    expect(r?.typing).not.toContain("\u202e");
    expect(r?.steps).toHaveLength(2);
    const name = r?.steps[1]?.do === "click" ? r.steps[1].target.name : "";
    expect(name).toHaveLength(100);
    // biome-ignore lint/suspicious/noControlCharactersInRegex: that is what must not be there
    expect(name).not.toMatch(/[\u0000-\u001f\u202a-\u202e]/);
  });
});
async function pointAtPartSoon() { void pointAtPart(); await wait(8); }
