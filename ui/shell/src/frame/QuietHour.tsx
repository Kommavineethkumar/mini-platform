// Quiet hour (labs.quiet): the band chip while it runs, its rows in the Controls menu, and the account when it ends. The account
// lists everything the hour took in: what came through and why, what was held and from whom, what became of each held request
// (never answered for you), and the host's own count of app alerts that Do Not Disturb held.
import { Button, Dialog, Icon, MenuItem } from "@mini/kit";
import { labQuiet } from "../state/labSignals";
import { endQuiet, quietAccount, quietAccountOpen, quietLog, quietNow, quietRun, showQuietAccount, startQuiet } from "../state/quietHour";
import {
  accountHeadline, END_TEXT, entryAction, hm, QUIET_LENGTHS, REQUEST_STATE_TEXT, minutesText,
  type QuietAccount, type QuietEntry,
} from "../state/quietHourModel";
import { glanceAudience } from "../state/glanceSafeStore";
import { glanceNotice, glanceRequest } from "../state/glanceSafe";
import { reviewRequestId } from "../state/store";
import "./quietHour.css";

const heldCount = (log: readonly QuietEntry[]) => log.filter((e) => e.outcome === "held").length;

/** The band chip while an hour runs. Pressing it ends the hour now and opens the account. */
export function QuietChip() {
  const run = quietRun.value;
  if (!labQuiet.value || !run) return null;
  const held = heldCount(quietLog.value);
  const left = minutesText(run.endsAt - quietNow.value);
  return (
    <button type="button" class="tb-chip tb-dnd-chip tb-quiet-chip nodrag" data-testid="quiet-chip" aria-pressed="true"
      title={`Quiet hour until ${hm(run.endsAt)} (${left} left). ${held} held so far. Press to end it now and see what was held.`}
      aria-label={`End quiet hour now. ${held} held so far.`} onClick={() => void endQuiet("you")}>
      <Icon name="clock" size={12} />Quiet · {hm(run.endsAt)}{held ? ` · ${held} held` : ""}
    </button>
  );
}

/** Rows for the Controls menu: start (with a length), end now, or open the last account. `pick` shows the lengths. */
export function QuietMenuItems({ close, pick, onPick }: { close: () => void; pick: boolean; onPick: () => void }) {
  if (!labQuiet.value) return null;
  const run = quietRun.value;
  if (run) {
    const held = heldCount(quietLog.value);
    return <MenuItem icon="clock" check sub={`Until ${hm(run.endsAt)} · ${held} held · press to end now`} onClick={() => { close(); void endQuiet("you"); }}>Quiet hour</MenuItem>;
  }
  return (
    <>
      {pick
        ? QUIET_LENGTHS.map((l) => <MenuItem key={l.id} icon="clock" indent={12} onClick={() => { close(); void startQuiet(l.minutes); }}>{l.label}</MenuItem>)
        : <MenuItem icon="clock" sub="Do Not Disturb, then an account of what was held" onClick={onPick}>Quiet hour…</MenuItem>}
      {quietAccount.value && !pick && <MenuItem icon="history" indent={12} onClick={() => { close(); showQuietAccount(); }}>What the last quiet hour held</MenuItem>}
    </>
  );
}

function shownText(e: QuietEntry): string {
  const a = glanceAudience.value;
  if (e.kind === "request") return glanceRequest({ summary: e.text, actor: e.from, kindLabel: "Request" }, a).text;
  return glanceNotice({ text: e.text, from: e.from === "Mini" ? undefined : e.from, private: e.private }, a).text;
}

/** Run a held notice's action once; the row then drops the button. */
function runAction(a: QuietAccount, e: QuietEntry): void {
  // The recap can stay open past a deadline; an old button must not run an expired action.
  if (!entryAction(e, Date.now())?.live) {
    if (quietAccount.peek() === a) quietAccount.value = { ...a };
    return;
  }
  e.onAction?.();
  quietAccount.value = { ...a, entries: a.entries.map((x) => { if (x !== e) return x; const { action: _a, onAction: _o, actionUntil: _u, ...rest } = x; return rest; }) };
}

function Row({ e, a, close }: { e: QuietEntry; a: QuietAccount; close: () => void }) {
  // The existing visible quiet clock also refreshes the recap's expiry labels, without a press.
  void quietNow.value;
  const act = entryAction(e, Date.now());
  const state = e.requestId ? a.requestState[e.requestId] ?? "gone" : null;
  return (
    <li class="qh-row" data-kind={e.kind} data-outcome={e.outcome}>
      <span class="qh-when">{hm(e.at)}</span>
      <div class="qh-what">
        <div><b>{e.from}</b>: {shownText(e)}</div>
        {e.why && <div class="qh-why">Why it came through: {e.why}</div>}
        {e.kind === "missed" && <div class="qh-why">Raised before the hour began; it ran out while you were away, so it is here instead of in the missed-notices line.</div>}
        {state && <div class="qh-why">{REQUEST_STATE_TEXT[state]}</div>}
        {act && !act.live && <div class="qh-why">{act.why}</div>}
      </div>
      {state === "waiting" && <Button size="sm" kind="ghost" onClick={() => { close(); reviewRequestId.value = e.requestId as string; }}>Review</Button>}
      {act?.live && <Button size="sm" kind="ghost" onClick={() => runAction(a, e)}>{e.action}</Button>}
    </li>
  );
}

function Section({ title, items, a, close, empty }: { title: string; items: QuietEntry[]; a: QuietAccount; close: () => void; empty: string }) {
  return (
    <section class="qh-sec" aria-label={title}>
      <h3>{title} <span class="qh-n">{items.length}</span></h3>
      {items.length ? <ul>{items.map((e) => <Row key={e.id} e={e} a={a} close={close} />)}</ul> : <p class="qh-empty">{empty}</p>}
    </section>
  );
}

/** The account of the last hour, opened when it ends (and again from the Controls menu or the command bar). */
export function QuietAccountMount() {
  const a = quietAccount.value;
  if (!a || !quietAccountOpen.value) return null;
  const close = () => { quietAccountOpen.value = false; };
  const through = a.entries.filter((e) => e.outcome === "through");
  const held = a.entries.filter((e) => e.outcome === "held");
  return (
    <Dialog title="While you were quiet" sub={`${hm(a.startedAt)} to ${hm(a.endedAt)}. ${END_TEXT[a.endedBy]}`} width={600} onClose={close}
      footer={<Button kind="primary" onClick={close}>Done</Button>}>
      <div class="qh-account" data-testid="quiet-account">
        <p class="qh-head">{accountHeadline(a)}</p>
        <Section title="Came through" items={through} a={a} close={close} empty="Nothing came through." />
        <Section title="Held back" items={held} a={a} close={close} empty="Nothing was held back." />
        <section class="qh-sec" aria-label="Held by Do Not Disturb">
          <h3>Held by Do Not Disturb</h3>
          {a.dndHeld === null
            ? <p class="qh-empty">Mini could not read the host's count of app alerts that Do Not Disturb held, so they are not listed here.</p>
            : a.dndHeld.length
              ? <ul>{a.dndHeld.map((d) => <li key={d.appId} class="qh-row"><div class="qh-what"><b>{d.name}</b>: {d.n} {d.n === 1 ? "alert" : "alerts"}</div></li>)}</ul>
              : <p class="qh-empty">No app alerts were held by Do Not Disturb.</p>}
          {!!a.dndHeld?.length && <p class="qh-note">The host keeps only a count of these, never what they said.</p>}
        </section>
        {a.dropped > 0 && <p class="qh-note">The account was full, so the {a.dropped} oldest {a.dropped === 1 ? "entry is" : "entries are"} not listed.</p>}
        <p class="qh-note">This is everything that reached Mini's notices, the missed-notices line and its requests during the hour. Requests were never answered for you. It stays on this device and is forgotten when Mini closes.</p>
      </div>
    </Dialog>
  );
}
