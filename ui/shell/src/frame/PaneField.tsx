// One field of an action's input form, drawn from its schema (state/schema.ts). Lifted out of Palette.tsx with the run
// path (frame/paneRun.ts), so the palette and the phone shell's fan (frame/PhoneShell.tsx) draw the same form.
import { Checkbox, DateInput } from "@mini/kit";
import type { Field } from "../state/schema";
import { composing } from "./picker/keys";

export function FieldInput({ f, value, error, onChange, onEnter, inputRef, idPrefix = "pf_" }: { f: Field; value: string | boolean; error?: string; onChange: (v: string | boolean) => void; onEnter: () => void; inputRef?: (el: HTMLElement | null) => void; /** Ids stay unique when another form is on screen. */ idPrefix?: string }) {
  const id = `${idPrefix}${f.key}`, under = error || (f.type !== "boolean" && f.description);
  // What stands under the field is said with it: what to put there, or what is wrong.
  const said = { "aria-describedby": under ? `${id}-d` : undefined, "aria-required": f.required || undefined };
  const enter = (e: KeyboardEvent) => { if (e.key === "Enter" && !composing(e)) { e.preventDefault(); if (!e.repeat) onEnter(); } };
  return (
    <div>
      <label class="lbl" for={id}>{f.label}{f.required && <span aria-hidden="true" style={{ color: "var(--danger-ink)" }}> *</span>}</label>
      {f.type === "boolean" ? (
        <Checkbox id={id} inputRef={inputRef} checked={value === true} onChange={onChange} label={<span class="muted">{f.description ?? "Yes"}</span>} />
      ) : f.type === "enum" ? (
        <select id={id} {...said} ref={inputRef as any} class="inp" value={String(value)} onChange={(e) => onChange((e.target as HTMLSelectElement).value)} aria-invalid={!!error}>
          {!f.required && <option value="">—</option>}
          {f.options!.map((o) => <option value={o.value}>{o.label}</option>)}
        </select>
      ) : f.multiline || f.type === "json" ? (
        <textarea id={id} {...said} ref={inputRef as any} class="inp" rows={3} value={String(value)} aria-invalid={!!error} onInput={(e) => onChange((e.target as HTMLTextAreaElement).value)}
          style={{ height: "auto", padding: "var(--sp-2) var(--sp-25)", resize: "vertical", fontFamily: f.type === "json" ? "var(--mono)" : undefined, fontSize: f.type === "json" ? "var(--fs-sm)" : undefined }} />
      ) : f.format === "mini-day" ? (
        <DateInput id={id} {...said} inputRef={inputRef} class="inp" value={String(value)} aria-invalid={!!error} onInput={onChange} onKeyDown={enter} />
      ) : (
        <input id={id} {...said} ref={inputRef as any} class="inp" type={f.type === "number" || f.type === "integer" ? "number" : f.format === "mini-time" ? "time" : "text"} step={f.type === "integer" ? 1 : "any"} min={f.min} max={f.max}
          value={String(value)} aria-invalid={!!error} onInput={(e) => onChange((e.target as HTMLInputElement).value)} onKeyDown={enter} />
      )}
      {error ? <div class="hint" id={`${id}-d`} role="alert" style={{ color: "var(--danger-ink)" }}>{error}</div> : f.type !== "boolean" && f.description && <div class="hint" id={`${id}-d`}>{f.description}</div>}
    </div>
  );
}
