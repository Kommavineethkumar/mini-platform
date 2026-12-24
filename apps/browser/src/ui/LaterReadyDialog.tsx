// "Have a few pages ready": when, and how many. One step, with choices that suit most people already made. The time fields are the snooze
// picker's (kit WhenFields). The AI service is offered only where there is one, and stays off until the person ticks it.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Segmented, WhenFields, checkDraft, draftOf, type SnoozeDraft } from "@mini/kit";
import { dayOf } from "@mini/types/snoozeRepeat";
import { COUNT, COUNTS, readyAt, readySaid } from "../core/laterReady";
import { snoozeLabel } from "../core/snooze";
import { quietUntil, readPrefs } from "../core/updateSummary";
import { laterReady, laterReadyAsk, saveLaterReady, skipLaterReady, stopLaterReady } from "../laterReady";
import { mini } from "../mini";
import { useOcclusion } from "../tabActions";
import { planWatch } from "../watchPages";
import { useFocusBack } from "./focusFell";
import "./PageSetDialog.css";

export function LaterReadyDialog() {
  useOcclusion(true, "later-ready");
  const [was] = useState(() => laterReady.peek()), [now] = useState(() => Date.now());
  const [draft, setDraft] = useState<SnoozeDraft>(() => draftOf(now, was ? { until: readyAt(was), repeat: was.when } : { repeat: { at: "08:00" } }));
  const [count, setCount] = useState(was?.count ?? COUNT), [tell, setTell] = useState(was?.tell ?? true), [model, setModel] = useState(was?.model ?? false);
  const [hasModel, setHasModel] = useState(model);
  useEffect(() => { let on = true; planWatch("what the page is about").then((p) => { if (on && p.modelReady) setHasModel(true); }, () => {}); return () => { on = false; }; }, []);
  const [tried, setTried] = useState(false), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const pressed = useRef(false);
  useFocusBack(busy);
  const close = () => { if (!pressed.current) laterReadyAsk.value = false; };
  const run = async (work: () => Promise<unknown>, said: string | (() => string)) => {
    if (pressed.current) return;
    pressed.current = true;
    setBusy(true); setError("");
    const ok = await work().then(() => true, () => false);
    pressed.current = false;
    if (!ok) { setBusy(false); setError("That was not saved. Try again."); return; }
    laterReadyAsk.value = false;
    mini.ui.toast(typeof said === "string" ? said : said());
  };
  const check = checkDraft(draft, Math.max(now, Date.now()));
  const next = () => { const s = laterReady.peek(); return s ? snoozeLabel(readyAt(s), Date.now()) : ""; };
  const save = () => {
    const rule = check.ok ? check.repeat : null;
    if (!check.ok || !rule) { setTried(true); return; }
    void run(() => saveLaterReady({ when: rule, day: dayOf(check.until), count, tell, model }), () => { const s = laterReady.peek(); return `A few pages are ready ${s ? readySaid(s) : ""}. Next: ${next()}`; });
  };
  const quiet = check.ok ? quietUntil(check.until, readPrefs(mini.settings).quiet) : null;
  return (
    <Dialog title="Have a few pages ready" sub="Mini chooses them from Read later and keeps their words here, so they open at once, also offline." width={440} onClose={close}
      footer={<>
        {was && <Button kind="ghost" disabled={busy} onClick={() => void run(stopLaterReady, "Mini no longer chooses pages for you. Read later is as it was.")}>Stop choosing pages</Button>}
        <span style={{ flex: 1 }} />
        <Button disabled={busy} onClick={close}>Cancel</Button>
        <Button kind="primary" disabled={busy} onClick={save}>{was ? "Save changes" : "Set time"}</Button>
      </>}>
      <form class="ps-ask" noValidate onSubmit={(ev) => { ev.preventDefault(); if (!busy) save(); }}>
        {was && (
          <div class="ps-next">
            <span>Next: <strong>{snoozeLabel(readyAt(was), now)}</strong></span>
            <Button size="sm" disabled={busy} onClick={() => void run(skipLaterReady, () => `Skipped. Next: ${next()}`)}>Skip this time</Button>
          </div>
        )}
        <WhenFields draft={draft} onChange={(d) => { setDraft((old) => ({ ...old, ...d })); setTried(false); }} now={now} tried={tried} always />
        <div class="lr-count"><Segmented kind="choice" label="How many pages" value={String(count)} onChange={(v) => setCount(Number(v))} items={COUNTS.map((n) => ({ value: String(n), label: `${n} pages` }))} /></div>
        <Checkbox checked={tell} disabled={busy} onChange={setTell} label="Tell me when they’re ready" sub={tell && quiet !== null ? `Your quiet hours end at ${clockOf(quiet)}, so the notice comes then.` : undefined} />
        {hasModel && <Checkbox checked={model} disabled={busy} onChange={setModel} label="Let my AI service pick the line about each page" sub="It reads sentences of those pages. Without it you see their first lines." />}
        <ErrorNote error={error} />
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

const clockOf = (ms: number): string => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
