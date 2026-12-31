// The shell's built-in island (S5, CONTRACT § 5 and § 3.11): the presenter of last resort. It shows the same ordered activities the
// Island app would (state/islandActivities.ts), and is what the person sees when that app is not installed, is turned off or has stopped
// answering. When the Island app is live this renders only an empty slot (the app's box sits over it) and the shell's own "Mic in use" chip.
import { askedIn, inWords } from "../state/askedIn";
import { useMemo, useRef } from "preact/hooks";
import type { JSX } from "preact";
import { AppIcon, Breath, Button, Icon, IconButton, NeedsRing, ProgressLine, Shimmer, useExit, useFocusScope } from "@mini/kit";
import { KIND_ICON, compactText, DEFAULT_VISIBLE } from "@mini/sdk/activities";
import type { PresentedActivity } from "@mini/sdk/island";
import type { ApprovalRequest } from "@mini/types";
import { api } from "../api/client";
import { ISLAND_LABEL } from "../state/island";
import { activityNow, activityState, givenBack, routeAct } from "../state/islandActivities";
import { NOT_NOW } from "../state/handedLogic";
import { nameOf, presented } from "../state/islandPresented";
import { audienceContext } from "../state/audience";
import { glanceRequest, shields } from "../state/glanceSafe";
import { stainLabOn } from "../state/stainLab";
import { requestStainHint, stainOf } from "../state/trustModel";
import { StainHint } from "../pages/common/StainHint";
import { TipButton } from "./TipButton";
import { useStainCopies } from "./useStainCopies";
import { useStainPlaces } from "./useStainPlaces";
import { placesCountLine, readStainPlaces, rereadStainPlaces } from "../state/stainPlaces";
import { glanceAudience } from "../state/glanceSafeStore";
import { presenter } from "../state/islandWire";
import { askSentence, askerOf } from "../state/askWords";
import { mayAddHere, openAdd } from "../state/addOpen";
import { appById, dismissedRequests, islandEntries, islandOpen, launchable, livePending, reviewRequestId, navigate, topbarVoiceButton } from "../state/store";
import { labTide, labTideSnooze } from "../state/labSignals";
import { expiryText, snoozeLabel, snoozeRequest, snoozeState } from "../state/requestSnooze";
import { getPages } from "../state/pages";
import { forgetSettled, settledLines, settledShown, type SettledLine } from "../state/tideSettled";
import "./tideSettled.css";
import { TideCells } from "./tideCells";
import { IslandAnswerButtons, islandAnswerOf } from "./tideIsland";
import { askGoToFor, askGoToPress } from "./tideAskGoTo";
import { micActive, micBridge } from "./micRuntime";
import { startVoice, voiceAvailable } from "./voice/start";
import { dock, pillW, takeover } from "./voice/hostState";
import { routeEnv } from "./voice/routeEnv";
import { islandTailed } from "../state/pointerTailStore";
import { runEnding } from "../state/agentAttentionLogic";
import { labIslandControls } from "../state/labSignals";
import { CC_HINT } from "../state/islandControls";
import { ccOpen, ccPress, openControls, openEntry, pressAbort, pressCancel, pressEnd, pressMove, pressStart } from "../state/islandControlsStore";
import { IslandControls } from "./IslandControls";

/** The way into Voice where the island's own pill is not in the bar: its mic and its word, always both. */
function VoiceRest({ style }: { style?: JSX.CSSProperties }) {
  return (
    <TipButton class="island rest" data-testid="island-rest" data-glass="" data-glass-id="island-rest" data-glass-depth="1" aria-label="Start voice" tip="Start voice" onClick={() => startVoice("button")} style={style}>
      <Icon name="mic" size={13} /><span class="rest-label">Voice</span>
    </TipButton>
  );
}

const legacyState = (a: PresentedActivity) => a.legacy?.state ?? "";
const label = (a: PresentedActivity) => (a.legacy ? ISLAND_LABEL[(legacyState(a) as keyof typeof ISLAND_LABEL)] ?? "Working" : ({ progress: "Working", timer: "Timer", recording: "Recording", media: "Playing", agent: "Agent", download: "Downloading", call: "On a call", generic: "Activity" } as const)[a.kind]);
const live = (a: PresentedActivity) => !a.endedAt && !a.stale;
/** The activity's progress as a whole percent, or null when it has none. */
const pctOf = (a: PresentedActivity): number | null => (a.progress === undefined ? null : Math.round(Math.min(1, Math.max(0, a.progress)) * 100));
/**
 * Progress said in words for a button's name: the bars below sit inside buttons, whose content assistive tech flattens,
 * so they are drawn for the eye only and the button says the percent (unless what it already says holds it).
 */
const pctWords = (a: PresentedActivity, said: string): string => {
  const pct = pctOf(a);
  return pct === null || said.includes(`${pct}%`) ? "" : `, ${pct}% done`;
};

function Bar({ a }: { a: PresentedActivity }) {
  const total = 5;
  if (a.progress === undefined) return null;
  const done = Math.round(a.progress * total);
  return (
    <span aria-hidden="true" style={{ display: "inline-flex", gap: "var(--sp-05)", flex: "none" }}>
      {Array.from({ length: total }, (_, i) => <span style={{ width: 11, height: 3, borderRadius: "var(--r-2xs)", background: i < done ? "var(--ink)" : i === done ? "var(--agent)" : "var(--hair2)", transition: "background-color var(--dur-layout) var(--ease)" }} />)}
    </span>
  );
}

const tint = (t?: string) => (t === "ok" ? "var(--ok-ink)" : t === "warn" ? "var(--warn-ink, var(--agent-ink))" : t === "danger" ? "var(--danger-ink)" : "var(--agent-ink)");

function Face({ a, now }: { a: PresentedActivity | null; now: number }) {
  // Idle, the island is a quiet dot (SIMPLE_FIRST): the word "Mini" stays for screen readers and tests, not for the eye.
  if (!a) return <><Icon name="agent" size={13} /><span class="isl-idle-t sr-only">Mini</span></>;
  const ls = legacyState(a);
  if (ls === "needs") return <><NeedsRing><Breath still size={7} /></NeedsRing><span class="tx">{a.title}</span><span class="isl-act" style={{ color: "var(--agent-ink)", fontWeight: "var(--fw-medium)" }}>Review</span></>;
  if (ls === "listening") return <><span aria-hidden="true" style={{ width: 12, height: 12, borderRadius: "var(--r-round)", background: "radial-gradient(circle at 35% 35%,#ffd2a8,var(--agent))", flex: "none" }} /><span class="tx">{a.title || "Listening…"}</span></>;
  // A tick is for a run that got to its end; one that failed or was stopped has its own mark.
  if (ls === "done") {
    const how = runEnding(a.title).how;
    return <><span style={{ color: how === "done" ? "var(--ok-ink)" : how === "failed" ? "var(--danger-ink)" : "var(--muted)", display: "flex" }}><Icon name={how === "done" ? "check" : how === "failed" ? "warn" : "stop"} size={13} /></span><span class="tx">{a.title || "Done"}</span><span style={{ color: "var(--link)" }}>Open</span></>;
  }
  if (ls === "admin") return <><Icon name="org" size={13} /><span class="tx">{a.title}</span><span class="muted">{nameOf(a.appId)}</span></>;
  if (a.endedAt) return <><span style={{ color: tint(a.tint ?? "ok"), display: "flex" }}><Icon name={a.icon ?? "check"} size={13} /></span><span class="tx">{a.title}</span></>;
  const icon = a.compact?.icon ?? a.icon ?? KIND_ICON[a.kind];
  const text = compactText(a as never, now);
  return (
    <>
      {a.kind === "recording" || a.kind === "call"
        ? <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: "var(--r-round)", background: "var(--danger)", flex: "none", animation: "mic-rec 1.4s ease-in-out infinite" }} />
        : a.kind === "progress" || a.kind === "agent" || ls === "working" ? <Breath size={7} /> : <span style={{ color: tint(a.compact?.tint ?? a.tint), display: "flex" }}><Icon name={icon} size={13} /></span>}
      {live(a) && (a.kind === "progress" || a.kind === "agent" || ls === "working")
        ? <Shimmer style={{ fontWeight: "var(--fw-semibold)", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{a.title}</Shimmer>
        : <span class="tx" style={a.stale ? { opacity: 0.6 } : undefined}>{a.title}</span>}
      {text && <span class="num" style={{ color: tint(a.compact?.tint ?? a.tint), flex: "none" }}>{text}</span>}
      {a.progress !== undefined && live(a) && <span class="isl-line" aria-hidden="true"><ProgressLine value={a.progress} /></span>}
    </>
  );
}

/** The most copies lines one island row shows (Labs Stain, round eighty-six). */
export const ISLAND_COPIES_MAX = 2;

/**
 * Stain (Labs, round eighty-six): under a stained request's hint, the Agent's line of where else the run put the values the
 * request marks (frame/useStainCopies.ts, the same read-only ask as Mini's own card), asked again while the island's card
 * stays open. The hint names no value, so neither does this: each distinct line once, at most two. Words only, never a
 * control; nothing for another app's or a guest's request, or while the Agent gives no line.
 */
function IslandStainCopies({ r }: { r: ApprovalRequest }) {
  const values = useMemo(() => (stainOf(r)?.values ?? []).map((v) => v.value), [r]);
  const lines = useStainCopies(r, values, values.length > 0);
  const shown = lines ? [...new Set(lines.values())].slice(0, ISLAND_COPIES_MAX) : [];
  return <>{shown.map((line) => <span key={line} class="isl-need-copies" data-stain-copies="">{line}</span>)}</>;
}

/**
 * Stain (Labs, round one hundred and sixteen): under a stained request's hint, how many notes and files the Agent had put
 * the request's marked values into ("Went into 2 notes"), read once for the request with the same read-only ask as Mini's
 * own card (frame/useStainPlaces.ts). It names no value, note or file, as the hint names none; words only, never a control.
 * Mini's own card, from Review, shows the Opens.
 * Round one hundred and forty-six (round one hundred and forty-three's gap): when the view comes back while the island's card
 * stays open, the places are asked again the same way as on Mini's own card (state/stainPlaces.ts `rereadStainPlaces`, at most
 * once every 5 seconds, an older answer dropped) and only the count's words follow; the line is words only, so nothing takes
 * or moves the keyboard. With the lab off or a failed answer the count stays as it is.
 */
function IslandStainPlaces({ r }: { r: ApprovalRequest }) {
  const values = useMemo(() => stainOf(r)?.values ?? [], [r]);
  const places = useStainPlaces(r.id, values, values.length > 0, readStainPlaces, (asks) => rereadStainPlaces(asks));
  const line = places ? placesCountLine(places) : undefined;
  return line ? <span class="isl-need-copies" data-stain-places="">{line}</span> : null;
}

function openRequests() {
  islandOpen.value = false;
  if (getPages().some((p) => p.id === "requests")) navigate("requests");
  else if (livePending.value[0]) reviewRequestId.value = livePending.value[0].id;
}
const act = (op: string, a: PresentedActivity, action?: string) => { islandOpen.value = false; routeAct(routeEnv, op, a.key, action, activityState.value, islandEntries.value, audienceContext.peek()); };

function Row({ a, now }: { a: PresentedActivity; now: number }) {
  const t = compactText(a as never, now);
  const actions = a.endedAt ? [] : a.actions ?? [];
  const ended = !!a.endedAt && a.tint === "danger"; // it stopped short: its last words say so in ink as well
  // An entry of Mini's own shows its own icon and words: "Mini" in front, and a status its title already says, would only push the words out.
  const own = a.appId.startsWith("core"), status = a.stale ? "Out of date" : own && (!t || a.title.includes(t)) ? "" : t || label(a);
  // "Not now" puts it away already: a cross beside it would be the same button twice.
  const away = (!a.legacy || !own) && !(own && actions.some((x) => x.id === NOT_NOW));
  const said = `${nameOf(a.appId)}: ${a.title}${a.subtitle ? ` · ${a.subtitle}` : ""}${status && `, ${status}`}`;
  return (
    <div class="isl-act" data-kind={a.kind} data-stale={a.stale || undefined}>
      <button type="button" class="isl-run" aria-label={`${said}${pctWords(a, said)}`} onClick={() => { if (labIslandControls.peek()) openEntry(a.key, a.appId); else act("open", a); }} style={{ border: 0, background: "transparent", padding: 0, textAlign: "left", flex: actions.length ? "1 1 50%" : 1, minWidth: 0 }}>
        <span style={{ color: "var(--agent)", display: "flex" }}>{own ? <Icon name={a.icon ?? KIND_ICON[a.kind]} size={14} /> : <AppIcon src={api.iconUrl(a.appId)} size={14} fallback={a.icon ?? KIND_ICON[a.kind]} />}</span>
        {!own && <span dir="auto" style={{ fontWeight: "var(--fw-semibold)", minWidth: 0, maxWidth: "50%", flex: "none", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{nameOf(a.appId)}</span>}
        <Bar a={a} />
        <span class={own || ended ? undefined : "muted"} style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textAlign: own ? "left" : "right", color: ended ? "var(--danger-ink)" : undefined }}>{a.title}{a.subtitle ? <span class="muted"> · {a.subtitle}</span> : ""}</span>
        {status && <span style={{ fontSize: "var(--fs-meta)", flex: "none", color: live(a) ? "var(--agent-ink)" : "var(--muted)" }}>{status}</span>}
      </button>
      {(actions.length > 0 || away) && (
        // One group, so a long title moves all of it to the next line and never only the last button.
        <span class="isl-tools">
          {actions.map((x) => <Button key={x.id} size="sm" disabled={x.disabled} onClick={() => act("action", a, x.id)}>{x.label}</Button>)}
          {away && <IconButton icon="x" label={`Dismiss ${a.title}`} onClick={() => { routeAct(routeEnv, "dismiss", a.key, undefined, activityState.value, islandEntries.value); }} />}
        </span>
      )}
      {a.expanded?.body && <div class="isl-body muted">{a.expanded.body}</div>}
      {a.expanded?.rows?.map((r) => <div class="isl-kv" key={r.label}><span class="muted">{r.label}</span><span>{r.value}</span></div>)}
    </div>
  );
}

/** Tide: what became of a request this window was showing, when it was settled away from it (answered on the phone or by
 *  an admin, or lapsed). It only shows; the button only opens Requests, and the close only forgets the line. While anyone
 *  else may be looking the line says only where it was settled. */
function SettledRow({ l, short, page }: { l: SettledLine; short: boolean; page: boolean }) {
  return (
    <div class="isl-settled" data-how={l.how}>
      <span class="isl-settled-icon" data-icon={l.icon} aria-hidden="true"><Icon name={l.icon} size={13} /></span>
      <span class="isl-settled-text">{short ? l.short : l.text}</span>
      {page && <Button size="sm" onClick={() => { islandOpen.value = false; navigate(`requests/${l.id}`); }}>Show in Requests</Button>}
      <IconButton icon="x" label="Forget this line" onClick={() => { forgetSettled(l.id); }} />
    </div>
  );
}

function Card() {
  const ref = useRef<HTMLDivElement>(null);
  useFocusScope(ref, { onEscape: () => { islandOpen.value = false; }, trap: true });
  useExit(ref); // closing leaves a fading copy that shrinks back toward the island (kit exit.ts, motion.css)
  const list = presented();
  const top = list[0] ?? null;
  // Requests have rows of their own below. Everything else Mini itself says here (a timer, a hand-over, who follows you) keeps its
  // row, because that is where its buttons are.
  const rows = list.filter((a) => a.appId !== "core.requests");
  // Requests wait for an answer (labs.tidesnooze, with Tide): a request is never put away here either. "Not now" becomes
  // Snooze (its toast leaves for ten minutes; the row stays), and an earlier "Not now" no longer hides a request.
  const asks = labTide.value && labTideSnooze.value;
  const pending = livePending.value.filter((r) => asks || !dismissedRequests.value.has(r.id)).slice(0, 4);
  const more = livePending.value.length - pending.length;
  const now = activityNow.value;
  // Tide: requests settled away from this window keep a line here for a while (state/tideSettled.ts). Read from the wall
  // clock, as the snooze words are; a request that is waiting again (the same id) is shown as waiting, not settled.
  const settled = labTide.value ? settledShown(settledLines.value, Date.now()).filter((l) => !livePending.value.some((r) => r.id === l.id)) : [];
  const settledPage = settled.length > 0 && getPages().some((p) => p.id === "requests");
  /** Snooze never runs past the request's expiry ("Snooze 6 min"), and is not offered when it expires too soon. */
  // Read from the wall clock: the activity clock only moves with activity.
  const snoozeWords = (r: { expiresAt?: number | null }) => snoozeLabel(Date.now(), r.expiresAt);
  const seenOf = (r: ApprovalRequest) => glanceRequest({ summary: askSentence(r), actor: askerOf(r) ?? (r.appId ? nameOf(r.appId) : "Mini"), kindLabel: r.kind }, glanceAudience.value);
  /** Tide: how soon a request expires, once that is near, as the toast says it (it only shows; not while someone else may
   *  be looking, as in the toast). */
  /** Labs Stain: "Carries a value from …" under a request that carries a value a page showed (never while someone else may
   *  be looking, as the text above). It only shows; the row's buttons are the same. */
  const stainLab = stainLabOn.value;
  const stainOf = (r: ApprovalRequest) => (r.kind === "question" ? undefined : requestStainHint(r, stainLab));
  /** Which of the Agent's chats or bots asks (state/askedIn.ts). */
  const fromText = (r: ApprovalRequest) => { const from = inWords(askedIn(r)); return from ? <span class="muted"> {from}</span> : null; };
  const soonText = (r: { expiresAt?: number | null }) => {
    const soon = labTide.value ? expiryText(Date.now(), r.expiresAt) : undefined;
    return soon ? <span class="muted"> · {soon}</span> : null;
  };
  return (
    <>
      <div class="isl-scrim" aria-hidden="true" onClick={() => { islandOpen.value = false; }} />
      <div ref={ref} tabIndex={-1} class="island-card" role="dialog" aria-label="Activity">
        <div style={{ display: "flex", alignItems: "flex-start", gap: "var(--sp-25)" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: "var(--fs-sm)", fontWeight: "var(--fw-semibold)", color: top && live(top) ? "var(--agent-ink)" : "var(--muted)" }}>{top ? label(top) : "All quiet"}</div>
            {!(top && rows.length === 1 && rows[0] === top) && <div style={{ fontSize: "var(--fs-body)", marginTop: "var(--sp-05)", letterSpacing: "var(--track-title)" }}>{top ? top.title || nameOf(top.appId) : "Nothing is running. Runs and requests will show up here."}</div>}
          </div>
          <IconButton icon="x" label="Close" onClick={() => { islandOpen.value = false; }} />
        </div>
        {rows.map((a) => <Row key={a.key} a={a} now={now} />)}
        {pending.map((r, place) => { const seen = seenOf(r), hint = seen.reduced ? undefined : stainOf(r);
          // Tide: the card's four cells under the summary, and Deny and Approve in place of Review only beside them
          // (frame/tideIsland.tsx, the toast's own rule; never while someone else may be looking).
          const quick = islandAnswerOf(r, labTide.value, seen.inPlace && !seen.reduced);
          // Tide: Go to the pane the request came from, when it is on screen and not in front (frame/tideAskGoTo.ts). Only
          // the press moves focus and closes the card; nothing is answered and the request keeps waiting.
          const go = labTide.value ? askGoToFor(r, seen.inPlace && !seen.reduced) : null;
          // Snoozed already: the row says so, as the Missed notices tray does, and does not offer it again.
          const away = asks && snoozeState(r.id) === "snoozed";
          return (
          <div class="isl-need" key={r.id} data-tide-answer={quick ? "" : undefined}>
            <NeedsRing><Breath still size={7} /></NeedsRing>
            <span class="isl-need-body">
              <span class="s"><b>Needs you:</b> {seen.text}{!seen.reduced && fromText(r)}{!seen.reduced && soonText(r)}{away && <span class="muted"> · Snoozed</span>}</span>
              {quick && <TideCells line={quick.line} />}
              {hint && <StainHint text={hint} class="isl-need-stain" />}
              {hint && <IslandStainCopies r={r} />}
              {hint && <IslandStainPlaces r={r} />}
            </span>
            {go && <Button size="sm" kind="ghost" class="isl-need-goto" onClick={() => { if (askGoToPress(r.id)) islandOpen.value = false; }}>{go.label}</Button>}
            {asks
              ? !away && snoozeWords(r) && <Button size="sm" onClick={() => { if (snoozeRequest(r.id, livePending.peek().map((x) => x.id), Date.now(), r.expiresAt)) islandOpen.value = false; }}>{snoozeWords(r)}</Button>
              : <Button size="sm" onClick={() => { dismissedRequests.value = new Set([...dismissedRequests.value, r.id]); }}>Not now</Button>}
            {quick
              ? <IslandAnswerButtons r={r} answer={quick} place={place} go={!!go} />
              : <Button size="sm" kind="primary" onClick={() => { islandOpen.value = false; reviewRequestId.value = r.id; }}>Review</Button>}
          </div>
        ); })}
        {settled.map((l) => <SettledRow key={l.id} l={l} short={shields(glanceAudience.value)} page={settledPage} />)}
        {more > 0 && <button type="button" class="btn ghost sm" onClick={openRequests} style={{ alignSelf: "flex-start", color: "var(--muted)" }}>{more} more waiting. Open requests</button>}
        <button type="button" class="btn ghost sm isl-all" onClick={() => { islandOpen.value = false; navigate("progress"); }}>See everything in progress</button>
        {mayAddHere.value && <button type="button" class="btn ghost sm isl-all" onClick={() => { islandOpen.value = false; openAdd(); }}>Add to an app</button>}
        {labIslandControls.value && (
          // One island as a controller (labs.islandcc): the visible way in, beside the hint that a press and hold opens it too.
          <div class="isl-cc-foot" style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", fontSize: "var(--fs-sm)" }}>
            <span class="muted" style={{ flex: 1 }}>Hold the island, or hold Enter on it, for controls.</span>
            <Button size="sm" icon="gear" onClick={() => { openControls(); }}>Controls</Button>
          </div>
        )}
      </div>
    </>
  );
}

export function IslandView() {
  const list = presented();
  const shown = list.slice(0, DEFAULT_VISIBLE), more = Math.max(0, list.length - DEFAULT_VISIBLE);
  const e = shown[0] ?? null;
  // The Voice button can be hidden in Settings › Appearance › Top bar (SET-09); the talk shortcut still starts Voice, and
  // "Mic in use" always shows.
  const voice = topbarVoiceButton.value && (voiceAvailable() || launchable.value.some((a) => a.id.split(".").pop() === "voice"));
  const open = islandOpen.value;
  const mic = micActive.value;
  const micWho = mic ? appById.value.get(mic.appId)?.manifest.name ?? mic.appId : "";
  const text = e ? `${label(e)}: ${e.title}` : "Mini is idle";
  const byApp = presenter.value === "app";
  const now = activityNow.value;
  // Pointer tail (labs.pointertail): while the window is focused (and not on touch) the tail is the status, so the island's
  // pill steps aside; Voice, "Mic in use" and the live region below stay. Unfocused, the island is the status again, unless
  // there is none to give: then the bar has Voice alone, as before.
  // One island as a controller (labs.islandcc): while the island is pressed or its control centre is open, it stays where it
  // is (a press on an unfocused window focuses it, which would otherwise hand the status to the Pointer tail mid-press).
  const cc = labIslandControls.value;
  const ccUp = cc && ccOpen.value;
  const press = cc ? ccPress.value : "idle";
  const tail = !byApp && islandTailed.value && !ccUp && press === "idle";
  // With the Island app presenting, its docked pill steps aside the same way (frame/voice/IslandHost.tsx); the shell's quiet
  // Voice pill stands in for it, so Voice is still one press away.
  const appTailed = byApp && islandTailed.value && press === "idle" && takeover.value === "rest" && dock.value.h <= 48;
  // The resting Voice pill has an edge of its own, so nothing is drawn round it: a pill round a button that waits for the pointer was an empty pill.
  const bare = !ccUp && (byApp || (tail && !mic));
  const swallow = useRef(false);
  const holdProps: JSX.HTMLAttributes<HTMLButtonElement> = cc ? {
    // The press keeps the pointer: the hint appearing re-centres the wrap and moves the island under a still pointer, so
    // "the pointer left" says nothing; moving away is the slop (pressMove), which capture keeps reporting here.
    onPointerDown: (ev) => {
      if (ev.button !== 0) return;
      try { ev.currentTarget.setPointerCapture(ev.pointerId); } catch { /* a synthetic pointer: nothing to capture */ }
      pressStart({ x: ev.clientX, y: ev.clientY });
    },
    onPointerMove: (ev) => { pressMove({ x: ev.clientX, y: ev.clientY }); },
    onPointerUp: () => { const r = pressEnd(); swallow.current = r === "held" || r === "cancelled"; },
    onPointerCancel: () => { pressCancel(); },
    // A long press on touch would open the system menu.
    onContextMenu: (ev) => { if (ccPress.peek() !== "idle" || ccOpen.peek()) ev.preventDefault(); },
    // Focus left while Enter (or the pointer) was still down: the release will not come back here, so it is not a hold.
    onBlur: () => { if (ccPress.peek() === "pressing") pressCancel(); },
    onKeyDown: (ev) => {
      // Escape lets go of a press without opening anything: neither the control centre nor, on release, the card.
      if (ev.key === "Escape" && ccPress.peek() === "pressing") { ev.preventDefault(); ev.stopPropagation(); pressAbort(); return; }
      if (ev.key !== "Enter" || ev.altKey || ev.metaKey || ev.ctrlKey || ev.shiftKey) return;
      ev.preventDefault(); // the button would click on Enter's way down: the click waits for the release
      if (!ev.repeat) pressStart();
    },
    onKeyUp: (ev) => {
      if (ev.key !== "Enter") return;
      ev.preventDefault();
      if (pressEnd() === "click") islandOpen.value = !islandOpen.peek();
    },
  } : {};
  // Pressed and held, the island answers the pointer itself (labs.islandcc): it stays a plain button then.
  const IslandButton = cc ? "button" : TipButton;
  const onIsland = () => { if (swallow.current) { swallow.current = false; return; } islandOpen.value = !open; };
  return (
    <>
      <div class="island-wrap" role="group" aria-label="Activity island" data-rest-scope="" data-presenter={byApp ? "app" : "builtin"} data-tail={tail || undefined} data-cc={ccUp || undefined} data-cc-press={press !== "idle" ? press : undefined} style={bare ? { background: "transparent", boxShadow: "none" } : undefined}
        data-glass={bare ? undefined : ""} data-glass-id={bare ? undefined : "island"} data-glass-depth={bare ? undefined : "1"}>
        {ccUp
          // The control centre takes the island's own place in the band, at its height: it never covers a pane header.
          ? <IslandControls />
          : byApp
          // The Island app draws the pill in a box over this slot; the slot keeps the band's layout steady. Under Liquid
          // Glass the shell's own pills are glass capsules (liquid.css); the app's box is the app's to mark.
          ? (
            <>
              <div class="island-slot" aria-hidden="true" style={{ width: Math.max(pillW.value, 120), height: "var(--isl-h, 30px)" }} />
              {/* The app has nothing on show (it docks no box, or steps aside): the shell keeps a quiet pill here, the way into Voice. */}
              {(dock.value.w === 0 || appTailed) && voice && !mic && (
                <VoiceRest style={{ position: "absolute", left: "50%", top: "50%", transform: "translate(-50%, -50%)" }} />
              )}
            </>
          )
          : (
            <>
              {!tail && <IslandButton class="island" data-idle={e ? undefined : ""} aria-haspopup="dialog" aria-expanded={open} aria-label={`${text}${e && live(e) ? pctWords(e, text) : ""}. ${open ? "Close" : "Open"} activity`} aria-describedby={cc ? "isl-cc-hint" : undefined}
                {...(cc ? { title: `Click for every entry. ${CC_HINT}.` } : { tip: e ? undefined : "Activity: nothing is running" })} {...holdProps} onClick={onIsland}>
                <Face a={e} now={now} />
                {shown.length > 1 && (
                  <span class="isl-more" aria-hidden="true">
                    {shown.slice(1).map((x) => <span key={x.key} class="isl-dot" title={x.title}><Icon name={x.icon ?? KIND_ICON[x.kind]} size={12} /></span>)}
                    {more > 0 && <span class="isl-n">+{more}</span>}
                  </span>
                )}
              </IslandButton>}
              {cc && !tail && <span id="isl-cc-hint" class="isl-cc-hint">{CC_HINT}</span>}
              {/* Beside the island's own dot Voice rests hidden until hover or focus reaches it; while the mic is live it stays shown. */}
              {voice && tail && !mic && <VoiceRest />}
              {voice && !(tail && !mic) && <TipButton class="voice" data-rest={mic ? undefined : "hover"} aria-label="Start voice" tip="Start voice" onClick={() => startVoice("button")}><Icon name="mic" size={13} />{!e && <span>Voice</span>}</TipButton>}
            </>
          )}
        {mic && (
          <button type="button" class="mic-live" data-testid="mic-live" aria-label={`Microphone in use by ${micWho}. Stop listening`} title={`${micWho} is using your microphone. Click to stop.`} onClick={() => micBridge.stopByUser()}>
            <span class="rec" aria-hidden="true" />Mic in use
          </button>
        )}
      </div>
      <div class="sr-only" role="status" aria-live="polite">{mic ? `Microphone in use by ${micWho}` : e && !givenBack.value.has(e.key) ? text : ""}</div>
    </>
  );
}

/** Rendered by the top band outside the centred wrapper so it can anchor to the band itself. */
export function IslandCard() { return islandOpen.value && presenter.value === "builtin" ? <Card /> : null; }
