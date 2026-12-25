// The action input sheet: a form generated from an action's JSON schema, and the confirmation for destructive or
// external actions. In the strip it is one horizontal row; elsewhere a small card.
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, NumberField, Toggle } from "@mini/kit";
import { coerceForm, initialValues, needsConfirm, schemaFields, type FormField, type FormValues } from "../model";
import { focusFree } from "./bits";
import type { RemoteCtl, SheetRequest } from "./state";

export function ActionSheet({ ctl, req, compact }: { ctl: RemoteCtl; req: SheetRequest; compact?: boolean }) {
  const fields = useMemo(() => schemaFields(req.action?.input).filter((f) => !(req.preset && f.key in req.preset)), [req]);
  const [values, setValues] = useState<FormValues>(() => ({ ...initialValues(fields), ...req.again?.values }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);
  const confirm = req.confirm ?? needsConfirm(req.action);
  const close = () => ctl.setSheet(null);
  const set = (k: string, v: string | boolean) => { setValues((x) => ({ ...x, [k]: v })); setErrors((e) => { const n = { ...e }; delete n[k]; return n; }); };

  // Enter in a field asks for the confirmation, which takes the fields away: the keyboard goes on to Cancel, never to the yes.
  const actions = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (confirming && focusFree()) actions.current?.querySelector<HTMLElement>("button")?.focus(); }, [confirming]);

  async function submit(e?: Event) {
    e?.preventDefault();
    const r = coerceForm(fields, values);
    if (!r.ok) { setErrors(r.errors); return; }
    if (confirm && !confirming) { setConfirming(true); return; }
    close();
    const ran = await ctl.run(req.appId, req.actionId, { ...(req.preset ?? {}), ...r.input }, req.key);
    if (ran.ok && ran.status !== "pending") req.onDone?.();
    // It closed so the press feels like one. What was typed comes back when nothing ran.
    if (!ran.ok && fields.length) ctl.sheetAgain({ ...req, again: { values, say: ran.error?.message ?? "That did not work." } });
  }

  return (
    <form class={`sheet${compact ? " compact" : ""}`} aria-label={`Action: ${req.title}`} onSubmit={(e) => void submit(e)} noValidate>
      <div class="sheet-head">
        <Icon name={confirm ? "warn" : "zap"} size={14} />
        <strong>{req.title}</strong>
        {req.action?.description && !compact && <span class="muted sheet-desc">{req.action.description}</span>}
      </div>
      {req.again && !confirming && <p class="sheet-confirm" role="alert">{req.again.say} What you typed is still here.</p>}
      {!confirming && fields.length > 0 && (
        <div class="sheet-fields">
          {fields.map((f) => <FieldInput key={f.key} f={f} value={values[f.key]} error={errors[f.key]} onChange={(v) => set(f.key, v)} compact={compact} />)}
        </div>
      )}
      {confirming && <p class="sheet-confirm" role="alert">{confirm}</p>}
      <div class="sheet-actions" ref={actions}>
        <Button kind="ghost" size="sm" onClick={close}>Cancel</Button>
        <Button kind={confirming && req.action?.sideEffect === "destructive" ? "danger" : "primary"} size="sm" type="submit">{confirming ? "Yes, run it" : confirm && !fields.length ? "Run…" : "Run"}</Button>
      </div>
    </form>
  );
}

function FieldInput({ f, value, error, onChange, compact }: { f: FormField; value: string | boolean | undefined; error?: string; onChange: (v: string | boolean) => void; compact?: boolean }) {
  const id = `f-${f.key}`;
  const label = `${f.title}${f.required ? "" : " (optional)"}`;
  let control;
  if (f.type === "boolean") {
    control = <Toggle on={value === true} onChange={onChange} label={f.title} />;
  } else if (f.type === "enum") {
    control = (
      <select id={id} value={String(value ?? "")} onChange={(e) => onChange(e.currentTarget.value)} aria-invalid={!!error}>
        {!f.required && <option value="">—</option>}
        {f.required && !value && <option value="" disabled>Choose…</option>}
        {(f.options ?? []).map((o) => <option value={o}>{o}</option>)}
      </select>
    );
  } else if ((f.type === "text" || f.type === "list") && !compact) {
    control = <textarea id={id} rows={3} value={String(value ?? "")} onInput={(e) => onChange(e.currentTarget.value)} aria-invalid={!!error} placeholder={f.type==="list"?"One item per line":f.description ?? ""} />;
  } else {
    const numeric = f.type === "number" || f.type === "integer";
    const n = value === undefined || value === "" ? null : Number(value);
    control = numeric ? (
      <NumberField ariaLabel={f.title} value={n === null || Number.isNaN(n) ? null : n} min={f.min} max={f.max} step={f.type === "integer" ? 1 : undefined}
        invalid={!!error} placeholder={compact ? f.title : f.description ?? ""} onInput={(v) => onChange(v === null ? "" : String(v))} />
    ) : (
      <input id={id} type="text" value={String(value ?? "")} aria-invalid={!!error}
        placeholder={f.type === "json" ? "{ }" : compact ? f.title : f.description ?? ""} onInput={(e) => onChange(e.currentTarget.value)} />
    );
  }
  return (
    <label class={`field${f.type === "boolean" ? " inline" : ""}`} for={f.type === "boolean" ? undefined : id}>
      <span class="field-label">{label}</span>
      {control}
      {error && <span class="field-err" role="alert">{error}</span>}
    </label>
  );
}
