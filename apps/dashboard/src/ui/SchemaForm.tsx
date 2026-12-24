import { Checkbox, Field, Select, TextArea } from "@mini/kit";
import type { Field as F, Raw } from "../core/schemaForm";

/** The form for an action's JSON schema (core/schemaForm.ts). Controlled: the parent keeps the raw text. */
export function SchemaForm({ fields, raw, errors, onChange }: { fields: F[]; raw: Raw; errors?: Record<string, string>; onChange: (r: Raw) => void }) {
  const set = (k: string, v: string | boolean) => onChange({ ...raw, [k]: v });
  if (!fields.length) return <p class="muted sf-none">This needs no settings.</p>;
  return (
    <div class="sf">
      {fields.map((f) => {
        const label = f.required ? f.label : `${f.label} (optional)`;
        const err = errors?.[f.key];
        switch (f.kind) {
          case "boolean": return <Checkbox checked={raw[f.key] === true} onChange={(v) => set(f.key, v)} label={f.label} sub={f.hint} />;
          case "enum": return <Select label={label} value={String(raw[f.key] ?? "")} hint={err ?? f.hint} onChange={(v) => set(f.key, v)} options={[...(f.required || f.defaultValue !== undefined ? [] : [{ value: "", label: "Not set" }]), ...(f.options ?? []).map((o) => ({ value: o, label: o }))]} />;
          case "text": case "stringList": case "json":
            return <TextArea label={label} rows={f.kind === "text" ? 3 : 2} mono={f.kind === "json"} value={String(raw[f.key] ?? "")} placeholder={f.kind === "json" ? '{ "key": "value" }' : f.placeholder} onInput={(v) => set(f.key, v)} />;
          default:
            return <Field label={label} type={f.kind === "number" || f.kind === "integer" ? "number" : f.kind === "date" ? "date" : "text"} value={String(raw[f.key] ?? "")} error={err} hint={f.hint ? `${f.hint}${f.min !== undefined || f.max !== undefined ? ` (${f.min ?? "…"} to ${f.max ?? "…"})` : ""}` : undefined} onInput={(v) => set(f.key, v)} />;
        }
      })}
    </div>
  );
}
