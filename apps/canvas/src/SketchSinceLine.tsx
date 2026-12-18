// The board's sketch since you looked (Trail, Labs; sketchSince.ts has the rule). One quiet line in the board's notice place,
// "Builder changed 3 parts of “Screen” since you looked", with one action, Show me, and a Dismiss. It shows only with the lab on,
// only when Builder changed something, and only behind every other notice (as New cards from the session does).
//
// When it looks: when the shared board opens here (once it has loaded), and when Canvas is shown again after being hidden (the
// shell parked it, or the window was in the background). Not on every focus, so the line stays while someone is reading it.
// What counts as seen: a sketch frame on screen for SEEN_AFTER_MS with Canvas shown; Show me; Dismiss. The first look at a frame
// keeps what the board shows as seen and marks nothing. A line already up stays until Show me, Dismiss or the next return.
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { frameHidden, Icon, linkButtonClass, onFrameHidden, TRAIL_APP_ICON } from "@mini/kit";
import type { Kv } from "@mini/sdk";
import { INSTEP_KEY, readInStep } from "./boardInStep";
import type { Doc, ShapeId } from "./model";
import {
  appView, heldSketches, keepSeen, readSeen, SEEN_AFTER_MS, seenFrom, seenOf, sinceSeen, sinceText, SKETCH_SEEN_KEY, sketchName,
  type SketchSince, type SketchView,
} from "./sketchSince";

/** The line up now: which frame, its name, what changed, and the view to keep as seen. */
export interface SinceShown { board: string; frame: ShapeId; name: string; text: string; since: SketchSince; view: SketchView }

export interface SketchSinceInput {
  /** The lab is on. */
  on: boolean;
  kv: Kv | undefined;
  /** The shared board open here once it has loaded (its key, as Trail's book files it), else null. */
  board: string | null;
  /** Its history open, or presenting: nothing is looked at or kept. */
  blocked: boolean;
  /** The board's shapes now. */
  doc: () => Doc;
  /** Whether a frame is on screen now. */
  inView: (frame: ShapeId) => boolean;
  /** Changes whenever the board or the view does, so the seen timer starts again. */
  watch: readonly unknown[];
}

/** Read the two records; null when the host's storage cannot be read. */
async function readBoth(kv: Kv): Promise<{ records: ReturnType<typeof readInStep>; seen: ReturnType<typeof readSeen> } | null> {
  try {
    const [records, seen] = await Promise.all([kv.get(INSTEP_KEY), kv.get(SKETCH_SEEN_KEY)]);
    return { records: readInStep(records), seen: readSeen(seen) };
  } catch { return null; }
}

/** Keep each of `views` as seen, in one write. */
async function keepAll(kv: Kv, board: string, views: readonly { frame: string; view: SketchView }[]): Promise<void> {
  if (!views.length) return;
  try {
    let stored = { v: 1, frames: readSeen(await kv.get(SKETCH_SEEN_KEY)) };
    for (const v of views) stored = keepSeen(stored.frames, seenFrom(board, v.frame, v.view));
    await kv.set(SKETCH_SEEN_KEY, stored);
  } catch { /* no storage: the next look is a first look */ }
}

/** A notice names exactly one frame on the current board, never another frame with the same display name. */
const canShow = (notice: SinceShown, input: SketchSinceInput): boolean =>
  input.on && !!input.kv && !input.blocked && notice.board === input.board && input.doc().get(notice.frame)?.kind === "frame";

export function useSketchSince(input: SketchSinceInput): { shown: SinceShown | null; current: () => SinceShown | null; seen: () => boolean } {
  const [shown, setShown] = useState<SinceShown | null>(null);
  const ref = useRef(input);
  ref.current = input;
  const active = input.on && !!input.kv && !!input.board && !input.blocked;
  const visible = shown && canShow(shown, input) ? shown : null;
  const visibleNow = useRef(visible);
  visibleNow.current = visible;
  // A teammate can remove the frame while the line is up. Retire it without marking anything seen.
  useLayoutEffect(() => {
    if (shown && !visible) setShown(null);
  }, [shown, visible]);
  const current = () => shown && visibleNow.current === shown && canShow(shown, ref.current) && !frameHidden() ? shown : null;
  const lookRef = useRef<() => void>(() => {});
  useEffect(() => {
    setShown(null);
    lookRef.current = () => {};
    if (!active) return;
    let alive = true;
    const look = async () => {
      const { kv, board } = ref.current;
      if (!kv || !board || frameHidden()) return;
      const read = await readBoth(kv);
      if (!alive || !read || ref.current.board !== board) return;
      const doc = ref.current.doc();
      let first: SinceShown | null = null;
      const firsts: { frame: string; view: SketchView }[] = [];
      for (const h of heldSketches(read.records, board, doc)) {
        const view = appView(h.sketch, doc), was = seenOf(read.seen, board, h.frame);
        // First look at this frame: what the board shows now is what was seen, and nothing is marked.
        if (!was) { firsts.push({ frame: h.frame, view }); continue; }
        const since = sinceSeen(was, view, doc, h.sketch);
        if (since.count && !first) { const name = sketchName(doc, h.frame); first = { board, frame: h.frame, name, text: sinceText(since.count, name), since, view }; }
      }
      await keepAll(kv, board, firsts);
      if (alive) setShown(first);
    };
    lookRef.current = () => { void look(); };
    void look();
    const off = onFrameHidden((hidden) => { if (!hidden) void look(); });
    return () => { alive = false; off(); };
  }, [active, input.board]);

  // Seen by being on screen: every sketch frame on screen for a moment, with Canvas shown, is kept as seen. The line up now stays.
  useEffect(() => {
    if (!active) return undefined;
    let t: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      clearTimeout(t); t = undefined;
      if (frameHidden()) return;
      t = setTimeout(() => {
        const { kv, board } = ref.current;
        if (!kv || !board || frameHidden()) return;
        void readBoth(kv).then((read) => {
          if (!read || ref.current.board !== board || frameHidden()) return;
          const doc = ref.current.doc();
          const views = heldSketches(read.records, board, doc).filter((h) => ref.current.inView(h.frame)).map((h) => ({ frame: h.frame, view: appView(h.sketch, doc) }));
          return keepAll(kv, board, views);
        });
      }, SEEN_AFTER_MS);
    };
    arm();
    const off = onFrameHidden(arm);
    return () => { clearTimeout(t); off(); };
  }, [active, input.board, ...input.watch]);

  const seen = () => {
    const s = current(), kv = ref.current.kv;
    if (!s || !kv) return false;
    visibleNow.current = null;
    setShown(null);
    // Then the next frame with changes, if any: one line at a time.
    void keepAll(kv, s.board, [{ frame: s.frame, view: s.view }]).then(() => lookRef.current());
    return true;
  };
  return { shown: visible, current, seen };
}

/** The quiet line: what Builder changed, Show me, and Dismiss (which also counts as seen). */
export function SketchSinceLine({ text, onShow, onDismiss }: { text: string; onShow: () => void; onDismiss: () => void }) {
  const id = useId();
  return (
    <div role="status" class="mini-toast sketch-since" data-mini-region="sketch-since" data-mini-region-label="What Builder changed on the sketch">
      <span class="ti"><Icon name={TRAIL_APP_ICON.builder} size={15} /></span>
      <span class="tt"><span id={id}>{text}</span><span aria-hidden="true"> · </span>
        <button type="button" class={linkButtonClass("accent", "inline", "hover")} aria-describedby={id} onClick={onShow}>Show me</button>
      </span>
      <button type="button" class="ib tx" aria-label="Dismiss" title="Dismiss" onClick={onDismiss}><Icon name="x" size={13} /></button>
    </div>
  );
}

/** With reduced motion the halo stays still: the next press, key or scroll anywhere clears it. Returns a way to stop listening. */
export function clearOnNextTouch(clear: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const events = ["pointerdown", "keydown", "wheel"] as const;
  const done = () => { stop(); clear(); };
  const stop = () => { for (const e of events) window.removeEventListener(e, done, true); };
  for (const e of events) window.addEventListener(e, done, true);
  return stop;
}
