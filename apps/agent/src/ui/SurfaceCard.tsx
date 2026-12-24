// Labs: generative UI. The surface of a `show_ui` step, drawn in the thread: answerable while a run waits on it or
// while it is the last thing in the chat, read-only with what the person did from then on (ui/surfaceModel.ts).
import { Surface, createSurfaceStore, type ActionMessage, type SurfaceStore } from "@mini/genui";
import { surfaceBlocks } from "@mini/genui/slides";
import { Button, IconButton } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { pressedLabel, type SurfaceShown } from "../core/surface";
import type { Run, Step } from "../core/types";
import { Dot } from "./AskCard";
import { useCtl } from "./common";
import type { Controller } from "./controller";
import { saveAsSlides } from "./slides";
import { surfaceMode, surfaceNote } from "./surfaceModel";

/** The stores of answerable surfaces by step id, kept while the chat redraws so what the person typed stays. */
const answerable = new Map<string, SurfaceStore>();

function storeOf(shown: SurfaceShown): SurfaceStore {
  const store = createSurfaceStore();
  store.apply({ version: "1.0", createSurface: { surfaceId: shown.surfaceId, components: shown.components, dataModel: shown.dataModel } });
  return store;
}

export function SurfaceCard({ step, run, c }: { step: Step; run: Run; c: Controller }) {
  const s = useCtl(c);
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({});
  const sending = useRef(false);
  const shown = step.surface;
  const inChat = !!s.conv?.items.some((it) => it.kind === "run" && it.runId === run.id);
  const runs = inChat && s.conv ? s.conv.items.flatMap((it) => (it.kind === "run" && s.runs[it.runId] ? [s.runs[it.runId]] : [])) : [run];
  const mode = surfaceMode(step, run, { runs, last: inChat && s.conv?.lastRunId === run.id && !s.session.running, waiting: !!shown && c.surfaceWaits.waiting(shown.surfaceId) });
  const live = mode === "waiting" || mode === "open";
  const store = useMemo(() => {
    if (!shown || mode === "hidden") return undefined;
    if (!live) answerable.delete(step.id);
    const kept = live ? answerable.get(step.id) : undefined;
    const made = kept ?? storeOf(shown);
    if (live) answerable.set(step.id, made);
    return made;
  }, [step.id, live, mode === "hidden", shown?.acted]);
  // What a screen reader hears: the card arriving while it can be answered, then what became of the answer.
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (live && shown) setSaid(`The agent asks: ${shown.title}`);
  }, [live, shown?.surfaceId]);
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
  const note = surfaceNote(step, mode);
  const drawn = store.get(shown.surfaceId)?.components.has("root");
  return (
    <section class="req ask-card surface-card" aria-label={`The agent shows: ${shown.title}`} {...(live ? {} : { "data-closed": "" })}
      onKeyDown={(e) => {
        // Esc skips a card the run waits on, the same as the Skip button; a field that used Esc first keeps it.
        if (e.key !== "Escape" || mode !== "waiting" || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        e.stopPropagation();
        skip();
      }}>
      <Dot />
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: "var(--sp-2)" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div class="q">{shown.title}</div>
            {note && <div class="sub">{note}</div>}
          </div>
          {/* A card the run waits on asks for an answer; saving it is for one that has something to show. */}
          {drawn && mode !== "waiting" && <IconButton icon="present" size={14} label="Save as slides" title="Save as slides (a PowerPoint file you can edit)" onClick={() => void toSlides()} />}
        </div>
        {drawn
          ? <fieldset class="surface-body" disabled={!live || state.busy}><Surface store={store} surfaceId={shown.surfaceId} {...(live ? { onAction: (m: ActionMessage) => void act(m) } : {})} /></fieldset>
          : <div class="sub">This can no longer be shown.</div>}
        {state.error && <div class="ask-error" role="alert">{state.error}</div>}
        <div class="sr-only" role="status" aria-live="polite">{said}</div>
        {mode === "waiting" && (
          <div class="ask-acts">
            <Button size="sm" kind="ghost" title="Skip (Esc)" onClick={skip}>Skip</Button>
          </div>
        )}
      </div>
    </section>
  );
}
