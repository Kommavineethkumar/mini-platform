// Semantic zoom (docs/design/semantic-zoom.md): pinch a region and every long item in it shortens, pinch again and each is
// one line, spread to bring the words back. The host does the shortening (`condense/text`, through `mini.condense`); this file is
// the part every app shares: the region that hears the pinch, the item that swaps its text, and a control for people who do not
// pinch. Levels, the step rule and kept-word marking live in @mini/types condense.ts.
//
// The shortened text is display only: the item never changes what it was given, and copying, editing or sending still use the
// source. An item that is `locked` (a private tab, say) asks before its text goes to a model.
import type { ComponentChildren, JSX } from "preact";
import { createContext } from "preact";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  keepPassages, keptWords, stepZoom, worthCondensing, zoomCaption, clipForCondense,
  type CondenseKind, type CondenseLevel, type CondenseRequest, type CondenseResult, type ZoomLevel, type ZoomToken,
} from "@mini/types";
import { Segmented } from "./components";
import "./zoom.css";

/** What the region needs from `mini.condense`: shorten, and optionally answer at once from what is kept. */
export interface Condenser {
  text(req: CondenseRequest): Promise<CondenseResult>;
  peek?(text: string, level: CondenseLevel, kind?: CondenseKind, keep?: readonly string[]): CondenseResult | undefined;
}

interface ZoomCtx { level: ZoomLevel; condenser: Condenser | null }
const ZoomContext = createContext<ZoomCtx>({ level: "full", condenser: null });

/** The level of the nearest region (`full` outside one). */
export function useZoomLevel(): ZoomLevel {
  return useContext(ZoomContext).level;
}

/** How much pinch (summed `wheel` deltaY with Ctrl, as browsers report a trackpad pinch) makes one step. */
export const PINCH_STEP = 60;
/** A pinch ends after this long without movement; one pinch makes at most one step. */
export const PINCH_IDLE_MS = 320;

/**
 * Hears pinches on `el`: a trackpad pinch (Ctrl + wheel in Chromium and WebView2, `gesture*` events in WebKit) and Alt + minus /
 * Alt + equals from the keyboard (not while typing). Calls `step("out")` to shrink and `step("in")` to grow, once per gesture.
 * Returns a function that stops listening.
 */
export function listenForPinch(el: HTMLElement, step: (dir: "in" | "out") => void, ownerOf?: () => string | symbol | undefined): () => void {
  let sum = 0, stepped = false, timer: ReturnType<typeof setTimeout> | undefined;
  let gesture = false;
  let owner = ownerOf?.();
  const refreshOwner = ownerOf ? () => {
    const next = ownerOf();
    if (next === owner) return;
    owner = next;
    clearTimeout(timer);
    sum = 0;
    stepped = false;
    gesture = false;
  } : undefined;
  const settle = () => { clearTimeout(timer); timer = setTimeout(() => { sum = 0; stepped = false; }, PINCH_IDLE_MS); };
  const wheel = (e: WheelEvent) => {
    if (!e.ctrlKey) return;
    refreshOwner?.();
    e.preventDefault(); // otherwise the pinch zooms the whole page
    settle();
    if (stepped) return;
    sum += e.deltaY;
    if (Math.abs(sum) >= PINCH_STEP) { stepped = true; step(sum > 0 ? "out" : "in"); }
  };
  const gStart = (e: Event) => { refreshOwner?.(); e.preventDefault(); gesture = true; stepped = false; };
  const gChange = (e: Event) => {
    refreshOwner?.();
    e.preventDefault();
    const scale = (e as Event & { scale?: number }).scale ?? 1;
    if (!gesture || stepped) return;
    if (scale <= 0.8) { stepped = true; step("out"); } else if (scale >= 1.25) { stepped = true; step("in"); }
  };
  const gEnd = () => { refreshOwner?.(); gesture = false; stepped = false; };
  const key = (e: KeyboardEvent) => {
    if (!e.altKey || e.ctrlKey || e.metaKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (e.code === "Minus" || e.key === "-") { e.preventDefault(); step("out"); }
    else if (e.code === "Equal" || e.key === "=" || e.key === "+") { e.preventDefault(); step("in"); }
  };
  el.addEventListener("wheel", wheel, { passive: false });
  el.addEventListener("gesturestart", gStart);
  el.addEventListener("gesturechange", gChange);
  el.addEventListener("gestureend", gEnd);
  el.addEventListener("keydown", key);
  return () => {
    clearTimeout(timer);
    el.removeEventListener("wheel", wheel);
    el.removeEventListener("gesturestart", gStart);
    el.removeEventListener("gesturechange", gChange);
    el.removeEventListener("gestureend", gEnd);
    el.removeEventListener("keydown", key);
  };
}

const LEVEL_WORDS: Record<ZoomLevel, string> = { full: "Full text", short: "Shortened", line: "One line each" };

/**
 * A region whose long items shorten together. Controlled: the app keeps `level` (so it can remember it) and gets `onLevel`.
 * With no `condenser` (the switch is off, or the app lacks `condense`) it draws its children as they are and hears nothing.
 */
export function ZoomRegion({ level, onLevel, condenser, label, target, gestureOwner, announceLevel = true, children, class: cls, ...rest }: {
  level: ZoomLevel;
  onLevel(level: ZoomLevel): void;
  condenser: Condenser | null;
  /** What the region holds, for the level announcement: "Answers" reads "Answers: shortened". */
  label?: string;
  /** A wider element to hear the pinch on (the scroller around the region), so a pinch in its margins counts too. */
  target?: () => HTMLElement | null;
  /** An optional identity for pending gestures on a scroller reused by different content. */
  gestureOwner?: string;
  /** Disable the level announcement when one item reports its actual result. */
  announceLevel?: boolean;
  children: ComponentChildren;
  class?: string;
  [attr: string]: unknown;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Revisiting an owner starts a new gesture, even if no input arrived in the intervening visit.
  const gestureVisit = useMemo(() => gestureOwner === undefined ? undefined : Symbol(), [gestureOwner]);
  const live = useRef({ level, onLevel, gestureVisit });
  live.current = { level, onLevel, gestureVisit };
  const tracksOwner = gestureOwner !== undefined;
  useEffect(() => {
    const el = target?.() ?? ref.current;
    if (!el || !condenser) return;
    return listenForPinch(el, (dir) => {
      const next = stepZoom(live.current.level, dir);
      if (next !== live.current.level) live.current.onLevel(next);
    }, tracksOwner ? () => live.current.gestureVisit : undefined);
  }, [!!condenser, tracksOwner]);
  const value = useMemo<ZoomCtx>(() => ({ level: condenser ? level : "full", condenser }), [level, condenser]);
  return (
    <ZoomContext.Provider value={value}>
      <div ref={ref} tabIndex={condenser ? -1 : undefined} {...rest} class={`zoom-region${cls ? ` ${cls}` : ""}`} data-zoom={value.level}>
        {children}
        {condenser && announceLevel && <span class="zoom-sr" role="status" aria-live="polite">{level === "full" ? "" : `${label ? `${label}: ` : ""}${LEVEL_WORDS[level].toLowerCase()}`}</span>}
      </div>
    </ZoomContext.Provider>
  );
}

/** The levels as three buttons, for people who do not pinch (and to show the pinch exists). */
export function ZoomControl({ level, onLevel, label = "Length" }: { level: ZoomLevel; onLevel(level: ZoomLevel): void; label?: string }) {
  return (
    <span class="zoom-control" title="Pinch, or press Alt and minus or equals, to change this">
      <Segmented label={label} value={level} onChange={onLevel}
        items={[{ value: "full", label: "Full" }, { value: "short", label: "Short" }, { value: "line", label: "One line" }]} />
    </span>
  );
}

/** The tokens of `short`, each marked `keep` when it sits inside one of the passages kept word for word. */
export function marked(tokens: ZoomToken[], short: string, keep: readonly string[]): (ZoomToken & { keep: boolean })[] {
  const ranges: [number, number][] = [];
  for (const k of keep) {
    for (let at = short.indexOf(k); at >= 0; at = short.indexOf(k, at + k.length)) ranges.push([at, at + k.length]);
  }
  let pos = 0;
  return tokens.map((t) => {
    const start = pos, end = (pos += t.text.length);
    return { ...t, keep: ranges.some(([a, b]) => start >= a && end <= b) };
  });
}

type ItemState =
  | { key: string; status: "loading" }
  | { key: string; status: "ready"; result: CondenseResult }
  | { key: string; status: "error"; message: string };

const messageOf = (e: unknown) => (e && typeof e === "object" && "message" in e && typeof (e as Error).message === "string" ? (e as Error).message : "It could not be shortened.");

/**
 * One item that shortens with its region. `text` is the plain text the host shortens (what the reader sees, without markup);
 * `children` is the item drawn in full. At `short` and `line` the item shows the shortened words, the ones kept from the source
 * in place and the new ones fading in, with how long the source is and a way back to all of it.
 */
export function Condensed({ text, kind = "text", keep, children, locked, lockedNote = "This is private. Shorten it with your model anyway?", outcomeLabel, class: cls }: {
  text: string;
  kind?: CondenseKind;
  /** Passages that survive `short` word for word (the reader's highlights, a code block); they show marked. */
  keep?: readonly string[];
  children: ComponentChildren;
  /** Ask before this text goes to a model (a private tab). */
  locked?: boolean;
  lockedNote?: string;
  /** Optional actual-result announcement for a region that contains one item. */
  outcomeLabel?: string;
  class?: string;
}) {
  const { level: regionLevel, condenser } = useContext(ZoomContext);
  // "Show all" belongs to this visit to the region level, not a later return to the same level.
  const visit = useMemo(() => ({}), [regionLevel]);
  const [own, setOwn] = useState<typeof visit | null>(null);
  const showAll = own === visit;
  const level = showAll ? "full" : regionLevel;
  const clip = useMemo(() => clipForCondense(text), [text]);
  const want: CondenseLevel | null = condenser && worthCondensing(clip.text, level) ? (level as CondenseLevel) : null;
  const keepList = useMemo(() => (want === "short" && keep?.length ? keepPassages(clip.text, keep) : []), [want, clip.text, (keep ?? []).join("\u0000")]);
  const key = want ? `${want}|${kind}|${keepList.join("\u0000")}|${clip.text}` : "";
  const [state, setState] = useState<ItemState | null>(null);
  const [retry, setRetry] = useState(0);
  // Consent follows the exact displayed revision and the condenser that would receive it.
  const review = useMemo(() => ({}), [key, locked, condenser]);
  const [allowed, setAllowed] = useState<typeof review>();
  const blocked = !!locked && allowed !== review;

  useEffect(() => {
    if (!want || !condenser || blocked) return;
    const kept = condenser.peek?.(clip.text, want, kind, keepList);
    if (kept) { setState({ key, status: "ready", result: kept }); return; }
    let live = true;
    setState({ key, status: "loading" });
    condenser.text({ text: clip.text, level: want, kind, ...(keepList.length ? { keep: keepList } : {}) }).then(
      (result) => { if (live) setState({ key, status: "ready", result }); },
      (e) => { if (live) setState({ key, status: "error", message: messageOf(e) }); },
    );
    return () => { live = false; };
  }, [key, blocked, retry]);

  const backControl = useRef<HTMLButtonElement>(null);
  const keyboardToggle = useRef<{ button: HTMLButtonElement; region: HTMLElement; again: boolean; visit: typeof visit; from: typeof state }>();
  useLayoutEffect(() => {
    const request = keyboardToggle.current;
    if (!request) return;
    const stop = () => { keyboardToggle.current = undefined; };
    if (!request.region.isConnected || request.visit !== visit) { stop(); return; }
    const doc = request.button.ownerDocument;
    const active = doc.activeElement;
    if (active && active !== doc.body && active !== request.button) { stop(); return; }
    if (!request.button.isConnected) {
      const replacement = backControl.current;
      if (!replacement?.isConnected) {
        // Pending has no item action. Keep focus in this region, and never move it on settlement.
        request.region.focus({ preventScroll: true });
        stop();
        return;
      }
      replacement.focus({ preventScroll: true });
      request.button = replacement;
    }
    // The first render can briefly show the previous ready result before the effect publishes loading.
    if (!request.again || state !== request.from) stop();
  }, [showAll, state, visit]);

  const back = regionLevel !== "full" && (
    <button key="zoom-back" ref={backControl} type="button" class="zoom-link" onClick={(e) => {
      const button = e.currentTarget;
      const region = button.closest<HTMLElement>(".zoom-region");
      if (region && button.ownerDocument.activeElement === button) keyboardToggle.current = { button, region, again: showAll, visit, from: state };
      setOwn(showAll ? null : visit);
    }}>
      {level === "full" ? "Shorten again" : "Show all"}
    </button>
  );
  const original = <>{children}</>;
  const announce = (body: JSX.Element, message = "") => outcomeLabel && condenser
    ? <>{body}<span key="zoom-outcome-status" class="zoom-sr" role="status" aria-live="polite">{message ? `${outcomeLabel}: ${message}` : ""}</span></>
    : body;
  if (!want) return announce(showAll && regionLevel !== "full"
    ? <div class={`zoom-item${cls ? ` ${cls}` : ""}`}>{children}<div class="zoom-meta">{back}</div></div>
    : original);

  const wrap = (body: ComponentChildren, meta: ComponentChildren, extra = "") => (
    <div class={`zoom-item${extra}${cls ? ` ${cls}` : ""}`} data-level={want}>
      {body}
      <div class="zoom-meta">{meta}</div>
    </div>
  );
  if (blocked) return announce(wrap(children, <><span>{lockedNote}</span><button type="button" class="zoom-link" onClick={() => setAllowed(review)}>Shorten</button></>));
  const cur = state && state.key === key ? state : null;
  if (!cur || cur.status === "loading") return announce(wrap(children, <span class="zoom-busy">Shortening…</span>, " zoom-pending"));
  if (cur.status === "error") return announce(wrap(children, <><span>Couldn't shorten this: {cur.message}</span><button type="button" class="zoom-link" onClick={() => setRetry((n) => n + 1)}>Try again</button></>));
  const r = cur.result;
  if (r.unchanged) return announce(original, "full text unchanged");
  return announce(wrap(
    <p class="zoom-text">
      <span class="zoom-sr">{r.text}</span>
      {marked(keptWords(clip.text, r.text), r.text, keepList).map((t, i) => (
        <span key={i} aria-hidden="true" class={[t.kept ? "" : "zoom-new", t.keep ? "zoom-keep" : ""].filter(Boolean).join(" ") || undefined}
          style={t.kept ? undefined : { animationDelay: `${Math.min(i, 40) * 8}ms` }}>{t.text}</span>
      ))}
    </p>,
    <><span>{zoomCaption(want, r.sourceWords)}{clip.clipped ? " (the first part)" : ""}</span>{back}</>,
    " zoom-shrunk",
  ), LEVEL_WORDS[want].toLowerCase());
}
