// The one place that decides when a menu, popover or context menu goes away.
//
// Why a manager and not a handler per menu: the shell's pop-ups sit next to things that never send the shell a DOM
// event. A click that lands on an app iframe or on a native page (CONTRACT § 5, "Pop-ups over native pages") is
// invisible to the shell's document; only the window blurring tells it. So every menu registers here and the
// manager listens for all the ways a person says "I am done with this":
//
//   Escape · a press outside · focus moving outside · the window losing focus (also polled, because a native
//   view taking the keyboard does not always fire `blur`) · the page being hidden · a resize · navigation
//   (`hashchange`, `popstate`) · the desktop reporting a click on a native page (`nativeClick`) · another menu opening.
//
// Menus are exclusive: opening one closes the one before it. The manager also remembers what had focus before the
// menu opened, because WebKit does not focus a button when it is clicked, so "restore the active element" would
// restore the page body and keyboard users would lose their place.
//
// Pure: it talks to the browser only through `PopupEnv`, so the tests drive it with a fake window and document.

/** Marks an element (an inline editor inside a menu) whose own Escape handling comes first: the manager leaves that key to it. */
export const OWN_ESCAPE = "[data-own-escape]";
/** A button on a message in the corner. The message is drawn under an open pop-up's backdrop and often answers what was just done
 *  in the pop-up ("Undo"), so a press there is that button's: the pop-up stays open, and the message does not take a press to reach. */
const BACKDROP = ".mini-menu-backdrop";
export const NOTICE_BUTTON = ".mini-toasts .mini-toast button";

/** A button that opens a pop-up of its own in a bar of them (the shell's top bar): with a pop-up open, a press there closes it and
 *  opens that button's, as in any menu bar, and does not take a second press. The button whose own pop-up is open only closes it. */
export const NEXT_MENU = '[data-menu-bar] button[aria-haspopup]:not(:disabled, [aria-expanded="true"])';

export type PopupReason = "escape" | "outside" | "focus" | "blur" | "hidden" | "resize" | "navigation" | "native-click" | "replaced" | "script";

/** The bits of an element the manager needs. */
export interface NodeLike { contains(other: unknown): boolean }
export interface FocusableLike extends NodeLike { isConnected?: boolean; focus?(o?: { preventScroll?: boolean }): void; closest?(sel: string): FocusableLike | null }

/** A control the manager may press for the person. */
type Pressable = FocusableLike & { click?(): void };

export interface PopupEnv {
  win: EventTarget;
  doc: EventTarget & { activeElement: unknown; body: unknown; hasFocus?(): boolean; visibilityState?: string; elementsFromPoint?(x: number, y: number): ArrayLike<unknown> };
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(t: unknown): void;
  setTimeout(fn: () => void, ms: number): unknown;
  now(): number;
}

export interface PopupSpec {
  /** The pop-up's element: presses and focus inside it are not "outside". */
  el: NodeLike;
  /** Note where what opened it is, now, and return the function that gives focus back there: to it, or once it is gone (a menu
   *  that deleted its own row) to what is nearest. Without it focus goes back to the opener alone. */
  comeBack?(trigger: FocusableLike): () => void;
  /** Close it. Called at most once. */
  close(reason: PopupReason): void;
  label?: string;
  /**
   * The pop-up draws a backdrop over everything, app frames included (a `Popover`), so a person's click can only land on
   * the backdrop. Only then is focus reaching an app frame without a recent Tab known to be the app's own doing; a pop-up
   * without one (the Appearance panel) cannot tell that from a click into the frame and closes (ruling 22).
   */
  backdrop?: boolean;
  /**
   * The control that opened it, when it says so. Inside another pop-up (a row's "More" in the top bar's card), that pop-up stays open
   * under this one: Escape, a press beside the menu or a pick closes only this one, and focus goes back to the control.
   */
  from?: FocusableLike | null;
}

export const FOCUS_POLL_MS = 400;
/** After an outside press closed a menu, the click that follows it must not reach what was under the pointer. */
export const SWALLOW_CLICK_MS = 450;

interface Entry extends PopupSpec { trigger: FocusableLike | null; closedBy?: PopupReason; back?: () => void; /** The pop-up it was opened from, still open under it. */ under?: Entry }

const INTERACTIVE = 'button,a[href],[role="button"],[role="menuitem"],input,select,textarea,[tabindex]';
/** Focus moving into an app's frame this soon after a Tab in the shell is the keyboard's doing. */
export const TAB_MOVE_MS = 1000;

export function createPopupManager(env: PopupEnv) {
  const entries: Entry[] = [];
  let attached = false;
  let detached = 0;
  let poll: unknown = null;
  let hadFocus = false;
  let lastPress: FocusableLike | null = null;
  /** The last control outside every pop-up that had focus: where the person was working when nothing was pressed or focused at the moment a menu opens. */
  let lastFocusOut: FocusableLike | null = null;
  let swallowUntil = 0;
  let swallowAt = { x: 0, y: 0 };
  let pressedNotice: Pressable | null = null;
  let tabAt = -Infinity;
  /** Where the keyboard was while a menu is open (the menu's item, or the opener). */
  let lastFocus: FocusableLike | null = null;
  const closing = new Set<Entry>();
  /** Told about every pop-up as it opens (the shell closes its command palette unless the palette opened it). */
  const openers = new Set<(info: { label?: string; trigger: FocusableLike | null }) => void>();

  const insideAny = (n: unknown) => entries.some((e) => e.el.contains(n));
  const asNode = (t: unknown) => t;

  // An app's frame taking focus while every open pop-up has a backdrop. A press can then only land on the backdrop, so
  // focus moving into the frame is the person's doing only if a Tab just moved it. Otherwise the app focused itself
  // while it started (the Editor, the Terminal): the menu the person is using stays, and the keyboard comes back to it.
  // Without a backdrop a click into the frame looks the same (the shell gets no event from it, and Chrome does not
  // report `:hover` on an app's frame), so such a pop-up closes.
  const isFrame = (n: unknown) => (n as { tagName?: unknown } | null)?.tagName === "IFRAME";
  const appTookFocus = (n: unknown) =>
    entries.length > 0 && entries.every((e) => e.backdrop === true) && isFrame(n) && env.now() - tabAt > TAB_MOVE_MS;
  const takeFocusBack = () => env.setTimeout(() => {
    const t = lastFocus;
    if (entries.length && t && t.isConnected !== false && t.focus) t.focus({ preventScroll: true });
  }, 0);

  function finish(e: Entry, reason: PopupReason) {
    const i = entries.indexOf(e);
    if (i < 0 || closing.has(e)) return;
    e.closedBy = reason;
    closing.add(e);
    entries.splice(i, 1);
    try { e.close(reason); } finally { closing.delete(e); }
    if (!entries.length) detach();
  }
  function closeAll(reason: PopupReason) { for (const e of [...entries].reverse()) finish(e, reason); }
  /** The menu on top when it was opened from a pop-up that is still open: what a person does beside it is an answer to it alone. */
  const overlaid = (): Entry | undefined => { const e = entries[entries.length - 1]; return e?.under && entries.includes(e.under) ? e : undefined; };
  /** Close the pop-up a person is done with: the menu on top of another, or everything. */
  function closeTop(reason: PopupReason) { const e = overlaid(); if (e) finish(e, reason); else closeAll(reason); }
  const besides = (n: unknown) => { const e = overlaid(); return e ? !e.el.contains(n) : !insideAny(n); };

  // ---- listeners (attached only while something is open)
  const onKey = (ev: Event) => {
    const k = ev as KeyboardEvent;
    if (k.key !== "Escape" || !entries.length) return;
    // Escape during IME composition cancels only the candidate text; closing the menu here would lose what was typed.
    if (k.isComposing || k.keyCode === 229) return;
    // A field inside a menu that answers Escape itself (an inline rename, marked `data-own-escape`) cancels its own edit and
    // the menu stays open; the next Escape, from anywhere else, closes the menu as usual.
    const t = k.target as FocusableLike | null;
    if (t && typeof t.closest === "function" && t.closest(OWN_ESCAPE)) return;
    // Before any dialog or page handler: Escape closes the menu on top and nothing else.
    k.preventDefault(); k.stopPropagation();
    closeTop("escape");
  };
  const xy = (ev: Event) => { const m = ev as MouseEvent; return { x: Number.isFinite(m.clientX) ? m.clientX : 0, y: Number.isFinite(m.clientY) ? m.clientY : 0 }; };
  const swallowNext = (ev: Event) => { swallowUntil = env.now() + SWALLOW_CLICK_MS; swallowAt = xy(ev); };
  /** The button matching `sel` right under the backdrop that was pressed, if the press landed on one. */
  const underBackdrop = (ev: Event, sel: string): Pressable | null => {
    const at = ev.target as FocusableLike | null;
    if (!at || typeof at.closest !== "function" || !at.closest(BACKDROP)) return null;
    const { x, y } = xy(ev), under = env.doc.elementsFromPoint?.(x, y)[1] as Pressable | undefined;
    return (under && typeof under.closest === "function" ? (under.closest(sel) as Pressable | null) : null) ?? null;
  };
  /** The button of a message. */
  const noticeButton = (ev: Event): Pressable | null => underBackdrop(ev, NOTICE_BUTTON);
  /** The bar's button for another pop-up. A press beside a menu on top of another closes only that menu. */
  const nextMenu = (ev: Event): Pressable | null => (overlaid() ? null : underBackdrop(ev, NEXT_MENU));
  /** Let go on it, it is pressed. On the release and not on the click: the backdrop the press landed on is gone by then, and WebKit
   *  makes no click of a press whose element left. */
  let pressedNext: Pressable | null = null;
  const pressNext = (button: Pressable) => {
    pressedNext = button;
    const end = (ev: Event) => {
      const next = pressedNext;
      pressedNext = null;
      env.win.removeEventListener("pointerup", end, true);
      env.win.removeEventListener("pointercancel", end, true);
      if (!next || ev.type !== "pointerup" || next.isConnected === false) return;
      const t = ev.target as FocusableLike | null;
      if ((underBackdrop(ev, NEXT_MENU) ?? (t && typeof t.closest === "function" ? t.closest(NEXT_MENU) : null)) !== next) return;
      // As a press with nothing open leaves it: this button is the opener, and no other has the keyboard (or closing this one in
      // turn would give it back there). Not by focusing it: the menu would open as from the keyboard, its first row lit.
      (env.doc.activeElement as { blur?(): void } | null)?.blur?.();
      lastPress = next;
      next.click?.();
    };
    env.win.addEventListener("pointerup", end, true);
    env.win.addEventListener("pointercancel", end, true);
  };
  const onDown = (ev: Event) => {
    if (!entries.length || !besides(asNode(ev.target))) return;
    pressedNotice = noticeButton(ev);
    if (pressedNotice) { swallowNext(ev); return; }
    const next = (ev as MouseEvent).button ? null : nextMenu(ev);
    if (next) pressNext(next);
    swallowNext(ev);
    closeTop("outside");
  };
  // Only the click of the same gesture (same spot, shortly after): a later click elsewhere is the person's next action.
  const onClick = (ev: Event) => {
    if (!swallowUntil || env.now() > swallowUntil) return;
    const p = xy(ev);
    if (Math.abs(p.x - swallowAt.x) > 4 || Math.abs(p.y - swallowAt.y) > 4) return;
    swallowUntil = 0;
    ev.preventDefault(); ev.stopPropagation();
    const b = pressedNotice;
    pressedNotice = null;
    if (b && noticeButton(ev) === b) b.click?.();
  };
  const onContext = (ev: Event) => {
    if (!entries.length || !besides(asNode(ev.target))) return;
    ev.preventDefault();
    swallowNext(ev);
    closeTop("outside");
  };
  const onFocusIn = (ev: Event) => {
    if (!entries.length) return;
    const t = ev.target;
    if (!t || t === env.doc || t === env.win) return;
    if (insideAny(asNode(t))) { lastFocus = t as unknown as FocusableLike; return; }
    if (appTookFocus(t)) { takeFocusBack(); return; }
    closeAll("focus");
  };
  // The window's own blur (an element's blur is not a reason). `nodeType` tells an element from a window.
  const onBlur = (ev: Event) => {
    if (ev.target !== env.win && typeof (ev.target as { nodeType?: unknown } | null)?.nodeType === "number") return;
    if (appTookFocus(env.doc.activeElement)) { takeFocusBack(); return; }
    closeAll("blur");
  };
  const onVisibility = () => { if (env.doc.visibilityState === "hidden") closeAll("hidden"); };
  const onResize = () => closeAll("resize");
  const onNav = () => closeAll("navigation");
  const tick = () => {
    const has = env.doc.hasFocus ? env.doc.hasFocus() : true;
    if (has) { hadFocus = true; return; }
    if (!hadFocus) return;
    // The same frame rule as the window's blur: the poll can fire before the focus return has run.
    if (appTookFocus(env.doc.activeElement)) { takeFocusBack(); return; }
    closeAll("blur");
  };

  function attach() {
    if (attached) return;
    attached = true;
    hadFocus = env.doc.hasFocus ? env.doc.hasFocus() : true;
    const a = env.doc.activeElement as FocusableLike | null;
    lastFocus = a && a !== env.doc.body && !isFrame(a) ? a : null;
    env.win.addEventListener("keydown", onKey, true);
    env.win.addEventListener("pointerdown", onDown, true);
    env.win.addEventListener("mousedown", onDown, true);
    env.win.addEventListener("contextmenu", onContext, true);
    env.win.addEventListener("click", onClick, true);
    env.win.addEventListener("focusin", onFocusIn, true);
    env.win.addEventListener("blur", onBlur, true);
    env.win.addEventListener("resize", onResize);
    env.win.addEventListener("hashchange", onNav);
    env.win.addEventListener("popstate", onNav);
    env.doc.addEventListener("visibilitychange", onVisibility);
    poll = env.setInterval(tick, FOCUS_POLL_MS);
  }
  function detach() {
    if (!attached) return;
    attached = false;
    env.win.removeEventListener("keydown", onKey, true);
    env.win.removeEventListener("pointerdown", onDown, true);
    env.win.removeEventListener("mousedown", onDown, true);
    env.win.removeEventListener("contextmenu", onContext, true);
    env.win.removeEventListener("focusin", onFocusIn, true);
    env.win.removeEventListener("blur", onBlur, true);
    env.win.removeEventListener("resize", onResize);
    env.win.removeEventListener("hashchange", onNav);
    env.win.removeEventListener("popstate", onNav);
    env.doc.removeEventListener("visibilitychange", onVisibility);
    if (poll !== null) env.clearInterval(poll);
    poll = null;
    lastFocus = null;
    // The click listener outlives the menu by one click: it is what swallows the closing press's click. Only the last
    // close tidies up: an earlier menu's timer must not take the listener away while a later press still waits for its click.
    const mine = ++detached;
    env.setTimeout(() => { if (!attached && mine === detached && typeof env.win?.removeEventListener === "function") env.win.removeEventListener("click", onClick, true); }, SWALLOW_CLICK_MS + 50);
  }

  // ---- what had focus before (the trigger)
  const track = (ev: Event) => {
    if ((ev as KeyboardEvent).key === "Tab") tabAt = env.now();
    const t = ev.target as FocusableLike | null;
    if (!t || insideAny(t)) return;
    lastPress = t.closest ? t.closest(INTERACTIVE) : null;
  };
  // Always on (two passive capture listeners): the press that opens a menu happens before the menu exists.
  env.win.addEventListener("pointerdown", track, true);
  env.win.addEventListener("keydown", track, true);
  env.win.addEventListener("focusin", (ev) => {
    const t = (ev as { target: unknown }).target as FocusableLike | null;
    if (t && t !== env.doc.body && !insideAny(t)) lastFocusOut = t;
  }, true);

  function focusedTrigger(): FocusableLike | null {
    const a = env.doc.activeElement as FocusableLike | null;
    if (a && a !== env.doc.body && !insideAny(a)) return a;
    // Opened from inside another pop-up (a menu item that opens the next menu): the new one gives focus back to where the first
    // one would have, not to whichever control was pressed last.
    const parent = a && entries.find((e) => e.el.contains(a));
    if (parent?.trigger && parent.trigger.isConnected !== false) return parent.trigger;
    if (lastPress && lastPress.isConnected !== false) return lastPress;
    // Nothing is focused or was pressed (a command ran with focus on the page itself): back to where the person last was.
    return lastFocusOut && lastFocusOut.isConnected !== false ? lastFocusOut : null;
  }

  return {
    /** Register an open pop-up. Closes the ones already open. Returns the function that unregisters it (call it when it unmounts). */
    open(spec: PopupSpec): (reason?: PopupReason) => void {
      const under = spec.from ? entries.find((e) => e.el.contains(spec.from)) : undefined;
      const trigger = spec.from ?? focusedTrigger();
      if (under) { for (const e of entries.slice(entries.indexOf(under) + 1).reverse()) finish(e, "replaced"); }
      else closeAll("replaced");
      const entry: Entry = { ...spec, trigger, back: trigger ? spec.comeBack?.(trigger) : undefined, ...(under ? { under } : {}) };
      entries.push(entry);
      attach();
      for (const f of [...openers]) f({ label: spec.label, trigger });
      return (reason?: PopupReason) => {
        const i = entries.indexOf(entry);
        if (i >= 0) { entries.splice(i, 1); if (!entries.length) detach(); }
        // Do not pull focus back into a window that is blurring or hiding.
        const why = reason ?? entry.closedBy;
        if (why === "blur" || why === "hidden") return;
        // Focus goes back to what opened the menu, unless something else has taken it since.
        const a = env.doc.activeElement;
        const free = !a || a === env.doc.body || entry.el.contains(a);
        const t = entry.trigger;
        if (!free || !t) return;
        if (entry.back) entry.back();
        else if (t.isConnected !== false && t.focus) t.focus({ preventScroll: true });
      };
    },
    /**
     * Give the open pop-ups a place for focus to go back to when they end, where what they recorded is not one: a menu a command
     * opened from the palette recorded the palette's own field, which is gone by the time the menu closes (and Tab out of it then
     * landed on whichever control came first). `stale` says which recorded triggers `el` replaces; one that is gone is always replaced.
     */
    adoptTrigger(el: FocusableLike | null, stale?: (trigger: FocusableLike) => boolean) {
      if (!el || el.isConnected === false) return;
      for (const e of entries) if (!e.trigger || e.trigger.isConnected === false || stale?.(e.trigger)) { e.trigger = el; e.back = e.comeBack?.(el); }
    },
    /** What opened the pop-up `el` is in, if it is in one. */
    triggerOf(el: unknown): FocusableLike | null { return entries.find((e) => e.el.contains(el))?.trigger ?? null; },
    /** Close every open pop-up (navigation, locking, a native click, opening the palette). */
    closeAll,
    /** Hear every pop-up that opens, with what opened it. Returns the unsubscribe. */
    onOpen(f: (info: { label?: string; trigger: FocusableLike | null }) => void): () => void { openers.add(f); return () => { openers.delete(f); }; },
    /** The desktop saw a click on a native page. The shell never gets a DOM event for it. */
    nativeClick() { closeAll("native-click"); },
    get count() { return entries.length; },
    labels() { return entries.map((e) => e.label ?? ""); },
    /** For tests. */
    get attached() { return attached; },
  };
}

export type PopupManager = ReturnType<typeof createPopupManager>;

let shared: PopupManager | null = null;
let sharedWin: Window | null = null;
/** The window's manager (created on first use; null where there is no window). */
export function popups(): PopupManager | null {
  if (typeof window === "undefined" || typeof document === "undefined") return null;
  if (shared && sharedWin === window) return shared;
  sharedWin = window;
  shared = createPopupManager({
    win: window,
    doc: document as unknown as PopupEnv["doc"],
    setInterval: (f, ms) => window.setInterval(f, ms),
    clearInterval: (t) => window.clearInterval(t as number),
    setTimeout: (f, ms) => window.setTimeout(f, ms),
    now: () => Date.now(),
  });
  return shared;
}

// Start remembering what was pressed before the first menu opens.
popups();

/** Close every open menu and popover of this window. Safe to call anywhere (no-op without a window or menus). */
export function closeAllPopups(reason: PopupReason = "script"): void { shared?.closeAll(reason); }
/** The desktop reported a click on a native page: close menus (the shell never sees such a click). */
export function popupNativeClick(): void { shared?.nativeClick(); }

/** A button that opens a menu always says whether it is open: closed unless told, and the Popover it opens says the rest. */
export const menuState = (expanded: boolean | undefined, haspopup: string | true | undefined): boolean | undefined => expanded ?? (haspopup && haspopup !== "dialog" ? false : undefined);
