// The phone numbers, or the email addresses, in the form. One is a box and nothing more; what each is for is asked from the second on.
import { Button, Field, IconButton, Select, textPx, useKeepFocus, useListMotion } from "@mini/kit";
import { useRef } from "preact/hooks";
import { type Detail, type DetailKind, DETAILS_MAX, LABEL_MAX } from "./core";
import { Asked } from "./FormDialog";

/** `own`: the label is being written in the person's own words. */
export interface ReachRow { key: number; value: string; label: string; own?: boolean }
export const reachRows = (list: readonly Detail[]): ReachRow[] => (list.length ? list : [{ value: "" }]).map((d, key) => ({ key, value: d.value, label: d.label ?? "" }));
/** What the rows say. An empty one is nobody's number. */
export const reachOf = (rows: readonly ReachRow[]): Detail[] => rows.filter((r) => r.value.trim()).map(({ value, label }) => ({ value: value.trim(), ...(label.trim() ? { label: label.trim() } : {}) }));

const USUAL = ["mobile", "home", "work"], OWN = "own", NONE = "none";
const WORDS: Record<DetailKind, { one: string; add: string; type: "tel" | "email" }> = { phone: { one: "Phone", add: "Add a phone number", type: "tel" }, email: { one: "Email", add: "Add an email address", type: "email" } };

export function ReachFields({ kind, rows, onChange }: { kind: DetailKind; rows: readonly ReachRow[]; onChange: (rows: ReachRow[]) => void }) {
  const { one, add, type } = WORDS[kind], box = useRef<HTMLDivElement>(null), began = useRef(Math.max(...rows.map((r) => r.key)));
  useKeepFocus(box);
  useListMotion(box, rows.map((r) => String(r.key)));
  const set = (key: number, v: Partial<ReachRow>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...v } : r)));
  const labels = rows.length > 1 || !!rows[0]?.label || !!rows[0]?.own;
  return (
    <div ref={box} class="kt-field kt-reach">
      {rows.map((r, i) => {
        const name = i ? `${one} ${i + 1}` : one, own = r.own || (!!r.label && !USUAL.includes(r.label));
        return (
          <div key={r.key} data-flip-key={r.key} class="kt-way">
            <Asked on={r.key > began.current}><Field label={i ? undefined : one} ariaLabel={i ? name : undefined} type={type} value={r.value} onInput={(value) => set(r.key, { value })} /></Asked>
            {labels && <div class="kt-add">
              <Select ariaLabel={`What ${name} is for`} value={own ? OWN : r.label || NONE} width={textPx(128)} onChange={(v) => set(r.key, v === OWN ? { label: "", own: true } : { label: v === NONE ? "" : v, own: false })}
                options={[{ value: NONE, label: "No label" }, { value: "mobile", label: "Mobile" }, { value: "home", label: "Home" }, { value: "work", label: "Work" }, { value: OWN, label: "Own words" }]} />
              {own && <Asked on={!!r.own && !r.label}><Field ariaLabel={`Own words for ${name}`} placeholder="Holiday home" value={r.label} onInput={(label) => set(r.key, { label: label.slice(0, LABEL_MAX).replace(/[\ud800-\udbff]$/, ""), own: true })} /></Asked>}
              {rows.length > 1 && <IconButton icon="x" label={`Remove ${r.value || name}`} onClick={() => onChange(rows.filter((x) => x.key !== r.key))} />}
            </div>}
          </div>
        );
      })}
      {!!rows[rows.length - 1]?.value.trim() && rows.length < DETAILS_MAX && <span><Button size="sm" icon="plus" onClick={() => onChange([...rows, { key: Math.max(...rows.map((r) => r.key)) + 1, value: "", label: "" }])}>{add}</Button></span>}
    </div>
  );
}
