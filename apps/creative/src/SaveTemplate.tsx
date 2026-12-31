// Session templates (Labs; saved.ts): the sheet that saves a session as a template for everyone in the workspace.
//
// It opens from the session's More menu, already filled in from the session: its title as the name, what kind of session it
// is, its steps (or one step per lane when it ran without), and its first cards. A small board and a ribbon show the
// template as the gallery will draw it, and change as cards are kept or let go. Saving writes it to the workspace's
// templates room; the sheet then says where to find it.
import { useMemo, useState } from "preact/hooks";
import { cut } from "./cut";
import { Button, Checkbox, Dialog, Field, Segmented } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { Guide } from "./guide";
import { shapeLanes, type ShapeLane } from "./laneShape";
import { KIND_LABEL, type Kind, type Person } from "./model";
import {
  cardsOfSession, momentOfKind, PLAIN_WARMUP, SAVED_CARDS_PICKED, saveTemplate, savedOf, stepsFromGuide, stepsFromLanes,
  type SaveResult,
} from "./saved";
import { MiniBoard, OwnLanes, Ribbon } from "./TemplateGallery";
import { LIMITS_TPL, MOMENT_LABEL, MOMENTS, minutesText, stepsOf, totalMinutes, type Moment } from "./templates";

export const SAVE_TITLE = "Save as a template";
export const SAVED_SAID = "Saved as a template. It's in the gallery under Made here.";
const READ_ONLY = "You can only view templates in this workspace, so this one could not be saved.";
const FAILED = "The template was not saved. Check your connection and try again.";

/** The sheet's words for what became of a save. */
export const saveProblemText = (r: SaveResult): string | null => (r.ok ? null : r.why === "read-only" ? READ_ONLY : FAILED);

export function SaveTemplate({ title, kind, lanes, cards, guide, me, onClose, onSaved }: {
  title: string; kind: Kind;
  /** The session's own lanes; absent for those of its kind. */
  lanes?: readonly ShapeLane[]; cards: readonly { lane: string; text: string }[]; guide: Guide | null; me: Person;
  onClose: () => void; onSaved: (name: string) => void;
}) {
  const all = useMemo(() => cardsOfSession(kind, cards, lanes).slice(0, LIMITS_TPL.cards), [kind, cards, lanes]);
  const fromGuide = useMemo(() => (guide ? stepsFromGuide(kind, guide, lanes) : null), [kind, guide, lanes]);
  const [name, setName] = useState(() => cut(title.trim(), LIMITS_TPL.name));
  const [line, setLine] = useState("");
  const [moment, setMoment] = useState<Moment>(() => momentOfKind(kind));
  const [keepSteps, setKeepSteps] = useState(fromGuide !== null && fromGuide.steps.length > 0);
  const [kept, setKept] = useState<ReadonlySet<number>>(() => new Set(all.slice(0, SAVED_CARDS_PICKED).map((_, i) => i)));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const warmup = (keepSteps ? fromGuide?.warmup : null) ?? PLAIN_WARMUP;
  const work = keepSteps && fromGuide && fromGuide.steps.length > 0 ? fromGuide.steps : stepsFromLanes(kind, lanes);
  const steps = useMemo(() => stepsOf({ warmup, steps: work }), [warmup, work]);
  const picked = all.filter((_, i) => kept.has(i));
  const named = name.trim();
  const toggle = (i: number, on: boolean) => setKept((k) => { const n = new Set(k); if (on) n.add(i); else n.delete(i); return n; });

  const save = async () => {
    if (named === "" || busy || saved) return;
    const { entry, problem: why } = savedOf({ name: named, line, kind, moment, lanes, warmup, steps: work, cards: picked }, me, Date.now());
    if (!entry) { setProblem(why); return; }
    setBusy(true);
    setProblem(null);
    const r = await saveTemplate(mini.collab, entry, () => crypto.randomUUID());
    setBusy(false);
    if (r.ok) { setSaved(true); onSaved(entry.name); } else setProblem(saveProblemText(r));
  };

  return (
    <Dialog title={SAVE_TITLE} sub={saved ? undefined : "Everyone in this workspace can start a session from it."}
      class="creative-templates" width={720} onClose={busy ? undefined : onClose}>
      {saved ? (
        <div class="tpl-saved" role="status">
          <MiniBoard template={{ kind, lanes, cards: picked }} lit={-1} />
          <p>{`“${named}” is saved. It's in the gallery under Made here.`}</p>
          <div class="tpl-setup-foot"><span class="grow" /><Button kind="primary" onClick={onClose}>Done</Button></div>
        </div>
      ) : (
        <div class={`tpl-setup tpl-save ${kind}`}>
          <div class="tpl-setup-body">
            <div class="tpl-setup-look">
              <MiniBoard template={{ kind, lanes, cards: picked }} lit={-1} />
              <Ribbon steps={steps} lit={-1} />
              <OwnLanes template={{ lanes }} />
              <p class="tpl-setup-line muted">{`${KIND_LABEL[kind]} · ${minutesText(totalMinutes(steps))} · ${steps.length} steps`}</p>
            </div>
            <div class="tpl-setup-form">
              <Field label="Name" value={name} onInput={setName} onEnter={() => void save()} />
              <Field label="What it is for" placeholder="One line, such as: Look back on the sprint together." value={line} onInput={setLine} onEnter={() => void save()} />
              <div class="tpl-length">
                <span class="tpl-label">Show it under</span>
                <Segmented label="Show it under" value={moment} onChange={setMoment} items={MOMENTS.map((m) => ({ value: m, label: MOMENT_LABEL[m] }))} />
              </div>
              {fromGuide && fromGuide.steps.length > 0 && (
                <Checkbox checked={keepSteps} onChange={setKeepSteps} label="Keep this session's steps"
                  sub={keepSteps ? undefined : "Without them it gets one step for each lane."} />
              )}
              <ol class="tpl-steps" aria-label="Steps">
                {steps.map((s, i) => (
                  <li key={i} class={`tpl-step${s.warm ? " warm" : ""}`}>
                    <span class="tpl-step-name">{s.warm ? `Warm-up: ${s.name}` : s.name}</span>
                    <span class="tpl-step-time muted">{minutesText(s.minutes)}</span>
                  </li>
                ))}
              </ol>
              {all.length > 0 && (
                <fieldset class="tpl-cards">
                  <legend class="tpl-label">Cards to start with</legend>
                  {all.map((c, i) => (
                    <Checkbox key={i} checked={kept.has(i)} onChange={(on) => toggle(i, on)} label={c.text}
                      sub={shapeLanes(kind, lanes).find((l) => l.id === c.lane)?.title} />
                  ))}
                </fieldset>
              )}
            </div>
          </div>
          {problem && <p class="tpl-problem" role="status">{problem}</p>}
          <div class="tpl-setup-foot">
            <span class="muted">{`${picked.length} ${picked.length === 1 ? "card" : "cards"} · ${steps.length} steps`}</span>
            <span class="grow" />
            <Button kind="primary" disabled={named === ""} busy={busy} onClick={() => void save()}>Save template</Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
