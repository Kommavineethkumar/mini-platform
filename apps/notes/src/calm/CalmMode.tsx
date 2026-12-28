// What the writing mode draws and does while it is on: the line being written stays at one height, a cover softens the words around
// it, and a few quiet controls stand at the edges and go while the person types. The cover is laid over the text box and holds no
// words, so it fits the box however its letters are drawn (livemarks/ draws them itself), and a screen reader never meets it.
import { Button, Icon, IconButton, NumberField, Popover, Segmented, formatShortcut, reducedMotion } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { useFullScreen } from "../fullScreen";
import { caretTop } from "../placeView";
import type { Ref } from "../ui/types";
import { CALM_KEY } from "./key";
import { Mirror, coverOf, holeOf } from "./mirror";
import { LIMITS, SIZES, litSpan, progressOf, type Dim, type Face, type GoalKind, type Look, type Width } from "./model";

/** Where the line being written stands, from the top: a little above the middle, where the eyes rest. */
const HEIGHT = 0.42;
const GLIDE_MS = 160, FADE_MS = 260;
/** Said this long after the goal is reached, also while typing. */
const CHEER_MS = 7000;
const DIMS: { value: Dim; label: string }[] = [{ value: "sentence", label: "Sentence" }, { value: "paragraph", label: "Paragraph" }, { value: "off", label: "Everything" }];
const FACE_ITEMS: { value: Face; label: string }[] = [{ value: "plain", label: "Plain" }, { value: "book", label: "Book" }, { value: "typewriter", label: "Typewriter" }];
const WIDTH_ITEMS: { value: Width; label: string }[] = [{ value: "narrow", label: "Narrow" }, { value: "medium", label: "Medium" }, { value: "wide", label: "Wide" }];
const GOALS: { value: GoalKind; label: string }[] = [{ value: "none", label: "None" }, { value: "words", label: "Words" }, { value: "minutes", label: "Minutes" }];

/** The sitting goes on when the person looks away from the mode and comes back to the same note and goal. */
const sitting = { note: "", goal: "", base: 0, ms: 0, told: false, at: 0 };
const REST_MS = 30 * 60_000;

export function CalmMode({ note, look, choose, words, failed, editor, taRef, leave }: {
  note: string; look: Look; choose: (next: Partial<Look>) => void; words: number; failed: boolean;
  editor: Ref<HTMLElement | null>; taRef: Ref<HTMLTextAreaElement | null>; leave: () => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const lookRef = useRef(look); lookRef.current = look;
  const again = useRef<(how?: "jump") => void>(() => {});
  const screen = useFullScreen(true);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);

  // ---- the line's place, and the cover
  useLayoutEffect(() => {
    const ta = taRef.current, box = frame.current, root = editor.current;
    if (!ta || !box || !root) return;
    const mirror = new Mirror(ta, box), sheet = document.createElement("div"), base = document.createElement("i"), out = document.createElement("i"), into = document.createElement("i");
    sheet.className = "calm-cover";
    sheet.append(base, out, into);
    box.append(sheet);
    let raf = 0, lit = "", shown: string[] | null = null, key = "", fading = 0, pressed = false, glide = 0, wide = 0, padLeft = 0, padTop = 0;
    const running: Animation[] = [];
    const follow = () => { sheet.style.transform = `translateY(${padTop - ta.scrollTop}px)`; };
    const settle = () => { window.clearTimeout(fading); fading = 0; for (const a of running.splice(0)) a.cancel(); out.style.display = into.style.display = "none"; if (shown) base.style.clipPath = coverOf(wide, mirror.height, [shown]); };

    const cover = (from: number, to: number) => {
      const span = litSpan(ta.value, from, to, lookRef.current.dim);
      sheet.style.display = span ? "" : "none";
      if (!span) { shown = null; lit = ""; return; }
      const hole = holeOf(mirror.at(span.from), mirror.at(span.to, true), ta.value.slice(span.from, span.to), wide, padLeft), h = mirror.height;
      const now = `${hole} ${wide} ${h}`;
      if (now === lit) return;
      const had = shown, moved = key !== `${span.from}`;
      lit = now; shown = hole; key = `${span.from}`;
      base.style.height = out.style.height = into.style.height = `${h}px`;
      settle();
      // Another sentence: the one before goes quiet while this one comes forward. The same one growing is simply there.
      if (!moved || !had || reducedMotion() || !base.animate || from !== to) return;
      base.style.clipPath = coverOf(wide, h, [had, hole]);
      for (const [el, area, dir] of [[out, had, [0, 1]], [into, hole, [1, 0]]] as const) {
        el.style.display = "";
        el.style.clipPath = `polygon(${area.join(", ")})`;
        const full = Number(getComputedStyle(base).opacity) || 0.6;
        running.push(el.animate({ opacity: dir.map((v) => v * full) }, { duration: FADE_MS, easing: "ease-out", fill: "both" }));
      }
      fading = window.setTimeout(settle, FADE_MS);
    };
    /** Bring the caret's line to its height. */
    const place = (jump: boolean) => {
      const line = mirror.at(ta.selectionDirection === "backward" ? ta.selectionStart : ta.selectionEnd, ta.selectionEnd > 0 && ta.selectionEnd === ta.value.length);
      const to = Math.max(0, Math.round(padTop + line.top + line.line / 2 - ta.clientHeight * HEIGHT)), start = ta.scrollTop, by = to - start;
      cancelAnimationFrame(glide);
      if (Math.abs(by) < 1) return;
      if (jump || reducedMotion() || Math.abs(by) > ta.clientHeight * 1.5) { ta.scrollTop = to; follow(); return; }
      const began = performance.now();
      const step = (t: number) => {
        const p = Math.min(1, Math.max(0, (t - began) / GLIDE_MS));
        ta.scrollTop = start + by * (1 - (1 - p) ** 3);
        follow();
        if (p < 1) glide = requestAnimationFrame(step);
      };
      glide = requestAnimationFrame(step);
    };
    const draw = (jump = false, move = true) => {
      mirror.take(ta.value);
      if (move && !pressed) place(jump);
      cover(ta.selectionStart, ta.selectionEnd);
      follow();
    };
    const soon = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); };
    const measure = () => {
      root.style.setProperty("--calm-h", `${ta.clientHeight}px`);
      mirror.fit();
      const cs = getComputedStyle(ta);
      padLeft = parseFloat(cs.paddingLeft) || 0; padTop = parseFloat(cs.paddingTop) || 0; wide = ta.clientWidth;
      lit = "";
      draw(true);
    };
    again.current = (how) => (how ? measure() : draw(true));

    // The caret moved by a key, by typing or by a press; a wheel or a finger only looks around.
    const onSelect = () => { if (document.activeElement === ta) soon(); };
    const onInput = () => { root.dataset.typing = ""; soon(); };
    const down = () => { pressed = true; };
    const up = () => { if (pressed) { pressed = false; soon(); } };
    // The controls come back with the pointer, not with the page moving under it.
    let last: { x: number; y: number } | null = null;
    const move = (e: PointerEvent) => { if (last && Math.hypot(e.clientX - last.x, e.clientY - last.y) > 6) { delete root.dataset.typing; last = null; } last ??= { x: e.clientX, y: e.clientY }; };
    const seen = new ResizeObserver(measure);
    seen.observe(ta, { box: "border-box" });
    document.addEventListener("selectionchange", onSelect);
    ta.addEventListener("select", onSelect);
    ta.addEventListener("input", onInput);
    ta.addEventListener("scroll", follow, { passive: true });
    ta.addEventListener("pointerdown", down);
    window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
    root.addEventListener("pointermove", move);
    measure();
    void document.fonts?.ready.then(() => { if (sheet.isConnected) measure(); });
    return () => {
      again.current = () => {};
      seen.disconnect(); cancelAnimationFrame(raf); cancelAnimationFrame(glide); window.clearTimeout(fading);
      document.removeEventListener("selectionchange", onSelect);
      ta.removeEventListener("select", onSelect); ta.removeEventListener("input", onInput); ta.removeEventListener("scroll", follow); ta.removeEventListener("pointerdown", down);
      window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up);
      root.removeEventListener("pointermove", move);
      delete root.dataset.typing; root.style.removeProperty("--calm-h");
      mirror.leave(); sheet.remove();
      // Back among the rest of Notes: the line being written stays in sight.
      requestAnimationFrame(() => { if (ta.isConnected && !document.querySelector(".editor.calm")) ta.scrollTop = Math.max(0, caretTop(ta, ta.selectionEnd) - ta.clientHeight * HEIGHT); });
    };
  }, []);
  useLayoutEffect(() => { again.current("jump"); }, [look.face, look.size, look.width, look.dim]);
  // The text changed from elsewhere (another device, an agent, Undo).
  const text = taRef.current?.value;
  useLayoutEffect(() => { again.current(); }, [text]);

  // ---- the goal of this sitting
  const goal = look.goal === "none" ? "" : `${look.goal} ${look.goal === "words" ? look.words : look.minutes}`;
  const [, tick] = useState(0);
  const [cheer, setCheer] = useState("");
  const noteRef = useRef(note);
  if (sitting.note !== note || (Date.now() - sitting.at > REST_MS && sitting.at)) {
    // A new note gets its id on its first save: it is the same sitting.
    if (!(noteRef.current === "new" && sitting.note === "new" && note !== "new")) Object.assign(sitting, { base: words, ms: 0, told: false });
    sitting.note = note; noteRef.current = note;
  }
  sitting.at = Date.now();
  if (sitting.goal !== goal) { sitting.goal = goal; sitting.told = false; }
  // Words taken away are no debt: the next ones count again.
  sitting.base = Math.min(sitting.base, words);
  const progress = progressOf(look, words - sitting.base, sitting.ms);
  useEffect(() => {
    if (look.goal !== "minutes") return;
    let then = Date.now();
    const timer = window.setInterval(() => {
      const now = Date.now();
      // A computer that slept, or a window out of sight, was not writing.
      if (!document.hidden && now - then < 5000) sitting.ms += now - then;
      then = now; sitting.at = now;
      tick((n) => n + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [look.goal]);
  const done = !!progress?.done;
  useEffect(() => {
    if (!done || sitting.told) return;
    sitting.told = true;
    setCheer(progress?.words ?? "");
    const timer = window.setTimeout(() => setCheer(""), CHEER_MS);
    return () => window.clearTimeout(timer);
  }, [done, goal]);

  const toText = () => taRef.current?.focus({ preventScroll: true });
  const close = () => { setAt(null); toText(); };
  const step = (by: number) => choose({ size: Math.min(SIZES.length - 1, Math.max(0, look.size + by)) });
  return (
    <>
      <div ref={frame} class="calm-frame" aria-hidden="true" />
      <div class="calm-bar" role="toolbar" aria-label="Writing mode">
        <IconButton icon="sliders" label="Text and goal" haspopup="dialog" expanded={!!at} onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt(at ? null : { x: Math.max(8, b.right - 308), y: b.bottom + 6 }); }} />
        {screen.can && <Button size="sm" kind="ghost" icon="fit" pressed={screen.on} onClick={() => { screen.toggle(); toText(); }}>{screen.on ? "Leave full screen" : "Full screen"}</Button>}
        <Button size="sm" kind="ghost" title={`Leave the writing mode (Esc or ${formatShortcut(CALM_KEY)})`} onClick={leave}>Done</Button>
      </div>
      <div class={`calm-foot${cheer ? " cheer" : ""}`}>
        {progress && <span class="calm-goal" role="progressbar" aria-label="Goal" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress.share * 100)} aria-valuetext={progress.words} data-done={done ? "" : undefined}><i style={{ transform: `scaleX(${progress.share})` }} /></span>}
        <span class="calm-words">{done && <Icon name="check" size={13} />}{progress ? progress.words : words === 1 ? "1 word" : `${words.toLocaleString()} words`}</span>
        {failed && <span class="calm-unsaved">Not saved yet</span>}
      </div>
      <span class="sr-only" role="status">{cheer}</span>
      {at && (
        <Popover x={at.x} y={at.y} width={308} role="dialog" label="Text and goal" onClose={close}>
          <div class="calm-look">
            <div class="calm-row"><span>Keep clear</span><Segmented kind="choice" label="Keep clear" items={DIMS} value={look.dim} onChange={(dim) => choose({ dim })} /></div>
            <div class="calm-row"><span>Text style</span><Segmented kind="choice" label="Text style" items={FACE_ITEMS} value={look.face} onChange={(face) => choose({ face })} /></div>
            <div class="calm-row"><span>Line width</span><Segmented kind="choice" label="Line width" items={WIDTH_ITEMS} value={look.width} onChange={(width) => choose({ width })} /></div>
            <div class="calm-row calm-size"><span>Text size</span>
              <span class="calm-steps" role="group" aria-label={`Text size, step ${look.size + 1} of ${SIZES.length}`}>
                <IconButton icon="minus" label="Smaller text" disabled={look.size === 0} onClick={() => step(-1)} />
                <span aria-hidden="true" class="calm-dots">{SIZES.map((s, i) => <i key={s} data-on={i <= look.size ? "" : undefined} />)}</span>
                <IconButton icon="plus" label="Larger text" disabled={look.size === SIZES.length - 1} onClick={() => step(1)} />
              </span></div>
            <hr />
            <div class="calm-row"><span>Goal for this sitting</span><Segmented kind="choice" label="Goal for this sitting" items={GOALS} value={look.goal} onChange={(g) => choose({ goal: g })} /></div>
            {look.goal !== "none" && <GoalField key={look.goal} kind={look.goal} value={look.goal === "words" ? look.words : look.minutes} onChange={(v) => choose(look.goal === "words" ? { words: v } : { minutes: v })} />}
          </div>
        </Popover>
      )}
    </>
  );
}

/** How many: a number may be half typed, so only one inside the limits is taken. */
function GoalField({ kind, value, onChange }: { kind: "words" | "minutes"; value: number; onChange: (v: number) => void }) {
  const [typed, setTyped] = useState<number | null>(value);
  const { min, max } = LIMITS[kind], ok = typed !== null && Number.isInteger(typed) && typed >= min && typed <= max;
  return <NumberField ariaLabel={kind === "words" ? "New words to write" : "Minutes to write"} value={typed} min={min} max={max} step={kind === "words" ? 50 : 5} steppers unit={kind === "words" ? "new words" : "minutes"}
    error={ok ? undefined : `A whole number from ${min} to ${max.toLocaleString()}.`} onInput={(v) => { setTyped(v); if (v !== null && Number.isInteger(v) && v >= min && v <= max) onChange(v); }} />;
}
