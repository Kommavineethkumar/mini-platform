// What a step or a script answered, readable (@mini/sdk/runs `stepOutputView`): text as text; a list of records as a short
// list (a title and a few fields); a flat object as names and values; anything else as JSON. Long output is cut with
// "Show all", records past the first few with "Show more", and every form but plain text has "Show raw" for the whole
// JSON. All of it is plain text in the page: nothing an engine answers is read as markup. Nothing scrolls on its own, so
// every part is reached with Tab through its buttons.
import { Button } from "@mini/kit";
import { useState } from "preact/hooks";
import type { StepOutputView } from "@mini/sdk/runs";

/** Text longer than this many lines or characters is cut until "Show all". */
export const CLIP_LINES = 10;
export const CLIP_CHARS = 700;
/** Records shown before "Show more". */
export const SHOW_RECORDS = 5;

/** The first part of a long text (whole lines, at most `CLIP_LINES` and about `CLIP_CHARS`), or null when it is short. */
export function clipText(text: string): string | null {
  const lines = text.split("\n");
  if (lines.length <= CLIP_LINES && text.length <= CLIP_CHARS) return null;
  let out = lines.slice(0, CLIP_LINES).join("\n");
  if (out.length > CLIP_CHARS) out = `${out.slice(0, CLIP_CHARS).replace(/\s+\S*$/, "")}`;
  return `${out}…`;
}

/** A text that may be long: cut, with "Show all" / "Show less". `mono` for code and JSON. */
export function Clip({ text, mono, label, cls }: { text: string; mono?: boolean; label: string; cls?: string }) {
  const [all, setAll] = useState(false);
  const cut = clipText(text);
  const Tag = mono ? "pre" : "div";
  return (
    <div class="run-clip">
      <Tag class={`run-out${mono ? "" : " run-out-text"}${cls ? ` ${cls}` : ""}`}>{cut && !all ? cut : text}</Tag>
      {cut && <Button size="sm" kind="ghost" expanded={all} label={`${all ? "Show less of" : "Show all of"} ${label}`} onClick={() => setAll(!all)}>{all ? "Show less" : "Show all"}</Button>}
    </div>
  );
}

export function StepOutput({ view, label }: { view: StepOutputView; label: string }) {
  const [raw, setRaw] = useState(false);
  const [more, setMore] = useState(false);
  const hasRaw = view.kind !== "text" || view.raw !== undefined;
  const moreText = more ? "Show fewer" : `Show ${view.kind === "records" ? view.items.length - SHOW_RECORDS : 0} more`;
  // Beside the count and "Show more" for a list (one row of controls), on its own under anything else.
  const rawButton = hasRaw && view.kind !== "raw" && (
    <Button size="sm" kind="ghost" expanded={raw} label={`${raw ? "Hide raw output of" : "Show raw output of"} ${label}`} onClick={() => setRaw(!raw)}>{raw ? "Hide raw" : "Show raw"}</Button>
  );
  return (
    <div class="run-output">
      {view.kind === "text" && <Clip text={view.text} label={label} />}
      {view.kind === "raw" && <Clip text={view.raw} mono label={label} />}
      {view.kind === "fields" && (
        <dl class="run-fields">
          {view.fields.map((f, i) => <div key={i} class="run-field"><dt>{f.name}</dt><dd>{fieldValue(f.name, f.value)}</dd></div>)}
        </dl>
      )}
      {view.kind === "records" && (
        <>
          <ul class="run-records" aria-label={view.label ? `${label}: ${view.label}` : label}>
            {(more ? view.items : view.items.slice(0, SHOW_RECORDS)).map((r, i) => (
              <li key={i}>
                <span class="run-rec-title">{r.title}</span>
                {r.fields.length > 0 && <span class="run-rec-fields">{r.fields.map((f) => `${f.name}: ${fieldValue(f.name, f.value)}`).join("\u00a0· ")}</span>}
              </li>
            ))}
          </ul>
          <div class="run-rec-foot">
            <span>{recordCount(view.items.length + view.more, view.label)}</span>
            {view.items.length > SHOW_RECORDS && (
              <Button size="sm" kind="ghost" expanded={more} label={`${moreText} of ${label}`} onClick={() => setMore(!more)}>{moreText}</Button>
            )}
            {rawButton}
          </div>
        </>
      )}
      {hasRaw && view.kind !== "raw" && (
        <>
          {view.kind !== "records" && rawButton}
          {raw && <Clip text={view.raw ?? ""} mono label={`the raw output of ${label}`} />}
        </>
      )}
    </div>
  );
}

/** A time field ("created at", "updatedAt") holding epoch milliseconds, as a date and time; any other value as it is. */
export function fieldValue(name: string, value: string): string {
  if (!/(^|\s|_)at$|[a-z]At$/.test(name) || !/^\d{12,13}$/.test(value)) return value;
  const at = new Date(Number(value));
  return Number.isNaN(at.getTime()) ? value : at.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** "3 notes", "1 item", "60 results". */
function recordCount(n: number, label?: string): string {
  const word = label && /^[a-z ]{1,24}s$/.test(label) ? label : "items";
  return `${n} ${n === 1 ? word.replace(/s$/, "") : word}`;
}
