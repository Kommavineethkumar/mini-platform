// A look back as plain text, to keep where the team keeps its notes: only the last few stay in Mini.
import { PARTS, type Looked, type Part } from "@mini/types/lookBacks";

export function lookText(l: Looked, place: string, heads: Record<Part, string>, step: (n: Looked["next"][number]) => { title: string; stands: string }): string {
  const part = (p: Part): string[] => {
    const of = l.notes.filter((n) => n.part === p).sort((a, b) => b.too.length - a.too.length);
    return of.length ? [[heads[p], ...of.map((n) => `- ${n.text} (${n.byName}${n.via ? ` via ${n.via}` : ""}${n.too.length ? `, and ${n.too.length} more ${n.too.length === 1 ? "says" : "say"} so` : ""})`)].join("\n")] : [];
  };
  const day = new Date(l.look.asked).toLocaleDateString(undefined, { dateStyle: "medium" });
  return [`Look back at ${l.look.about} (${place}, ${day})`, ...PARTS.flatMap(part),
    ...(l.next.length ? [["Next steps", ...l.next.map((n) => { const s = step(n); return `- ${s.title} (${s.stands})`; })].join("\n")] : [])].join("\n\n");
}
