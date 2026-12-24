// "Daily summary" (../dailySummary.ts), from More in Routines: one switch and a time, and which routines still tell the person
// at once. While it is on, a line over the list says so. Its message opens "Since you last looked" (Away.tsx) at the time it counts from.
import { Button, Checkbox, Dialog, LinkButton, TimeField, Toggle } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { deviceTzOffset, deviceZone, validateSchedule } from "../core";
import { type DailySummary, SUMMARY_AT, formOf, inSummary, saysWhenWell } from "../dailySummary";
import { type RoutineRow, api, explain } from "./api";

export interface SummaryState { on: DailySummary | null; reload: () => Promise<void> }

/** The person's choice as it is kept; read once, and again when it was changed here. */
export function useDailySummary(): SummaryState {
  const [s, setS] = useState<{ on: DailySummary | null }>({ on: null });
  const live = useRef(true);
  const reload = async () => { const next = await api.summary().catch(() => null); if (next && live.current) setS(next); };
  useEffect(() => { live.current = true; void Promise.resolve().then(reload); return () => { live.current = false; }; }, []);
  return { on: s.on, reload };
}

/** Over the list, only while it is on: why the routines are quiet, and the way to change it. */
export function SummaryLine({ s, onChange }: { s: SummaryState; onChange: () => void }) {
  if (!s.on) return null;
  return <div class="rc-sub ds-line">Runs that go well are told in one summary a day, at {s.on.at}. <LinkButton size="inline" onClick={onChange}>Change</LinkButton></div>;
}

export function DailySummaryDialog({ s, rows, onClose, onChanged }: { s: SummaryState; rows: RoutineRow[]; onClose: () => void; onChanged: () => void }) {
  const [on, setOn] = useState(!!s.on);
  const [at, setAt] = useState(s.on?.at ?? SUMMARY_AT);
  // A routine that speaks only when it needs the person says nothing of a run that went well, so it is not asked about.
  const asked = rows.filter(saysWhenWell);
  const [now, setNow] = useState<ReadonlySet<string>>(() => new Set(asked.filter((r) => !inSummary(r)).map((r) => r.id)));
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const asks = useId();
  const [error, setError] = useState<string | null>(null);
  const next: DailySummary = { at, tzOffsetMinutes: deviceTzOffset(), ...(deviceZone() ? { timeZone: deviceZone() } : {}) };

  const save = async () => {
    if (saving.current) return;
    const bad = on ? validateSchedule(formOf(next)) : null;
    if (bad) { setError(bad); return; }
    saving.current = true;
    setBusy(true); setError(null);
    try {
      for (const r of on ? asked : []) if (now.has(r.id) === inSummary(r)) await api.tellAtOnce(r.id, now.has(r.id));
      await api.saveSummary(on ? next : null);
      await s.reload();
      mini.ui.toast(on ? `One summary a day, at ${at}` : "Each routine tells you when it runs");
      onChanged();
      onClose();
    } catch (e) { setError(explain(e)); setBusy(false); saving.current = false; }
  };

  return (
    <Dialog title="Daily summary" width={440} onClose={() => { if (!saving.current) onClose(); }}
      sub="One message a day about the runs that went well. A run that fails or waits for you still tells you at once."
      footer={<><Button onClick={onClose} disabled={busy}>Cancel</Button><Button kind="primary" onClick={() => void save()} disabled={busy}>{busy ? "Saving…" : "Save"}</Button></>}>
      <div class="ds">
        <div class="ds-switch"><span aria-hidden="true">Tell me in one summary a day</span><Toggle on={on} label="Tell me in one summary a day" onChange={setOn} /></div>
        {on && <TimeField label="At" value={at} onInput={setAt} />}
        {on && asked.length > 0 && (
          <div class="ds-now" role="group" aria-labelledby={asks}>
            <div class="lbl" id={asks}>Still tell me at once about</div>
            {asked.map((r) => <Checkbox key={r.id} checked={now.has(r.id)} label={r.label} onChange={(v) => setNow((was) => { const set = new Set(was); if (v) set.add(r.id); else set.delete(r.id); return set; })} />)}
          </div>
        )}
        {error && <div class="rc-err" role="alert">{error}</div>}
      </div>
    </Dialog>
  );
}
