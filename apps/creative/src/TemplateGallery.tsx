// Session templates (Labs; templates.ts): the gallery a person picks a ready-made session from, and the one page that sets it
// up before it starts.
//
// Each template is drawn as the session it becomes: a small board in its lanes with its first cards on it, and a ribbon
// of its steps, each as wide as its minutes. Pointing at a template (or moving the keyboard to it) plays it through: the
// light walks the ribbon and the lane each step works in lights on the small board. Under reduced motion nothing plays.
import type { JSX } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Field, Icon, IconButton, motionLevel, Segmented } from "@mini/kit";
import { mini } from "@mini/sdk";
import { shapeLanes } from "./laneShape";
import { KIND_LABEL } from "./model";
import {
  laneIndex, lengthsOf, MOMENT_LABEL, MOMENTS, minutesText, placedCards, ribbonOf, stepsOf, surprise, templateFacts, templatesFor,
  templatesLab, templateTitle, totalMinutes, fitSteps, type Length, type Moment, type SessionTemplate, type Step,
  type TemplateChoice,
} from "./templates";
import { madeBy, type MadeTemplate } from "./saved";
import "./templates.css";

/** Whether the person has the Session templates lab on, kept up to date while the screen is open. */
export function useTemplatesLab(): boolean {
  const [on, setOn] = useState(() => { try { return templatesLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(templatesLab(s))); } catch { return undefined; } }, []);
  return on;
}

export const GALLERY_TITLE = "Start from a template";
/** The shelf of templates people here made from their own sessions. */
export const MADE_HERE = "Made here";
const NO_MADE: readonly MadeTemplate[] = [];
/** How long each step stays lit while a template plays through. */
const BEAT_MS = 650;

/** Which step is lit while a template plays: -1 when it is not playing. */
function useRunThrough(playing: boolean, steps: number): number {
  const [beat, setBeat] = useState(-1);
  useEffect(() => {
    if (!playing || steps === 0 || motionLevel() !== "full") { setBeat(-1); return; }
    setBeat(0);
    const t = setInterval(() => setBeat((b) => (b + 1) % steps), BEAT_MS);
    return () => clearInterval(t);
  }, [playing, steps]);
  return beat;
}

/** More lanes than this leave no room for words: the small board shows them as cards without any. */
const MANY_LANES = 5;

/** Lanes that are not the ones of its kind, by name, under the board that shows them. */
export function OwnLanes({ template }: { template: Pick<SessionTemplate, "lanes"> }) {
  return template.lanes ? <p class="tpl-own muted">{`Lanes: ${template.lanes.map((l) => l.title).join(", ")}`}</p> : null;
}

/** The small board: the template's lanes, its first cards in them, the lane of the lit step lit. */
export function MiniBoard({ template, lit, cards }: { template: Pick<SessionTemplate, "kind" | "cards" | "lanes">; lit: number; cards?: readonly { lane: string; text: string }[] }) {
  const lanes = shapeLanes(template.kind, template.lanes);
  const placed = cards ?? placedCards(template);
  return (
    <span class={`tpl-board${lanes.length > MANY_LANES ? " many" : ""}`} aria-hidden="true">
      {lanes.map((lane, i) => (
        <span key={lane.id} class={`tpl-lane${i === lit ? " lit" : ""}`} data-color={lane.color}>
          <span class="tpl-lane-name">{lane.title}</span>
          {placed.filter((c) => c.lane === lane.id).slice(0, 3).map((c, j) => (
            <span key={j} class="tpl-sticky" style={{ "--j": j } as JSX.CSSProperties}>{c.text}</span>
          ))}
        </span>
      ))}
    </span>
  );
}

/** The ribbon of steps, each as wide as its minutes; the warm-up hatched, the lit step bright. */
export function Ribbon({ steps, lit }: { steps: readonly Step[]; lit: number }) {
  const parts = ribbonOf(steps);
  return (
    <span class="tpl-ribbon" aria-hidden="true">
      {steps.map((s, i) => (
        <span key={i} class={`tpl-part${s.warm ? " warm" : ""}${i === lit ? " lit" : ""}`}
          style={{ "--w": (parts[i]?.width ?? 0).toFixed(4) } as JSX.CSSProperties} />
      ))}
    </span>
  );
}

/** One template in the gallery: the whole tile is one button that opens it. */
function Tile({ template, index, onChoose, by, onRemove }: {
  template: SessionTemplate; index: number; onChoose: (t: SessionTemplate, from: HTMLElement) => void;
  /** For a template someone here made: "by Rico" or "by you". */
  by?: string;
  /** Offered on the person's own templates. */
  onRemove?: () => void;
}) {
  const steps = useMemo(() => stepsOf(template), [template]);
  const [playing, setPlaying] = useState(false);
  const beat = useRunThrough(playing, steps.length);
  const lit = beat >= 0 ? laneIndex(template.kind, steps[beat]?.lane, template.lanes) : -1;
  const step = beat >= 0 ? steps[beat] : undefined;
  return (
    <li class={`tpl-tile-wrap ${template.kind}`} style={{ "--i": index } as JSX.CSSProperties}>
      <button type="button" class={`tpl-tile${playing ? " playing" : ""}`} data-template={template.id}
        aria-label={`${template.name}${by ? `, ${by}` : ""}. ${template.line} ${templateFacts(template)}.`}
        onPointerEnter={() => setPlaying(true)} onPointerLeave={() => setPlaying(false)}
        onFocus={() => setPlaying(true)} onBlur={() => setPlaying(false)}
        onClick={(e) => onChoose(template, e.currentTarget)}>
        <MiniBoard template={template} lit={lit} />
        <span class="tpl-name">{template.name}</span>
        <span class="tpl-line muted">{step ? step.name : template.line}</span>
        <Ribbon steps={steps} lit={beat} />
        <span class="tpl-facts muted">{by ? `${templateFacts(template)} · ${by}` : templateFacts(template)}</span>
      </button>
      {onRemove && <span class="tpl-remove"><IconButton icon="x" size={14} label={`Remove ${template.name}`} onClick={onRemove} /></span>}
    </li>
  );
}

/** The page that sets a template up: its title, how long there is, the steps that fit, the warm-up and the first cards. */
function Setup({ template, now, origin, busy, blocked, failed, onBack, onStart }: {
  template: SessionTemplate; now: number; origin: { x: number; y: number } | null; busy: boolean; blocked: string | null; failed: string | null;
  onBack: () => void; onStart: (c: TemplateChoice) => void;
}) {
  const planned = useMemo(() => stepsOf(template), [template]);
  const lengths = useMemo(() => lengthsOf(totalMinutes(planned)), [planned]);
  const [length, setLength] = useState<Length["id"]>("planned");
  const minutes = lengths.find((l) => l.id === length)?.minutes ?? totalMinutes(planned);
  const steps = useMemo(() => (length === "planned" ? planned : fitSteps(planned, minutes)), [planned, length, minutes]);
  const all = useMemo(() => placedCards(template), [template]);
  const [kept, setKept] = useState<ReadonlySet<number>>(() => new Set(all.map((_, i) => i)));
  const [title, setTitle] = useState(() => templateTitle(template, now));
  const [beat, setBeat] = useState(-1);
  const cards = all.filter((_, i) => kept.has(i));
  const lit = beat >= 0 ? laneIndex(template.kind, steps[beat]?.lane, template.lanes) : -1;
  const named = title.trim();
  const toggle = (i: number, on: boolean) => setKept((k) => { const n = new Set(k); if (on) n.add(i); else n.delete(i); return n; });
  const start = () => { if (named !== "" && !busy && !blocked) onStart({ template, title: named, steps, cards }); };
  const style = origin ? ({ "--from-x": `${origin.x}px`, "--from-y": `${origin.y}px` } as JSX.CSSProperties) : undefined;
  return (
    <div class={`tpl-setup ${template.kind}`} style={style}>
      <div class="tpl-setup-top">
        <Button size="sm" kind="ghost" icon="left" onClick={onBack}>All templates</Button>
        <span class="grow" />
        <span class="tpl-kind muted">{KIND_LABEL[template.kind]}</span>
      </div>
      <div class="tpl-setup-body">
        <div class="tpl-setup-look">
          <MiniBoard template={template} lit={lit} cards={cards} />
          <Ribbon steps={steps} lit={beat} />
          <OwnLanes template={template} />
          <p class="tpl-setup-line">{template.line}</p>
        </div>
        <div class="tpl-setup-form">
          <Field label="Title" value={title} onInput={setTitle} onEnter={start} />
          <div class="tpl-length">
            <span class="tpl-label">How long do you have?</span>
            <Segmented label="How long do you have?" value={length} onChange={setLength}
              items={lengths.map((l) => ({ value: l.id, label: `${l.label} · ${minutesText(l.minutes)}` }))} />
          </div>
          <ol class="tpl-steps" aria-label="Steps">
            {steps.map((s, i) => (
              <li key={i} class={`tpl-step${s.warm ? " warm" : ""}${i === beat ? " lit" : ""}`}
                onPointerEnter={() => setBeat(i)} onPointerLeave={() => setBeat(-1)}>
                <span class="tpl-step-name">{s.warm ? <><Icon name="zap" size={12} /> Warm-up: {s.name}</> : s.name}</span>
                <span class="tpl-step-time muted">{minutesText(s.minutes)}</span>
                {s.say && <span class="tpl-step-say muted">{s.say}</span>}
              </li>
            ))}
          </ol>
          {all.length > 0 && (
            <fieldset class="tpl-cards">
              <legend class="tpl-label">Cards to start with</legend>
              {all.map((c, i) => (
                <Checkbox key={i} checked={kept.has(i)} onChange={(on) => toggle(i, on)} label={c.text}
                  sub={shapeLanes(template.kind, template.lanes).find((l) => l.id === c.lane)?.title} />
              ))}
            </fieldset>
          )}
        </div>
      </div>
      {(blocked || failed) && <p class="tpl-problem" role="status">{blocked ?? failed}</p>}
      <div class="tpl-setup-foot">
        <span class="muted">{`${steps.length} steps · ${minutesText(totalMinutes(steps))}`}</span>
        <span class="grow" />
        <Button kind="primary" disabled={named === "" || !!blocked} busy={busy} onClick={start}>Start session</Button>
      </div>
    </div>
  );
}

/**
 * The gallery: filters by what the session is for, "Surprise me", the templates as small boards, and the setup page of
 * the one chosen. `onStart` starts the session; the gallery stays open (busy) until it has.
 */
export function TemplateGallery({ templates, made = NO_MADE, meId = "", removed = null, now, busy, blocked, failed, onStart, onClose, onRemove, onUndoRemove }: {
  templates: readonly SessionTemplate[];
  /** Templates people in this workspace made from their own sessions: the "Made here" shelf, newest first. */
  made?: readonly MadeTemplate[];
  meId?: string;
  /** The name of the template just removed, while it can be put back. */
  removed?: string | null;
  now: number; busy: boolean; blocked: string | null; failed: string | null;
  onStart: (c: TemplateChoice) => void; onClose: () => void;
  onRemove?: (t: MadeTemplate) => void; onUndoRemove?: () => void;
}) {
  const [moment, setMoment] = useState<Moment | null>(null);
  const [chosen, setChosen] = useState<{ template: SessionTemplate; origin: { x: number; y: number } | null } | null>(null);
  const shown = useMemo(() => templatesFor(moment, templates), [moment, templates]);
  const shownMade = useMemo(() => templatesFor(moment, made) as MadeTemplate[], [moment, made]);
  const box = useRef<HTMLDivElement>(null);
  const lastTile = useRef<string | null>(null);
  const choose = (template: SessionTemplate, from: HTMLElement | null) => {
    lastTile.current = template.id;
    const pane = box.current?.getBoundingClientRect(), tile = from?.getBoundingClientRect();
    const origin = pane && tile ? { x: tile.left + tile.width / 2 - pane.left, y: tile.top + tile.height / 2 - pane.top } : null;
    setChosen({ template, origin });
  };
  // Back from the setup page, the keyboard returns to the tile it came from.
  useEffect(() => {
    if (chosen || !lastTile.current) return;
    box.current?.querySelector<HTMLElement>(`[data-template="${CSS.escape(lastTile.current)}"]`)?.focus();
  }, [chosen]);
  const pickAny = () => {
    const pool = [...shownMade, ...shown];
    const t = surprise(pool.length ? pool : [...made, ...templates], Math.random(), lastTile.current ?? undefined);
    if (t) choose(t, box.current?.querySelector<HTMLElement>(`[data-template="${CSS.escape(t.id)}"]`) ?? null);
  };
  return (
    <Dialog title={GALLERY_TITLE} sub={chosen ? undefined : "Each one opens with cards in their lanes, the steps it goes in and a warm-up."}
      class="creative-templates" width={880} onClose={busy ? undefined : onClose}>
      <div ref={box} class="tpl-box">
        {chosen ? (
          <Setup key={chosen.template.id} template={chosen.template} now={now} origin={chosen.origin} busy={busy} blocked={blocked} failed={failed}
            onBack={() => setChosen(null)} onStart={onStart} />
        ) : (
          <>
            <div class="tpl-filters">
              <fieldset class="tpl-moments">
                <legend class="sr-only">What is the session for?</legend>
                {MOMENTS.map((m) => (
                  <button key={m} type="button" class="tpl-moment" aria-pressed={moment === m} onClick={() => setMoment(moment === m ? null : m)}>
                    {MOMENT_LABEL[m]}
                  </button>
                ))}
              </fieldset>
              <span class="grow" />
              <Button size="sm" kind="ghost" icon="wand" onClick={pickAny}>Surprise me</Button>
            </div>
            {removed !== null && (
              <p class="tpl-removed" role="status">
                {`Removed “${removed}”.`}
                {onUndoRemove && <Button size="sm" kind="ghost" onClick={onUndoRemove}>Undo</Button>}
              </p>
            )}
            {shownMade.length > 0 && <>
              <h3 class="tpl-shelf">{MADE_HERE}</h3>
              <ul class="tpl-grid tpl-made" aria-label={MADE_HERE}>
                {shownMade.map((t, i) => (
                  <Tile key={`${moment ?? ""}:${t.id}`} template={t} index={i} onChoose={choose} by={madeBy(t, meId)}
                    onRemove={onRemove && t.by.id === meId ? () => onRemove(t) : undefined} />
                ))}
              </ul>
              <h3 class="tpl-shelf">Ready-made</h3>
            </>}
            <ul class="tpl-grid" aria-label={moment ? `${MOMENT_LABEL[moment]} templates` : "Templates"}>
              {shown.map((t, i) => <Tile key={`${moment ?? ""}:${t.id}`} template={t} index={i + shownMade.length} onChoose={choose} />)}
            </ul>
          </>
        )}
      </div>
    </Dialog>
  );
}

