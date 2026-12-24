// Focus dims the world (labs.focusdim): the band chip while a block runs (with its soft dot), its row in the Controls menu, the
// start sheet (which pane stays lit, how long, how dark, one pane lit) and the digest when the block ends. The digest lists what
// waited with one press to open each: a request opens its review, an inbox row opens what it is about, a notice opens the pane
// that raised it. Nothing here answers anything; a press only opens.
import { useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Icon, MenuItem, Radio } from "@mini/kit";
import { labFocusDim } from "../state/labSignals";
import {
  endFocus, focusDigest, focusDigestOpen, focusDigestShown, focusLog, focusNow, focusPrefs, focusRun, focusSheetOpen, focusWaiting, openFocusSheet,
  runDigestAction, setFocusPrefs, showFocusDigest, startFocus,
} from "../state/focusDim";
import {
  chipLabel, chipText, digestHeadline, FOCUS_END_TEXT, FOCUS_LENGTHS, FOCUS_REQUEST_TEXT, focusEntryAction, heldCount, hm, minutesText,
  pickLit, SCRIM_MAX, SCRIM_MIN, type FocusDigest, type FocusEntry,
} from "../state/focusDimModel";
import { glanceAudience } from "../state/glanceSafeStore";
import { glanceNotice, glanceRequest } from "../state/glanceSafe";
import { activeWorkspaceId, focusedId, focusView, itemTitle, layout, reviewRequestId } from "../state/store";
import { openInboxItem } from "../state/inbox";
import { openOnStage } from "../state/stageMode";
import { focusFrontView } from "./focusReturn";
import { tidePane } from "./TideLine";
import "./focusDim.css";

/** The band chip while a block runs. Pressing it ends the block now (one press) and opens the digest. The soft dot says that
 *  something waits for you; it never moves and never raises a banner. */
export function FocusChip() {
  const run = focusRun.value;
  if (!labFocusDim.value || !run) return null;
  const held = heldCount(focusLog.value);
  const dots = focusWaiting.value.length;
  const left = run.endsAt == null ? "the Focus app's timer is paused" : `${minutesText(run.endsAt - focusNow.value)} left`;
  return (
    <button type="button" class="tb-chip tb-dnd-chip tb-focus-chip nodrag" data-testid="focus-chip" aria-pressed="true"
      title={`Focus block${run.endsAt != null ? ` until ${hm(run.endsAt)}` : ""} (${left}). ${run.litName ? `${run.litName} stays lit. ` : ""}Press to end it now and see what waited.`}
      aria-label={chipLabel(held, dots)} onClick={() => void endFocus("you")}>
      <Icon name="eye" size={12} />{chipText(run, held, hm)}
      {dots > 0 && <span class="fd-dot" data-testid="focus-dot" aria-hidden="true" />}
    </button>
  );
}

/** Rows for the Controls menu: start (opens the sheet), end now, or open the last digest. */
export function FocusMenuItems({ close }: { close: () => void }) {
  if (!labFocusDim.value) return null;
  const run = focusRun.value;
  if (run) {
    const held = heldCount(focusLog.value);
    return <MenuItem icon="eye" check sub={`${run.endsAt != null ? `Until ${hm(run.endsAt)}` : "Paused in Focus"} · ${held} held · press to end now`} onClick={() => { close(); void endFocus("you"); }}>Focus block</MenuItem>;
  }
  return (
    <>
      <MenuItem icon="eye" sub="Dim every pane but one and hold notices" onClick={() => { close(); openFocusSheet(); }}>Focus block…</MenuItem>
      {focusDigest.value && <MenuItem icon="history" indent={12} onClick={() => { close(); showFocusDigest(); }}>What waited during the last block</MenuItem>}
    </>
  );
}

const paneName = (id: string) => {
  const it = layout.value.items.find((i) => i.id === id);
  if (!it) return id;
  const t = itemTitle(it);
  return t.title ? `${t.app} · ${t.title}` : t.app;
};

/** The start sheet: the choices are kept on this device for next time. */
export function FocusSheetMount() {
  if (!labFocusDim.value || !focusSheetOpen.value || focusRun.value) return null;
  return <FocusSheet />;
}

function FocusSheet() {
  const p = focusPrefs.value;
  const panes = layout.value.items.filter((i) => i.slot === "pane" || i.slot === "dock");
  const [lit, setLit] = useState<string | null>(() => pickLit(layout.peek().items, null, focusedId.peek()));
  const [minutes, setMinutes] = useState(p.minutes);
  const close = () => { focusSheetOpen.value = false; };
  const start = () => { setFocusPrefs({ minutes }); startFocus({ minutes, lit }); };
  return (
    <Dialog title="Start a focus block" sub="Every other pane dims and notices wait for the end of the block. Mentions of you and approvals waiting for you show as a soft dot on the chip, never a banner." width={460} onClose={close}
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" onClick={start}>Start {minutes} min</Button></>}>
      <div class="fd-sheet" data-testid="focus-sheet">
        {panes.length > 0 && (
          <fieldset>
            <legend>Keep this pane lit</legend>
            {panes.map((it) => <Radio key={it.id} name="fd-lit" checked={lit === it.id} onChange={() => setLit(it.id)} label={paneName(it.id)} />)}
          </fieldset>
        )}
        <fieldset>
          <legend>How long</legend>
          <div class="fd-row">{FOCUS_LENGTHS.map((m) => <Radio key={m} name="fd-len" checked={minutes === m} onChange={() => setMinutes(m)} label={`${m} min`} />)}</div>
        </fieldset>
        <div>
          <label class="fd-label" for="fd-scrim">How dark the rest goes</label>
          <div class="fd-dial">
            <input id="fd-scrim" type="range" min={SCRIM_MIN} max={SCRIM_MAX} step={1} value={p.scrim} aria-valuetext={`${p.scrim} percent`}
              onInput={(e) => setFocusPrefs({ scrim: Number((e.currentTarget as HTMLInputElement).value) })} />
            <output for="fd-scrim">{p.scrim}%</output>
          </div>
        </div>
        <Checkbox checked={p.onePaneLit} onChange={(v) => setFocusPrefs({ onePaneLit: v })} label="One pane lit" sub="The sidebar dims too, so only the pane you chose stays bright." />
        <Checkbox checked={p.followFocusApp} onChange={(v) => setFocusPrefs({ followFocusApp: v })} label="Dim when the Focus app starts a block" sub="A block started in Focus dims the world for its timer, and ends with it." />
        <p class="fd-note">Nothing is sent and nobody is told you are focusing. Nothing that waits is answered for you. End the block any time from its chip.</p>
      </div>
    </Dialog>
  );
}

function shownText(e: FocusEntry): string {
  const a = glanceAudience.value;
  if (e.kind === "request") return glanceRequest({ summary: e.text, actor: e.from, kindLabel: "Request" }, a).text;
  return glanceNotice({ text: e.text, from: e.from === "Mini" ? undefined : e.from, private: e.private }, a).text;
}

/** One press to open what an entry is about: its review, its inbox row, or the pane that raised it. Null when there is nowhere. */
function opener(e: FocusEntry, d: FocusDigest, close: () => void): { label: string; run: () => void } | { why: string } | null {
  if (e.requestId) {
    if ((d.requestState[e.requestId] ?? "gone") !== "waiting") return null;
    return { label: "Review", run: () => { close(); reviewRequestId.value = e.requestId as string; } };
  }
  if (e.inboxKey) return { label: "Open", run: () => { close(); openInboxItem(e.inboxKey as string); } };
  const pane = tidePane(e.source, layout.value, activeWorkspaceId.value, e.from);
  if (!pane) return null;
  if ("why" in pane) return pane;
  return { label: "Open", run: () => { close(); openOnStage(() => focusView(pane.item)); focusFrontView(); } };
}

function Item({ e, d, close }: { e: FocusEntry; d: FocusDigest; close: () => void }) {
  const act = focusEntryAction(e, Date.now());
  const state = e.requestId ? d.requestState[e.requestId] ?? "gone" : null;
  const open = opener(e, d, close);
  return (
    <li class="fd-item" data-kind={e.kind} data-outcome={e.outcome}>
      <span class="fd-when">{hm(e.at)}</span>
      <div class="fd-what">
        <div><b>{e.from}</b>: {shownText(e)}</div>
        {e.outcome !== "held" && e.why && <div class="fd-why">{e.outcome === "through" ? `Came through: ${e.why}` : e.why}</div>}
        {state && <div class="fd-why">{FOCUS_REQUEST_TEXT[state]}</div>}
        {act && !act.live && <div class="fd-why">{act.why}</div>}
        {open && "why" in open && <div class="fd-why">{open.why}</div>}
      </div>
      {open && "run" in open && <Button size="sm" kind="ghost" onClick={open.run}>{open.label}</Button>}
      {act?.live && <Button size="sm" kind="ghost" onClick={() => runDigestAction(e)}>{e.action}</Button>}
    </li>
  );
}

function Section({ title, items, d, close, empty }: { title: string; items: FocusEntry[]; d: FocusDigest; close: () => void; empty: string }) {
  return (
    <section class="fd-sec" aria-label={title}>
      <h3>{title} <span class="fd-n">{items.length}</span></h3>
      {items.length ? <ul>{items.map((e) => <Item key={e.id} e={e} d={d} close={close} />)}</ul> : <p class="fd-note">{empty}</p>}
    </section>
  );
}

/** The digest of the last block, opened when it ends (and again from the Controls menu or the command bar). */
export function FocusDigestMount() {
  const d = focusDigestShown.value;
  if (!d || !focusDigestOpen.value || !labFocusDim.value) return null;
  const close = () => { focusDigestOpen.value = false; };
  const waited = d.entries.filter((e) => e.outcome === "dot");
  const held = d.entries.filter((e) => e.outcome === "held");
  const through = d.entries.filter((e) => e.outcome === "through");
  return (
    <Dialog title="While you were focused" sub={`${hm(d.startedAt)} to ${hm(d.endedAt)}${d.litName ? `, ${d.litName} lit` : ""}. ${FOCUS_END_TEXT[d.endedBy]}`} width={600} onClose={close}
      footer={<Button kind="primary" onClick={close}>Done</Button>}>
      <div class="fd-digest" data-testid="focus-digest">
        <p class="fd-head">{digestHeadline(d)}</p>
        <Section title="Waited for you" items={waited} d={d} close={close} empty="No mentions of you and no approvals waited." />
        <Section title="Held" items={held} d={d} close={close} empty="No notices were held." />
        {through.length > 0 && <Section title="Came through" items={through} d={d} close={close} empty="" />}
        {d.focusAppNote && <p class="fd-note">{d.focusAppNote}</p>}
        {d.dropped > 0 && <p class="fd-note">The digest was full, so the {d.dropped} oldest {d.dropped === 1 ? "entry is" : "entries are"} not listed.</p>}
        <p class="fd-note">Nothing here was answered, approved or declined for you, and nobody was told you were focusing. The digest stays on this device and is forgotten when Mini closes.</p>
      </div>
    </Dialog>
  );
}
