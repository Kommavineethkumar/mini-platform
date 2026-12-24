// "Only when" under the thing a routine waits for (../eventOnly.ts): every time, or one condition with its word beside it.
import { Field, Select } from "@mini/kit";
import { useLayoutEffect, useRef } from "preact/hooks";
import { conditionOf, conditionsOf, onlyWords } from "../eventOnly";
import { eventWhen } from "../events";

export interface OnlyDraft { field: string; value: string }
export const NO_ONLY: OnlyDraft = { field: "", value: "" };

export function OnlyWhen({ event, value, onChange }: { event: string; value: OnlyDraft; onChange: (v: OnlyDraft) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const typeNow = useRef(false);
  useLayoutEffect(() => { if (typeNow.current) { typeNow.current = false; box.current?.querySelector("input")?.focus(); } }, [value.field]);
  const conditions = conditionsOf(event);
  if (!conditions.length) return null;
  const c = conditionOf(event, value.field), said = onlyWords(event, value);
  return (
    <div class="rc-ev-in rc-ev-only">
      <div ref={box} class={c ? "rc-two" : ""}>
        <Select<string> label="Only when" value={c ? value.field : ""} onChange={(field) => { typeNow.current = field !== ""; onChange({ field, value: "" }); }}
          options={[{ value: "", label: "Every time" }, ...conditions.map((x) => ({ value: x.id, label: x.label }))]} />
        {c && <Field label={c.name} value={value.value} onInput={(v) => onChange({ field: value.field, value: v })} placeholder={c.placeholder} />}
      </div>
      <div class={said ? "rc-sub" : ""} role="status">{said && `Runs when ${eventWhen(event)}${said}, while Mini is open.`}</div>
    </div>
  );
}
