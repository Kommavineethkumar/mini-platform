// What gives a card its colour (cardLook.ts): a label, a person, a milestone, the due date or a field with options. Pure.
import { HOME_TONES, toneOf } from "@mini/kit";
import { BY_DUE, BY_LABEL, BY_MILESTONE, BY_PERSON, type RowBy } from "./rows";
import { assigneeName, assigneeValue, colorHue, dueInfo, isEmptyValue, labelKind, optionById, type FieldType, type Milestone, type Person, type Task } from "./core";

/** Fields that can colour a card. */
const COLOR_FIELDS: readonly FieldType[] = ["select", "person"];
/** What can colour the cards: what can make rows and has colours to give. */
export const colorChoices = (rows: readonly RowBy[]): RowBy[] => rows.filter((r) => !r.def || COLOR_FIELDS.includes(r.def.type));

/** A colour as the kit's tokens have it, and what it stands for in words. */
export interface CardColor { hue: string; words: string }
const toneHue = (name: string): string => `var(--peer-${HOME_TONES.indexOf(toneOf(name))})`;
const KIND_HUE: Record<string, string> = { agent: "var(--agent)", danger: "var(--danger)", warn: "var(--warn)", ok: "var(--ok)" };
export const labelHue = (label: string): string => KIND_HUE[labelKind(label)] ?? toneHue(label);

export interface ColorFacts { today: string; doneColumn: string | undefined; people: readonly Person[]; milestones: readonly Pick<Milestone, "id" | "title">[] }
/** The colour of a card, or null for one that has nothing of what the colours go by. */
export function cardColor(by: RowBy | undefined, t: Task, f: ColorFacts): CardColor | null {
  if (!by) return null;
  switch (by.id) {
    case BY_PERSON: return assigneeValue(t) ? { hue: toneHue(assigneeName(t)), words: assigneeName(t) } : null;
    case BY_LABEL: { const l = t.labels.find((x) => x.trim()); return l ? { hue: labelHue(l), words: l.trim() } : null; }
    case BY_MILESTONE: { const m = f.milestones.find((x) => x.id === t.milestoneId); return m ? { hue: toneHue(m.title), words: m.title } : null; }
    case BY_DUE: {
      const d = t.column === f.doneColumn ? null : dueInfo(t.due, f.today);
      return !d ? null : d.tone === "overdue" ? { hue: "var(--danger)", words: "Overdue" } : d.tone === "today" ? { hue: "var(--warn)", words: "Due today" } : d.tone === "soon" ? { hue: "var(--progress)", words: "Due within a week" } : null;
    }
    default: {
      const v = t.fields?.[by.id], { def } = by;
      if (!def || isEmptyValue(v)) return null;
      if (def.type === "person") { const name = f.people.find((p) => p.id === v)?.name; return name ? { hue: toneHue(name), words: name } : null; }
      const o = optionById(def, v);
      return o ? { hue: colorHue(o.color), words: o.label } : null;
    }
  }
}
/** What the colours on the board mean, each once, the most used first. */
export function colorKey(by: RowBy | undefined, tasks: readonly Task[], f: ColorFacts): (CardColor & { count: number })[] {
  const out = new Map<string, CardColor & { count: number }>();
  for (const t of tasks) { const c = cardColor(by, t, f); if (c) { const was = out.get(c.words); if (was) was.count++; else out.set(c.words, { ...c, count: 1 }); } }
  const list = [...out.values()];
  if (by?.id === BY_DUE) return ["Overdue", "Due today", "Due within a week"].flatMap((w) => out.get(w) ?? []);
  const at = (words: string) => by?.def?.options?.findIndex((o) => o.label === words) ?? -1;
  return list.sort((a, b) => (by?.def?.type === "select" ? at(a.words) - at(b.words) : b.count - a.count || a.words.localeCompare(b.words)));
}
