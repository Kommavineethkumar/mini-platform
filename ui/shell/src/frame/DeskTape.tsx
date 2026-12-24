// Desk Tape (Labs, `labs.tape`; state/deskTape.ts and state/deskTapeStore.ts): Rewind the desk, opened from the palette, and
// the diagram the panes become while a Tape frame is previewed. Rewind the desk scrubs the moments of the last day with the
// kit's RewindScrubber, shows the chosen moment as a diagram (which panes, which addresses), and "Put the desk back like
// this" applies it with one undo step. Only structure is on the tape, never what was in the panes, and the dialog says so.
// The dialog wears the Share layout dialog's look (frame/shareLayout.css); the diagram is deskTape.css.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon, RewindScrubber, useFocusScope, useOverlayHold, useLeaving } from "@mini/kit";
import "./shareLayout.css";
import "./layoutPicker.css";
import "./deskTape.css";
import { NOW_STEP, TAPE_DAYS, addressLabel, momentWhen, momentWords, paneName, restorable, rewindStart, rewindSteps, type TapeDock, type TapeMoment, type TapePane } from "../state/deskTape";
import { deskNow, deskTape, forgetTapeSpan, openTape, restoreMoment, rewindOpen, rewindPick, tapeMoment, tapePreview, tapeRecord } from "../state/deskTapeStore";
import { labFork, labTape } from "../state/labs";
import { forkFromMoment, forkOfMoment } from "../state/forkMomentStore";
import { recallAppName } from "../state/layoutRecallStore";
import { useBackdrop } from "./useBackdrop";
import { enterRoom } from "../state/roomsStore";

/** The legend every Tape surface carries: what is on the film and what is not. */
export const TAPE_ON = "What is kept: which panes stood where, how they were split, and each page's address.";
export const TAPE_OFF = "What is not kept: what you read or typed, page text, or pictures of the screen. Private panes, and anything while Mini was locked or Presenting, are blank.";
export const tapeKept = (device = "this device") => `Kept on ${device} for ${TAPE_DAYS} days.`;

// ---------------------------------------------------------------- the diagram

function Cell({ p, big }: { p: TapePane | TapeDock | null; big?: boolean }) {
  if (!p) return <div class="dt-cell empty" aria-hidden="true" />;
  if (p.blank) return <div class="dt-cell blank" aria-hidden="true">{big && <span class="dt-app">Private, not kept</span>}</div>;
  return (
    <div class="dt-cell" aria-hidden="true">
      {big ? (
        <>
          <span class="dt-app">{paneName(p, recallAppName)}</span>
          {p.address && <span class="dt-addr" title={p.address}>{addressLabel(p.address)}</span>}
        </>
      ) : <span class="dt-dot" />}
    </div>
  );
}

/**
 * A moment drawn as its desk: the columns at their split, the dock under them. `big` writes each pane's app and address;
 * small (a film frame) is shape only. The words are on `aria-label` so a screen reader hears the moment, not boxes;
 * an empty `label` hides it from screen readers (a frame whose button already says the moment).
 */
export function DeskDiagram({ m, big, label }: { m: TapeMoment; big?: boolean; label?: string }) {
  const cols = Array.from({ length: m.mode }, (_, k) => m.panes.find((p) => p.col === k) ?? null);
  const grid = m.weights.map((w) => `minmax(0, ${Math.max(0.05, w)}fr)`).join(" ");
  const dockAll = m.dock?.span === "all" || m.mode === 1;
  return (
    <div class={`dt-desk${big ? " big" : ""}`} {...(label === "" ? { "aria-hidden": "true" as const } : { role: "img", "aria-label": label ?? momentWords(m, recallAppName) })}>
      <div class="dt-cols" style={{ gridTemplateColumns: grid }}>
        {cols.map((p, k) => <Cell key={k} p={p} big={big} />)}
      </div>
      {m.dock && <div class={`dt-dock${dockAll ? "" : " first"}`} style={dockAll ? undefined : { width: `${Math.round(((m.weights[0] ?? 1) / (m.weights.reduce((a, b) => a + b, 0) || 1)) * 100)}%` }}><Cell p={m.dock} big={big} /></div>}
    </div>
  );
}

// ---------------------------------------------------------------- the panes as a diagram (Tape's preview)

interface Box { left: number; top: number; width: number; height: number }
function mainBox(): Box | null {
  const el = typeof document === "undefined" ? null : document.querySelector("#main");
  const r = el?.getBoundingClientRect();
  return r && r.width > 0 && r.height > 0 ? { left: r.left, top: r.top, width: r.width, height: r.height } : null;
}

/** While a Tape frame is previewed, the panes become a diagram of that moment. Takes no pointer and no focus. */
export function TapePreviewMount() {
  const leaving = useLeaving<HTMLDivElement>();
  const id = labTape.value ? tapePreview.value : null;
  void deskTape.value;
  const m = tapeMoment(id);
  useOverlayHold("desk-tape-preview", !!m);
  if (!m) return null;
  const box = mainBox() ?? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
  return (
    <div ref={leaving} class="dt-preview" data-testid="tape-preview" aria-hidden="true" style={{ left: box.left, top: box.top, width: box.width, height: box.height }}>
      <div class="dt-preview-head"><Icon name="history" size={12} />{momentWhen(m.at, Date.now())} · Enter puts the desk back like this</div>
      <DeskDiagram m={m} big />
    </div>
  );
}

// ---------------------------------------------------------------- Rewind the desk

/** Mounted with the other overlays (frame/FrameOverlays.tsx). */
export function RewindDeskMount() {
  if (!labTape.value || !rewindOpen.value) return null;
  return <RewindDesk />;
}

function RewindDesk() {
  const box = useRef<HTMLDivElement>(null);
  const close = () => { rewindOpen.value = false; };
  const backdrop = useBackdrop(close);
  useOverlayHold("rewind-desk");
  const [now] = useState(() => Date.now());
  const tape = deskTape.value;
  const current = useMemo(() => deskNow(now), [now, tape]);
  const steps = useMemo(() => rewindSteps(tapeRecord(now), now, { currentSig: current?.sig ?? null, appName: recallAppName }), [tape, now, current]);
  const [sel, setSel] = useState(() => rewindStart(steps));
  const pick = steps.some((s) => s.id === sel) ? sel : rewindStart(steps);
  const m = pick === NOW_STEP ? current : tape.moments.find((x) => x.id === pick) ?? null;
  // A modal dialog: focus comes in on the scrubber (else Done), Tab stays inside, Escape closes without reaching anything under it,
  // and focus goes back to what had it before.
  useFocusScope(box, { trap: true, onEscape: close, first: '[role="slider"], .sl-ft .primary' });
  // Where the scrubber stands, for the command bar's "Fork from here" (frame/forkCommands.ts).
  useEffect(() => { rewindPick.value = pick === NOW_STEP || !m ? null : pick; }, [pick, m]);
  useEffect(() => () => { rewindPick.value = null; }, []);
  const empty = steps.length < 2;
  // This moment was forked before: say so, and offer that fork beside making another.
  const forked = labFork.value && pick !== NOW_STEP && m ? forkOfMoment(m.at) : null;
  const put = (id: string) => { if (restoreMoment(id)) close(); };
  return (
    <div ref={backdrop} class="sl-modal" data-mle-ui="">
      <div ref={box} class="sl-dialog dt-dialog" role="dialog" aria-modal="true" aria-labelledby="dt-t" aria-describedby="dt-sub">
        <h2 id="dt-t">Rewind the desk</h2>
        <div id="dt-sub" class="sl-sub">Scrub back through how the desk was arranged today, then put it back. {TAPE_ON} {TAPE_OFF} Putting it back rearranges the panes; it is not a time machine for documents, so pages are not reloaded.</div>
        <div class="dt-stage">
          <div class="dt-when">{pick === NOW_STEP ? "The desk now" : m ? momentWhen(m.at, now) : ""}</div>
          {m ? <DeskDiagram m={m} big /> : <div class="lp-empty">The desk is empty right now.</div>}
        </div>
        {empty ? (
          <div class="lp-empty">Nothing kept from today yet. Mini notes the desk once it has stood still for a few seconds.</div>
        ) : (
          <RewindScrubber items={steps} value={pick} onChange={setSel} onRestore={put} label="Desk moments" restoreLabel="Put the desk back like this" now={now} />
        )}
        {labFork.value && !empty && (
          // Fork the moment (labs.fork): a new room laid out like this moment; the desk on screen stays as it is.
          <div class="dt-fork">
            <button type="button" class="sl-btn" aria-describedby="dt-fork-sub" disabled={pick === NOW_STEP || !m || !restorable(m)}
              onClick={() => { if (pick !== NOW_STEP && forkFromMoment(pick)) close(); }}>
              <Icon name="branch" size={13} />Open as a new room
            </button>
            {forked && <button type="button" class="sl-btn" onClick={() => { if (enterRoom(forked.id)) close(); }}>Open that copy</button>}
            <span id="dt-fork-sub" class="dt-fork-sub">{pick === NOW_STEP ? "Pick an earlier moment to open it as a new room." : m && !restorable(m) ? "Every pane in this moment was private, so there is nothing to open." : forked ? `You opened this moment before, as “${forked.name}”. This makes another copy.` : "Opens a new room laid out like this, beside the desk you are on, which stays as it is. Pages reopen at their address, everything else as it is now."}</span>
          </div>
        )}
        <div class="sl-ft dt-ft">
          <button type="button" class="sl-btn" onClick={() => forgetTapeSpan("hour")}>Delete the last hour</button>
          <button type="button" class="sl-btn" onClick={() => forgetTapeSpan("today")}>Delete today</button>
          <button type="button" class="sl-btn" onClick={() => { close(); openTape(); }}>Show the desk history</button>
          <span class="grow" />
          <button type="button" class="sl-btn primary" onClick={close}>Done</button>
        </div>
      </div>
    </div>
  );
}
