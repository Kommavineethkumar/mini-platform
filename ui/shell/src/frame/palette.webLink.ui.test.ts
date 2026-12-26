// @vitest-environment happy-dom
// A web link in the launcher, as a person uses it: a pasted link shows two choices and starts nothing, Return on the second puts the
// page away, the Actions menu and Tab hold the other times, and a link with a sign-in code in it is only ever opened.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, layout, paletteOpen, paletteSeed, toasts } from "../state/store";
import { usageInfo } from "../state/usage";
import { dispatchPalettePayload, paletteSession } from "../state/desktopBridge";
import { Palette } from "./Palette";
import { must } from "../testSupport";

const SNOOZE = "browser.page.snooze.v1", UNDO = "browser.page.snooze.undo.v1", LINK = "https://example.com/plans";
const WATCH = "browser.watch.create.v1", PLAN = "browser.watch.plan.v1";
const WATCHER = [
  { id: WATCH, appId: "dev.mini.browser", appName: "Browser", title: "Watch a page", sideEffect: "external", input: { type: "object", required: ["url"], properties: { url: { type: "string" } } } },
  { id: PLAN, appId: "dev.mini.browser", appName: "Browser", title: "Say what Mini would look for on a page", sideEffect: "none", input: { type: "object", properties: {} } },
];
const GET = "browser.page.answer.v1";
const GETTER = { id: GET, appId: "dev.mini.browser", appName: "Browser", title: "Get one thing from a page", sideEffect: "external", input: { type: "object", required: ["url", "ask"], properties: { url: { type: "string" }, ask: { type: "string" } } } };
const REMIND = { id: "platform.reminder.set.v1", appId: "dev.mini.platform", appName: "Reminders", title: "Set a reminder", sideEffect: "local", input: { type: "object", required: ["text"], properties: { text: { type: "string" }, at: { type: "string" } } } };
let watcher = false, getter = false, reminders = false;
let answer: Record<string, unknown> = {};
const ACTIONS = [
  { id: SNOOZE, appId: "dev.mini.browser", appName: "Browser", title: "Snooze a link", sideEffect: "local", input: { type: "object", required: ["url", "until"], properties: { url: { type: "string" }, until: { type: "string" }, repeat: { type: "object" } } } },
  { id: UNDO, appId: "dev.mini.browser", appName: "Browser", title: "Undo snoozing a link", sideEffect: "local", input: { type: "object", properties: {} } },
];
const calls: { action: string; input: Record<string, unknown> }[] = [];
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [...ACTIONS, ...(watcher ? WATCHER : []), ...(getter ? [GETTER] : []), ...(reminders ? [REMIND] : [])], coreSettings: async () => ({}), saveCoreSettings: async () => ({}), usage: async () => ({ enabled: true, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "",
    invoke: async (r: { action: string; input: Record<string, unknown> }) => {
      calls.push(r);
      if (r.action in answer) return { status: "ok", invocation: "i", output: answer[r.action] };
      return { status: "ok", invocation: "i", output: r.action === SNOOZE ? { tabId: "t1", undo: { action: UNDO, input: { tabId: "t1", until: r.input.until } } } : { undone: true, message: "The page is no longer snoozed." } };
    } } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn(), sidebarCreate: vi.fn(async () => {}) }));
vi.mock("../state/desktopBridge", async (orig) => ({ ...(await orig<typeof import("../state/desktopBridge")>()), dispatchPalettePayload: vi.fn(), closeFloatingPalette: vi.fn() }));

let root: HTMLElement;
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'));
const title = (el: Element | null | undefined) => el?.querySelector(".a")?.textContent ?? "";
const address = () => [...root.querySelectorAll<HTMLElement>('[data-group="address"] [role="option"]')].map(title);
const selected = () => title(root.querySelector('[role="option"][aria-selected="true"]'));
const key = async (k: string, o: KeyboardEventInit = {}) => { await act(async () => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await flush(); };
const show = async (typed: string, props: { standalone?: boolean } = {}) => {
  act(() => render(h(Palette, props), root)); await flush();
  const el = field(); el.value = typed;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); await flush();
};

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  calls.length = 0; watcher = getter = reminders = false; answer = {}; toasts.value = []; usageInfo.value = null; layout.value = { mode: 1, items: [] };
  apps.value = [{ id: "dev.mini.browser", enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", category: "browser", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Browser", slots: ["pane"] }] } }] as never;
  paletteSession.value = { shown: true, locked: false, seq: 1 }; paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); paletteOpen.value = false; paletteSeed.value = ""; apps.value = []; layout.value = { mode: 1, items: [] }; toasts.value = [];
  vi.clearAllMocks(); vi.unstubAllGlobals();
});

describe("a pasted web link", () => {
  it("shows two choices, opening it first, and starts nothing by itself", async () => {
    await show(LINK);
    expect(address()).toEqual(["Open example.com/plans", expect.stringMatching(/^Snooze until tomorrow at /)]);
    expect(selected()).toBe("Open example.com/plans");
    expect([calls, layout.value.items, paletteOpen.value]).toEqual([[], [], true]);
  });

  it("is put away with Down and Return, without a Browser, and Undo takes it back", async () => {
    await show(LINK);
    await key("ArrowDown"); await key("Enter");
    expect(calls).toEqual([expect.objectContaining({ action: SNOOZE, input: { url: LINK, until: expect.any(String) } })]);
    expect([paletteOpen.value, layout.value.items]).toEqual([false, []]);
    const said = must(toasts.value.at(-1));
    expect(said.text).toMatch(/^Snoozed until tomorrow at .*: example\.com\/plans$/);
    expect(said.action).toBe("Undo");
    await act(async () => { said.onAction?.(); }); await flush();
    expect(calls.at(-1)).toMatchObject({ action: UNDO, input: { tabId: "t1", until: must(calls[0]).input.until } });
    expect(toasts.value.at(-1)?.text).toBe("The page is no longer snoozed.");
  });

  it("has the other times one step into the Actions menu", async () => {
    await show(LINK);
    await key("k", { ctrlKey: true });
    const menu = () => [...root.querySelectorAll(".lp-act")].map((x) => x.textContent ?? "").filter((t) => /Snooze until/.test(t));
    expect(menu()).toEqual([expect.stringContaining("Snooze until tomorrow at"), expect.stringContaining("Snooze until another time…")]);
    await act(async () => { must([...root.querySelectorAll<HTMLElement>(".lp-act")].find((x) => x.textContent?.includes("another time"))).click(); }); await flush();
    const times = [...root.querySelectorAll(".lp-act")].map((x) => x.textContent ?? "");
    expect(times[0]).toMatch(/^Tomorrow at /);
    expect(times.at(-1)).toBe("Choose when it comes back…");
    expect(calls).toEqual([]);
  });

  it("asks for a day and a time on Tab", async () => {
    await show(LINK);
    await key("ArrowDown"); await key("Tab");
    expect(root.querySelector('input[type="date"]')).not.toBeNull();
    expect(root.querySelector('input[type="time"]')).not.toBeNull();
    expect(calls).toEqual([]);
    // One press is one snooze, though both the field and the form hear it.
    await key("Enter", { ctrlKey: true });
    expect(calls).toEqual([expect.objectContaining({ action: SNOOZE })]);
  });

  it("with a sign-in code in it can only be opened", async () => {
    await show(`${LINK}?token=abc123`);
    expect(address()).toHaveLength(1);
    await key("k", { ctrlKey: true });
    expect(root.querySelector(".lp-actions")?.textContent).not.toContain("Snooze");
  });
});

describe("“snooze” and a link", () => {
  it("leads with the time that was typed", async () => {
    await show(`snooze ${LINK} in 2 hours`);
    expect(selected()).toMatch(/^Snooze until /);
    await key("Enter");
    expect(Date.parse(String(must(calls[0]).input.until)) - Date.now()).toBeGreaterThan(110 * 60_000);
  });
  it("is found in a pasted message, with the whole address shown", async () => {
    await show(`Hi Sam, the new plans are on ${LINK}. See you!`);
    expect(address()).toEqual(["Open example.com/plans", expect.stringMatching(/^Snooze until tomorrow at /)]);
    expect(selected()).toBe("Open example.com/plans");
    expect(root.querySelector(".pal-detail")?.textContent).toContain(LINK);
    await key("ArrowDown"); await key("Enter");
    expect(calls).toEqual([expect.objectContaining({ action: SNOOZE, input: { url: LINK, until: expect.any(String) } })]);
  });
  it("comes after what the words ask to make", async () => {
    reminders = true;
    await show(`remind me to read ${LINK} tomorrow 9am`);
    expect(selected()).toMatch(/remind/i);
    expect(address()[0]).toBe("Open example.com/plans");
  });

  it("comes back on the days that were typed", async () => {
    await show(`snooze ${LINK} every monday 9am`);
    expect(selected()).toBe("Bring it back every Monday at 9:00 AM");
    expect(root.querySelector(".pal-detail")?.textContent).toContain("Close it when you are done, and it comes back next time.");
    await key("Enter");
    expect(calls).toEqual([expect.objectContaining({ action: SNOOZE, input: { url: LINK, until: expect.any(String), repeat: { at: "09:00", days: [1] } } })]);
    expect(toasts.value.at(-1)).toMatchObject({ text: "Comes back every Monday at 9:00 AM: example.com/plans", action: "Undo" });
  });

  it("does nothing on a link that may sign someone in, and says so", async () => {
    await show(`snooze ${LINK}?token=abc123 friday`);
    expect(selected()).toBe("Mini does not keep this link");
    await key("Enter");
    expect([calls, paletteOpen.value]).toEqual([[], true]);
  });
  it("from the floating launcher goes to the main window, which says what was done", async () => {
    await show(LINK, { standalone: true });
    await key("ArrowDown"); await key("Enter");
    expect(calls).toEqual([]);
    expect(dispatchPalettePayload).toHaveBeenCalledWith(expect.objectContaining({ kind: "action", actionId: SNOOZE, input: { url: LINK, until: expect.any(String) }, quick: expect.objectContaining({ kind: "link" }) }));
  });
});

describe("watching a link", () => {
  beforeEach(() => { watcher = true; });
  const button = (text: string) => must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim().startsWith(text)));
  const click = async (text: string) => { await act(async () => { button(text).click(); }); await flush(); };

  it("asks once, saying what Mini will do, and starts on the second press", async () => {
    answer = { [WATCH]: { created: true, alreadyTrue: false, watch: { id: "w1" }, check: { result: "first" } }, "browser.watch.remove.v1": { removed: true } };
    await show(LINK);
    expect(address()).toEqual(["Open example.com/plans", "Watch this page for changes"]);
    await key("ArrowDown"); await key("Enter");
    expect(calls).toEqual([]);
    expect(root.textContent).toContain("Mini looks at this page on example.com every hour");
    await click("Watch it");
    expect(calls).toEqual([expect.objectContaining({ action: WATCH, input: { url: LINK, every: "hour" } })]);
    const said = must(toasts.value.at(-1));
    expect([said.text, said.action]).toEqual(["Watching example.com/plans, every hour.", "Undo"]);
    await act(async () => { said.onAction?.(); }); await flush();
    expect(calls.at(-1)).toMatchObject({ action: "browser.watch.remove.v1", input: { id: "w1" } });
  });
  it("reads words of the person's own first, and says when the page's text goes to the AI service", async () => {
    answer = { [PLAN]: { means: "Reads the page for “x”, with your AI service.", needsModel: true, modelReady: true }, [WATCH]: { created: true, alreadyTrue: true, watch: { id: "w1" } } };
    await show(`watch ${LINK} when tickets go on sale every day`);
    await key("Enter"); await flush();
    expect(calls).toEqual([expect.objectContaining({ action: PLAN, input: { ask: "when tickets go on sale" } })]);
    expect(root.textContent).toContain("The page’s text goes to that service.");
    await click("Watch it");
    expect(calls.at(-1)).toMatchObject({ action: WATCH, input: { url: LINK, ask: "when tickets go on sale", every: "day", allowModel: true } });
    expect(toasts.value.at(-1)?.text).toBe("That is so on the page already, right now.");
  });
  it("starts nothing when there is no AI service to read it", async () => {
    answer = { [PLAN]: { means: "x", needsModel: true, modelReady: false } };
    await show(`watch ${LINK} when tickets go on sale`);
    await key("Enter"); await flush();
    expect(calls).toHaveLength(1);
    expect(toasts.value.at(-1)?.text).toContain("none is set up");
  });
});

describe("one thing from a page", () => {
  beforeEach(() => { getter = true; });
  const click = async (text: string) => { await act(async () => { must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim().startsWith(text))).click(); }); await flush(); };
  const last = () => must(toasts.value.at(-1));
  const found = { answer: { says: "found", parts: [{ text: "£9.00", line: "Day pass £9.00" }], by: "mini" } };

  it("asks once, then says the page's own words with a way to open the page", async () => {
    answer = { [GET]: found };
    await show(`get ${LINK} price of a day pass`);
    await key("Enter");
    expect(calls).toEqual([]);
    expect(root.textContent).toContain("Mini reads this page on example.com once, as a visitor who is not signed in");
    await click("Get it");
    expect(calls).toEqual([expect.objectContaining({ action: GET, input: { url: LINK, ask: "price of a day pass" } })]);
    expect(toasts.value.map((t) => t.text)).toEqual(["Reading example.com/plans…", "price of a day pass: “£9.00”"]);
    expect(last()).toMatchObject({ action: "Open the page", ttl: 60_000 });
    expect(last().undo).toBeUndefined();
  });
  it("sends the page's text to the AI service only on the notice's own button", async () => {
    answer = { [GET]: { needs: "model" } };
    await show(`get ${LINK} cheapest plan`);
    await key("Enter"); await click("Get it");
    expect(last()).toMatchObject({ action: "Use my AI service", text: "Mini can’t find “cheapest plan” by itself. Your AI service can read the page’s text and look for it." });
    expect(calls).toHaveLength(1);
    answer = { [GET]: found };
    await act(async () => { last().onAction?.(); }); await flush();
    expect(calls.at(-1)).toMatchObject({ action: GET, input: { url: LINK, ask: "cheapest plan", allowModel: true } });
    expect(last().text).toBe("cheapest plan: “£9.00”");
  });
  it("says so when the page does not", async () => {
    answer = { [GET]: { answer: { says: "none", parts: [] } } };
    await show(`get ${LINK} hours`); await key("Enter"); await click("Get it");
    expect(last().text).toBe("The page doesn’t seem to say.");
  });
  it.each([
    [{ answer: { says: "none", parts: [] }, visitor: true }, "The page doesn’t seem to say. Mini read the page without signing in, so it may see less than you do."],
    [{ answer: { says: "none", parts: [], partly: true }, visitor: true }, "Mini didn’t find this in the parts it read. The page is very long."],
    [{ answer: { says: "unsure", parts: [], late: true }, visitor: true }, "The page was still loading when Mini read it. Look again in a moment."],
    [{ answer: { says: "unsure", parts: [] } }, "Mini can’t tell which part of the page answers this."],
  ])("says why there is no answer: %#", async (output, said) => {
    answer = { [GET]: output };
    await show(`get ${LINK} hours`); await key("Enter"); await click("Get it");
    expect(last().text).toBe(said);
  });
  it("says so when there is no AI service to read it", async () => {
    answer = { [GET]: { needs: "model" } };
    await show(`get ${LINK} hours`); await key("Enter"); await click("Get it");
    await act(async () => { last().onAction?.(); }); await flush();
    expect(last().text).toContain("Mini needs an AI service to find this.");
  });
  it("is one step away in the Actions of a pasted link, and the form's press is the yes", async () => {
    answer = { [GET]: found };
    await show(LINK);
    await key("k", { ctrlKey: true });
    await act(async () => { must([...root.querySelectorAll<HTMLElement>(".lp-act")].find((x) => x.textContent?.includes("Get one thing"))).click(); }); await flush();
    const box = must(root.querySelector<HTMLInputElement>(".lp-form input"));
    await act(async () => { box.value = "price"; box.dispatchEvent(new Event("input", { bubbles: true })); }); await flush();
    expect(calls).toEqual([]);
    await act(async () => { box.focus(); box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true })); }); await flush();
    expect(calls).toEqual([expect.objectContaining({ action: GET, input: { url: LINK, ask: "price" } })]);
  });
});
