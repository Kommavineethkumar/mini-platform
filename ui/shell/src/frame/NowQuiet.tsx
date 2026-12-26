// Quiet time in "Right now" (state/quietHour.ts; docs/design/right-now.md): one line that starts it or says how long is left, and the
// side of the panel with every length, a time that is typed, and the apps that may still come through. What was held is the account's
// (QuietHour.tsx), which opens by itself when it ends.
import { useState } from "preact/hooks";
import { Button, Icon, IconButton, Toggle } from "@mini/kit";
import { AppIcon } from "../pages/common/ui";
import { labQuiet } from "../state/labSignals";

import { nowList, quietLeft } from "../state/now";
import { dndThrough, letThrough } from "../state/proactive";
import { endQuiet, moreQuiet, quietAccount, quietLog, quietNow, quietRun, showQuietAccount, startQuietUntil } from "../state/quietHour";
import { quietChoices } from "../state/quietHourModel";
import { dndEndText } from "../state/proactiveModel";
import { apps } from "../state/store";
import { dndTyped } from "./palette/dndTyped";

const heldNow = (): number => quietLog.value.filter((e) => e.outcome === "held").length;
export const heldText = (n: number): string => (n ? `${n} held back` : "Nothing held back yet");

/** The foot of the panel while it is off, and a card at its top while it is on. */
export function QuietLine({ onMore }: { onMore: () => void }) {
  if (!labQuiet.value || quietRun.value) return null;
  const now = Date.now(), at = (id: string) => quietChoices(Date.now()).find((c) => c.id === id)?.endsAt ?? now;
  return (
    <div class="now-start" role="group" aria-label="Quiet time">
      <span class="now-start-t"><Icon name="moon" size={14} />Quiet</span>
      <Button size="sm" label="Quiet for 1 hour" onClick={() => void startQuietUntil(at("60"))}>1 hour</Button>
      <Button size="sm" label="Quiet until tomorrow" onClick={() => void startQuietUntil(at("tomorrow"))}>Until tomorrow</Button>
      <Button size="sm" label="More about quiet time" onClick={onMore}>More…</Button>
    </div>
  );
}
export function QuietCard({ onMore }: { onMore: () => void }) {
  const run = quietRun.value;
  if (!labQuiet.value || !run) return null;
  return (
    <section class="now-quiet" aria-label="Quiet time">
      <span class="now-lead" data-tone="violet"><Icon name="moon" size={18} /></span>
      <div class="now-quiet-t"><b>Quiet {dndEndText(run.endsAt, quietNow.value)}</b><span>{[`${quietLeft(run.endsAt - quietNow.value)} left`, heldText(heldNow())].join(" · ")}</span></div>
      <div class="now-acts">
        <Button size="sm" onClick={() => void moreQuiet(30 * 60_000)}>30 min more</Button>
        <Button size="sm" onClick={onMore}>Who comes through</Button>
        <Button size="sm" onClick={() => void endQuiet("you")}>End now</Button>
      </div>
    </section>
  );
}

export function QuietSide({ onBack, onClose }: { onBack: () => void; onClose: () => void }) {
  const run = quietRun.value, [typed, setTyped] = useState(""), now = Date.now(), letIn = dndThrough.value;
  const on = nowList.value.flatMap((s) => s.items).find((x) => x.group === "next" && x.at !== undefined && x.at <= now && x.end !== undefined && x.end > now);
  const said = dndTyped(typed.trim().toLowerCase(), now), time = said && said !== "more" ? said : null;
  const go = (endsAt: number) => { void startQuietUntil(endsAt).then((ok) => { if (ok) onBack(); }); };
  const start = (e: Event) => { e.preventDefault(); if (time) go(time.value.startsWith("ms:") ? Date.now() + Number(time.value.slice(3)) : Number(time.value.slice(6))); };
  // Only an app that can send notices has anything to let through. Those let through stand first.
  const able = apps.value.filter((a) => a.enabled && a.manifest.capabilities?.some((c) => c.id === "notify")).sort((a, b) => Number(letIn.has(b.id)) - Number(letIn.has(a.id)) || a.manifest.name.localeCompare(b.manifest.name));
  return (
    <div class="now">
      <div class="now-head">
        <IconButton icon="left" label="Back" onClick={onBack} />
        <div class="now-title"><h2>Quiet time</h2><p>{run ? `On ${dndEndText(run.endsAt, quietNow.value)}` : "Mini holds notices back, then shows you all of them"}</p></div>
        <IconButton icon="x" label="Close" onClick={onClose} />
      </div>
      <div class="now-scroll">
        {!run && (
          <>
            <div class="now-lengths">{quietChoices(now, on && { title: on.title, end: on.end as number }).map((c) => <Button key={c.id} onClick={() => go(quietChoices(Date.now(), on && { title: on.title, end: on.end as number }).find((x) => x.id === c.id)?.endsAt ?? c.endsAt)}>{c.label}</Button>)}</div>
            <form class="now-tell now-typed" onSubmit={start}>
              <input class="inp" value={typed} aria-label="Another time" placeholder="45 min, or until 6pm" onInput={(e) => setTyped(e.currentTarget.value)} />
              <Button kind="primary" type="submit" disabled={!time}>Start</Button>
            </form>
            {typed.trim() && !time && said !== "more" && <p class="now-hint" role="status">Try “45 min” or “until 6pm”, up to a day.</p>}
          </>
        )}
        <section class="now-sec" aria-label="Who comes through">
          <h3 class="now-h">Who comes through</h3>
          <p class="now-hint">Urgent alerts, and what a running task waits on, always do. Do Not Disturb goes by this list too.</p>
          <ul class="now-list is-old">{able.map((a) => (
            <li key={a.id} class="now-old"><AppIcon appId={a.id} name={a.manifest.name} size={20} /><span class="now-t now-hid">{a.manifest.name}</span><Toggle label={`Let ${a.manifest.name} through`} on={letIn.has(a.id)} onChange={(v) => void letThrough(a.id, v)} /></li>
          ))}</ul>
        </section>
      </div>
      {!run && quietAccount.value && <div class="now-foot"><Button size="sm" kind="ghost" onClick={() => { onClose(); showQuietAccount(); }}>What the last one held</Button></div>}
    </div>
  );
}
