// @vitest-environment happy-dom
// Copy as call on the Dashboard's own tiles (labs.copycall; design hub frontier.html#copy-as-call). The shell's chips cannot reach
// controls drawn in this frame, so the Dashboard writes the line of its pinned action tiles and its widgets' action buttons
// itself, while the shell says the calls are shown (or ⌥ is held here on a Mac). A press copies; nothing runs.
import { signal } from "@preact/signals";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buttonCall, findDef, isCopyCallKey, isShowCallsKey, tileCall } from "../src/core/callLine";
import type { ActionDef, Doc, Instance } from "../src/core/types";
import type { Store } from "../src/store";
import { ActionTileView } from "../src/ui/ActionTile";
import { COPYCALL_COMMAND, DashCallScope, callHeld, callToggled, resetCopyCall, watchCopyCall } from "../src/ui/copyCall";
import { StoreCtx } from "../src/ui/ctx";

const DEFS: ActionDef[] = [
  { id: "mail.send.v1", appId: "dev.mini.mail", title: "Send mail", sideEffect: "external", input: { type: "object", properties: { to: { type: "string" }, body: { type: "string" }, apiKey: { type: "string" }, priority: { enum: ["low", "high"] } }, required: ["to", "body"] } },
  { id: "tasks.done.v1", appId: "dev.mini.tasks", title: "Mark done", sideEffect: "local", input: { type: "object", properties: { id: { type: "string" }, count: { type: "integer" } }, required: ["id"] } },
];

describe("the lines", () => {
  it("a pinned tile's line is the input it sends, secrets as placeholders, required keys it leaves out as placeholders", () => {
    const call = tileCall(DEFS, { app: "dev.mini.mail", action: "mail.send.v1", label: "Mail Sam", input: { to: "sam@example.com", apiKey: "k-123", note: { token: "abc" } } });
    expect(call).toEqual({ title: "Mail Sam", line: `mini call mail.send.v1 '{"to":"sam@example.com","apiKey":"<apiKey>","note":{"token":"<token>"},"body":"<body>"}'` });
    // A value that reads as a secret by its shape is hidden whatever its key.
    expect(tileCall(DEFS, { app: "dev.mini.mail", action: "mail.send.v1", label: "x", input: { to: "4242 4242 4242 4242", body: "hi" } })?.line).toContain(`"to":"<to>"`);
  });

  it("a tile whose action the catalog lacks, or another app's action of the same id, has no line", () => {
    expect(tileCall(DEFS, { app: "dev.mini.mail", action: "mail.gone.v1", label: "x" })).toBeNull();
    expect(tileCall(DEFS, { app: "dev.mini.other", action: "mail.send.v1", label: "x" })).toBeNull();
  });

  it("a widget button's line takes placeholders from the schema only", () => {
    expect(buttonCall(DEFS, "tasks.done.v1", "dev.mini.tasks")).toEqual({ title: "Mark done", line: `mini call tasks.done.v1 '{"id":"<id>"}'` });
    expect(buttonCall(DEFS, "tasks.done.v1", "dev.mini.mail")).toBeNull();
    // With no app named (a built-in tile) only an id the catalog holds once counts.
    expect(buttonCall(DEFS, "tasks.done.v1")?.title).toBe("Mark done");
    expect(findDef([...DEFS, { ...(DEFS[1] as ActionDef), appId: "dev.mini.copy" }], "tasks.done.v1")).toBeUndefined();
  });

  it("reads the show-calls chord and the copy key as the shell does", () => {
    const k = (o: Partial<KeyboardEvent>) => ({ key: "", code: "", ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...o });
    expect(isShowCallsKey(k({ code: "Period", key: ">", shiftKey: true, metaKey: true }), true)).toBe(true);
    expect(isShowCallsKey(k({ code: "Period", shiftKey: true, ctrlKey: true }), false)).toBe(true);
    expect(isShowCallsKey(k({ code: "Period", shiftKey: true, ctrlKey: true }), true)).toBe(false);
    expect(isCopyCallKey(k({ code: "KeyC", key: "ç", altKey: true }), true, false, false)).toBe(true);
    expect(isCopyCallKey(k({ code: "KeyC", altKey: true }), false, true, false)).toBe(false); // Alt+C picks a native menu off a Mac
    expect(isCopyCallKey(k({ code: "KeyC", ctrlKey: true }), false, true, false)).toBe(true);
    expect(isCopyCallKey(k({ code: "KeyC", ctrlKey: true }), false, true, true)).toBe(false); // text selected: copy that
    expect(isCopyCallKey(k({ code: "KeyC", ctrlKey: true }), false, false, false)).toBe(false);
  });
});

// ---- the frame

const tile: Instance = { id: "t1", size: "s", ref: { t: "action", app: "dev.mini.mail", action: "mail.send.v1", label: "Mail Sam", input: { to: "sam@example.com", password: "hunter2" } } } as Instance;
const widget: Instance = { id: "w1", size: "m", ref: { t: "app", app: "dev.mini.tasks", widget: "today" } } as Instance;

let root: HTMLElement;
let sent: boolean[];
let listener: ((cmd: { name: string; args?: unknown }) => void) | null;
let stop: () => void;
let writes: string[];

function makeStore() {
  const doc = signal<Doc | null>({ items: [tile, widget] } as unknown as Doc);
  return {
    doc, editing: signal(false), custom: () => undefined, say: vi.fn(),
    ran: signal({}), decls: signal([]), pinnedDefs: signal({}), loadPinnedDefs: async () => {}, pressTile: vi.fn(async () => {}),
  };
}

async function mount(store: ReturnType<typeof makeStore>, runWidget: () => void) {
  await act(() => render(
    <StoreCtx.Provider value={store as unknown as Store}>
      <DashCallScope store={store as unknown as Store}>
        <div class="grid">
          <section class="w" data-id="t1"><ActionTileView inst={tile} /></section>
          <section class="w" data-id="w1"><button type="button" class="wv-act" data-wact="tasks.done.v1" onClick={runWidget}>Done</button></section>
        </div>
      </DashCallScope>
    </StoreCtx.Provider>, root));
}

const shell = async (args: unknown) => { await act(async () => { listener?.({ name: COPYCALL_COMMAND, args }); await Promise.resolve(); }); };
const chip = () => root.querySelector<HTMLElement>("[data-testid=dash-call-chip]");
const tileButton = () => root.querySelector(".act-tile[data-call-tile] > button") as HTMLButtonElement;
const widgetButton = () => root.querySelector("button.wv-act") as HTMLButtonElement;

beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  sent = []; writes = []; listener = null;
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(async (t: string) => { writes.push(t); }) } });
  stop = watchCopyCall({
    on: (_ev, fn) => { listener = fn; return () => { listener = null; }; },
    actions: async () => DEFS,
    send: (show) => { sent.push(show); },
  });
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  stop();
  resetCopyCall();
});

describe("the Dashboard's tiles in call view", () => {
  it("with the lab off, nothing shows and a press runs as usual", async () => {
    const store = makeStore(), run = vi.fn();
    await mount(store, run);
    await act(async () => { tileButton().click(); widgetButton().click(); });
    expect(store.pressTile).toHaveBeenCalledWith("t1");
    expect(run).toHaveBeenCalledOnce();
    expect(chip()).toBeNull();
    expect(writes).toEqual([]);
  });

  it("while the shell shows calls, a tile tells its line under it and a press copies it instead of running", async () => {
    const store = makeStore(), run = vi.fn();
    await mount(store, run);
    await shell({ on: true, shown: true });
    await act(async () => { tileButton().dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); });
    expect(chip()?.textContent).toContain("Run it from a terminal");
    expect(chip()?.textContent).toContain(`mini call mail.send.v1 '{"to":"sam@example.com","password":"<password>","body":"<body>"}'`);
    expect(chip()?.textContent).not.toContain("hunter2");
    expect(root.querySelector("[data-testid=dash-call-hint]")?.textContent).toBe("A press copies this line. Esc stops showing calls.");
    // The tile's own description (whose action it is) is still read, and the line after it.
    const described = tileButton().getAttribute("aria-describedby")!.split(" ");
    expect(described.at(-1)).toBe("dash-call-line");
    expect(described.slice(0, -1).map((id) => root.ownerDocument.getElementById(id)?.textContent).join("")).not.toBe("");
    await act(async () => { tileButton().click(); await Promise.resolve(); });
    expect(store.pressTile).not.toHaveBeenCalled();
    expect(writes).toEqual([`mini call mail.send.v1 '{"to":"sam@example.com","password":"<password>","body":"<body>"}'`]);
    expect(store.say).toHaveBeenCalledWith("Copied the call line.");

    await act(async () => { widgetButton().dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); });
    expect(chip()?.textContent).toContain(`mini call tasks.done.v1 '{"id":"<id>"}'`);
    await act(async () => { widgetButton().click(); await Promise.resolve(); });
    expect(run).not.toHaveBeenCalled();
    expect(writes.at(-1)).toBe(`mini call tasks.done.v1 '{"id":"<id>"}'`);
  });

  it("the copy key copies the focused control's line; the toggle going off puts presses back", async () => {
    const store = makeStore(), run = vi.fn();
    await mount(store, run);
    await shell({ on: true, shown: true });
    widgetButton().focus();
    await act(async () => { widgetButton().dispatchEvent(new KeyboardEvent("keydown", { key: "c", code: "KeyC", ctrlKey: true, bubbles: true })); await Promise.resolve(); });
    expect(writes).toEqual([`mini call tasks.done.v1 '{"id":"<id>"}'`]);
    await shell({ on: true, shown: false });
    expect(chip()).toBeNull();
    await act(async () => { widgetButton().click(); });
    expect(run).toHaveBeenCalledOnce();
  });

  it("in edit mode nothing tells a line and a press is left alone", async () => {
    const store = makeStore(), run = vi.fn();
    store.editing.value = true;
    await mount(store, run);
    await shell({ on: true, shown: true });
    await act(async () => { widgetButton().dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); widgetButton().click(); });
    expect(chip()).toBeNull();
    expect(run).toHaveBeenCalledOnce();
  });

  it("says the show-calls chord and Escape pressed here, so the window's one toggle follows", async () => {
    const store = makeStore();
    await mount(store, () => {});
    const key = (o: KeyboardEventInit) => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...o })); });
    await key({ key: ">", code: "Period", shiftKey: true, ctrlKey: true });
    expect(sent).toEqual([]); // the lab is off: nothing listens
    await shell({ on: true, shown: false });
    await key({ key: ">", code: "Period", shiftKey: true, ctrlKey: true });
    expect(sent).toEqual([true]);
    await key({ key: "Escape" });
    expect(sent).toEqual([true]); // not shown: Escape is the page's own
    await shell({ on: true, shown: true });
    await key({ key: "Escape" });
    expect(sent).toEqual([true, false]);
    await shell({ on: false });
    expect(callToggled.value).toBe(false);
    await key({ key: ">", code: "Period", shiftKey: true, ctrlKey: true });
    expect(sent).toEqual([true, false]);
  });

  it("holding Option on a Mac shows the calls in this frame only while held", async () => {
    const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    try {
      const store = makeStore();
      await mount(store, () => {});
      await shell({ on: true, shown: false });
      await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Alt", altKey: true })); });
      expect(callHeld.value).toBe(true);
      await act(async () => { tileButton().dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); });
      expect(chip()).not.toBeNull();
      expect(root.querySelector("[data-testid=dash-call-hint]")).toBeNull(); // a held key needs no "how to stop"
      await act(() => { window.dispatchEvent(new KeyboardEvent("keyup", { key: "Alt" })); });
      expect(callHeld.value).toBe(false);
      expect(chip()).toBeNull();
    } finally { platform.mockRestore(); }
  });
});
