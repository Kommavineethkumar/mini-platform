// Labs, "Run by itself": turning it on, what would stop it, and how it stands.
import { Banner, Button, Dialog, Icon, Select, Spinner } from "@mini/kit";
import { useState } from "preact/hooks";
import { changesData } from "../core/compare";
import { dayWord } from "../core/history";
import type { Collection } from "../core/types";
import { EVERY, blockers, everyWords } from "../core/watch";
import type { Tests } from "../model";

/** "Passed 10:42. Next about 11:42." */
export function standing(m: Tests, id: string): string {
  const w = m.state.watches[id], next = m.state.times[id]?.next, now = Date.now(), hour = (at: number) => new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(at);
  if (!w) return "";
  if (w.stopped) return `Stopped ${dayWord(w.stopped.at, now)}. ${w.stopped.why}.`;
  return `${w.last.ok ? "Passed" : `${w.last.total - w.last.passed} of ${w.last.total} failed`} ${dayWord(w.last.at, now)}.${w.held && w.held.at > w.last.at ? ` Not run ${dayWord(w.held.at, now)}. ${w.held.why}.` : ""}${next ? ` Next about ${hour(next)}${next - now > 12 * 3_600_000 ? " tomorrow" : ""}.` : ""}`;
}
export const WatchLine = ({ m, id }: { m: Tests; id: string }) => (m.state.labs.watch && m.state.watches[id] ? <p class="ts-hint ts-by-itself">By itself: {standing(m, id)}</p> : null);

export function WatchDialog({ m, set, onClose }: { m: Tests; set: Collection; onClose: () => void }) {
  const w = m.state.watches[set.id], on = !!w && !w.stopped, { sets } = m.state.values, trying = m.state.trying?.set === set.id ? m.state.trying : undefined;
  const [every, setEvery] = useState(w?.every ?? 60), [values, setValues] = useState((sets.some((s) => s.id === w?.set) ? w?.set : undefined) ?? m.activeSet()?.id ?? ""), chosen = sets.find((s) => s.id === values);
  const stops = on ? [] : blockers(set, chosen), pages = set.requests.filter((r) => r.page).length, reads = set.requests.some((r) => !r.page && !changesData(r)), empty = pages === set.requests.length, onlyChanges = stops.length > 0 && stops.every((s) => s.changes) && reads;
  const close = () => { m.watching.leave(); onClose(); }, paces = EVERY.map((e) => ({ value: String(e.minutes), label: e.label }));
  const go = async () => { if (await m.watching.turnOn(set, every, values || undefined)) { onClose(); m.say(`${set.name} runs by itself now`); } };
  return (
    <Dialog title="Run by itself" sub="It runs while Mini is open. You are told when it starts failing and when it works again, and nothing in between." width={500} onClose={close}
      footer={on ? <><Button kind="ghost" onClick={() => { void m.watching.turnOff(set.id); onClose(); }}>Turn off</Button><span class="ts-gap" /><Button kind="primary" onClick={close}>Done</Button></>
        : <><Button onClick={close}>{stops.length || empty ? "Close" : "Cancel"}</Button>{onlyChanges ? <Button kind="primary" icon="copy" onClick={() => { m.watching.copyThatReads(set); onClose(); }}>Make a copy without {stops.length === 1 ? "it" : "them"}</Button> : <Button kind="primary" disabled={stops.length > 0 || empty || !!trying?.live || m.busy()} onClick={() => void go()}>{trying?.live ? "Trying it" : trying ? "Try again" : "Try it and turn on"}</Button>}</>}>
      <div class="ts-open">
        {w?.stopped && !trying && <Banner tone="warn" role="note" title="It stopped.">{w.stopped.why}.</Banner>}
        {on && <p>{standing(m, set.id)}</p>}
        {empty ? <p class="ts-hint">Page checks need the Browser open, so they do not run by themselves, and there is nothing else in this collection.</p> : <>
          <div class="ts-two">
            <Select label="How often" value={String(on ? w.every : every)} options={paces} disabled={!!trying?.live} onChange={(v) => { setEvery(Number(v)); if (on) void m.watching.pace(set.id, Number(v)); }} />
            {sets.length > 1 && !on && <Select label="With the values of" value={values} options={sets.map((s) => ({ value: s.id, label: s.name || "Set without a name" }))} disabled={!!trying?.live} onChange={setValues} />}
          </div>
          {stops.length > 0 && <div class="ts-left"><h3>It cannot run by itself like this</h3><ul>{stops.slice(0, 6).map((s) => <li key={s.id}><Icon name={s.changes ? "edit" : "info"} size={13} /><span><b>{s.name}</b> {s.why}.</span></li>)}</ul>{stops.length > 6 && <p class="ts-hint">And {stops.length - 6} more.</p>}{onlyChanges && <p class="ts-hint">With nobody there, only requests that read are sent.</p>}</div>}
          {trying?.live && <p class="ts-wait" role="status"><Spinner size={13} />Sending every request once. If Mini asks you something, choose Always allow.</p>}
          {!trying?.live && !!trying?.why.length && <div role="alert" class="ts-left"><h3>Not turned on</h3><ul>{trying.why.map((x) => <li key={x}><Icon name="info" size={13} /><span>{x}</span></li>)}</ul></div>}
          {!on && !stops.length && !trying && <p class="ts-hint">Every request is sent once now, while you are here, so Mini can ask you whatever it needs to. A failure is tried again after a few seconds before you are told.</p>}
          {on && sets.length > 1 && <p class="ts-hint">With the values of {sets.find((s) => s.id === w.set)?.name ?? "a set that is gone"}.</p>}
          {pages > 0 && <p class="ts-hint">{pages === 1 ? "The page check is" : `The ${pages} page checks are`} left out: {pages === 1 ? "it needs" : "they need"} the Browser open.</p>}
        </>}
      </div>
    </Dialog>
  );
}
export const watchChip = (m: Tests, id: string): string | undefined => { const w = m.state.watches[id]; return !w ? undefined : w.stopped ? "Stopped" : everyWords(w.every); };
