// Labs: generative UI. The surface of a `show_ui` step, drawn in the thread: answerable while a run waits on it or
// while it is the last thing in the chat, read-only with what the person did from then on (ui/surfaceModel.ts).
// Labs: live drawing. With it the card is there from the first word the agent writes of it, and the pen of @mini/genui
// draws it as it comes. It stays one card to the end, so a field that somebody has begun to fill in is never swapped.
import { DrawnSheet, Surface, createSurfaceStore, useDrawnSheet, type ActionMessage, type LiveSurface, type SurfaceStore } from "@mini/genui";
import { surfaceBlocks } from "@mini/genui/slides";
import { Button, IconButton } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { hasReachableSurfaceButton, pressedLabel, type SurfaceShown } from "../core/surface";
import type { Run, Step } from "../core/types";
import { Dot } from "./AskCard";
import { useCtl } from "./common";
import type { Controller } from "./controller";
import { saveAsSlides } from "./slides";
import { surfaceMode, surfaceNote, type SurfaceMode } from "./surfaceModel";

/** The stores of answerable surfaces by step id, kept while the chat redraws so what the person typed stays. */
const answerable = new Map<string, SurfaceStore>();

function storeOf(shown: SurfaceShown): SurfaceStore {
  const store = createSurfaceStore();
  store.apply({ version: "1.0", createSurface: { surfaceId: shown.surfaceId, components: shown.components, dataModel: shown.dataModel } });
  return store;
}

const INPUTS: ReadonlySet<string> = new Set(["TextField", "Select", "Checkbox", "Switch"]);

/** The line under a card that is being drawn: what the person can do already, or what went wrong. */
function drawingNote(live: LiveSurface, shown: SurfaceShown, surface: ReturnType<LiveSurface["get"]>): string {
  if (!shown.drafting) return surfaceNote({ status: "running", surface: shown }, "drawing");
  if (live.phase === "again") return "That went wrong. Drawing it again.";
  const ready = surface?.drawing?.ready;
  return ready && [...surface.components.values()].some((c) => INPUTS.has(c.component) && ready.has(c.id)) ? "You can start filling this in." : "Drawing…";
}

export function SurfaceCard({ step, run, c }: { step: Step; run: Run; c: Controller }) {
  const s = useCtl(c);
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({});
  const sending = useRef(false);
  const shown = step.surface;
  const live = c.liveSurfaces.get(step.id);
  const [, redraw] = useState(0);
  useEffect(() => live?.subscribe(() => redraw((n) => n + 1)), [live]);
  const sheet = useDrawnSheet();
  const inChat = !!s.conv?.items.some((it) => it.kind === "run" && it.runId === run.id);
  const runs = inChat && s.conv ? s.conv.items.flatMap((it) => (it.kind === "run" && s.runs[it.runId] ? [s.runs[it.runId]] : [])) : [run];
  const mode: SurfaceMode = surfaceMode(step, run, {
    runs, last: inChat && s.conv?.lastRunId === run.id && !s.session.running, waiting: !!shown && c.surfaceWaits.waiting(shown.surfaceId),
    live: !!live, replacing: !!shown && c.liveSurfaces.replacing(shown.surfaceId, step.id),
  });
  const answers = mode === "waiting" || mode === "open";
  const drawing = mode === "drawing";
  const kept = useMemo(() => {
    if (!shown || live || mode === "hidden") return undefined;
    if (!answers) answerable.delete(step.id);
    const before = answers ? answerable.get(step.id) : undefined;
    const made = before ?? storeOf(shown);
    if (answers) answerable.set(step.id, made);
    return made;
  }, [step.id, answers, mode === "hidden", !!live, shown?.acted]);
  const store = mode === "hidden" ? undefined : live ?? kept;
  // What a screen reader hears: that a card is on its way, once, then the card arriving when it can be answered, then
  // what became of the answer. Never the words as they come.
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (drawing && shown?.drafting) setSaid("The agent is drawing a card.");
  }, [drawing]);
  useEffect(() => {
    if (answers && shown) setSaid(`The agent asks: ${shown.title}`);
  }, [answers, shown?.surfaceId]);
  if (!shown || !store) return null;

  const skip = () => {
    c.surfaceWaits.settle(shown.surfaceId, { status: "dismissed" });
    setSaid("Skipped.");
  };

  const act = async (m: ActionMessage) => {
    const dataModel = store.get(shown.surfaceId)?.dataModel ?? shown.dataModel;
    const { name, context, sourceComponentId } = m.action;
    if (mode === "waiting") {
      c.surfaceWaits.settle(shown.surfaceId, { status: "acted", name, context, dataModel, sourceComponentId });
      setSaid("Sent.");
      return;
    }
    if (mode !== "open" || sending.current) return;
    sending.current = true;
    setState({ busy: true });
    const label = pressedLabel(shown, dataModel, sourceComponentId);
    const sent = await c.surfaceActed(run.id, step.id, { name, context, ...(label ? { label } : {}) }, dataModel);
    sending.current = false;
    setState(sent ? {} : { error: "That was not sent. Try again, or write it in the message box." });
    if (sent) setSaid("Sent.");
  };
  const toSlides = async () => {
    const now = store.get(shown.surfaceId);
    if (now) await saveAsSlides(c, shown.title, surfaceBlocks(now));
  };
  const surface = store.get(shown.surfaceId);
  const drawn = surface?.components.has("root");
  const title = shown.drafting ? live?.title ?? "" : shown.title;
  const note = live && drawing ? drawingNote(live, shown, surface) : surfaceNote(step, mode);
  // A card that only shows something looks from its first line as it will at the end.
  const quiet = drawing ? (shown.drafting ? live?.waits === false : !shown.wait) : !answers;
  const skips = mode === "waiting" && <Button size="sm" kind="ghost" title="Skip (Esc)" onClick={skip}>Skip</Button>;
  const heading = (
    <div style={{ display: "flex", alignItems: "flex-start", gap: "var(--sp-2)" }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div class="q" {...(live ? { "data-stroke": "title", "data-part": "title:", "data-open": live.titleWhole ? undefined : "title" } : {})}>{title}</div>
        {note && !live && <div class="sub">{note}</div>}
      </div>
      {/* A card the run waits on asks for an answer; saving it is for one that has something to show. */}
      {drawn && !drawing && !shown.drafting && mode !== "waiting" && <span class="surface-save"><IconButton icon="present" size={14} label="Save as slides" title="Save as slides (a PowerPoint file you can edit)" onClick={() => void toSlides()} /></span>}
    </div>
  );
  const body = drawn && (
    <fieldset class="surface-body" disabled={!(answers || drawing) || state.busy}>
      <Surface store={store} surfaceId={shown.surfaceId} buttonsOff={drawing} {...(answers ? { onAction: (m: ActionMessage) => void act(m) } : {})} {...(live ? { onDrawn: sheet.onDrawn } : {})} />
    </fieldset>
  );
  return (
    <section class="req ask-card surface-card" aria-label={title ? `The agent shows: ${title}` : "The agent is drawing a card"} aria-busy={drawing && shown.drafting ? true : undefined}
      {...(quiet ? { "data-closed": "" } : {})} {...(live ? { "data-live": "" } : {})} {...(shown.drafting && !drawing ? { "data-unfinished": "" } : {})}
      onKeyDown={(e) => {
        // Esc skips a card the run waits on, the same as the Skip button; a field that used Esc first keeps it.
        if (e.key !== "Escape" || mode !== "waiting" || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        e.stopPropagation();
        skip();
      }}>
      <Dot />
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
        {live ? (
          <DrawnSheet sheet={sheet} ended={live.phase === "checked" || live.phase === "stopped"} turn={live.phase === "checked" && (shown.wait || hasReachableSurfaceButton(shown.components))}>
            <div class="surface-drawn">{heading}{body}</div>
          </DrawnSheet>
        ) : (
          <>
            {!shown.drafting && heading}
            {shown.drafting ? <div class="sub">{note}</div> : body || <div class="sub">This can no longer be shown.</div>}
          </>
        )}
        {state.error && <div class="ask-error" role="alert">{state.error}</div>}
        <div class="sr-only" role="status" aria-live="polite">{said}</div>
        {live
          // Under the drawing, so that a line that comes and goes moves nothing the person is looking at.
          ? (note || skips) && <div class="ask-acts surface-foot">{note && <span class="surface-note">{note}</span>}{skips}</div>
          : skips && <div class="ask-acts">{skips}</div>}
      </div>
    </section>
  );
}
