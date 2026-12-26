// A surface as blocks for slides (`@mini/deck/words`): what it says, in the order it is read, with what the person filled
// in. Buttons are left out, because nothing can be pressed on a slide. Like the renderer, it reads every value as plain
// text and draws an unknown component as nothing.
import type { Block } from "@mini/deck/words";
import { LIMITS } from "./catalog";
import { isObject, resolve } from "./pointer";
import type { SurfaceState } from "./store";
import type { Json } from "./types";

const text = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : "");
const list = (v: unknown): Json[] => (Array.isArray(v) ? v : []);
const line = (words: string, bold?: string): Block => ({ kind: "text", paragraphs: [{ runs: [...(bold ? [{ text: `${bold}: `, bold: true }] : []), { text: words }] }] });

export function surfaceBlocks({ components, dataModel }: Pick<SurfaceState, "components" | "dataModel">): Block[] {
  const read = (id: string, depth: number): Block[] => {
    const def = components.get(id);
    if (!def || depth > LIMITS.depth) return [];
    const p = (name: string): Json | undefined => resolve(def[name], dataModel);
    const inside = (ids: Json | undefined): Block[] => (Array.isArray(ids) ? ids : [ids]).flatMap((c) => (typeof c === "string" ? read(c, depth + 1) : []));
    switch (def.component) {
      case "Column": return inside(def.children);
      case "Card": return inside(def.child);
      case "Row": {
        // Figures beside each other stay beside each other, also when each sits in a card of its own; short words become one line.
        const parts = inside(def.children);
        const out: Block[] = [];
        for (const b of parts) {
          const last = out[out.length - 1];
          if (b.kind === "numbers" && last?.kind === "numbers") last.items.push(...b.items);
          else out.push(b);
        }
        return out;
      }
      case "Heading": return [{ kind: "heading", text: text(p("text")), level: Number(p("level") ?? 2) }];
      case "Text": return text(p("text")) ? [{ kind: "text", ...(p("variant") && p("variant") !== "body" ? { quiet: true } : {}), paragraphs: text(p("text")).split("\n").map((t) => ({ runs: [{ text: t }] })) }] : [];
      case "Badge": return [{ kind: "text", quiet: true, paragraphs: [{ runs: [{ text: text(p("text")), bold: true }] }] }];
      case "Metric": return [{ kind: "numbers", items: [{ value: [text(p("value")), text(p("unit"))].filter(Boolean).join(" "), ...(text(p("label")) ? { label: text(p("label")) } : {}) }] }];
      case "Progress": {
        const max = p("max"), value = p("value");
        return [{ kind: "bar", share: (typeof value === "number" ? value : 0) / (typeof max === "number" && max > 0 ? max : 100), ...(text(p("label")) ? { label: text(p("label")) } : {}) }];
      }
      case "Table": {
        const cols = list(p("columns")).filter(isObject);
        return [{ kind: "table", head: cols.map((c) => text(c.title)), align: cols.map((c) => c.align as "left" | "right" | "center" | undefined), rows: list(p("rows")).filter(isObject).map((r) => cols.map((c) => text(r[text(c.key)]))) }];
      }
      case "List": {
        const items = list(p("items"));
        return items.length ? [{ kind: "text", paragraphs: items.map((i) => ({ bullet: true, runs: isObject(i) ? [{ text: text(i.title), bold: !!text(i.sub) }, ...[text(i.sub), text(i.meta)].filter(Boolean).map((t) => ({ text: `  ${t}` }))] : [{ text: text(i) }] })) }] : [];
      }
      case "Divider": return [{ kind: "rule" }];
      case "TextField": return text(p("value")) ? [line(text(p("value")), text(p("label")))] : [];
      case "Select": {
        const chosen = list(p("options")).filter(isObject).find((o) => o.value === p("value"));
        return chosen ? [line(text(chosen.label), text(p("label")))] : [];
      }
      case "Checkbox": case "Switch": return [{ kind: "text", paragraphs: [{ runs: [{ text: `${p("value") === true ? "☑" : "☐"} ${text(p("label"))}` }] }] }];
      default: return [];
    }
  };
  return read("root", 1);
}
