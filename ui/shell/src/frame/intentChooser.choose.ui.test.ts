// @vitest-environment happy-dom
// Choosing in the "send to an app" chooser: typing finds an app, the app used last leads, text or a link can be copied instead,
// and one field holds the keyboard for the whole list.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IntentHandler } from "@mini/types";
import { must } from "../testSupport";

const settings = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, coreSettings: vi.fn(async () => settings.value), saveCoreSettings: vi.fn(async () => ({})) } };
});
const { IntentChooser, intentAsk, sendIntent, sendOwn } = await import("./IntentChooser");
const { apps, layout } = await import("../state/store");
const { noteHandler } = await import("../state/intentLast");

const app = (id: string, name: string, kind: "view" | "action" = "view"): IntentHandler => ({ id: `dev.mini.${id}/${kind === "view" ? "view:main" : "x.do.v1"}`, appId: `dev.mini.${id}`, appName: name, title: `Open in ${name}`, intent: "share.text", kind, ...(kind === "view" ? { view: "main" } : { action: "x.do.v1" }), icon: "/i.svg" });
const FEW = [app("agent", "Agent"), app("editor", "Editor"), app("notes", "Notes")];
const MANY = [...FEW, app("canvas", "Canvas"), app("mail", "Mail"), app("reader", "Reader")];
let installed: IntentHandler[] = [];
const delivered: Record<string, unknown>[] = [];
const asked: string[] = [];
const copied: string[] = [];
const root = document.createElement("div");
const outside = document.createElement("button");

beforeEach(() => {
  settings.value = {}; delivered.length = 0; asked.length = 0; copied.length = 0; installed = FEW;
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "GET" && url.includes("/api/v1/intents?")) { asked.push(url); return { ok: true, json: async () => ({ handlers: installed }) }; }
    if (init.method === "POST" && url.endsWith("/api/v1/intents/deliver")) { delivered.push(JSON.parse(String(init.body))); return { ok: true, json: async () => ({ ok: true, status: "opened" }) }; }
    throw new Error(`Unexpected fixture request to ${url}`);
  }));
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(async (t: string) => { copied.push(t); }) } });
  document.body.append(outside, root);
  outside.focus();
  act(() => render(h(IntentChooser, {}), root));
});
afterEach(() => { act(() => render(null, root)); root.remove(); outside.remove(); intentAsk.value = null; apps.value = []; layout.value = { mode: 1, items: [] }; vi.unstubAllGlobals(); });

const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'));
const rows = () => [...root.querySelectorAll<HTMLElement>('[role="option"]')];
const names = () => rows().map((r) => r.querySelector(".ic-app")?.textContent);
const press = (key: string, opts: KeyboardEventInit = {}) => act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...opts })); });
const type = (text: string) => act(async () => { const f = field(); f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); });
const button = (text: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === text);
async function ask(data: Record<string, unknown> = { title: "Trip", text: "Departs 09:40" }, intent = "share.text") {
  const done = sendIntent("dev.mini.schedule", intent, data);
  await vi.waitFor(() => { expect(intentAsk.value).not.toBeNull(); expect(document.activeElement).toBe(field()); });
  return done;
}
/** Start a send without waiting for its answer. */
async function start(data?: Record<string, unknown>, intent?: string) { let r: Awaited<ReturnType<typeof ask>> | undefined; void ask(data, intent).then((x) => { r = x; }); await vi.waitFor(() => expect(document.activeElement).toBe(field())); return () => r; }

describe("the list", () => {
  it("is one listbox run from one field: no row is a Tab stop, and the row Return would pick is named", async () => {
    await start();
    expect(field().getAttribute("aria-controls")).toBe(root.querySelector('[role="listbox"]')?.id);
    expect(root.querySelector('[role="listbox"]')?.hasAttribute("aria-activedescendant")).toBe(false);
    expect(rows().map((r) => r.tabIndex)).toEqual([-1, -1, -1]);
    await press("ArrowDown");
    expect(document.activeElement).toBe(field());
    expect(field().getAttribute("aria-activedescendant")).toBe(rows()[1]?.id);
    expect(rows().map((r) => r.getAttribute("aria-selected"))).toEqual(["false", "true", "false"]);
    await press("ArrowUp"); await press("ArrowUp");
    expect(field().getAttribute("aria-activedescendant")).toBe(rows()[2]?.id);
  });

  it("goes further than a row with End, Home, the page keys and Mod+Down, and not while an input method chooses text", async () => {
    installed = MANY; noteHandler("share.text", must(FEW[2]).id);
    await start();
    const told = () => rows().findIndex((r) => r.id === field().getAttribute("aria-activedescendant"));
    await press("End", { isComposing: true }); expect(told()).toBe(0);
    await press("End"); expect(told()).toBe(5);
    await press("PageDown"); expect(told(), "a page stops at the end").toBe(5);
    await press("PageUp"); expect(told()).toBe(0);
    await press("ArrowDown", { ctrlKey: true });
    expect(rows()[told()]?.previousElementSibling?.className, "the first of the apps not used before").toBe("ic-sep");
    await press("Home"); expect(told()).toBe(0);
  });

  it("letters typed on one of its buttons go to the field, and closing it gives the keyboard back", async () => {
    await start();
    must(button("Cancel")).focus();
    await press("n");
    expect(document.activeElement).toBe(field());
    await press("Escape");
    await vi.waitFor(() => expect(document.activeElement).toBe(outside));
  });

  it("finds an app as the person types, and Return and a number pick from what is found", async () => {
    await start();
    expect(root.querySelector(".ic-find")?.classList.contains("quiet")).toBe(true);
    await type("e");
    expect(root.querySelector(".ic-find")?.classList.contains("quiet")).toBe(false);
    await type("note");
    expect(names()).toEqual(["Notes"]);
    await press("Enter");
    await vi.waitFor(() => expect(delivered.map((d) => d.handler)).toEqual([FEW[2]?.id]));
    await start();
    await type("edit"); await press("1", { ctrlKey: true });
    await vi.waitFor(() => expect(delivered.at(-1)?.handler).toBe(FEW[1]?.id));
  });

  it("keeps a number for itself: the shell's own ⌘1 to ⌘3 set the panes", async () => {
    const shell = vi.fn(); window.addEventListener("keydown", shell);
    await start();
    await press("9", { ctrlKey: true }); await press("2", { ctrlKey: true });
    window.removeEventListener("keydown", shell);
    expect(shell).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(delivered).toHaveLength(1));
  });

  it("shows the field from the start with more than five apps", async () => {
    installed = MANY;
    await start();
    expect(root.querySelector(".ic-find")?.classList.contains("quiet")).toBe(false);
  });

  it("says when nothing matches, sends nothing then, and Escape first clears what was typed", async () => {
    const result = await start();
    await type("zzz");
    expect(root.querySelector('[role="status"]')?.textContent).toBe("No app here matches “zzz”.");
    expect(button("Send")?.disabled).toBe(true);
    await press("Enter");
    expect(intentAsk.value).not.toBeNull();
    await press("Escape");
    expect(rows()).toHaveLength(3);
    await press("Escape");
    await vi.waitFor(() => expect(result()).toMatchObject({ ok: false, status: "cancelled" }));
    expect(delivered).toEqual([]);
    await vi.waitFor(() => expect(document.activeElement).toBe(outside));
  });
});

describe("the app used last", () => {
  it("leads the next time the same kind of thing is sent, and not for another kind", async () => {
    await start();
    act(() => must(rows()[2]).click());
    await vi.waitFor(() => expect(delivered).toHaveLength(1));
    await start();
    expect(names()).toEqual(["Notes", "Agent", "Editor"]);
    expect(rows().map((r) => r.querySelector(".ic-last")?.textContent)).toEqual(["Used last", undefined, undefined]);
    await press("Escape");
    await start({ url: "https://a.example/", title: "A" }, "share.url");
    expect(names()).toEqual(["Agent", "Editor", "Notes"]);
    expect(JSON.stringify({ ...localStorage })).not.toMatch(/Departs|Trip|example/);
  });

  it("is followed by the ones used often, set apart from the rest", async () => {
    installed = MANY;
    for (const id of [5, 5, 3, 3, 3, 1]) noteHandler("share.text", must(MANY[id]).id);
    await start();
    expect(names()).toEqual(["Editor", "Canvas", "Reader", "Agent", "Notes", "Mail"]);
    expect(root.querySelector(".ic-sep")?.previousElementSibling).toBe(rows()[2]);
    await type("a");
    expect(root.querySelector(".ic-sep")).toBeNull();
  });

  it("is not changed by a send that was cancelled", async () => {
    await start(); await press("ArrowDown"); await press("Escape");
    await vi.waitFor(() => expect(intentAsk.value).toBeNull());
    expect(localStorage.length).toBe(0);
  });
});

describe("the window", () => {
  it("says what the menu row said, names each app with what it does, and offers nothing to remember when Mini asks every time", async () => {
    const done = sendIntent("dev.mini.schedule", "share.text", { text: "```js\nlet a;\n```" }, true);
    await vi.waitFor(() => expect(document.activeElement).toBe(field()));
    expect(root.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe("Send to…: choose an app");
    expect(root.textContent).toContain("Send to…");
    expect(rows()[2]?.querySelector(".ic-does")?.textContent).toBe("Open in Notes");
    expect(root.querySelector('[role="switch"]')).toBeNull();
    expect(root.querySelector(".ic-line.code")?.textContent).toBe("let a;");
    await press("Escape"); await done;
    await start();
    expect(root.textContent).toContain("Always use this for sharing text");
  });

  it("keeps the verb for opening, and says Send to… for a new task the person asked to send", async () => {
    await start({ path: "a/b.txt" }, "open.file");
    expect(root.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe("Open with: choose an app");
    await press("Escape");
    const done = sendIntent("dev.mini.schedule", "create.task", { title: "Call" }, true);
    await vi.waitFor(() => expect(root.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe("Send to…: choose an app"));
    await press("Escape"); await done;
  });
});

describe("Copy instead", () => {
  it("copies the text and sends nothing", async () => {
    const result = await start();
    await act(async () => { must(button("Copy instead")).click(); });
    await vi.waitFor(() => expect(result()).toMatchObject({ ok: false, status: "cancelled" }));
    expect(copied).toEqual(["Departs 09:40"]);
    expect(delivered).toEqual([]);
  });

  it("copies the address of a link, on the copy key too", async () => {
    await start({ url: "https://a.example/x", title: "A" }, "share.url");
    await press("c", { ctrlKey: true });
    await vi.waitFor(() => expect(copied).toEqual(["https://a.example/x"]));
    await vi.waitFor(() => expect(intentAsk.value).toBeNull());
  });

  it("is not offered for a file", async () => {
    await start({ path: "a/b.pdf" }, "share.file");
    expect(button("Copy instead")).toBeUndefined();
    expect(root.textContent).toContain("a/b.pdf");
  });
});

describe("the person's own words", () => {
  const NOTES = { id: "dev.mini.notes", enabled: true, scope: { kind: "local" }, manifest: { name: "Notes", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Notes", slots: ["pane"] }] } } as never;

  it("go to a view the shell opens itself: no app is named as the sender, and one that would act at once is not offered", async () => {
    installed = [app("notes", "Notes"), app("teamboard", "Board", "action")];
    apps.value = [NOTES]; layout.value = { mode: 1, items: [] };
    const done = sendOwn("the command bar", "share.text", { text: "buy milk" });
    await vi.waitFor(() => expect(document.activeElement).toBe(field()));
    expect(asked).toEqual([expect.not.stringContaining("from=")]);
    expect(names()).toEqual(["Notes"]);
    expect(root.textContent).toContain("From the command bar");
    await press("Enter");
    expect(await done).toMatchObject({ ok: true, status: "opened" });
    expect(delivered).toEqual([]);
    expect(layout.value.items.find((i) => i.appId === "dev.mini.notes")?.params).toEqual({ intent: "share.text", data: { text: "buy milk" } });
  });
});

it("says Open for an app that only shows what came, and Send for one that acts on it", async () => {
  installed = [app("agent", "Agent"), app("notes", "Notes", "action")];
  await start();
  expect(button("Open")).toBeTruthy();
  expect(button("Send")).toBeUndefined();
  await press("ArrowDown");
  expect(button("Send")).toBeTruthy();
});
