// Fifteen seconds (labs.fifteen; model state/fifteen.ts, applied by state/fifteenStore.ts): on setup's first screen, one
// fill-in-the-blanks sentence. "Set me up" turns it into plain choices (a first room, the start page, quiet hours, the
// agent's starting leash), each with its own Undo, and changing a blank changes the choices on the spot. Nothing is kept
// until That's it, and even then it is only applied on setup's last step, once the starter apps are installed.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import type { CatalogEntry } from "@mini/types";
import { api } from "../../api/client";
import {
  CHOICE_NAME, DAY_STARTS, DEFAULT_ANSWERS, LEASHES, PURPOSES, asAgentMode, keptChoices, planFifteen, secondsText,
  type ChoiceId, type FifteenAnswers, type FifteenChoice, type LeashAnswer, type PlanContext, type Purpose, type RoomPane,
} from "../../state/fifteen";
import { labSeasons } from "../../state/labSignals";
import { readSetting } from "../../state/store";
import { defaultSelection, localEntries } from "./logic";

const clockOf = (min: number) => new Date(2000, 0, 1, 0, min % 1440).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** What the plan is made from during setup: the local catalog (what the last step installs) and the settings as they are now. */
export function setupPlanContext(entries: readonly CatalogEntry[], installed: readonly string[], core: Record<string, unknown>, clock = clockOf): PlanContext {
  const names = new Map(entries.map((e) => [e.packageId, e.name]));
  // The starter pack the last step installs, plus what is installed already.
  const can = new Set([...defaultSelection(localEntries([...entries])), ...installed]);
  const start = readSetting<unknown>(core, "general.startPage", undefined);
  return {
    available: (id) => can.has(id),
    appName: (id) => names.get(id) ?? id.split(".").pop() ?? id,
    clock,
    current: {
      mode: asAgentMode(readSetting<unknown>(core, "agent.mode", undefined)),
      // The Agent is not installed during setup, so its composer starts in Act: Plan can only be stricter.
      interaction: "act",
      startPage: typeof start === "string" ? start : null,
      startLocked: readSetting<unknown>(core, "general.startPageLocked", undefined) === true,
      seasonsOn: labSeasons.value,
    },
  };
}

/** The first room's panes as small boxes, at their widths: what the window will look like. */
function RoomSketch({ panes, name }: { panes: readonly RoomPane[]; name: (id: string) => string }) {
  return (
    <div class="fif-sketch" aria-hidden="true" style={{ gridTemplateColumns: panes.map((p) => `${p.weight}fr`).join(" ") }}>
      {panes.map((p) => <span key={p.appId} class="fif-pane">{name(p.appId)}</span>)}
    </div>
  );
}

export interface FifteenProps {
  entries: readonly CatalogEntry[];
  installed: readonly string[];
  /** That's it: the answers and the choices taken back, and when the person first touched the sentence. */
  onKeep: (answers: FifteenAnswers, undone: ChoiceId[], startedAt: number) => void;
  busy?: boolean;
  /** For tests: the clock. */
  now?: () => number;
}

export function FifteenSentence(p: FifteenProps) {
  const now = p.now ?? Date.now;
  const [answers, setAnswers] = useState<FifteenAnswers>(DEFAULT_ANSWERS);
  const [shown, setShown] = useState(false);
  const [undone, setUndone] = useState<ChoiceId[]>([]);
  const [said, setSaid] = useState("");
  const [core, setCore] = useState<Record<string, unknown>>({});
  const [, tick] = useState(0);
  const t0 = useRef<number | null>(null);
  useEffect(() => { void api.coreSettings().then((s) => setCore((s ?? {}) as Record<string, unknown>)).catch(() => {}); }, []);
  // The seconds-so-far line moves once a second while the choices are up.
  useEffect(() => { if (!shown) return; const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, [shown]);
  const listRef = useRef<HTMLUListElement>(null);
  const focusTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(focusTimer.current), []);

  const ctx = useMemo(() => setupPlanContext(p.entries, p.installed, core), [p.entries, p.installed, core, labSeasons.value]);
  const plan = useMemo(() => planFifteen(answers, ctx), [answers, ctx]);
  const kept = keptChoices(plan, new Set(undone));
  const touch = () => { if (t0.current === null) t0.current = now(); };

  const change = <K extends keyof FifteenAnswers>(k: K, v: FifteenAnswers[K]) => {
    touch();
    const next = { ...answers, [k]: v };
    setAnswers(next);
    if (!shown) return;
    const changed = planFifteen(next, ctx).find((c) => (k === "purpose" ? c.id === "room" : k === "leash" ? c.id === "leash" : c.id === "quiet"));
    if (changed) setSaid(`Changed: ${changed.sentence}`);
  };
  const show = (origin: HTMLButtonElement) => {
    touch();
    setShown(true);
    setSaid(`Here is what Mini will set up: ${plan.length} choices. Undo any of them before you press That's it.`);
    clearTimeout(focusTimer.current);
    const doc = origin.ownerDocument;
    focusTimer.current = setTimeout(() => {
      const list = listRef.current;
      if (!list?.isConnected || list.ownerDocument !== doc || !doc.hasFocus()) return;
      if (doc.activeElement !== origin && doc.activeElement !== doc.body) return;
      list.querySelector<HTMLButtonElement>("button")?.focus();
    }, 0);
  };
  const toggle = (c: FifteenChoice) => {
    const off = undone.includes(c.id);
    setUndone(off ? undone.filter((x) => x !== c.id) : [...undone, c.id]);
    setSaid(off ? `Put back: ${c.sentence}` : `Undone: Mini will leave ${CHOICE_NAME[c.id]} as it is. Put it back with the same button.`);
  };
  const keep = () => { p.onKeep(answers, undone.filter((id) => plan.some((c) => c.id === id)), t0.current ?? now()); };
  const room = plan.find((c): c is Extract<FifteenChoice, { id: "room" }> => c.id === "room");
  const sofar = t0.current !== null ? secondsText(now() - t0.current) : "";

  return (
    <section class="fif" aria-labelledby="fif-h" data-fifteen>
      <h2 id="fif-h" class="onb-eyebrow">Or say it in one sentence</h2>
      <p class="fif-sentence">
        I mostly use Mini for{" "}
        <select aria-label="What you mostly use Mini for" value={answers.purpose} onChange={(e) => change("purpose", e.currentTarget.value as Purpose)}>
          {PURPOSES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>, I&rsquo;d like the agent to{" "}
        <select aria-label="What the agent does before acting" value={answers.leash} onChange={(e) => change("leash", e.currentTarget.value as LeashAnswer)}>
          {LEASHES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>{" "}before acting, and my day starts at{" "}
        <select aria-label="When your day starts" value={String(answers.dayStart)} onChange={(e) => change("dayStart", Number(e.currentTarget.value))}>
          {DAY_STARTS.map((m) => <option key={m} value={String(m)}>{ctx.clock(m)}</option>)}
        </select>.
      </p>
      {!shown ? (
        <div class="fif-foot">
          <span class="muted onb-fine">Mini shows each choice before anything is kept. Nothing leaves this computer.</span>
          <button type="button" class="btn onb-act onb-press" data-fif-show onClick={(e) => show(e.currentTarget)} disabled={p.busy}>Set me up<Icon name="right" size={13} /></button>
        </div>
      ) : (
        <>
          {room && !undone.includes("room") && <RoomSketch panes={room.panes} name={ctx.appName} />}
          <ul class="fif-choices" ref={listRef} aria-label="What Mini will set up">
            {plan.map((c) => {
              const off = undone.includes(c.id);
              return (
                <li key={c.id} class={`fif-choice${off ? " off" : ""}`} data-choice={c.id}>
                  <span class="fif-text">{off ? `Left as it is: ${CHOICE_NAME[c.id]}.` : c.sentence}</span>
                  <button type="button" class="btn sm onb-press" aria-pressed={off} aria-label={off ? `Put back ${CHOICE_NAME[c.id]}` : `Undo ${CHOICE_NAME[c.id]}`} onClick={() => toggle(c)}>
                    {off ? "Put back" : "Undo"}
                  </button>
                </li>
              );
            })}
          </ul>
          <div class="fif-foot">
            <span class="muted onb-fine num" data-fif-clock>{sofar ? `About ${sofar} so far` : ""}</span>
            <button type="button" class="btn primary onb-act onb-press" data-fif-go onClick={keep} disabled={p.busy}>
              {kept.length ? "That's it" : "That's it, change nothing"}<Icon name="check" size={13} />
            </button>
          </div>
          <div class="muted onb-fine fif-fine">The starter apps install on the next screen, then these are set. Put it back stays in the toast for ten minutes.</div>
        </>
      )}
      <div class="sr-only" role="status" aria-live="polite" data-fif-said>{said}</div>
    </section>
  );
}
