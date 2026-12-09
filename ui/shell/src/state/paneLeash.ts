// The leash glyph in a pane header (TRUST-SPEC.md 6.12 "Where it shows", plan row 9c): "In a pane header the glyph is that
// app's leash, with the end date on hover and focus." The glyph shows only for a ledger line the earned leash touched: an
// ask line widened to ask once per task (level 2), or an allow line the leash widened to run without asking (level 3), each
// still inside its end. A plain yes the leash never touched shows nothing (every allow line is level 3, so three beads on
// each would say nothing), and neither does a line that asks every time. Nothing here widens or changes a line: the glyph
// only reads `/trust` and opens the line in the ledger.
import type { TrustLine } from "@mini/types";
import { defaultFormatDay, LEASH_LEVEL_LABEL, type LeashLevel } from "./leash";

/** What a pane header shows of its app's leash: the line it opens, its level and when it ends. */
export interface PaneLeash { line: string; level: 2 | 3; endsAt: number; label: string; ends: string }

/** Whether a line's action (an exact id, or a pattern such as `notes.*`) names one of the app's own actions. */
export function lineNamesApp(action: string, actionIds: readonly string[]): boolean {
  if (!action || action.startsWith("cap:")) return false;
  if (!/[*?]/.test(action)) return actionIds.includes(action);
  const re = new RegExp(`^${action.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`);
  return actionIds.some((id) => re.test(id));
}

/**
 * The level a line's leash was widened to and when it ends, or undefined when the earned leash did not widen it (or the
 * widening has ended, or the line is struck, locked or gone). Level 2 is an ask line the leash widened; level 3 is an allow
 * line whose level holds since after it was given (the widening), with an end.
 */
export function touchedLevel(l: TrustLine, now: number): { level: 2 | 3; endsAt: number } | undefined {
  const m = l.leash;
  if (!m || l.locked || l.status === "revoked" || l.status === "ended") return undefined;
  if (m.endsAt === null || !(m.endsAt > now)) return undefined;
  if (m.level === 2 && l.decision === "ask") return { level: 2, endsAt: m.endsAt };
  if (m.level === 3 && l.decision === "allow" && m.since > l.givenAt) return { level: 3, endsAt: m.endsAt };
  return undefined;
}

/**
 * The leash an app's pane header shows: of the app's lines the leash touched, the widest, and of those the one that ends
 * soonest. Undefined when there is none, and for a pane with no actions (a core page).
 */
export function paneLeashFor(lines: readonly TrustLine[], actionIds: readonly string[], now: number, fmt: (ms: number) => string = defaultFormatDay): PaneLeash | undefined {
  if (!actionIds.length) return undefined;
  let best: { line: TrustLine; level: 2 | 3; endsAt: number } | undefined;
  for (const line of lines) {
    const t = touchedLevel(line, now);
    if (!t || !lineNamesApp(line.action, actionIds)) continue;
    if (!best || t.level > best.level || (t.level === best.level && t.endsAt < best.endsAt)) best = { line, ...t };
  }
  if (!best) return undefined;
  const label = LEASH_LEVEL_LABEL[best.level as LeashLevel];
  return { line: best.line.id, level: best.level, endsAt: best.endsAt, label, ends: `Ends ${fmt(best.endsAt)}` };
}

/** Where the glyph leads: Settings, Agent and access, the ledger, with the line opened (TrustLedger's `focusLine`). */
export const paneLeashParams = (p: Pick<PaneLeash, "line">) => ({ section: "agent", row: "trust", line: p.line });
