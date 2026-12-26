// A session's mark (Labs, marks.ts): its glyph field, lit as far as its board is full, glowing by where it is in time.
import type { JSX } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { litCount, markOf, marksLab, type Glyph, type MarkWhen } from "./marks";
import type { Kind } from "./model";

/** Creative's `labsMarks` setting, followed live; off when Creative is not hosted. */
export function useMarksLab(): boolean {
  const [on, setOn] = useState(() => { try { return marksLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(marksLab(s))); } catch { return undefined; } }, []);
  return on;
}

function GlyphShapeOf({ g }: { g: Glyph }) {
  const s = 1 + g.size * 0.6;
  switch (g.shape) {
    case "dot": return <circle cx={g.x} cy={g.y} r={s * 0.75} class="mark-s" />;
    case "ring": return <circle cx={g.x} cy={g.y} r={s} class="mark-s mark-line" />;
    case "spark": return <path d={`M${g.x - s} ${g.y}H${g.x + s}M${g.x} ${g.y - s}V${g.y + s}`} class="mark-s mark-line" />;
    case "block": return <rect x={g.x - s} y={g.y - s} width={s * 2} height={s * 2} rx={0.6} class="mark-s" />;
    case "half": return <rect x={g.x - s} y={g.y} width={s * 2} height={s} rx={0.4} class="mark-s" />;
    case "line": return <path d={`M${g.x - s * 1.3} ${g.y}H${g.x + s * 1.3}`} class="mark-s mark-line" />;
  }
}

/** The mark. `cards` undefined shows the whole face (a session not looked at on this device). A glyph that lights
 *  after the mark is first drawn comes up with a small glow, so a new card is seen landing in the mark too. */
export function SessionMark({ session, kind, cards, when, size = "list" }: {
  session: string; kind: Kind; cards: number | undefined; when: MarkWhen; size?: "list" | "head";
}) {
  const glyphs = useMemo(() => markOf(session, kind), [session, kind]);
  const lit = litCount(cards);
  // Only glyphs lit after the first paint come up; the face a person opens to is already there. `base` is how many were
  // lit then: a glyph lit later is drawn new, with its coming-up motion, and keeps that class for as long as it stays lit.
  const litNow = useRef(lit);
  litNow.current = lit;
  const [base, setBase] = useState<number | null>(null);
  useEffect(() => { const r = requestAnimationFrame(() => setBase(litNow.current)); return () => cancelAnimationFrame(r); }, []);
  return (
    <span class={`session-mark ${size}`} data-when={when} data-lit={lit} aria-hidden="true">
      <svg class="mark-art" viewBox="0 0 40 40" focusable="false" aria-hidden="true">
        {glyphs.map((g, i) => {
          const on = g.order < lit;
          const fresh = on && base !== null && g.order >= base;
          // The key changes as a glyph lights, so a glyph that lights is a new element and runs its motion once.
          return (
            <g key={`${i}${on ? "+" : "-"}`} class={fresh ? "mark-g on new" : on ? "mark-g on" : "mark-g"} style={{ "--i": g.order } as JSX.CSSProperties}>
              <GlyphShapeOf g={g} />
            </g>
          );
        })}
      </svg>
    </span>
  );
}
