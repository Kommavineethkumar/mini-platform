// A JSON answer whose values can be pressed. STAND-IN: the kit's `JsonView` (same props) takes this file's place; nothing
// else in Tests knows how an answer is drawn.
import { Button, Icon } from "@mini/kit";
import { useMemo, useState } from "preact/hooks";
import { type Json, parseJson, placeOf, rawAt } from "../core/json";

export interface JsonPick { path: (string | number)[]; jsonPath: string; value: unknown; raw: string; kind: string }
export interface JsonMark { tone: "ok" | "bad"; text: string }
export interface AnswerJsonProps { text: string; label: string; onPick?: (p: JsonPick) => void; pickLabel?: string; marks?: Record<string, JsonMark> }

interface Row { path: (string | number)[]; depth: number; name: string; value: Json; size?: number }
const STEP = 300;

function rowsOf(value: Json, shut: ReadonlySet<string>): Row[] {
  const out: Row[] = [];
  const walk = (v: Json, path: (string | number)[], name: string, depth: number) => {
    const size = v && typeof v === "object" ? (Array.isArray(v) ? v.length : Object.keys(v).length) : undefined;
    out.push({ path, depth, name, value: v, ...(size !== undefined ? { size } : {}) });
    if (size === undefined || shut.has(placeOf(path)) || out.length > 20_000) return;
    if (Array.isArray(v)) for (const [i, x] of v.entries()) walk(x, [...path, i], String(i), depth + 1);
    else for (const [k, x] of Object.entries(v as { [k: string]: Json })) walk(x, [...path, k], k, depth + 1);
  };
  walk(value, [], "", 0);
  return out;
}
const kindOf = (v: Json): string => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v);

export function AnswerJson({ text, label, onPick, pickLabel = "Pick", marks }: AnswerJsonProps) {
  const parsed = useMemo(() => parseJson(text), [text]);
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set()), [shown, setShown] = useState(STEP);
  const rows = useMemo(() => (parsed ? rowsOf(parsed.value, shut) : []), [parsed, shut]);
  if (!parsed) return <pre class="ts-text">{text}</pre>;
  return (
    <fieldset class="ts-json" aria-label={label}>
      {rows.slice(0, shown).map((r) => {
        const at = placeOf(r.path), mark = marks?.[at], group = r.size !== undefined, open = !shut.has(at), words = group ? `${Array.isArray(r.value) ? "List" : "Group"} of ${r.size}` : JSON.stringify(r.value);
        return (
          <div key={at} class="ts-json-row" data-mark={mark?.tone} style={{ paddingLeft: `calc(${r.depth} * var(--sp-4))` }}>
            {group ? <button type="button" class="ts-json-fold" aria-expanded={open} aria-label={`${r.name || "The answer"}, ${words}`} onClick={() => setShut((s) => { const n = new Set(s); if (!n.delete(at)) n.add(at); return n; })}><Icon name={open ? "down" : "right"} size={12} /></button> : <span class="ts-json-fold" />}
            <button type="button" class="ts-json-pick" disabled={!onPick} aria-label={`${pickLabel}: ${r.name || "the answer"}, ${words.slice(0, 80)}`} onClick={() => onPick?.({ path: r.path, jsonPath: at, value: r.value, raw: rawAt(text, r.path) ?? JSON.stringify(r.value), kind: kindOf(r.value) })}>
              {r.name && <span class="k">{r.name}</span>}
              <span class="v" data-kind={group ? "group" : kindOf(r.value)}>{group ? words : typeof r.value === "number" ? rawAt(text, r.path) : words}</span>
            </button>
            {mark && <span class="ts-json-mark" data-tone={mark.tone}><Icon name={mark.tone === "ok" ? "check" : "x"} size={11} stroke={2.4} />{mark.text}</span>}
          </div>
        );
      })}
      {rows.length > shown && <Button size="sm" kind="ghost" onClick={() => setShown(shown + STEP * 3)}>Show more, {rows.length - shown} left</Button>}
    </fieldset>
  );
}
