// Click to edit (docs/design/builder-click-to-edit.md): the panel beside a part that was picked on the stage. It changes the part's
// words, its look and what a press on it does, at once, in the app as it runs. Every change can be undone one at a time or all
// together; Done, a press outside the app or leaving Edit keeps them as one version. What cannot be changed safely by hand is asked
// for in words, about just that part. What a change is and where it goes in the page is core/hand.ts.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, formatShortcut, Icon, IconButton, MenuItem, Popover, Segmented, Select, useUnsaved } from "@mini/kit";
import { contrast, hexRgb, readsOn, rgbOf } from "../core/contrast";
import { listFull, type Pointed, pinLabel, pointedName, tweaksFor } from "../core/point";
import { sayHand } from "../core/sayHand";
import { type Part, type PartText, readPart } from "../core/handFrame";
import {
  applyHand, type AttrName, type HandLook, type HandOp, handMade, sameTag, handSays, isSoft, lookAt, MAX_HAND_WORDS, moveOps, opKey, pageOf, paletteOf, type PaletteName, type Press, putBack, putOp, readPress, startsWith, webAddress, writerOf,
} from "../core/hand";
import { isHex } from "../core/app/look";
import { arrange, NEW_PARTS, type NewPart, whyFixed } from "../core/arrange";
import "./HandPanel.css";

/** What App lends the stage for changing a part by hand. */
export interface StageHand {
  /** Keeps a page as a version; false when the app is not the one the changes were made on. */
  onKeep: (from: string, html: string, ask: string, say: string) => Promise<boolean>;
  /** Asks for a change in words about one part. */
  onAsk: (ask: string, about: Pointed) => void;
  /** Puts what is asked for about one part in the list, to go as one change with others. Absent: a part is asked about at once. */
  onList?: (ask: string, about: Pointed) => void;
  /** A change is running: nothing is changed by hand until it is done. */
  busy: boolean;
  /** Holds the changes not kept yet, for App's Undo and before a change is asked for. */
  held: { current: HandHeld | null };
}
export interface HandHeld { keep: () => Promise<void>; undo: () => boolean }

type Command = (type: string, body?: Record<string, unknown>) => void;
/** `base`: the page the changes are on, another one from the first part that was arranged. `did`: what was done before that page, in words.
 *  `on`: the part that was in hand when this one was arranged, by its tag in the page before. */
interface Step { ops: readonly HandOp[]; tag: string; at: number; base: string; did: readonly string[]; on?: number }
/** How long the panel waits for the part after the page was arranged, before it lets go of it. */
const PICK_AGAIN_MS = 8000;
/** Typing and small steps of the same control within this long are one change to undo. */
const ONE_CHANGE_MS = 1200;
const NONE: readonly HandOp[] = [];

/** The part a change is on: it is called by the name it had when the first change was made, whatever its words are now. */
const partKey = (op: HandOp) => (op.k === "look" ? `${op.at.src ?? ""}${op.at.rel}` : op.k === "code" ? opKey(op) : String(op.src));

/** The changes made since the last version, the part in hand, and what the frame is told of them. */
export function useHand({ html, hand, screens, screen, command, onPage }: { html: string | undefined; hand: StageHand | undefined; screens: readonly string[]; /** The one that is open. */ screen: string; command: Command; /** The page to run in place of the kept one, or none. */ onPage: (html: string | null) => void }) {
  const keptPage = useMemo(() => (html !== undefined && hand ? pageOf(html) : ""), [html, Boolean(hand)]);
  const [part, setPart] = useState<{ part: Part; about: Pointed } | null>(null);
  const [steps, setSteps] = useState<readonly Step[]>([]);
  const [aim, setAim] = useState(false);
  const [note, setNote] = useState("");
  const names = useRef(new Map<string, string>());
  const top = steps[steps.length - 1], ops = top?.ops ?? NONE, page = top?.base ?? keptPage;
  // While an arranged page loads, every place in it is new: nothing is changed until the part has been picked in it.
  const [waiting, setWaiting] = useState<{ part: { part: Part; about: Pointed } | null; page: string; ops: readonly HandOp[] } | null>(null);
  const again = useRef<{ src: number; key: boolean; typing: boolean } | null>(null);
  const called = (op: HandOp) => `${now.current.page.length} ${partKey(op)}`;
  const now = useRef({ page, keptPage, html, ops, hand, part, aim, steps, waiting: waiting !== null });
  now.current = { page, keptPage, html, ops, hand, part, aim, steps, waiting: waiting !== null };

  /** What the running page is shown. A part that is hidden stays faintly in sight, so it can still be pressed and brought back. */
  const show = useCallback((list: readonly HandOp[], always = false) => {
    if (!list.length && !always) return;
    const { live } = applyHand(now.current.page, list);
    command("hand", { ...live, css: live.css.replace(/display: none !important;/g, "opacity: .28 !important;") });
  }, [command]);

  const set = (next: readonly HandOp[], tag: string) => {
    const old = now.current.steps, last = old[old.length - 1], t = Date.now();
    const same = last && last.tag === tag && t - last.at < ONE_CHANGE_MS;
    const list = [...(same ? old.slice(0, -1) : old), { ops: next, tag, at: t, base: now.current.page, did: last?.did ?? [] }].slice(-200);
    now.current = { ...now.current, steps: list, ops: next };
    setSteps(list);
    setNote("");
    show(next, true);
  };
  const change = (op: HandOp, name: string, control = "") => { if (now.current.hand?.busy || now.current.waiting) return; if (!names.current.has(called(op))) names.current.set(called(op), name); set(putOp(now.current.ops, op), `${opKey(op)} ${control}`); };
  const undo = (): boolean => {
    const old = now.current.steps, last = old[old.length - 1];
    if (!last) return false;
    if (now.current.waiting) return true;
    back(old.slice(0, -1), last.on);
    return true;
  };
  const undoAll = () => { if (!now.current.waiting) back([], now.current.steps.find((s) => s.on !== undefined)?.on); };
  /** Goes back to these changes: on the page as it runs, or, when that is another page, by running the one they are on. */
  const back = (list: readonly Step[], on: number | undefined) => {
    const to = list[list.length - 1], base = to?.base ?? now.current.keptPage;
    if (base === now.current.page) {
      now.current = { ...now.current, steps: list, ops: to?.ops ?? [] };
      setSteps(list);
      show(to?.ops ?? [], true);
    } else turn(list, base, on ?? null);
  };
  /** Runs another page on the stage and picks the part at this tag in it. */
  const turn = (list: readonly Step[], base: string, src: number | null, how: { key?: boolean; typing?: boolean } = {}) => {
    const was = now.current, held = src === null ? null : was.part;
    again.current = src === null || !held ? null : { src, key: how.key === true, typing: how.typing === true };
    setWaiting(again.current ? { part: held, page: was.page, ops: was.ops } : null);
    setPart(held);
    now.current = { ...was, steps: list, ops: list[list.length - 1]?.ops ?? [], page: base, waiting: again.current !== null };
    setSteps(list);
    setNote("");
    onPage(base === was.keptPage ? null : base);
    // Two parts that are alike traded places: the page is the same text, so nothing loads and the part is asked for now.
    if (base === was.page) { show(now.current.ops); if (again.current) command("pick", { ...again.current }); }
  };
  useEffect(() => {
    if (!waiting) return;
    const late = setTimeout(() => { again.current = null; setWaiting(null); setPart(null); }, PICK_AGAIN_MS);
    return () => clearTimeout(late);
  }, [waiting]);
  /** Moves, copies, takes out or adds: one change to undo, on a page that is written anew with all that was changed before it. */
  const place = (what: { do: "move"; by: "up" | "down" } | { do: "copy" | "remove" } | { do: "add"; part: NewPart }, key = false): void => {
    const { page: from, ops: list, steps: old, part: held, hand: h, waiting: busy } = now.current;
    const p = held?.part;
    if (!p || p.at.src === null || p.at.rel || h?.busy || busy || now.current.aim) return;
    const past = what.do === "move" ? (what.by === "up" ? p.prev : p.next) : null;
    if (what.do === "move" && past === null) return;
    const { html: made } = applyHand(from, list);
    const src = sameTag(from, made, p.at.src), to = past === null ? null : sameTag(from, made, past);
    if (src === null || (past !== null && to === null)) return;
    const got = arrange(made, what.do === "move" ? { do: "move", src, by: what.by, past: to as number } : what.do === "add" ? { do: "add", src, part: what.part } : { do: what.do, src });
    if (!got) { setNote(what.do === "add" ? "A new part has no safe place here. Press another part, or ask below." : whyFixed(made, src) ?? "That could not be done here. Ask for it below."); return; }
    const before = list.length ? handSays(list, (op) => names.current.get(called(op)) ?? "a part").say : "", way = p.row ? { up: "left", down: "right" } : { up: "up", down: "down" };
    const said = what.do === "move" ? `Moved ${nameOf(p)} ${way[what.by]}.` : what.do === "copy" ? `Made a copy of ${nameOf(p)}.` : what.do === "add" ? `Added a ${what.part} after ${nameOf(p)}.` : `Removed ${nameOf(p)}.`;
    const did = [...new Set([...(old[old.length - 1]?.did ?? []), before, said].filter(Boolean))];
    turn([...old, { ops: [], tag: "arrange", at: 0, base: got.html, did, on: p.at.src }].slice(-200), got.html, got.src, { key, typing: what.do === "add" && what.part !== "divider" });
  };

  const keeping = useRef<Promise<void> | null>(null);
  const keep = useCallback((): Promise<void> => {
    if (keeping.current) return keeping.current;
    const { page: from, html: was, ops: list, hand: h, steps: undone } = now.current;
    if (!h || !undone.length || was === undefined) return Promise.resolve();
    const { html: made } = applyHand(from, list);
    // Handed over: the page shows them until the version that holds them is there.
    const did = undone[undone.length - 1]?.did ?? [], kept0 = now.current.keptPage;
    now.current = { ...now.current, steps: [], ops: [] };
    setSteps([]);
    if (made === kept0) { onPage(null); show([], true); return Promise.resolve(); }
    const last = list.length ? handSays(list, (op) => names.current.get(called(op)) ?? "a part") : null;
    const all = [...did, ...(last ? [last.say] : [])], ask = did.length ? "Arrange parts by hand" : last?.ask ?? "", say = `${all.slice(0, 5).join(" ")}${all.length > 5 ? ` And ${all.length - 5} more.` : ""}`;
    const run = h.onKeep(was, made, ask, say).then((ok) => {
      if (ok) { names.current.clear(); onPage(null); return; }
      // Not kept (a change is running, or it is too large): it stays in hand and on the page, with why.
      now.current = { ...now.current, steps: undone, ops: list };
      setSteps(undone);
      setNote("These changes could not be kept yet. Try Done again.");
    }).finally(() => { keeping.current = null; });
    keeping.current = run;
    return run;
  }, []);

  // Another version is on show (a change landed, or Undo): what is in hand goes to the same parts of it.
  const before = useRef(keptPage);
  useEffect(() => {
    const was = before.current;
    before.current = keptPage;
    if (was === keptPage || !was) return;
    if (!keptPage) { setSteps([]); setPart(null); onPage(null); return; }
    if (!now.current.steps.length) return;
    const top = now.current.steps[now.current.steps.length - 1] as Step;
    onPage(null);
    // Parts that were arranged stand in a page of their own, which the new version is not: it stays as the version has it.
    if (top.base !== was) { setSteps([]); setNote("The app has changed, so the parts you arranged were not kept. Arrange them again."); return; }
    const moved = moveOps(now.current.ops, was, keptPage);
    setSteps(moved.ops.length ? [{ ops: moved.ops, tag: "moved", at: 0, base: keptPage, did: [] }] : []);
    if (moved.lost) setNote("The app has changed, and some of the parts you were editing are gone.");
  }, [keptPage]);
  useUnsaved(steps.length > 0);
  // The stage goes (another app, or Start): what is in hand is kept first.
  useEffect(() => () => { void keep(); }, []);
  const held = hand?.held;
  useEffect(() => { if (!held) return; held.current = { keep, undo }; return () => { held.current = null; }; });
  // A press outside the app is the end of this change: Publish, the chat and the rest go by what is on the screen. Undo takes one back.
  useEffect(() => {
    if (!steps.length) return;
    const out = (e: PointerEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (!t || t.closest(".bd-stage, .mini-menu, .bd-stage-tools") || t.closest("button")?.getAttribute("aria-label") === "Undo") return;
      void keep();
    };
    window.addEventListener("pointerdown", out, true);
    return () => window.removeEventListener("pointerdown", out, true);
  }, [steps.length > 0]);

  /** A part was picked: true when the panel takes it. */
  const pick = (data: unknown, about: Pointed): boolean => {
    const got = hand ? readPart(data) : null;
    if (!got) return false;
    const { part: was, aim: aiming } = now.current;
    if (now.current.waiting) {
      // Only the part that was asked for in the new page: a press that was on its way was on the old one.
      if (!again.current || got.at.src !== again.current.src || got.at.rel) return true;
      again.current = null;
      now.current = { ...now.current, waiting: false };
      setWaiting(null);
      setPart({ part: got, about });
      return true;
    }
    if (aiming && was) {
      if (got.path === was.part.path && (got.box.w !== was.part.box.w || got.box.x !== was.part.box.x)) { setPart({ part: got, about }); return true; }
      if (got.at.rel || got.at.src === null) { setNote("That part is drawn by the app as it runs. Press another, or the box around it."); return true; }
      if (got.at.src === was.part.at.src) { setNote("Press another part: this is the one that is pressed."); return true; }
      setAim(false);
      setNote("");
      const op = now.current.ops.find((o) => o.k === "press" && o.src === was.part.at.src) as { press: Press } | undefined;
      change({ k: "press", src: was.part.at.src as number, name: pinLabel(was.part && { kind: was.part.kind, text: was.part.name }), press: { ...(op?.press ?? readPress(page, was.part.at.src as number)), does: "toggle", target: { src: got.at.src, name: pinLabel({ kind: got.kind, text: got.name }) } } }, nameOf(was.part));
      command("pins", { paths: [was.part.path], plain: true });
      return true;
    }
    setNote("");
    setPart({ part: got, about });
    return true;
  };
  const close = (byKey = false) => { setAim(false); setPart(null); void keep(); if (byKey) command("held"); };

  return {
    page: waiting?.page ?? page, part: part?.part ?? null, about: part?.about ?? null, ops: waiting?.ops ?? ops, steps, aim, waiting: waiting !== null, place,
    /** A key pressed on the picked part, in the app itself. */
    key: (way: "up" | "down" | "remove") => place(way === "remove" ? { do: "remove" } : { do: "move", by: way }, true),
    /** The part, asked for again: it may stand elsewhere now, or have another size. */
    repick: () => { const p = now.current.part?.part; if (p && !now.current.waiting) command("pick", { path: p.path }); }, note, screens, screen, busy: hand?.busy === true,
    pick, change, undo, undoAll, close, setAim: (on: boolean) => { setAim(on); setNote(""); }, step: (way: string) => command("step", { way }), command,
    ask: (words: string) => { const a = part?.about; if (!a || !hand) return; setPart(null); void keep().then(() => hand.onAsk(words, a)); },
    /** Waits in the list with the other parts; the next part can be pressed right away. */
    list: hand?.onList ? (words: string) => { const a = now.current.part?.about; if (!a || now.current.waiting) return; close(true); hand.onList?.(words, a); } : undefined,
    /** The frame loaded again and forgot everything: what is in hand is shown again, and the part is picked anew, for its place may be another. */
    sync: () => { show(now.current.ops); if (again.current) command("pick", { ...again.current }); else if (now.current.part && !now.current.waiting) command("pick", { path: now.current.part.part.path }); },
    paths: part && !waiting ? [part.part.path] : [],
  };
}
export type HandState = ReturnType<typeof useHand>;

const PLURAL: Record<string, string> = { "text box": "text boxes", "tick box": "tick boxes", text: "texts", dialog: "dialogs" };
const many = (kind: string) => PLURAL[kind] ?? `${kind}s`;
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** The part in the version's words. A drawn part is its kind: what stands in one row is not what was changed. */
const nameOf = (p: Part) => (p.at.rel ? `all ${many(p.kind)} like one` : pointedName({ kind: p.kind, text: p.name }));
const ruleName = (p: Part) => (p.at.rel ? `All ${many(p.kind)} like this` : pinLabel({ kind: p.kind, text: p.name }));

const KIND_ICON: Record<string, string> = {
  button: "cursor", link: "link", "text box": "edit", choice: "list", "tick box": "check", slider: "sliders", picture: "image", drawing: "image", heading: "text", text: "text", label: "text",
  list: "list", row: "list", table: "grid", form: "edit", menu: "layers", header: "layers", footer: "layers", dialog: "chat",
};
const FIELDS = ["text box", "choice", "tick box", "slider"];
const NO_PRESS = [...FIELDS, "label", "list", "table", "form", "row"];

type TabName = "words" | "look" | "behavior";
const WIDTH = 316;
const GAP = 14;

/** Where the panel stands: beside the part where there is room for it, else under or over it, always whole and inside the stage. */
export function placePanel(view: { w: number; h: number }, box: { x: number; y: number; w: number; h: number }, size: { w: number; h: number }): { left: number; top: number } {
  const max = { left: Math.max(8, view.w - size.w - 8), top: Math.max(8, view.h - size.h - 8) };
  const within = (left: number, top: number) => ({ left: Math.min(max.left, Math.max(8, left)), top: Math.min(max.top, Math.max(8, top)) });
  if (box.x + box.w + GAP + size.w <= view.w - 8) return within(box.x + box.w + GAP, box.y - 8);
  if (box.x - GAP - size.w >= 8) return within(box.x - GAP - size.w, box.y - 8);
  const right = box.x + box.w - size.w;
  if (box.y + box.h + GAP + size.h <= view.h - 8) return within(right, box.y + box.h + GAP);
  if (box.y - GAP - size.h >= 8) return within(right, box.y - GAP - size.h);
  return { left: max.left, top: box.y + box.h / 2 > view.h / 2 ? 8 : max.top };
}

const NO_PINS: readonly Pointed[] = [];
export function HandPanel({ hand, frame, listed = NO_PINS, onFields, onStyle }: { hand: HandState; frame: { current: HTMLIFrameElement | null }; /** What is pointed at by the chat box, those with words of their own among them. */ listed?: readonly Pointed[]; /** Opens what the app keeps, for a field that is drawn from it. */ onFields?: () => void; /** Opens the style of the whole app. */ onStyle?: () => void }) {
  const part = hand.part as Part;
  const el = useRef<HTMLElement>(null);
  const [tab, setTab] = useState<TabName | null>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const moved = useRef(false);
  const words = useWords(hand, part);
  const tabs = tabsOf(part, words.length > 0);
  const on = tab && tabs.includes(tab) ? tab : (tabs[0] as TabName);
  const drawn = part.at.rel !== "";
  const key = `${part.path}`;

  const place = () => {
    const box = el.current, view = box?.parentElement, f = frame.current;
    if (!box || !view || !f || moved.current) return;
    const v = view.getBoundingClientRect(), r = f.getBoundingClientRect(), narrow = window.matchMedia?.("(max-width: 720px)").matches === true;
    if (narrow) { setAt(null); hand.command("lift", { room: box.offsetHeight }); return; }
    // Its width comes with its place. Measured without it, the first time, it is narrower than it will be, and would hang out of the stage.
    box.style.width = `${WIDTH}px`;
    setAt(placePanel({ w: v.width, h: v.height }, { x: r.left - v.left + part.box.x, y: r.top - v.top + part.box.y, w: part.box.w, h: part.box.h }, { w: box.offsetWidth, h: box.offsetHeight }));
  };
  useLayoutEffect(() => { moved.current = false; }, [key]);
  // A taller tab may need another place, so it does not stand over the part or hang out of the stage.
  useLayoutEffect(place, [on, hand.aim, part]);
  // Another width of the stage (the chat opened, the window changed) moves the part, so where it is now is asked for again.
  useEffect(() => {
    const view = el.current?.parentElement;
    if (!view || typeof ResizeObserver === "undefined") return;
    let first = true, wait: ReturnType<typeof setTimeout> | undefined;
    const seen = new ResizeObserver(() => { if (first) { first = false; return; } clearTimeout(wait); wait = setTimeout(() => { moved.current = false; hand.repick(); }, 120); });
    seen.observe(view);
    return () => { seen.disconnect(); clearTimeout(wait); };
  }, [key]);
  // What was pressed is gone when another part is to be pressed, and back after: the panel keeps the keyboard.
  const aimed = useRef(hand.aim);
  useEffect(() => { if (aimed.current !== hand.aim) el.current?.focus({ preventScroll: true }); aimed.current = hand.aim; }, [hand.aim]);
  // A part that grew by a change must not go under the panel.
  useEffect(() => {
    if (!hand.steps.length || hand.aim) return;
    const wait = setTimeout(() => hand.repick(), 350);
    return () => clearTimeout(wait);
  }, [hand.ops]);
  useEffect(() => () => hand.command("lift", { room: 0 }), []);
  // Picked with the keyboard, the panel has it next. Pressed twice, the words are ready to be typed over.
  useEffect(() => {
    if (part.typing) { setTab("words"); requestAnimationFrame(() => { const f = el.current?.querySelector<HTMLInputElement>(".bd-hand-words input, .bd-hand-words textarea"); f?.focus(); f?.select(); }); }
    else if (part.key) requestAnimationFrame(() => el.current?.focus({ preventScroll: true }));
  }, [part]);

  const drag = (e: PointerEvent) => {
    if (!at || (e.target as Element).closest("button")) return;
    const from = { x: e.clientX - at.left, y: e.clientY - at.top }, box = el.current, view = box?.parentElement;
    const move = (m: PointerEvent) => {
      if (!box || !view) return;
      moved.current = true;
      setAt({ left: Math.min(view.clientWidth - box.offsetWidth - 4, Math.max(4, m.clientX - from.x)), top: Math.min(view.clientHeight - box.offsetHeight - 4, Math.max(4, m.clientY - from.y)) });
    };
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture?.(e.pointerId);
    target.addEventListener("pointermove", move);
    target.addEventListener("lostpointercapture", () => target.removeEventListener("pointermove", move), { once: true });
  };
  // The frame may not take the focus itself, so it is given to it; there it goes to the part that was in hand.
  const leave = () => { frame.current?.focus(); hand.close(true); };
  const keys = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (hand.aim) hand.setAim(false); else leave(); return; }
    const typing = (e.target as Element).matches("input:not([type=checkbox]):not([type=color]), textarea");
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "z" && hand.steps.length && !typing) { e.preventDefault(); e.stopPropagation(); hand.undo(); return; }
    // Arranged from the keyboard, but never from a box that is typed in or a control that has these keys itself.
    if (!typing && !(e.target as Element).matches("select, input") && !hand.aim) {
      const way = e.altKey && !e.ctrlKey && !e.metaKey ? ({ ArrowUp: "up", ArrowLeft: "up", ArrowDown: "down", ArrowRight: "down" } as const)[e.key as "ArrowUp"] : undefined;
      if (way) { e.preventDefault(); e.stopPropagation(); hand.place({ do: "move", by: way }, true); return; }
      if ((e.key === "Delete" || e.key === "Backspace") && e.target === el.current) { e.preventDefault(); e.stopPropagation(); hand.place({ do: "remove" }, true); return; }
    }
    if (e.target === el.current && e.key === "ArrowUp" && part.up) { e.preventDefault(); hand.step("up"); }
    if (e.target === el.current && e.key === "ArrowDown" && part.down) { e.preventDefault(); hand.step("down"); }
  };

  // A name that is the part's own words follows them as they are typed.
  const said = words.find((w) => w.put && !w.label.startsWith("Hint"))?.value;
  const title = drawn ? `${capital(many(part.kind))} like this` : (part.texts[0]?.text.startsWith(part.name) && said) || part.name || capital(part.kind);
  return (
    <aside ref={el} class="bd-hand" role="dialog" aria-label={`Change ${drawn ? `all ${many(part.kind)} like this` : pointedName({ kind: part.kind, text: part.name })}`} tabIndex={-1} onKeyDown={keys} data-placed={at ? "" : undefined}
      style={at ? { left: `${at.left}px`, top: `${at.top}px`, width: `${WIDTH}px` } : undefined}>
      <div class="bd-hand-head" onPointerDown={drag}>
        <span class="bd-hand-kind" aria-hidden="true"><Icon name={(KIND_ICON[part.kind] ?? "layers") as "text"} size={16} /></span>
        <span class="bd-hand-name"><b class="ell">{title}</b>
          <span class="muted ell">{drawn ? (part.count > 1 ? `A change here is for all ${part.count}` : "A change here is for every one of them") : part.name ? capital(part.kind) : "Part of your app"}</span></span>
        {part.down && <IconButton icon="pip" size={16} label="Pick the first part inside it" onClick={() => hand.step("down")} />}
        {part.up && <IconButton icon="fit" size={16} label={`Pick what it is in (${part.up})`} onClick={() => hand.step("up")} />}
      </div>
      {tabs.length > 1 && !hand.aim && <div class="bd-hand-tabs"><Segmented<TabName> label="What to change" value={on} onChange={setTab} items={tabs.map((t) => ({ value: t, label: TAB_NAME[t] }))} /></div>}
      {!hand.aim && !drawn && <ArrangeRow hand={hand} part={part} />}
      <div class="bd-hand-body" key={`${key} ${on}`} inert={hand.busy || hand.waiting}>
        {on === "words" && <Words items={words} part={part} />}
        {on === "look" && <Look hand={hand} part={part} {...(onStyle ? { onStyle: () => { hand.close(); onStyle(); } } : {})} />}
        {on === "behavior" && (FIELDS.includes(part.kind) ? <FieldBehavior hand={hand} part={part} {...(onFields ? { onFields: () => { hand.close(); onFields(); } } : {})} /> : <PressBehavior hand={hand} part={part} />)}
      </div>
      {!hand.aim && <Ask hand={hand} part={part} words={words} listed={listed} onListed={() => frame.current?.focus()} />}
      <div class="bd-hand-foot">
        {hand.steps.length > 0 && <>
          <Button size="sm" kind="ghost" icon="undo" title={`Undo the last change (${formatShortcut("Mod+Z")})`} disabled={hand.busy} onClick={() => hand.undo()}>Undo</Button>
          {hand.steps.length > 1 && <Button size="sm" kind="ghost" disabled={hand.busy} onClick={hand.undoAll}>Undo all</Button>}
        </>}
        <span class="grow" />
        <Button size="sm" kind="primary" title={hand.steps.length ? "Keep this as a version (Esc)" : "Close (Esc)"} onClick={leave}>Done</Button>
      </div>
      {(hand.note || hand.busy) && <p class="bd-hand-note" role="status">{hand.busy ? "A change is running. You can edit by hand once it is done." : hand.note}</p>}
      <span class="sr-only" role="status">{hand.steps.length ? `${hand.steps.length} ${hand.steps.length === 1 ? "change" : "changes"} to keep` : ""}</span>
    </aside>
  );
}

// ---- arranging ------------------------------------------------------------------------------------------

/** Where the part stands: moved among those beside it, copied, taken out, or followed by a new one. */
function ArrangeRow({ hand, part }: { hand: HandState; part: Part }) {
  const src = part.at.src as number;
  const why = useMemo(() => whyFixed(hand.page, src), [hand.page, src]);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const off = hand.busy, [up, down] = part.row ? ["left", "right"] : ["up", "down"], alt = (k: string) => formatShortcut(`Alt+${k}`);
  return (
    <div class="bd-hand-arrange">
      <div class="bd-hand-arrange-row" role="toolbar" aria-label="Arrange">
        {why === null && <>
          <IconButton icon={part.row ? "left" : "up"} size={16} label={`Move ${up}`} title={`Move ${up} (${alt("Up")})`} disabled={off || part.prev === null} onClick={() => hand.place({ do: "move", by: "up" })} />
          <IconButton icon={part.row ? "right" : "down"} size={16} label={`Move ${down}`} title={`Move ${down} (${alt("Down")})`} disabled={off || part.next === null} onClick={() => hand.place({ do: "move", by: "down" })} />
          <IconButton icon="copy" size={16} label="Make a copy" disabled={off} onClick={() => hand.place({ do: "copy" })} />
          <IconButton icon="trash" size={16} label="Remove" title="Remove (Delete)" disabled={off} onClick={() => hand.place({ do: "remove" })} />
        </>}
        {why !== null && <p class="bd-hand-tip">{why} You can hide it in Look, or ask below.</p>}
        <span class="grow" />
        <Button size="sm" kind="ghost" icon="plus" haspopup="menu" expanded={menu !== null} disabled={off} title="Add a new part after this one"
          onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu ? null : { x: Math.max(8, r.right - 180), y: r.bottom + 4 }); }}>Add</Button>
      </div>
      {menu && (
        <Popover x={menu.x} y={menu.y} width={180} label="Add after this part" role="menu" onClose={() => setMenu(null)}>
          {NEW_PARTS.map((n) => <MenuItem key={n.kind} icon={n.icon as "text"} onClick={() => { setMenu(null); hand.place({ do: "add", part: n.kind }); }}>{n.label}</MenuItem>)}
        </Popover>
      )}
    </div>
  );
}

const TAB_NAME: Record<TabName, string> = { words: "Words", look: "Look", behavior: "Behavior" };

function tabsOf(part: Part, words: boolean): TabName[] {
  const field = FIELDS.includes(part.kind);
  return [...(words ? ["words" as const] : []), "look", ...(field || (part.at.rel === "" && !NO_PRESS.includes(part.kind)) ? ["behavior" as const] : [])];
}

// ---- words --------------------------------------------------------------------------------------------

interface WordItem { id: string; label: string; value: string; /** Who writes it: the app's own, from what it keeps, is only shown. */ fixed?: boolean; every?: boolean; put?: (v: string) => void }

function useWords(hand: HandState, part: Part): WordItem[] {
  const name = nameOf(part), { ops, page } = hand;
  // Who writes a piece of text is read from the page once for each part, not at every key.
  const wrote = useMemo(() => new Map([...part.texts, ...(part.field?.label ? [part.field.label] : [])].map((t) => {
    const op = ops.find((o) => (o.k === "words" && o.src === t.src && o.n === t.n) || (o.k === "code" && o.after === t.text)) as { before: string; after: string; k: string } | undefined;
    const first = op?.before ?? t.text;
    return [t, { first, who: writerOf(page, t.src, t.n, first) }] as const;
  })), [part, page]);
  const item = (t: PartText, label: string): WordItem => {
    const w = wrote.get(t) as { first: string; who: string }, id = `${t.src ?? "x"} ${t.n} ${w.first}`;
    if (w.who === "app") return { id, label, value: t.text, fixed: true };
    const op = (after: string): HandOp => (w.who === "page" ? { k: "words", src: t.src as number, n: t.n, before: w.first, after } : { k: "code", before: w.first, after });
    const now = ops.find((o) => opKey(o) === opKey(op(""))) as { after: string } | undefined;
    return { id, label, value: now?.after ?? w.first, every: w.who === "code", put: (v) => hand.change(op(v), name) };
  };
  const attr = (attribute: AttrName, label: string, was: string): WordItem[] => {
    const src = part.at.src;
    if (src === null || part.at.rel) return [];
    const now = ops.find((o) => o.k === "attr" && o.src === src && o.attr === attribute) as { value: string | null } | undefined;
    return [{ id: attribute, label, value: now ? now.value ?? "" : was, put: (v) => hand.change({ k: "attr", src, attr: attribute, value: v || null }, name) }];
  };
  const f = part.field;
  if (f) return [...(f.label ? [item(f.label, "Label")] : []), ...(["text", "email", "tel", "url", "search", "number", "password", "textarea"].includes(f.type) ? attr("placeholder", "Hint inside it", f.hint) : [])];
  const texts = part.texts.map((t, i) => item(t, part.texts.length > 1 ? `Words ${i + 1}` : "What it says"));
  return texts.length ? texts : part.label || part.kind === "picture" || part.kind === "button" ? attr(part.kind === "picture" ? "alt" : "aria-label", part.kind === "picture" ? "What the picture shows, said aloud" : "Its name, said aloud", part.label) : [];
}

function Words({ items, part }: { items: readonly WordItem[]; part: Part }) {
  const fixed = items.filter((i) => i.fixed), open = items.filter((i) => !i.fixed);
  return (
    <div class="bd-hand-words">
      {open.map((i) => <WordBox key={i.id} item={i} />)}
      {part.more && <p class="bd-hand-tip">There are more words in it. Press the ones you want to change.</p>}
      {fixed.length > 0 && (
        <div class="bd-hand-fixed">
          <Icon name="db" size={16} />
          <div><p class="bd-hand-said">{fixed.map((i) => `“${i.value.length > 60 ? `${i.value.slice(0, 59)}…` : i.value}”`).join(", ")}</p>
            <p class="muted">Your app writes {fixed.length > 1 ? "these" : "this"} as it runs, from what it has saved or worked out. Change what is saved with Try it, or ask below.</p></div>
        </div>
      )}
    </div>
  );
}

/** Holds what is typed as typed: the page takes it without the space at its end, and never as nothing. */
function WordBox({ item }: { item: WordItem }) {
  const [text, setText] = useState(item.value);
  const sent = useRef(item.value);
  const [long] = useState(item.value.length > 42);
  // What was typed comes back as the item's value a moment later, when more may have been typed: only another value (Undo) is taken up.
  const mine = useRef<string[]>([]);
  useEffect(() => {
    const i = mine.current.indexOf(item.value);
    if (i >= 0) { mine.current = mine.current.slice(i + 1); return; }
    mine.current = [];
    if (item.value !== sent.current) { sent.current = item.value; setText(item.value); }
  }, [item.value]);
  const type = (v: string) => { setText(v); const t = v.replace(/\s+/g, " ").trim(); if ((t || item.label.startsWith("Hint")) && t !== sent.current) { sent.current = t; mine.current.push(t); item.put?.(t); } };
  const props = { class: "inp", value: text, maxLength: MAX_HAND_WORDS, autocomplete: "off", onInput: (e: { currentTarget: HTMLInputElement | HTMLTextAreaElement }) => type(e.currentTarget.value), onBlur: () => setText(sent.current) };
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the field is right inside it, one or the other
    <label class="bd-hand-row"><span class="lbl">{item.label}</span>
      {long ? <textarea {...props} rows={3} /> : <input {...props} />}
      {item.every && <span class="muted">Your app writes these words as it runs, so they change everywhere they show.</span>}
    </label>
  );
}

// ---- look ---------------------------------------------------------------------------------------------

/** The look a part has by hand and the way to give it another, for the controls below and for what is asked for in words. */
function useLook(hand: HandState, part: Part) {
  const kept = useMemo(() => lookAt(hand.page, part.at), [hand.page, part]);
  const op = hand.ops.find((o) => o.k === "look" && opKey(o) === `look ${part.at.src ?? ""}${part.at.rel}`) as { look: HandLook } | undefined;
  const look = op?.look ?? kept;
  const palette = useMemo(() => paletteOf(hand.page).map((p, i) => ({ ...p, drawn: part.palette[i] ?? "transparent" })), [hand.page, part]);
  const button = part.kind === "button";
  const put = (over: { [K in keyof HandLook]?: HandLook[K] | undefined }) => {
    const next = Object.fromEntries(Object.entries({ ...look, ...over }).filter(([, v]) => v !== undefined)) as HandLook;
    const ground = drawnAs(next.background, ""), as = (name: string) => palette.find((p) => p.name === name)?.drawn ?? "";
    const flip = !readsOn(as("--text"), ground) && (contrast(as("--page"), ground) ?? 0) > (contrast(as("--text"), ground) ?? 0);
    // Each control has changes of its own to undo, also when two are used right after each other.
    hand.change({ k: "look", at: part.at, name: ruleName(part), look: next, shape: { ...(button ? { button } : {}), ...(part.flex ? { flex: true } : {}), ...(part.inline ? { inline: true } : {}), ...(flip ? { flip } : {}) } }, nameOf(part), Object.keys(over).join(" "));
  };
  const drawnAs = (v: string | undefined, or: string) => (!v ? or : isHex(v) ? hexRgb(v) : palette.find((p) => v === `var(${p.name})`)?.drawn ?? or);
  const texty = part.texts.length > 0 || FIELDS.includes(part.kind);
  return { look, palette, put, drawnAs, texty };
}

function Look({ hand, part, onStyle }: { hand: HandState; part: Part; onStyle?: () => void }) {
  const { look, palette, put, drawnAs, texty } = useLook(hand, part);
  const hard = Boolean(look.color && look.background) && !readsOn(drawnAs(look.color, part.now.color), drawnAs(look.background, part.now.background));
  const more = look.pad !== undefined || look.around !== undefined || look.align !== undefined || look.width !== undefined;
  const size = look.size ?? part.now.size;
  if (look.hidden) return (
    <div class="bd-hand-hidden">
      <span class="bd-hand-hidden-mark"><Icon name="eyeoff" size={20} /></span>
      <b>Hidden</b><p class="muted">It is faint here so you can find it. In the app it does not show.</p>
      <Button size="sm" icon="eye" onClick={() => put({ hidden: undefined })}>Show it again</Button>
    </div>
  );
  return (
    <>
      {texty && <Colours label="Text color" value={look.color} now={part.now.color} palette={palette} onPick={(color) => put({ color })} />}
      <Colours label="Background" value={look.background} now={part.now.background} palette={palette} none onPick={(background) => put({ background })} />
      {hard && <p class="bd-hand-tip" data-warn role="status"><Icon name="warn" size={14} />These two are close, so the words are hard to read.</p>}
      {texty && <Stepper label="Text size" value={size} set={look.size !== undefined} min={10} max={72} step={size >= 28 ? 4 : size >= 18 ? 2 : 1} onChange={(v) => put({ size: v })} />}
      {texty && <Choice label="Weight" value={look.weight === undefined ? "" : String(look.weight)} now={part.now.weight >= 600 ? "700" : part.now.weight >= 500 ? "500" : "400"} items={[["400", "Regular"], ["500", "Medium"], ["700", "Bold"]]} onPick={(v) => put({ weight: v ? Number(v) : undefined })} />}
      <Choice label="Corners" value={look.corners === undefined ? "" : String(look.corners)} now={near(part.now.corners)} items={[["0", "Square"], ["8", "Soft"], ["16", "Round"], ["999", "Full"]]} onPick={(v) => put({ corners: v ? Number(v) : undefined })} />
      <details class="bd-hand-more" open={more}>
        <summary>Room, alignment and width</summary>
        <div>
          <Stepper label="Room inside" value={look.pad ?? Math.min(64, part.now.pad)} set={look.pad !== undefined} min={0} max={64} step={4} onChange={(v) => put({ pad: v })} />
          <Stepper label="Room above and below" value={look.around ?? Math.min(96, part.now.around)} set={look.around !== undefined} min={0} max={96} step={4} onChange={(v) => put({ around: v })} />
          <Choice label="Alignment" value={look.align ?? ""} now={part.now.align} items={[["start", "Start"], ["center", "Center"], ["end", "End"]]} onPick={(v) => put({ align: (v || undefined) as HandLook["align"] })} />
          <Choice label="Width" value={look.width ?? ""} now="" items={[["fit", "Fit"], ["half", "Half"], ["full", "Full"]]} onPick={(v) => put({ width: (v || undefined) as HandLook["width"] })} />
        </div>
      </details>
      <div class="bd-hand-ends">
        <Button size="sm" kind="ghost" icon="eyeoff" onClick={() => put({ hidden: true })}>{part.at.rel ? "Hide them all" : "Hide it"}</Button>
        <span class="grow" />
        {Object.keys(look).length > 0 ? <Button size="sm" kind="ghost" title="Give it back the look it had before any change by hand" onClick={() => put(Object.fromEntries(Object.keys(look).map((k) => [k, undefined])))}>Reset the look</Button>
          : onStyle && <Button size="sm" kind="ghost" title="The accent color and typeface of the whole app" onClick={onStyle}>Whole app</Button>}
      </div>
    </>
  );
}
const near = (n: number) => (n < 4 ? "0" : n < 12 ? "8" : n < 40 ? "16" : "999");

function Colours({ label, value, now, palette, none = false, onPick }: { label: string; value: string | undefined; now: string; palette: readonly (PaletteName & { drawn: string })[]; none?: boolean; onPick: (v: string | undefined) => void }) {
  const own = value !== undefined && (isHex(value) || isSoft(value)), named = palette.find((p) => value === `var(${p.name})`);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a row of colors, each of which can be taken back, not a form's set of fields
    <div class="bd-hand-row bd-hand-colours" role="group" aria-label={label}>
      <span class="bd-hand-line"><span class="lbl">{label}</span><span class="bd-hand-is muted">{value === undefined ? "As it was" : value === "transparent" ? "None" : named?.label ?? "Your own"}
        {value !== undefined && <IconButton icon="x" size={12} label={`${label}: as it was`} onClick={() => onPick(undefined)} />}</span></span>
      <div class="bd-hand-swatches">
        {none && <button type="button" class="bd-hand-swatch" data-none="" aria-label="None" title="None" aria-pressed={value === "transparent"} onClick={() => onPick("transparent")} />}
        {palette.map((p) => (
          <button key={p.name} type="button" class="bd-hand-swatch" aria-label={p.label} title={p.label} aria-pressed={value === `var(${p.name})`} style={{ "--swatch": p.drawn }} onClick={() => onPick(`var(${p.name})`)} />
        ))}
        <label class="bd-hand-swatch bd-hand-own" title="Any color" data-on={own ? "" : undefined} style={{ "--swatch": own ? value : "var(--fill2)" }}>
          {!own && <Icon name="plus" size={14} />}
          <input type="color" aria-label={`${label}: any color`} value={own ? value.slice(0, 7) : toHex(now)} onInput={(e) => { const v = e.currentTarget.value.toLowerCase(); if (isHex(v)) onPick(v); }} />
        </label>
      </div>
    </div>
  );
}
const toHex = (c: string) => { const v = rgbOf(c); return v ? `#${v.map((n) => Math.round(n).toString(16).padStart(2, "0")).join("")}` : "#808080"; }; // style-ok: where the color picker starts when the page's color is not a plain one

function Stepper({ label, value, set, min, max, step, onChange }: { label: string; value: number; set: boolean; min: number; max: number; step: number; onChange: (v: number | undefined) => void }) {
  const to = (v: number) => onChange(Math.min(max, Math.max(min, v)));
  return (
    // biome-ignore lint/a11y/useSemanticElements: one number with two buttons, not a form's set of fields
    <div class="bd-hand-line" role="group" aria-label={label}>
      <span class="lbl">{label}</span>
      {set && <IconButton icon="x" size={12} label={`${label}: as it was`} onClick={() => onChange(undefined)} />}
      <span class="bd-hand-stepper">
        <button type="button" aria-label="Less" disabled={value <= min} onClick={() => to(value - step)}>−</button>
        <output class="num" aria-live="polite">{value}</output>
        <button type="button" aria-label="More" disabled={value >= max} onClick={() => to(value + step)}>+</button>
      </span>
    </div>
  );
}

/** One of a few, or as it was: pressing the one that was picked takes it back. What the part has now is marked without being picked. */
function Choice({ label, value, now, items, onPick }: { label: string; value: string; now: string; items: readonly (readonly [string, string])[]; onPick: (v: string) => void }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a row of buttons, each of which can be taken back, not a form's set of fields
    <div class="bd-hand-line" role="group" aria-label={label}>
      <span class="lbl">{label}</span>
      <span class="bd-hand-choice">
        {items.map(([v, name]) => <button key={v} type="button" aria-pressed={value === v} data-now={!value && now === v ? "" : undefined} title={value === v ? "Press again for how it was" : undefined} onClick={() => onPick(value === v ? "" : v)}>{name}</button>)}
      </span>
    </div>
  );
}

// ---- behavior -------------------------------------------------------------------------------------------

const DOES: readonly { does: Press["does"] | ""; icon: string; name: string }[] = [
  { does: "", icon: "check", name: "What the app does now" }, { does: "screen", icon: "layers", name: "Open a screen" }, { does: "link", icon: "globe", name: "Open a website" }, { does: "toggle", icon: "eye", name: "Show or hide a part" },
];

function PressBehavior({ hand, part }: { hand: HandState; part: Part }) {
  const src = part.at.src as number;
  const kept = useMemo(() => readPress(hand.page, src), [hand.page, src]);
  const press = (hand.ops.find((o) => o.k === "press" && o.src === src) as { press: Press } | undefined)?.press ?? kept;
  // Picked and not said where to yet: nothing is changed until it is. No part was pressed after all: back to what it does.
  const aimed = useRef(false);
  useEffect(() => { if (aimed.current && !hand.aim) setWant(press.does ?? ""); aimed.current = hand.aim; }, [hand.aim]);
  const [want, setWant] = useState<Press["does"] | "">(press.does ?? "");
  const [site, setSite] = useState(press.does === "link" ? press.to ?? "" : "");
  useEffect(() => { setWant(press.does ?? ""); }, [press.does]);
  const asks = press.ask !== undefined, pressed = part.kind === "button" || part.kind === "link";
  const put = (p: Press, control = "does") => hand.change({ k: "press", src, name: ruleName(part), press: p }, nameOf(part), control);
  const base = asks ? { ask: press.ask as string } : {};
  const pick = (does: Press["does"] | "") => {
    setWant(does);
    if (does === "toggle") { if (press.does !== "toggle") hand.setAim(true); return; }
    hand.setAim(false);
    if (!does) { if (press.does) put(base); }
    else if (does === "screen" && press.does !== "screen" && hand.screens[0]) put({ ...base, does, to: hand.screens.find((s) => s !== hand.screen && s !== part.name) ?? hand.screens[0] });
    else if (does === "link" && webAddress(site)) put({ ...base, does, to: webAddress(site) as string });
  };
  const address = webAddress(site);
  if (hand.aim) return (
    <div class="bd-hand-aim" role="status"><Icon name="cursor" size={18} /><div><b>Press the part in your app</b><p class="muted">A press on this one will show it or hide it.</p></div>
      <Button size="sm" onClick={() => hand.setAim(false)}>Cancel</Button></div>
  );
  return (
    <>
      <fieldset class="bd-hand-row"><legend class="lbl">A press on it</legend>
        <div class="bd-hand-does">
          {DOES.filter((d) => d.does !== "screen" || hand.screens.length > 1).map((d) => (
            <label key={d.does}><input type="radio" name="bd-hand-does" checked={want === d.does} onChange={() => pick(d.does)} /><Icon name={(d.does === "" && !pressed ? "minus" : d.icon) as "check"} size={16} /><span>{d.does === "" && !pressed ? "Nothing" : d.name}</span></label>
          ))}
        </div>
      </fieldset>
      {want === "screen" && <Select label="Which screen" value={press.to ?? ""} options={hand.screens.map((s) => ({ value: s, label: s }))} onChange={(to) => put({ ...base, does: "screen", to })} />}
      {want === "link" && (
        <label class="bd-hand-row"><span class="lbl">Address</span>
          <input class="inp" type="url" inputMode="url" placeholder="example.com" value={site} aria-invalid={site && !address ? true : undefined} maxLength={2000}
            onInput={(e) => { const v = e.currentTarget.value; setSite(v); const to = webAddress(v); if (to) put({ ...base, does: "link", to }); }} />
          <span class="muted">{site && !address ? "That is not a whole web address yet." : "Mini shows the address and asks before it opens."}</span>
        </label>
      )}
      {want === "toggle" && press.target && <div class="bd-hand-target"><span class="muted">Shows or hides</span><b class="ell">{capital(press.target.name)}</b><Button size="sm" onClick={() => hand.setAim(true)}>Change</Button></div>}
      {want === "toggle" && press.target && <Checkbox size="sm" label="It starts hidden" checked={press.closed === true} onChange={(on) => { const { closed: _c, ...rest } = press; put(on ? { ...rest, closed: true } : rest, "closed"); }} />}
      {(pressed || press.does) && (
        <div class="bd-hand-asks">
          <Checkbox size="sm" label="Ask first" sub="A small question with Go on and Cancel" checked={asks} onChange={(on) => { const { ask: _a, ...rest } = press; put(on ? { ...rest, ask: "Are you sure?" } : rest, "ask"); }} />
          {asks && <WordBox item={{ id: "ask", label: "The question", value: press.ask as string, put: (v) => put({ ...press, ask: v }, "question") }} />}
        </div>
      )}
      <p class="bd-hand-tip">Press Done, then use Try it to see it work.</p>
    </>
  );
}

const TAKES = [["text", "Any words"], ["email", "An email address"], ["tel", "A phone number"], ["url", "A web address"], ["number", "Numbers"]] as const;

function FieldBehavior({ hand, part, onFields }: { hand: HandState; part: Part; onFields?: () => void }) {
  const f = part.field, src = part.at.src;
  const starts = useMemo(() => src !== null && startsWith(hand.page, src), [hand.page, src]);
  if (!f || src === null || part.at.rel) return (
    <div class="bd-hand-fixed"><Icon name="list" size={16} /><div><p class="bd-hand-said">This field comes from what your app keeps.</p>
      <p class="muted">What it takes and whether it must be filled in is set there, for every screen at once.</p>
      {onFields && <Button size="sm" onClick={onFields}>Open Fields</Button>}</div></div>
  );
  const attr = (name: AttrName) => hand.ops.find((o) => o.k === "attr" && o.src === src && o.attr === name) as { value: string | null } | undefined;
  const put = (name: AttrName, value: string | null, at: number = src) => hand.change({ k: "attr", src: at, attr: name, value }, nameOf(part));
  const words = ["text", "email", "tel", "url", "search"].includes(f.type), is = (name: AttrName, was: boolean) => { const o = attr(name); return o ? o.value !== null : was; };
  const type = attr("type")?.value ?? f.type, numbers = attr("inputmode") ? attr("inputmode")?.value !== null : f.numeric === "decimal" || f.numeric === "numeric";
  const picks = f.options.filter((o) => o.src !== null), pickedNow = picks.find((o) => hand.ops.some((x) => x.k === "attr" && x.attr === "selected" && x.src === o.src && x.value !== null)) ?? picks.find((o) => o.at) ?? picks[0];
  const nothing = !f.checks && !words && f.type !== "checkbox" && !(f.type === "select" && picks.length);
  return (
    <>
      {f.checks && <Checkbox size="sm" label="Must be filled in" sub={f.type === "checkbox" ? "The form waits until it is ticked" : "The form waits until there is something in it"} checked={is("required", f.required)} onChange={(on) => put("required", on ? "" : null)} />}
      {words && <Select label="What it takes" value={type === "search" ? "text" : type !== "text" ? type : numbers ? "number" : "text"} options={TAKES.map(([value, label]) => ({ value, label }))}
        onChange={(v) => {
          // Numbers bring up the number keys and leave the kind of field as it is, so the app's own sums go on working.
          if (v === "number") { put("type", "text"); put("inputmode", "decimal"); } else { put("inputmode", null); put("type", v); }
        }} />}
      {starts && words && (() => { const v = attr("value"); return (
        <label class="bd-hand-row"><span class="lbl">Starts with</span><input class="inp" value={v ? v.value ?? "" : f.value} placeholder="Empty" maxLength={MAX_HAND_WORDS} onInput={(e) => put("value", e.currentTarget.value || null)} /></label>
      ); })()}
      {starts && f.type === "checkbox" && <Checkbox size="sm" label="Ticked to start with" checked={is("checked", f.checked)} onChange={(on) => put("checked", on ? "" : null)} />}
      {starts && f.type === "select" && picks.length > 1 && <Select label="Starts on" value={String(pickedNow?.src ?? "")} options={picks.map((o) => ({ value: String(o.src), label: o.text }))}
        onChange={(v) => { for (const o of picks) if (o.at || o.src === pickedNow?.src || String(o.src) === v) put("selected", String(o.src) === v ? "" : null, o.src as number); }} />}
      {nothing && <p class="bd-hand-tip">How this field works is part of the app’s own code. Ask for a change below.</p>}
    </>
  );
}

// ---- asking, and what was changed ---------------------------------------------------------------------------

/**
 * What should change about this part, in words. A plain ask ("make it red") is done here at once, as its own controls would do it
 * (core/sayHand.ts); anything else goes to the model, by itself or in a list with other parts. What Enter will do is said first.
 */
function Ask({ hand, part, words: items, listed, onListed }: { hand: HandState; part: Part; words: readonly WordItem[]; listed: readonly Pointed[]; onListed: () => void }) {
  const kept = listed.find((p) => p.path === part.path)?.said ?? "", list = listed.filter((p) => p.said);
  const [words, setWords] = useState(kept);
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  const { look, palette, put, texty } = useLook(hand, part);
  const src = part.at.src, drawn = part.at.rel !== "";
  const canPlace = useMemo(() => !drawn && src !== null && whyFixed(hand.page, src) === null, [hand.page, src, drawn]);
  // Another part is in hand: what is typed goes with it, unless it is what waits in the list for the one before.
  const was = useRef(kept);
  useEffect(() => { setWords((w) => (!w.trim() || w === was.current ? kept : w)); was.current = kept; setDone(false); }, [part.path]);
  const own = items.filter((i) => i.put && !i.label.startsWith("Hint")), one = own.length === 1 && !part.more && items.length === 1 ? own[0] : undefined;
  const text = words.trim(), stop = hand.busy || hand.waiting;
  const can = !text || stop ? null : sayHand(text, {
    kind: part.kind, drawn, texty, inline: part.inline, row: part.row, look, now: part.now, palette, canPlace,
    before: part.prev !== null, after: part.next !== null, ...(one ? { words: one.value } : {}),
  });
  const full = !kept && listFull(listed);
  const now = () => {
    if (!can) return;
    if (can.look) put(can.look);
    if (can.words !== undefined) one?.put?.(can.words);
    setWords(""); setDone(true);
    if (can.place) hand.place(can.place);
  };
  const add = () => { if (!text || full || !hand.list) return; onListed(); hand.list(text); };
  const send = () => { if (text) hand.ask(text); };
  const go = () => { if (can) now(); else if (list.length > 0 && hand.list) add(); else send(); };
  const others = list.filter((p) => p.path !== part.path).length, changes = `${others + 1} changes`;
  const all = formatShortcut("Mod+Enter");
  const does = can ? `Enter ${can.says}, right away.`
    : !hand.list ? "" : full ? `Your list is full. ${all} sends all ${others + 1}.`
    : list.length > 0 ? `Enter ${kept ? "keeps this in" : "adds this to"} your list. ${others ? `${all} sends all ${changes}.` : `${all} sends it.`}`
    : hand.busy ? "Enter asks for this next, once the change that is running is done." : "Enter asks Builder's AI for this now.";
  return (
    <div class="bd-hand-ask" data-open={open || words ? "" : undefined} onFocusIn={() => setOpen(true)}>
      <div class="bd-hand-askbox">
        <Icon name={can ? "check" : "chat"} size={14} />
        <input value={words} aria-label="Say what to change about this part" placeholder="Or say it: make it red, move it up" autocomplete="off" onInput={(e) => { setWords(e.currentTarget.value); setDone(false); }}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.isComposing) return;
            e.preventDefault();
            if (e.metaKey || e.ctrlKey) send(); else if (e.shiftKey && hand.list) add(); else go();
          }} />
        {text && <IconButton icon={can ? "check" : list.length > 0 && hand.list ? "plus" : "send"} size={14} label={can ? "Do it now" : list.length > 0 && hand.list ? "Add to your list" : hand.busy ? "Ask next, after this change" : "Ask"} disabled={!can && list.length > 0 && full} onClick={go} />}
      </div>
      <p class="bd-hand-does" role="status">{text ? does : done ? "Done. Undo takes it back." : ""}</p>
      {text && hand.list && (
        <div class="bd-hand-quick">
          {can && <button type="button" onClick={send}>Ask Builder's AI instead</button>}
          {(can || list.length === 0) && !full && <button type="button" title="Shift+Enter" onClick={add}>Add to a list, send later</button>}
        </div>
      )}
      {(open || words) && !text && (
        <div class="bd-hand-quick">{tweaksFor(part.kind).filter((t) => t.label !== "Remove" && t.label !== "Bigger").slice(0, 3).map((t) => <button key={t.label} type="button" onClick={() => hand.ask(t.ask)}>{t.label}</button>)}</div>
      )}
    </div>
  );
}

/** Every look and press that was given by hand, each with a way back: also the way to bring back a part that is hidden. */
export function HandMade({ html, busy, onBack }: { html: string; busy: boolean; onBack: (html: string, name: string) => void }) {
  const made = useMemo(() => handMade(html), [html]);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => { if (!made.length) setAt(null); }, [made.length]);
  if (!made.length) return null;
  const hidden = made.filter((m) => m.hidden).length;
  return (
    <div class="bd-hand-count">
      <Button size="sm" kind="ghost" icon={hidden ? "eyeoff" : "edit"} haspopup="dialog" expanded={at !== null} title={`What you changed by hand, and the way back${hidden ? `. Hidden: ${hidden}.` : ""}`}
        onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt(at ? null : { x: Math.max(8, Math.min(r.left, window.innerWidth - 328)), y: r.top - 6 }); }}>
        {`${made.length} changed by hand`}
      </Button>
      {at && (
        <Popover x={at.x} y={at.y} up width={320} label="Changed by hand" role="dialog" onClose={() => setAt(null)}>
          <div class="bd-hand-made"><b>Changed by hand</b>
            <ul>{made.map((m) => (
              <li key={m.key}><span class="bd-hand-name"><span class="ell">{m.name}</span><span class="muted ell">{m.what}</span></span>
                <Button size="sm" disabled={busy} onClick={() => onBack(putBack(html, m.key), m.name)}>{m.hidden ? "Show again" : "Put back"}</Button></li>
            ))}</ul>
          </div>
        </Popover>
      )}
    </div>
  );
}
