// @vitest-environment happy-dom
// "Summarise @bud" in the launcher: a thing of the person's own goes with the question, read only on the press that asks.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { protection } from "../state/lock";
import { paletteSession } from "../state/desktopBridge";
import { apps, contexts, layout, paletteOpen, toasts } from "../state/store";
import { Palette } from "./Palette";
import { handlePaletteDispatch } from "./commands";
import { must } from "../testSupport";

const A = (id: string, appId: string, appName: string) => ({ id, appId, appName, title: id, sideEffect: "none", input: { type: "object", properties: {} } });
const ACTIONS = [A("notes.search.v1", "dev.mini.notes", "Notes"), A("notes.get.v1", "dev.mini.notes", "Notes"), A("teamboard.tasks.list.v1", "dev.mini.teamboard", "Board"), A("schedule.events.list.v1", "dev.mini.schedule", "Schedule"), A("browser.bookmarks.list.v1", "dev.mini.browser", "Browser"), A("browser.kept.about.v1", "dev.mini.browser", "Browser")];
const NOTES = [{ id: "n1", title: "Budget", text: "Rent 900" }, { id: "n2", title: "Budget plan", text: "Save more" }];
type Call = { action: string; input: Record<string, unknown> };
const calls: Call[] = [];
const asked: { messages: { content: string }[]; system: string }[] = [];
let noteGone = false;
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const answer = ({ action, input }: Call): unknown => {
    if (action === "notes.search.v1") return { notes: NOTES.filter((n) => n.title.toLowerCase().includes(String(input.query).toLowerCase())).map(({ id, title }) => ({ id, title })) };
    if (action === "notes.get.v1") return { note: noteGone ? null : NOTES.find((n) => n.id === input.id) };
    if (action === "teamboard.tasks.list.v1") return { tasks: String(input.query).toLowerCase().startsWith("ren") || input.query === "Renew passport" ? [{ id: "t1", title: "Renew passport", notes: "Form A", due: "2026-12-30", column: "todo" }] : [] };
    if (action === "browser.bookmarks.list.v1") return { bookmarks: [{ id: "b1", title: "Rail prices", url: "https://rail.test/" }] };
    if (action === "browser.kept.about.v1") return { sections: [{ id: "bookmark", items: [{ id: "b1" }] }] };
    return { events: [] };
  };
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), usage: async () => ({ enabled: true, proactive: true, windowDays: 30, apps: [] }), usageRecord: async () => ({}),
    invoke: async (r: Call) => { calls.push(r); return { status: "ok", invocation: "i", output: answer(r) }; },
    appToken: async () => ({ token: "t" }), settings: async () => ({}), capAs: async () => ({ models: [{ provider: "p", kind: "ollama", id: "llama3", default: true }], textOnlyOnce: true }),
    capStreamAs: async function* (_t: string, _c: string, _o: string, body: (typeof asked)[number]) { asked.push(body); yield { type: "text", text: "1200" }; yield { type: "done", stopReason: "end_turn" }; } } };
});
const { openView } = vi.hoisted(() => ({ openView: vi.fn() }));
vi.mock("../state/store", async (orig) => ({ ...(await orig<typeof import("../state/store")>()), openView }));

const app = (id: string, name: string, category: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
let root: HTMLElement;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const field = () => must(root.querySelector<HTMLInputElement>('.pal-root [role="combobox"]'), "field");
const rows = () => [...root.querySelectorAll<HTMLElement>('.pal-root [role="option"] .a')].map((e) => e.textContent);
const groups = () => [...root.querySelectorAll('.pal-root [role="listbox"] [role="group"]')].map((g) => g.getAttribute("aria-label"));
const chips = () => [...root.querySelectorAll(".pal-mentions .pal-seed-text")].map((e) => e.textContent);
const type = async (text: string, wait = 260) => { const el = field(); el.value = text; el.setSelectionRange(text.length, text.length); await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); await flush(wait); };
const key = async (k: string, o: KeyboardEventInit = {}) => { await act(async () => { (document.activeElement ?? field()).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await flush(40); };
const reads = () => calls.filter((c) => c.action === "notes.get.v1").length;
async function open(standalone = false) { act(() => render(h(Palette, { standalone }), root)); await flush(); field().focus(); }
/** Without the preview beside the list, which reads the thing it shows. */
const forget = () => { calls.length = 0; };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  calls.length = 0; asked.length = 0; noteGone = false; toasts.value = [];
  contexts.value = { active: { workspace: "w1" }, local: [{ id: "w1", name: "Home" }], accounts: [] } as never;
  apps.value = [app("dev.mini.agent", "Agent", "agent"), app("dev.mini.notes", "Notes", "productivity")];
  layout.value = { mode: 1, items: [] }; protection.value = null; paletteOpen.value = true;
  paletteSession.value = { shown: false, locked: false, seq: 0 };
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; apps.value = []; contexts.value = null as never; protection.value = null; localStorage.clear(); Object.assign(window, { ipc: undefined, __MINI__: undefined }); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("a thing named without @", () => {
  it("is offered under the first way to ask, and goes along only when it is added", async () => {
    await open();
    await type("summarise budget plan");
    const at = rows().indexOf("Add “Budget plan” to your question");
    expect(rows()[at - 1]).toMatch(/^Ask the agent/);
    expect(rows()[at + 1]).toBe("Answer here");
    expect(root.querySelector('.pal-root [role="option"][aria-selected="true"] .a')?.textContent).not.toContain("Add");
    const row = must([...root.querySelectorAll<HTMLElement>('.pal-root [role="option"]')][at], "row");
    await act(async () => { row.click(); }); await flush(20);
    expect(field().value).toBe("summarise @Budget plan ");
    expect(chips()).toEqual(["Budget plan"]);
    expect(openView).not.toHaveBeenCalled();
  });
  it("is not offered for a name that nothing has", async () => {
    await open();
    await type("summarise budget pla");
    expect(rows().filter((r) => r?.startsWith("Add “"))).toEqual([]);
  });
});

it("a bookmark goes with a question as its address", async () => {
  await open();
  await type("Is it cheaper than @rail"); await key("Enter"); await key("Enter");
  await vi.waitFor(() => expect(openView).toHaveBeenCalledWith(expect.objectContaining({ params: expect.objectContaining({ attachments: [{ kind: "page", label: "Rail prices", url: "https://rail.test/" }] }) })));
});

describe("the list behind @", () => {
  it("offers things of that name in the launcher's listbox, and Return adds one to the question", async () => {
    await open();
    await type("Summarise @bud");
    expect(groups()).toEqual(["Add to your question"]);
    expect(rows()).toEqual(["Budget", "Budget plan"]);
    expect(field().getAttribute("aria-activedescendant")).toBe(root.querySelector('[role="option"][aria-selected="true"]')?.id);
    await key("Enter");
    expect(field().value).toBe("Summarise @Budget ");
    expect(field().selectionStart).toBe(18);
    expect(chips()).toEqual(["Budget"]);
    expect(groups()).toEqual(["Ask with what you added"]);
    expect(rows()).toEqual(["Ask the agent", "Answer here"]);
    expect(openView).not.toHaveBeenCalled();
  });

  it("takes several, with the arrows and Tab, and Backspace takes one off", async () => {
    await open();
    await type("compare @bud"); await key("ArrowDown"); await key("Tab");
    expect(field().value).toBe("compare @Budget plan ");
    await type("compare @Budget plan and @ren"); await key("Tab");
    expect(chips()).toEqual(["Budget plan", "Renew passport"]);
    const el = field(); el.setSelectionRange(el.value.length - 1, el.value.length - 1);
    await key("Backspace");
    expect(field().value).toBe("compare @Budget plan and ");
    expect(chips()).toEqual(["Budget plan"]);
    await act(async () => { must(root.querySelector<HTMLElement>('[aria-label="Take Budget plan off your question"]'), "x").click(); });
    expect(chips()).toEqual([]);
    expect(rows().join()).toContain("Ask the agent");
  });

  it("changes nothing in an address, with no match, or once Escape closed it", async () => {
    await open();
    for (const text of ["write to me@budget", "tell @nobodyatall hello", "@budget is late"]) { await type(text); expect(groups()).not.toContain("Add to your question"); }
    await type("ask @bud"); await key("Escape");
    expect(field().value).toBe("ask @bud");
    expect(groups()).not.toContain("Add to your question");
    await key("Enter", { ctrlKey: true });
    expect(openView).toHaveBeenCalledWith({ appId: "dev.mini.agent", params: { prompt: "ask @bud", source: "palette" }, placement: "beside" });
  });

  it("is not there while Mini is locked or without Mini's Agent", async () => {
    paletteSession.value = { shown: true, locked: true, seq: 1 };
    await open(true); await type("Summarise @bud");
    expect(rows().join()).not.toContain("Budget plan");
    expect(calls).toEqual([]);
    act(() => render(null, root));
    paletteSession.value = { shown: false, locked: false, seq: 0 };
    apps.value = [app("dev.mini.notes", "Notes", "productivity")];
    await open(); await type("Summarise @bud");
    expect(groups()).not.toContain("Add to your question");
  });
});

describe("asking with what was added", () => {
  it("says what will be sent, reads it on the press, and hands it to the Agent as attachments", async () => {
    await open(); await type("Summarise @bud"); await key("Enter"); await flush(300);
    const beside = root.querySelector(".pal-detail")?.textContent ?? "";
    expect(beside).toContain("Sent to your AI model"); expect(beside).toContain("Note. Its text."); expect(beside).toContain("Nothing is read or sent until you press");
    forget(); await flush(300);
    expect(reads()).toBe(0);
    await key("Enter");
    expect(reads()).toBe(1);
    expect(openView).toHaveBeenCalledWith({ appId: "dev.mini.agent", placement: "beside", params: { prompt: "Summarise @Budget", source: "palette", attachments: [{ kind: "text", label: "Budget", text: "Rent 900", from: { kind: "note", id: "n1", title: "Budget" } }] } });
    expect(paletteOpen.value).toBe(false);
  });

  it("sends nothing and keeps the question when a thing is gone", async () => {
    await open(); await type("Summarise @bud"); await key("Enter");
    noteGone = true;
    await key("Enter", { ctrlKey: true });
    expect(openView).not.toHaveBeenCalled();
    expect(field().value).toBe("Summarise @Budget ");
    expect(root.querySelector(".pal-mentions-note")?.textContent).toBe("That note is no longer there. Nothing was sent.");
  });

  it("answers here with it, and takes it along when it goes on in the Agent", async () => {
    await open(); await type("is @bud"); await key("Enter"); await type("is @Budget over 1000"); forget();
    await key("Enter", { ctrlKey: true, shiftKey: true }); await flush(80);
    expect(asked[0]?.messages).toEqual([{ role: "user", content: "is @Budget over 1000\n\nAdded: @Budget (note)\n> Rent 900" }]);
    const place = must(root.querySelector<HTMLElement>('[data-place="answer"]'), "place");
    expect(place.textContent).toContain("With “Budget”");
    await key("Enter", { ctrlKey: true });
    expect(openView.mock.calls[0]?.[0].params.attachments.map((a: { label: string }) => a.label)).toEqual(["Budget", "Quick answer"]);
  });

  it("asks nothing of the model when what was added cannot be read here", async () => {
    await open(); await type("is @bud"); await key("Enter"); await type("is @Budget over 1000");
    noteGone = true;
    await key("Enter", { ctrlKey: true, shiftKey: true }); await flush(80);
    expect(asked).toEqual([]);
    expect(root.querySelector(".la-problem")?.textContent).toContain("Nothing was sent.");
  });

  it("opens the Agent with it and sends nothing when only its name is there", async () => {
    await open(); await type("@bud"); await key("Enter");
    expect(rows()).toEqual(["Write about “Budget” in the Agent"]);
    await key("Enter");
    expect(openView.mock.calls[0]?.[0].params).toMatchObject({ source: "launcher" });
    expect(openView.mock.calls[0]?.[0].params).not.toHaveProperty("prompt");
  });
});

describe("the floating launcher", () => {
  it("names the things to the main window, which reads them itself", async () => {
    const posted: Record<string, unknown>[] = [];
    Object.assign(window, { __MINI__: { desktop: true }, ipc: { postMessage: (s: string) => { posted.push(JSON.parse(s)); } } });
    paletteSession.value = { shown: true, locked: false, seq: 1 };
    await open(true); await type("Summarise @bud"); await key("Enter"); await key("Enter");
    const payload = must(posted.filter((p) => p.type === "palette.dispatch").map((p) => p.payload as Record<string, unknown>)[0], "payload");
    expect(payload).toMatchObject({ kind: "about", text: "Summarise @Budget ", things: [{ label: "@Budget", hit: { id: "note:dev.mini.notes:n1", kind: "note", workspace: "w1" } }] });
    expect(JSON.stringify(posted)).not.toContain("Rent 900");
    expect(openView).not.toHaveBeenCalled();
    handlePaletteDispatch(payload); await flush(300);
    expect(openView).toHaveBeenCalledWith(expect.objectContaining({ params: expect.objectContaining({ prompt: "Summarise @Budget", attachments: [expect.objectContaining({ text: "Rent 900" })] }) }));
    openView.mockClear();
    handlePaletteDispatch({ kind: "about", text: "x @Talk", things: [{ label: "@Talk", hit: { id: "e", kind: "event", appId: "dev.mini.schedule", title: "Talk", ref: "e1", facts: { private: true } } }] }); await flush(100);
    expect(openView).not.toHaveBeenCalled();
  });
});
