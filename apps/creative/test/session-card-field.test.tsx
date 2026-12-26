// @vitest-environment happy-dom
// Writing a card: the field grows with the text, Enter sends and Shift+Enter starts a new line, a quiet counter shows
// near the limit, and a paste of a few lines offers to add them as separate cards.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Session } from "../src/Session";
import { CardField, charsLeft, FOOT_REST, PASTE_CARDS, pastedCards, pasteGroup, pasteOffer } from "../src/CardField";
import { LIMITS } from "../src/model";

const fx = vi.hoisted(() => ({ room: undefined as unknown }));
vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  const me = { id: "me", name: "Rico", hue: null, me: true, host: false, hand: null, reaction: null, focus: null };
  const snap = {
    state: null, phase: "idle", people: [me], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false },
    hostHere: false, canStart: true, canControl: false, canTakeOver: false,
  };
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      settings: {}, on: () => () => {}, ui: { setTitle: () => {} },
    },
    liveSession: () => ({ snapshot: () => snap, subscribe: () => () => {}, close() {}, lookAt: vi.fn() }),
  };
});

const by = { id: "me", name: "Rico" };
function fakeRoom() {
  const told = new Set<() => void>();
  const entries = [{ id: "c1", value: { t: "card", text: "Hack week", lane: "ideas", by, at: 1 } }];
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status: "live", readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: (on: string, f: () => void) => { if (on === "change") told.add(f); return () => { told.delete(f); }; },
    /** The cards that were added come back from the room, as they do live. */
    arrive: (n: number) => { for (let i = 0; i < n; i++) entries.push({ id: `n${entries.length}`, value: { t: "card", text: `Card ${entries.length}`, lane: "ideas", by, at: 10 + entries.length } }); for (const f of told) f(); },
    get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
beforeEach(() => { localStorage.clear(); root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); for (const n of document.body.querySelectorAll("[role=menu]")) n.remove(); });

async function open() {
  const room = fakeRoom();
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return room;
}
const lane = (title: string) => root.querySelector(`section.lane[aria-label="${title}"]`) as HTMLElement;
const addField = () => lane("Ideas").querySelector<HTMLTextAreaElement>(".lane-add textarea") as HTMLTextAreaElement;
const type = (el: HTMLTextAreaElement, value: string) => act(() => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
const key = (el: HTMLElement, k: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init });
  act(() => { el.dispatchEvent(e); });
  return e;
};
const paste = (el: HTMLTextAreaElement, text: string) => act(() => {
  const e = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
  Object.defineProperty(e, "clipboardData", { value: { getData: (t: string) => (t === "text/plain" ? text : "") } });
  el.dispatchEvent(e);
  // The browser then inserts the text and fires input.
  if (e.defaultPrevented) return;
  el.setRangeText(text, el.selectionStart, el.selectionEnd, "end");
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
const button = (scope: ParentNode, name: string) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name);

it("writes cards in a one-line field that grows: Enter adds, Shift+Enter keeps a new line", async () => {
  const room = await open();
  const field = addField();
  expect(field.tagName).toBe("TEXTAREA");
  expect(field.getAttribute("rows")).toBe("1");
  await type(field, "First line\nSecond line");
  const shifted = key(field, "Enter", { shiftKey: true });
  expect(shifted.defaultPrevented).toBe(false);
  expect(room.update).not.toHaveBeenCalled();
  const sent = key(field, "Enter");
  expect(sent.defaultPrevented).toBe(true);
  expect(room.update).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ t: "card", text: "First line\nSecond line", lane: "ideas" }));
  expect(field.value).toBe("");
});

it("does not send while a word is still being composed", async () => {
  const room = await open();
  const field = addField();
  await type(field, "Kanji");
  key(field, "Enter", { isComposing: true } as KeyboardEventInit);
  expect(room.update).not.toHaveBeenCalled();
});

it("says Shift+Enter for a new line only while the field is in use and has text", async () => {
  await open();
  const field = addField();
  // Shown means in the line and not hidden: out of use the hint keeps its space (aria-hidden, visibility: hidden).
  const hint = () => {
    const el = lane("Ideas").querySelector(".field-hint");
    return el && el.getAttribute("aria-hidden") !== "true" ? el.textContent : null;
  };
  await type(field, "Idea");
  expect(hint()).toBeNull();
  await act(() => { field.focus(); });
  expect(hint()).toBe("Shift+Enter for a new line");
  expect(hint()).not.toContain("!");
  await type(field, "");
  expect(hint()).toBeNull();
  await type(field, "Idea");
  await act(() => { field.blur(); });
  expect(hint()).toBeNull();
});

it("keeps the line under the field and the + in place when the field loses focus, so a click on + lands", async () => {
  // A press on "+" blurs the field before the click: if the hint's line went with the focus, the lane foot shrank and
  // the button moved out from under the pointer. happy-dom has no layout, so pin the structure the layout comes from.
  await open();
  const field = addField();
  const form = lane("Ideas").querySelector(".lane-add") as HTMLFormElement;
  await act(() => { field.focus(); });
  await type(field, "Idea");
  const shape = () => [...form.querySelectorAll("*")].map((n) => `${n.tagName}.${n.className}`).join(" ");
  const focusedShape = shape();
  const foot = form.querySelector(".card-field-foot");
  const plus = form.querySelector("button");
  expect(foot?.querySelector(".field-hint")?.getAttribute("aria-hidden")).toBeNull();
  await act(() => { field.blur(); });
  expect(shape()).toBe(focusedShape);
  expect(form.querySelector(".card-field-foot")).toBe(foot);
  expect(form.querySelector("button")).toBe(plus);
  // Hidden, not removed: visibility keeps its space.
  expect(foot?.querySelector(".field-hint")?.getAttribute("aria-hidden")).toBe("true");
  const { readFileSync } = await import("node:fs");
  const { resolve } = await import("node:path");
  const css = readFileSync(resolve(__dirname, "../src/styles.css"), "utf8");
  expect(css).toContain('.creative-app .field-hint[aria-hidden="true"] { visibility: hidden; }');
});

it("stands level with the fields beside it once out of use, but never moves the + under a press", async () => {
  await open();
  const field = addField();
  const foot = () => lane("Ideas").querySelector(".card-field-foot");
  await act(() => { field.focus(); });
  await type(field, "Idea");
  // Pressed and held on something else: the line stays for as long as the press lasts.
  vi.useFakeTimers();
  try {
    await act(() => { document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })); field.blur(); });
    await act(() => { vi.advanceTimersByTime(FOOT_REST * 10); });
    expect(foot()).not.toBeNull();
    await act(() => { document.body.dispatchEvent(new Event("pointerup", { bubbles: true })); });
    expect(foot()).not.toBeNull();
    await act(() => { vi.advanceTimersByTime(FOOT_REST); });
    expect(foot()).toBeNull();
  } finally { vi.useRealTimers(); }
  expect(field.value).toBe("Idea");
  await act(() => { field.focus(); });
  expect(foot()?.textContent).toContain("Shift+Enter");
});

it("saves an edited card with Enter and keeps its new lines", async () => {
  const room = await open();
  const card = root.querySelector<HTMLElement>(".card") as HTMLElement;
  card.focus();
  key(card, "e");
  const edit = root.querySelector<HTMLTextAreaElement>(".card-edit textarea") as HTMLTextAreaElement;
  expect(document.activeElement).toBe(edit);
  await type(edit, "Hack week\nin March");
  key(edit, "Enter");
  expect(room.patch).toHaveBeenCalledWith("c1", { text: "Hack week\nin March" }, expect.anything());
});

it("shows a quiet count in words only within 20 characters of the limit", async () => {
  expect(charsLeft("a".repeat(LIMITS.text - 21))).toBeNull();
  expect(charsLeft("a".repeat(LIMITS.text - 20))).toBe("20 left");
  expect(charsLeft("a".repeat(LIMITS.text))).toBe("0 left");
  await open();
  const field = addField();
  await type(field, "a".repeat(LIMITS.text - 30));
  expect(lane("Ideas").querySelector(".chars-left")).toBeNull();
  await type(field, "a".repeat(LIMITS.text - 7));
  const left = lane("Ideas").querySelector(".chars-left");
  expect(left?.textContent).toBe("7 left");
  // Told to a screen reader with the field, not only shown.
  const foot = field.getAttribute("aria-describedby");
  expect(foot && document.getElementById(foot)?.contains(left as Node)).toBe(true);
  await type(field, "a".repeat(LIMITS.text + 40));
  expect(field.value.length).toBe(LIMITS.text);
  expect(lane("Ideas").querySelector(".chars-left")?.textContent).toBe("0 left");
});

it("offers to add a pasted list as one card each", async () => {
  const room = await open();
  const field = addField();
  field.focus();
  await paste(field, "Team lunch\n\n  Hack day  \r\nOffsite\n");
  expect(pastedCards("Team lunch\n\n  Hack day  \r\nOffsite\n")).toEqual(["Team lunch", "Hack day", "Offsite"]);
  const offer = button(lane("Ideas"), "Add 3 cards");
  expect(offer).toBeTruthy();
  // The offer takes the hint's place: one line, one button.
  expect(lane("Ideas").querySelector(".field-hint")).toBeNull();
  await act(() => { offer?.click(); });
  expect((room.update.mock.calls as unknown as [string, { text: string }][]).map((c) => c[1].text)).toEqual(["Team lunch", "Hack day", "Offsite"]);
  expect(field.value).toBe("");
  expect(button(lane("Ideas"), "Add 3 cards")).toBeUndefined();
  expect(document.activeElement).toBe(field);
});

it("adds pasted list lines as words, without their marks", async () => {
  const room = await open();
  const field = addField();
  await paste(field, "- Team lunch\n* Hack day\n\u2022 Offsite\n  - [ ] Book rooms\n- [x] Ask Amy\n-\n[ ]\n");
  await act(() => { button(lane("Ideas"), "Add 5 cards")?.click(); });
  expect(added(room).map((c) => c.text)).toEqual(["Team lunch", "Hack day", "Offsite", "Book rooms", "Ask Amy"]);
});

it("takes off the numbers of a list, not a number that is part of the words", () => {
  expect(pastedCards("1. Plan\n2) Build\n3.\n10. Ship")).toEqual(["Plan", "Build", "Ship"]);
  expect(pastedCards("1.\tPlan\n[x] Tell the team\n\u2610 Rest")).toEqual(["Plan", "Tell the team", "Rest"]);
  const words = ["3 rooms", "3.5 hours", "-5 degrees", "*now*", "2026", "[draft] Agenda", "3. October is a holiday"];
  expect(pastedCards(words.join("\n"))).toEqual(words);
  expect(pastedCards("- 3 rooms\n- 2 days")).toEqual(["3 rooms", "2 days"]);
});

it("splits pasted cards without saving half an emoji at the text limit", async () => {
  const room = await open();
  const field = addField();
  const split = "a".repeat(LIMITS.text - 1);
  const exact = `${"b".repeat(LIMITS.text - 2)}😀`;
  const ascii = "c".repeat(LIMITS.text);
  const clipboard = [`${split}😀`, exact, `${ascii}z`].join("\n");
  field.focus();
  await paste(field, clipboard);
  const offer = button(lane("Ideas"), "Add 3 cards");
  if (!offer) throw new Error("Missing Add 3 cards button");
  expect(room.update).not.toHaveBeenCalled();
  await act(() => { offer.click(); });
  expect((room.update.mock.calls as unknown as [string, { text: string }][]).map((c) => c[1].text)).toEqual([split, exact, ascii]);
  expect(pastedCards(clipboard)).toEqual([split, exact, ascii]);
  expect(document.activeElement).toBe(field);
});

it.each([[10, 10, "Left rightOne\nTwo"], [4, 5, "LeftOne\nTworight"]] as const)(
  "keeps the existing draft when a multiline paste only replaces selection %s–%s",
  async (start, end, combined) => {
    const room = await open();
    const field = addField();
    field.focus();
    await type(field, "Left right");
    field.setSelectionRange(start, end);
    await paste(field, "One\nTwo");
    expect(field.value).toBe(combined);
    expect(button(lane("Ideas"), "Add 2 cards")).toBeUndefined();
    expect(document.activeElement).toBe(field);
    expect(room.update).not.toHaveBeenCalled();
    key(field, "Enter");
    expect(room.update).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({ text: combined, lane: "ideas" }));
  },
);

it("offers to split a multiline paste that replaces the entire previous draft", async () => {
  const room = await open();
  const field = addField();
  field.focus();
  await type(field, "Replace this draft");
  field.select();
  await paste(field, "One\nTwo");
  const offer = button(lane("Ideas"), "Add 2 cards");
  expect(offer).toBeTruthy();
  expect(room.update).not.toHaveBeenCalled();
  await act(() => { offer?.click(); });
  expect((room.update.mock.calls as unknown as [string, { text: string }][]).map((c) => c[1].text)).toEqual(["One", "Two"]);
});

it("pastes as text when the paste is one line, and puts the offer away once you type", async () => {
  const room = await open();
  const field = addField();
  await paste(field, "Just one idea");
  expect(lane("Ideas").querySelector(".card-field-foot button")).toBeNull();
  await type(field, "");
  await paste(field, "One\nTwo");
  expect(button(lane("Ideas"), "Add 2 cards")).toBeTruthy();
  await type(field, "One\nTwo and more");
  expect(button(lane("Ideas"), "Add 2 cards")).toBeUndefined();
  // Enter still adds what is in the field as one card.
  key(field, "Enter");
  expect(room.update).toHaveBeenCalledTimes(1);
  expect(room.update).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ text: "One\nTwo and more" }));
});

const ideas = (n: number) => Array.from({ length: n }, (_, i) => `Idea number ${i + 1} of the list`);
const added = (room: { update: { mock: { calls: unknown } } }) => (room.update.mock.calls as [string, { text: string; at: number }][]).map((c) => c[1]);

it("adds a long pasted list a group at a time, in its own order, and loses none of it", async () => {
  const room = await open();
  const field = addField();
  const list = ideas(2 * PASTE_CARDS.group + 7);
  await paste(field, list.join("\n"));
  expect(field.value.length).toBe(LIMITS.text);
  await act(() => { button(lane("Ideas"), "Add the first 25 of 57 cards")?.click(); });
  expect(added(room).map((c) => c.text)).toEqual(list.slice(0, 25));
  expect(field.value.startsWith("Idea number 26 of the list\n")).toBe(true);
  expect(document.activeElement).toBe(field);
  await act(() => { button(lane("Ideas"), "Add the next 25 of 32 cards")?.click(); });
  await act(() => { button(lane("Ideas"), "Add the last 7 cards")?.click(); });
  expect(added(room).map((c) => c.text)).toEqual(list);
  // Written one after another, so the lane keeps them in the order of the list.
  const times = added(room).map((c) => c.at);
  expect(times.every((at, i) => i === 0 || at > (times[i - 1] ?? 0))).toBe(true);
  expect(field.value).toBe("");
  expect(lane("Ideas").querySelector(".card-field-foot button")).toBeNull();
});

it("keeps the field in sight while more of a pasted list waits in it", async () => {
  const seen = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
  try {
    const room = await open();
    await paste(addField(), ideas(57).join("\n"));
    await act(() => { button(lane("Ideas"), "Add the first 25 of 57 cards")?.click(); });
    seen.mockClear();
    await act(async () => { room.arrive(25); await new Promise((r) => setTimeout(r, 30)); });
    expect(lane("Ideas").querySelectorAll("[data-card]").length).toBe(26);
    expect(seen.mock.contexts.some((c) => (c as HTMLElement).matches("form.lane-add"))).toBe(true);
    // With room under it for the message about them.
    expect(root.querySelectorAll("form.lane-add[data-waits]").length).toBe(1);
    // Not the first card that was added, as after a single one: that would take the field away again.
    expect(seen.mock.contexts.some((c) => (c as HTMLElement).matches("[data-card]"))).toBe(false);
    // Once the keyboard is elsewhere the page is the person's own to scroll.
    addField().blur(); seen.mockClear();
    await act(async () => { room.arrive(3); await new Promise((r) => setTimeout(r, 30)); });
    expect(seen.mock.contexts.some((c) => (c as HTMLElement).matches("form.lane-add"))).toBe(false);
  } finally { seen.mockRestore(); }
});

it("adds the cards on Enter too when the list does not fit one card, rather than one card cut short", async () => {
  const room = await open();
  const field = addField();
  await paste(field, ideas(20).join("\n"));
  expect(button(lane("Ideas"), "Add 20 cards")).toBeTruthy();
  await key(field, "Enter");
  expect(added(room).map((c) => c.text)).toEqual(ideas(20));
});

it("never leaves a single card for a press of its own", () => {
  expect(pasteGroup(26)).toBe(26);
  expect(pasteOffer(26, false)).toBe("Add 26 cards");
  expect(pasteOffer(27, false)).toBe("Add the first 25 of 27 cards");
  expect(pasteOffer(2, true)).toBe("Add the last 2 cards");
});

it("grows to about six lines, then scrolls", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  let value = "One";
  const draw = () => render(<CardField ariaLabel="Card text" value={value} onInput={() => {}} onEnter={() => {}} />, host);
  await act(() => draw());
  const el = host.querySelector("textarea") as HTMLTextAreaElement;
  // happy-dom does no layout: give the field a line height and a content height to measure.
  el.style.lineHeight = "20px";
  el.style.paddingTop = "6px";
  el.style.paddingBottom = "6px";
  let content = 32;
  Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => content });
  value = "One\nTwo"; content = 52;
  await act(() => draw());
  expect(el.style.height).toBe("52px");
  expect(el.style.overflowY).toBe("hidden");
  value = "1\n2\n3\n4\n5\n6\n7\n8\n9"; content = 192;
  await act(() => draw());
  expect(el.style.height).toBe("132px");
  expect(el.style.overflowY).toBe("auto");
  await act(() => render(null, host));
  host.remove();
});

it("eases the field's height only with full motion", async () => {
  const { readFileSync } = await import("node:fs");
  const { resolve } = await import("node:path");
  const css = readFileSync(resolve(__dirname, "../src/styles.css"), "utf8");
  expect(css).toMatch(/\.card-input \{[^}]*transition: height var\(--dur-fast\) var\(--ease\)/);
  const reduced = css.split("\n").filter((l) => l.startsWith("@media (prefers-reduced-motion: reduce)")).join("\n");
  expect(reduced).toMatch(/\.creative-app \.card-input \{ transition: none; \}/);
  expect(css).toContain(':root[data-motion="reduced"] .creative-app .card-input { transition: none; }');
});

it.each([
    ["add", "altKey"],
    ["add", "ctrlKey"],
    ["add", "metaKey"],
    ["edit", "altKey"],
    ["edit", "ctrlKey"],
    ["edit", "metaKey"],
] as const)("leaves modified Enter local while trying to %s a card (%s)", async (mode, modifier) => {
  const room = await open();
  if (mode === "edit") {
    const card = root.querySelector<HTMLElement>('.card[data-card="c1"]');
    if (!card) throw new Error("Missing original card");
    card.focus();
    key(card, "e");
  }
  const field = mode === "edit" ? root.querySelector<HTMLTextAreaElement>(".card-edit textarea") : addField();
  if (!field) throw new Error("Missing actual Creative card field");
  field.focus();
  const text = "Keep this private until I press Enter\nand keep its second line.";
  await type(field, text);
  const modified = key(field, "Enter", { [modifier]: true });
  expect(modified.defaultPrevented).toBe(false);
  expect(field.value).toBe(text);
  expect(document.activeElement).toBe(field);
  expect(room.update).not.toHaveBeenCalled();
  expect(room.patch).not.toHaveBeenCalled();
  const plain = key(field, "Enter");
  expect(plain.defaultPrevented).toBe(true);
  if (mode === "add") {
    expect(room.update).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({ text, lane: "ideas" }));
    expect(room.patch).not.toHaveBeenCalled();
  } else {
    expect(room.patch).toHaveBeenCalledExactlyOnceWith("c1", { text }, expect.anything());
    expect(room.update).not.toHaveBeenCalled();
  }
});

it("re-fits the same card draft only when the editor width changes", async () => {
  let observeWidth: ((entries: { contentRect: { width: number } }[]) => void) | undefined;
  const observe = vi.fn();
  const disconnect = vi.fn();
  let frame: FrameRequestCallback | undefined;
  const requestFrame = vi.fn((cb: FrameRequestCallback) => { frame = cb; return 1; });
  const cancelFrame = vi.fn(() => { frame = undefined; });
  vi.stubGlobal("ResizeObserver", class {
    constructor(cb: typeof observeWidth) { observeWidth = cb; }
    observe = observe;
    disconnect = disconnect;
  });
  vi.stubGlobal("requestAnimationFrame", requestFrame);
  vi.stubGlobal("cancelAnimationFrame", cancelFrame);
  const onEnter = vi.fn();
  let host: HTMLDivElement | undefined;
  try {
    host = document.body.appendChild(document.createElement("div"));
    const target = host;
    let value = "Test";
    const draw = () => render(<CardField ariaLabel="Card text" value={value} onInput={() => {}} onEnter={onEnter} />, target);
    await act(draw);
    const el = target.querySelector("textarea");
    if (!el) throw new Error("Missing card field");
    el.style.lineHeight = "20px";
    el.style.paddingTop = "6px";
    el.style.paddingBottom = "6px";
    let content = 52, measures = 0;
    Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => { measures++; return content; } });
    value = "Unsent note for the session";
    await act(draw);
    el.focus();
    el.setSelectionRange(5, 8);
    expect(observe).toHaveBeenCalledExactlyOnceWith(target.querySelector(".card-field-box"));
    const resize = (width: number, flush = true) => act(() => {
      observeWidth?.([{ contentRect: { width } }]);
      if (flush) { const run = frame; frame = undefined; run?.(0); }
    });
    await resize(470);
    const previous = measures;
    await resize(470);
    expect(measures).toBe(previous);
    content = 112;
    await resize(290);
    expect(el.style.height).toBe("112px");
    expect(el.style.overflowY).toBe("hidden");
    content = 192;
    await resize(170);
    expect(el.style.height).toBe("132px");
    expect(el.style.overflowY).toBe("auto");
    const narrow = measures;
    await resize(0);
    expect(measures).toBe(narrow);
    content = 108;
    await resize(170);
    expect(el.style.height).toBe("108px");
    expect(el.style.overflowY).toBe("hidden");
    expect(document.activeElement).toBe(el);
    expect(el.value).toBe(value);
    expect([el.selectionStart, el.selectionEnd]).toEqual([5, 8]);
    expect(onEnter).not.toHaveBeenCalled();
    await resize(250, false);
    expect(frame).toBeDefined();
    await act(() => render(null, target));
    expect(cancelFrame).toHaveBeenCalledOnce();
    expect(frame).toBeUndefined();
    expect(disconnect).toHaveBeenCalledOnce();
  } finally {
    if (host) { await act(() => { if (host) render(null, host); }); host.remove(); }
    vi.unstubAllGlobals();
  }
});

it("says how to start a new line until the first card is sent with it in sight, then never again", async () => {
  await open();
  const el = addField(), hint = () => lane("Ideas").querySelector(".field-hint")?.textContent;
  act(() => { el.focus(); });
  await type(el, "First");
  expect(hint()).toBe("Shift+Enter for a new line");
  key(el, "Enter", { shiftKey: true });
  await type(el, "First\nand more");
  expect(hint()).toBe("Shift+Enter for a new line");
  key(el, "Enter");
  await vi.waitFor(() => expect(el.value).toBe(""));
  await type(el, "Second");
  expect(hint()).toBeUndefined();
});

it("says that a pasted list can go in as cards, and that words left behind are kept", async () => {
  await open();
  const field = addField(), said = () => field.closest("form")?.querySelector('.lane-add-said[role="status"]')?.textContent;
  expect(said()).toBe("");
  await paste(field, "One\nTwo\nThree");
  expect(said()).toBe("This is a list. Press Tab for “Add 3 cards”.");
  await type(field, "Half a thought");
  expect(said()).toBe("");
  field.focus();
  await act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(said()).toBe("Kept as a draft");
});
