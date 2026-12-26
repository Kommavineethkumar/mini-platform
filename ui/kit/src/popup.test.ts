// The popup manager (popup.ts): every way a menu ends, exclusivity, focus return. A fake window and document stand in
// for the browser; events are dispatched on the window with a chosen `target`, as the capture phase would deliver them.
import { describe, expect, it, vi } from "vitest";
import { createPopupManager, FOCUS_POLL_MS, NEXT_MENU, NOTICE_BUTTON, OWN_ESCAPE, popups, SWALLOW_CLICK_MS, type FocusableLike, type PopupEnv, type PopupReason } from "./popup";

class Node_ implements FocusableLike {
  isConnected = true;
  nodeType = 1;
  children: Node_[] = [];
  focused = 0;
  constructor(public name: string, public parent?: Node_) { parent?.children.push(this); }
  contains(o: unknown): boolean { return o === this || this.children.some((c) => c.contains(o)); }
  focus() { this.focused++; doc.activeElement = this; }
  closest(): FocusableLike | null { return this; }
}

let doc: PopupEnv["doc"] & { visibilityState: string; focus: boolean };
function setup() {
  const body = new Node_("body");
  const win = new EventTarget();
  const d = Object.assign(new EventTarget(), { activeElement: body as unknown, body: body as unknown, visibilityState: "visible", focus: true, hasFocus() { return this.focus; } });
  doc = d as unknown as typeof doc;
  let t = 0;
  const timers: { fn: () => void; ms: number; at: number; id: number; every?: boolean }[] = [];
  let id = 0;
  const env: PopupEnv = {
    win, doc,
    setInterval: (fn, ms) => { timers.push({ fn, ms, at: t + ms, id: ++id, every: true }); return id; },
    clearInterval: (x) => { const i = timers.findIndex((q) => q.id === x); if (i >= 0) timers.splice(i, 1); },
    setTimeout: (fn, ms) => { timers.push({ fn, ms, at: t + ms, id: ++id }); return id; },
    now: () => t,
  };
  const advance = (ms: number) => {
    const end = t + ms;
    for (;;) {
      const next = timers.filter((q) => q.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      t = next.at;
      if (next.every) next.at += next.ms; else timers.splice(timers.indexOf(next), 1);
      next.fn();
    }
    t = end;
  };
  const fire = (type: string, props: Record<string, unknown> = {}, target: unknown = win) => {
    const ev = new Event(type, { cancelable: true });
    Object.defineProperty(ev, "target", { value: target });
    Object.assign(ev, props);
    win.dispatchEvent(ev);
    return ev;
  };
  const m = createPopupManager(env);
  const page = new Node_("page", body);
  const trigger = new Node_("trigger", page);
  const open = (name = "menu", backdrop = false) => {
    const el = new Node_(name);
    const reasons: PopupReason[] = [];
    const release = m.open({ el, label: name, backdrop, close: (r) => reasons.push(r) });
    return { el, reasons, release, item: new Node_("item", el) };
  };
  return { m, win, fire, advance, open, body, page, trigger, doc: d };
}

describe("popup manager: every way a menu ends", () => {
  it("closes on Escape and stops the key from reaching anything else", () => {
    const s = setup();
    const a = s.open();
    const ev = s.fire("keydown", { key: "Escape" });
    expect(a.reasons).toEqual(["escape"]);
    expect(ev.defaultPrevented).toBe(true);
  });

  it("leaves Escape to a field inside the menu that answers it itself (an inline rename), and closes on the next one", () => {
    const s = setup();
    const a = s.open();
    const field = { contains: () => false, closest: (sel: string) => (sel === OWN_ESCAPE ? field : null) };
    const ev = s.fire("keydown", { key: "Escape" }, field);
    expect(a.reasons).toEqual([]);
    expect(ev.defaultPrevented).toBe(false);
    const plain = { contains: () => false, closest: () => null };
    s.fire("keydown", { key: "Escape" }, plain);
    expect(a.reasons).toEqual(["escape"]);
  });

  it.each([
    ["isComposing", { isComposing: true }],
    ["keyCode 229", { keyCode: 229 }],
  ])("leaves Escape that ends a text composition (%s) to the field, and closes on the next one", (_name, extra) => {
    const s = setup();
    const a = s.open();
    const ev = s.fire("keydown", { key: "Escape", ...extra });
    expect(a.reasons).toEqual([]);
    expect(ev.defaultPrevented).toBe(false);
    s.fire("keydown", { key: "Escape" });
    expect(a.reasons).toEqual(["escape"]);
  });

  it("ignores other keys", () => {
    const s = setup();
    const a = s.open();
    s.fire("keydown", { key: "ArrowDown" });
    expect(a.reasons).toEqual([]);
  });

  it("closes on a press outside, but not on a press inside", () => {
    const s = setup();
    const a = s.open();
    s.fire("pointerdown", {}, a.item);
    expect(a.reasons).toEqual([]);
    s.fire("pointerdown", {}, s.page);
    expect(a.reasons).toEqual(["outside"]);
  });

  it("stays open for a press on a message's button under its backdrop, and presses that button (Undo)", () => {
    const { open, fire, doc: d } = setup();
    const a = open("menu", true);
    const pressed = vi.fn();
    const undo = { contains: () => false, click: pressed, closest: (sel: string) => (sel === NOTICE_BUTTON ? undo : null) };
    const text = { contains: () => false, closest: () => null };
    const backdrop = Object.assign(new Node_("backdrop"), { closest: (sel?: string) => (sel === ".mini-menu-backdrop" ? backdrop : null) }) as Node_;
    Object.assign(d, { elementsFromPoint: (x: number) => [backdrop, x < 50 ? undo : text] });
    const at = { clientX: 5, clientY: 5 };
    fire("pointerdown", at, backdrop); fire("mousedown", at, backdrop); fire("click", at, backdrop);
    expect(pressed).toHaveBeenCalledTimes(1);
    expect(a.reasons).toEqual([]);
    // Let go beside it: nothing is pressed. Its words are not a button: a press there closes the menu as anywhere else.
    fire("pointerdown", at, backdrop); fire("click", { clientX: 60, clientY: 5 }, backdrop);
    expect(pressed).toHaveBeenCalledTimes(1);
    fire("pointerdown", { clientX: 60, clientY: 5 }, backdrop);
    expect(a.reasons).toEqual(["outside"]);
  });

  it("a press on another menu button of the bar closes the menu and opens that one's, which is then its opener", () => {
    const { m, open, fire, doc: d, trigger } = setup();
    trigger.focus();
    Object.assign(trigger, { blur: () => { d.activeElement = d.body; } });
    const a = open("menu", true);
    const openers: unknown[] = [];
    const pressed = vi.fn(() => { m.onOpen((o) => openers.push(o.trigger)); open("next", true).release(); });
    const next = { contains: () => false, isConnected: true, focus: vi.fn(), click: pressed, closest: (sel: string) => (sel === NEXT_MENU ? next : null) };
    const plain = { contains: () => false, click: vi.fn(), closest: () => null };
    const backdrop = Object.assign(new Node_("backdrop"), { closest: (sel?: string) => (sel === ".mini-menu-backdrop" ? backdrop : null) }) as Node_;
    Object.assign(d, { elementsFromPoint: (x: number) => [backdrop, x < 50 ? next : plain] });
    const at = { clientX: 5, clientY: 5 };
    fire("pointerdown", at, backdrop); fire("mousedown", at, backdrop);
    expect(a.reasons).toEqual(["outside"]);
    expect(pressed).not.toHaveBeenCalled();
    a.release();
    fire("pointerup", at, backdrop);
    expect(openers).toEqual([next]);
    expect(pressed).toHaveBeenCalledTimes(1);
    fire("click", at, backdrop); // the press's own click, where the engine makes one: once is enough
    expect(pressed).toHaveBeenCalledTimes(1);
    // Let go beside it: nothing opens.
    const slip = open("menu", true);
    fire("pointerdown", at, backdrop); slip.release(); fire("pointerup", { clientX: 60, clientY: 5 }, backdrop);
    expect(pressed).toHaveBeenCalledTimes(1);
    // Any other control is only shielded, as before; and a right click opens nothing.
    const b = open("menu", true);
    fire("pointerdown", { clientX: 60, clientY: 5 }, backdrop); b.release(); fire("pointerup", { clientX: 60, clientY: 5 }, backdrop);
    expect(plain.click).not.toHaveBeenCalled();
    const c = open("menu", true);
    fire("pointerdown", { ...at, button: 2 }, backdrop); c.release(); fire("pointerup", at, backdrop);
    expect(pressed).toHaveBeenCalledTimes(1);
  });

  it("closes when the window loses focus (a click into an iframe or a native page)", () => {
    const s = setup();
    const a = s.open();
    s.fire("blur", {}, s.win);
    expect(a.reasons).toEqual(["blur"]);
  });

  // Task 9b: an app frame that focuses itself while it starts (the Editor, the Terminal) blurs the shell's window with
  // the frame as the active element. Nobody pressed anything: the menu stays and the keyboard comes back to it.
  // A backdropped pop-up (a Popover: the workspace menu) covers the frames, so a person's click lands on the backdrop and
  // focus reaching a frame without a recent Tab is the app's own doing. A pop-up without a backdrop (the Appearance panel)
  // cannot tell a click into a frame from that, so it closes as before (ruling 22).
  describe("focus moving into an app's frame", () => {
    class Frame extends Node_ { tagName = "IFRAME"; }
    const start = (backdrop: boolean) => {
      const s = setup();
      const frame = new Frame("app", s.page);
      const a = s.open("menu", backdrop);
      a.item.focus();
      s.fire("focusin", {}, a.item);
      const steal = () => { doc.activeElement = frame; s.fire("blur", {}, s.win); };
      return { s, frame, a, steal };
    };

    it("backdropped: an app taking focus on its own does not close the pop-up, and focus returns to it", () => {
      const { s, a, steal } = start(true);
      steal();
      s.advance(0);
      expect(a.reasons).toEqual([]);
      expect(doc.activeElement).toBe(a.item);
    });

    it("backdropped: the frame's focusin (some browsers send it) is not a reason either", () => {
      const { s, frame, a } = start(true);
      doc.activeElement = frame;
      s.fire("focusin", {}, frame);
      s.advance(0);
      expect(a.reasons).toEqual([]);
      expect(doc.activeElement).toBe(a.item);
    });

    it("backdropped: Tab moving focus into the frame still closes the pop-up", () => {
      const { s, a, steal } = start(true);
      s.fire("keydown", { key: "Tab" }, a.item);
      steal();
      s.advance(0);
      expect(a.reasons).toEqual(["blur"]);
    });

    it("backdropped: an old Tab is not the cause of a later focus change", () => {
      const { s, a, steal } = start(true);
      s.fire("keydown", { key: "Tab" }, a.item);
      s.advance(5000);
      steal();
      s.advance(0);
      expect(a.reasons).toEqual([]);
    });

    it("backdropped: the focus poll does not close the pop-up while an app holds focus the person did not cause", () => {
      const { s, frame, a } = start(true);
      doc.activeElement = frame;
      s.doc.focus = false;
      s.advance(FOCUS_POLL_MS);
      expect(a.reasons).toEqual([]);
      s.advance(0);
      expect(doc.activeElement).toBe(a.item);
    });

    it("no backdrop: a frame taking focus closes the pop-up, and focus is not pulled back", () => {
      const { s, frame, a, steal } = start(false);
      steal();
      s.advance(0);
      expect(a.reasons).toEqual(["blur"]);
      expect(doc.activeElement).toBe(frame);
    });

    it("no backdrop: the frame's focusin closes the pop-up", () => {
      const { s, frame, a } = start(false);
      doc.activeElement = frame;
      s.fire("focusin", {}, frame);
      s.advance(0);
      expect(a.reasons).toEqual(["focus"]);
      expect(doc.activeElement).toBe(frame);
    });

    it("no backdrop: the focus poll closes the pop-up when a frame holds focus, and does not pull it back", () => {
      const { s, frame, a } = start(false);
      doc.activeElement = frame;
      s.doc.focus = false;
      s.advance(FOCUS_POLL_MS);
      expect(a.reasons).toEqual(["blur"]);
      s.advance(0);
      expect(doc.activeElement).toBe(frame);
    });
  });

  it("does not close for the blur of an element inside the page", () => {
    const s = setup();
    const a = s.open();
    s.fire("blur", {}, s.trigger);
    expect(a.reasons).toEqual([]);
  });

  it("notices a lost keyboard even when no blur event fires (polling)", () => {
    const s = setup();
    const a = s.open();
    s.advance(FOCUS_POLL_MS * 2);
    expect(a.reasons).toEqual([]);
    s.doc.focus = false;
    s.advance(FOCUS_POLL_MS);
    expect(a.reasons).toEqual(["blur"]);
  });

  it("a document that never had focus (a background window) is not treated as a blur", () => {
    const s = setup();
    s.doc.focus = false;
    const a = s.open();
    s.advance(FOCUS_POLL_MS * 5);
    expect(a.reasons).toEqual([]);
  });

  it("closes when focus moves outside, not when it moves inside", () => {
    const s = setup();
    const a = s.open();
    s.fire("focusin", {}, a.item);
    expect(a.reasons).toEqual([]);
    s.fire("focusin", {}, s.trigger);
    expect(a.reasons).toEqual(["focus"]);
  });

  it("closes when the page is hidden, resized or navigated", () => {
    for (const [type, reason, target] of [["visibilitychange", "hidden", "doc"], ["resize", "resize", "win"], ["hashchange", "navigation", "win"], ["popstate", "navigation", "win"]] as const) {
      const s = setup();
      const a = s.open();
      if (type === "visibilitychange") s.doc.visibilityState = "hidden";
      (target === "doc" ? s.doc : s.win).dispatchEvent(new Event(type));
      expect(a.reasons, type).toEqual([reason]);
    }
  });

  it("closes when the desktop reports a click on a native page", () => {
    const s = setup();
    const a = s.open();
    s.m.nativeClick();
    expect(a.reasons).toEqual(["native-click"]);
  });

  it("closeAll closes whatever is open (navigation, locking, opening the palette)", () => {
    const s = setup();
    const a = s.open();
    s.m.closeAll("navigation");
    expect(a.reasons).toEqual(["navigation"]);
    expect(s.m.count).toBe(0);
  });

  it("closes a menu once, however many things say so", () => {
    const s = setup();
    const a = s.open();
    s.fire("pointerdown", {}, s.page);
    s.fire("mousedown", {}, s.page);
    s.fire("blur", {}, s.win);
    s.m.nativeClick();
    expect(a.reasons).toEqual(["outside"]);
  });
});

describe("popup manager: exclusivity and listeners", () => {
  it("opening a menu closes the one before it", () => {
    const s = setup();
    const a = s.open("first");
    const b = s.open("second");
    expect(a.reasons).toEqual(["replaced"]);
    expect(b.reasons).toEqual([]);
    expect(s.m.labels()).toEqual(["second"]);
  });

  it("listens only while a menu is open", () => {
    const s = setup();
    expect(s.m.attached).toBe(false);
    const a = s.open();
    expect(s.m.attached).toBe(true);
    a.release();
    expect(s.m.attached).toBe(false);
    s.fire("keydown", { key: "Escape" });
    expect(a.reasons).toEqual([]);
  });

  it("detaches after the last menu closed itself", () => {
    const s = setup();
    s.open();
    s.m.closeAll("script");
    expect(s.m.attached).toBe(false);
  });
});

describe("popup manager: the press that closes a menu does nothing else", () => {
  it("swallows the click that follows an outside press", () => {
    const s = setup();
    s.open();
    s.fire("pointerdown", {}, s.page);
    const click = s.fire("click", {}, s.page);
    expect(click.defaultPrevented).toBe(true);
  });

  it("so pressing the opener again closes the menu instead of reopening it", () => {
    const s = setup();
    const a = s.open();
    s.fire("pointerdown", {}, s.trigger);
    expect(a.reasons).toEqual(["outside"]);
    expect(s.fire("click", {}, s.trigger).defaultPrevented).toBe(true);
  });

  it("lets a click somewhere else through, even straight after", () => {
    const s = setup();
    s.open();
    s.fire("pointerdown", { clientX: 10, clientY: 10 }, s.page);
    expect(s.fire("click", { clientX: 200, clientY: 90 }, s.page).defaultPrevented).toBe(false);
  });

  it("lets a later click through", () => {
    const s = setup();
    s.open();
    s.fire("pointerdown", {}, s.page);
    s.advance(SWALLOW_CLICK_MS + 10);
    expect(s.fire("click", {}, s.page).defaultPrevented).toBe(false);
  });

  it("still swallows that click when an earlier menu closed moments before", () => {
    const s = setup();
    // Stand in for the browser's click listeners here: one copy of a listener however often it is added, gone once removed.
    const add = s.win.addEventListener.bind(s.win), remove = s.win.removeEventListener.bind(s.win);
    const on = new Set<(ev: Event) => void>();
    add("click", (ev) => { for (const fn of [...on]) fn(ev); }, true);
    s.win.addEventListener = ((type: string, fn: (ev: Event) => void, o?: boolean) => { if (type === "click") on.add(fn); else add(type, fn, o); }) as typeof s.win.addEventListener;
    s.win.removeEventListener = ((type: string, fn: (ev: Event) => void, o?: boolean) => { if (type === "click") on.delete(fn); else remove(type, fn, o); }) as typeof s.win.removeEventListener;
    s.open("first");
    s.fire("keydown", { key: "Escape" });
    s.advance(100);
    s.open("second");
    s.advance(SWALLOW_CLICK_MS - 60);
    s.fire("pointerdown", {}, s.page);
    // The first menu's tidy-up is due between this press and its click.
    s.advance(40);
    expect(s.fire("click", {}, s.page).defaultPrevented).toBe(true);
  });

  it("does not touch clicks on the menu itself", () => {
    const s = setup();
    const a = s.open();
    s.fire("pointerdown", {}, a.item);
    expect(s.fire("click", {}, a.item).defaultPrevented).toBe(false);
  });

  it("a right press outside closes the menu without opening the system menu", () => {
    const s = setup();
    const a = s.open();
    const ev = s.fire("contextmenu", {}, s.page);
    expect(a.reasons).toEqual(["outside"]);
    expect(ev.defaultPrevented).toBe(true);
  });
});

describe("popup manager: focus returns to the opener", () => {
  it("to the focused element when the menu was opened by keyboard", () => {
    const s = setup();
    s.trigger.focus();
    s.trigger.focused = 0;
    const a = s.open();
    a.item.focus();
    a.release();
    expect(s.trigger.focused).toBe(1);
  });

  it("a menu a command opened with focus on the page itself gives focus back to where the person last was", () => {
    const s = setup();
    s.fire("focusin", {}, s.trigger); // the person tabbed here, then the focus was dropped (a click on empty page)
    s.doc.activeElement = s.body;
    const a = s.open("layouts");
    a.item.focus();
    s.trigger.focused = 0;
    a.release();
    expect(s.trigger.focused).toBe(1);
  });

  it("a menu opened from an item of another menu gives focus back to what opened the first, not to the last control pressed", () => {
    const s = setup();
    const stale = new Node_("a control pressed long ago", s.page);
    s.fire("pointerdown", {}, stale);
    s.trigger.focus(); // the person opened the first menu with the keyboard
    const first = s.open("frame menu");
    first.item.focus();
    const second = s.open("layouts"); // its "Arrange and saved layouts…" item
    second.item.focus();
    s.trigger.focused = 0; stale.focused = 0;
    second.release();
    expect(s.trigger.focused).toBe(1);
    expect(stale.focused).toBe(0);
  });

  it("a menu a command opened from a panel that is gone gives focus back to where the person was, once told", () => {
    const s = setup();
    const palette = new Node_("palette", s.page);
    const field = new Node_("palette field", palette);
    field.focus(); // the command ran with the palette's own field focused: that is what the menu recorded
    const a = s.open();
    a.item.focus();
    palette.isConnected = false; // the palette closed
    field.isConnected = false;
    s.m.adoptTrigger(s.trigger, (t) => palette.contains(t));
    s.trigger.focused = 0;
    a.release();
    expect(s.trigger.focused).toBe(1);
    expect(doc.activeElement).toBe(s.trigger);
  });

  it("without being told, a menu that recorded a field that is gone leaves focus nowhere (the bug this fixes)", () => {
    const s = setup();
    const field = new Node_("palette field");
    field.focus();
    const a = s.open();
    a.item.focus();
    field.isConnected = false;
    s.trigger.focused = 0;
    a.release();
    expect(s.trigger.focused).toBe(0);
  });

  it("a trigger that is still there and not stale is kept", () => {
    const s = setup();
    s.trigger.focus();
    const a = s.open();
    const other = new Node_("other", s.page);
    a.item.focus();
    s.m.adoptTrigger(other, () => false);
    s.trigger.focused = 0;
    a.release();
    expect(s.trigger.focused).toBe(1);
    expect(other.focused).toBe(0);
  });

  it("to the pressed button when the browser did not focus it (WebKit buttons)", () => {
    const s = setup();
    s.fire("pointerdown", {}, s.trigger); // pressed, but document.activeElement stays <body>
    const a = s.open();
    a.item.focus();
    a.release();
    expect(s.trigger.focused).toBe(1);
  });

  it("but not when something else took the focus meanwhile (a dialog the menu item opened)", () => {
    const s = setup();
    s.fire("pointerdown", {}, s.trigger);
    const a = s.open();
    const dialogField = new Node_("field", s.page);
    dialogField.focus();
    a.release();
    expect(s.trigger.focused).toBe(0);
  });

  it("not when the opener is gone", () => {
    const s = setup();
    s.fire("pointerdown", {}, s.trigger);
    const a = s.open();
    s.trigger.isConnected = false;
    a.release();
    expect(s.trigger.focused).toBe(0);
  });
});

describe("popup manager: callbacks", () => {
  it("passes the reason to the pop-up", () => {
    const s = setup();
    const close = vi.fn();
    s.m.open({ el: new Node_("x"), close });
    s.m.nativeClick();
    expect(close).toHaveBeenCalledWith("native-click");
  });
});

describe("popup manager: hearing pop-ups open", () => {
  it("tells onOpen listeners about each pop-up with its label, and stops after unsubscribing", () => {
    const s = setup();
    const heard: (string | undefined)[] = [];
    const off = s.m.onOpen(({ label }) => heard.push(label));
    s.open("layout");
    s.open("account");
    off();
    s.open("inbox");
    expect(heard).toEqual(["layout", "account"]);
  });
});

describe("a menu opened from inside another pop-up", () => {
  const nested = () => {
    const s = setup();
    const card = s.open("card", true);
    const el = new Node_("row menu");
    const reasons: PopupReason[] = [];
    const release = s.m.open({ el, backdrop: true, from: card.item, close: (r) => reasons.push(r) });
    return { ...s, card, el, reasons, release, row: new Node_("row", el) };
  };

  it("leaves the pop-up under it open, and Escape and a press beside it close only the menu", () => {
    const s = nested();
    expect(s.card.reasons).toEqual([]);
    expect(s.m.count).toBe(2);
    s.fire("keydown", { key: "Escape" });
    expect([s.reasons, s.card.reasons]).toEqual([["escape"], []]);
    s.fire("keydown", { key: "Escape" });
    expect(s.card.reasons).toEqual(["escape"]);
    const t = nested();
    t.fire("pointerdown", {}, t.card.item);
    expect([t.reasons, t.card.reasons]).toEqual([["outside"], []]);
  });

  it("gives focus back to the control that opened it, and ends with the pop-up under it", () => {
    const s = nested();
    s.row.focus();
    s.release();
    expect(s.card.item.focused).toBe(1);
    const t = nested();
    t.m.closeAll("navigation");
    expect([t.reasons, t.card.reasons]).toEqual([["navigation"], ["navigation"]]);
  });

  it("replaces another menu of the same pop-up, and everything when it was opened from the page", () => {
    const s = nested();
    s.m.open({ el: new Node_("second"), from: s.card.item, close: () => {} });
    expect([s.reasons, s.card.reasons]).toEqual([["replaced"], []]);
    s.m.open({ el: new Node_("third"), from: s.trigger, close: () => {} });
    expect(s.card.reasons).toEqual(["replaced"]);
    expect(s.m.count).toBe(1);
  });

  it("rebinds the shared popups() manager when the global window changes", () => {
    const prevWin = (globalThis as Record<string, unknown>).window;
    const prevDoc = (globalThis as Record<string, unknown>).document;
    const stubWin = () => ({ addEventListener() {}, removeEventListener() {} });
    const stubDoc = () => ({ body: { contains: () => false }, activeElement: null, hasFocus: () => true });
    try {
      (globalThis as Record<string, unknown>).window = stubWin();
      (globalThis as Record<string, unknown>).document = stubDoc();
      const first = popups();
      expect(popups()).toBe(first);
      (globalThis as Record<string, unknown>).window = stubWin();
      (globalThis as Record<string, unknown>).document = stubDoc();
      const second = popups();
      expect(second).not.toBe(first);
    } finally {
      if (prevWin === undefined) delete (globalThis as Record<string, unknown>).window;
      else (globalThis as Record<string, unknown>).window = prevWin;
      if (prevDoc === undefined) delete (globalThis as Record<string, unknown>).document;
      else (globalThis as Record<string, unknown>).document = prevDoc;
    }
  });
});
