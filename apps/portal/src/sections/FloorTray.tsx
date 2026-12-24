// The org at a glance, follow-up: the draft-rule tray beside the floor plan (../floorDryRun.ts has the model and says what
// the dry run can and cannot do today). Only for an admin who may already dry-run policy drafts (`policies.edit`); the
// caller checks. Rules drafted here live only on this screen: nothing is saved, published or applied, and no call is made
// beyond what the evaluator it is handed makes (the one it ships with makes none).
//
// Two ways to drop a rule on a team: drag its chip onto a room on the plan (or a team in the list), with the mouse, a pen
// or touch; or, from the keyboard, pick the rule and the team from two lists and press Dry-run.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton, NumberField, Select } from "@mini/kit";
import { Note } from "../kitx";
import { ROUTES, RULE_DECISIONS, type RiskRule } from "../policy";
import { audienceOptions, audienceValue } from "../ruleWords";
import type { Floor } from "../floor";
import {
  NOTHING_SAVED, OUTCOMES, acceptDryRun, dotsOf, dropTargets, dryRunSentence, newTrayRule, portalTeamDryRun, roomDryRunLabel, ruleOf,
  shownCount, trayRuleName, trayRuleShort, trayRuleWrong, type DryRunCounts, type DryRunTeam, type TeamDryRun, type TeamDryRunEvaluator, type TrayRule,
} from "../floorDryRun";

/** At most this many rules in the tray: it is a place to try a rule, not a second policy editor. */
export const MAX_TRAY_RULES = 5;
const DRAG_START_PX = 6;

/** The attribute a room (or a team in the list) carries so a dragged rule can be dropped on it. */
export const DROP_ATTR = "data-drop-team";

/** The team under the pointer: what is drawn there first (a touch keeps sending events to the chip), then the event's target. */
function teamAt(e: PointerEvent, within: Element | null): string | null {
  const pick = (el: Element | null | undefined) => {
    const hit = el?.closest?.(`[${DROP_ATTR}]`);
    return hit && (!within || within.contains(hit)) ? hit.getAttribute(DROP_ATTR) : null;
  };
  const under = typeof document.elementFromPoint === "function" ? document.elementFromPoint(e.clientX, e.clientY) : null;
  return pick(under) ?? pick(e.target instanceof Element ? e.target : null);
}

/** Counts-only dots: one row per outcome, its length the outcome's share of the team's results, never a person. */
export function DryRunDots({ counts, label }: { counts: DryRunCounts; label: string }) {
  return (
    <span class="floor-dots" role="img" aria-label={label} title={label}>
      {dotsOf(counts).map((d) => (
        <span key={d.key} class="floor-dotrow" data-outcome={d.key}>
          {Array.from({ length: d.dots }, (_, i) => <i key={i} />)}
          <b>{d.shown}</b>
        </span>
      ))}
    </span>
  );
}

/** The dots a room shows for a dry run on it, or nothing. */
export function RoomDryRun({ roomId, result }: { roomId: string; result?: TeamDryRun | null }) {
  if (result?.kind !== "counted" || result.team.id !== roomId) return null;
  return <DryRunDots counts={result.counts} label={roomDryRunLabel(result)} />;
}

const PROBLEM_ID = "floor-tray-problem";

function RuleFields({ r, wrong, onChange, onRemove, removable, onChip, onPress, chipRef }: { r: TrayRule; /** The field that keeps this rule from running. */ wrong?: "action" | "slaMinutes"; onChange: (patch: Partial<RiskRule>) => void; onRemove: () => void; removable: boolean; onChip: (e: PointerEvent) => void; onPress: () => void; chipRef: (el: HTMLButtonElement | null) => void }) {
  const name = trayRuleShort(r);
  return (
    <li class="floor-trayrule">
      <button type="button" ref={chipRef} class="floor-chip" data-rule={r.id} aria-label={`${trayRuleName(r)} Drag onto a team, or press to pick it and choose a team below.`} title="Drag onto a team" onPointerDown={onChip} onClick={onPress}>
        <span class="floor-chipgrip" aria-hidden="true"><Icon name="grip" size={12} /></span><span class="ell">{name}</span>
      </button>
      <div class="floor-trayfields">
        <input class="inp mono" aria-label="Action" aria-invalid={wrong === "action" || undefined} aria-describedby={wrong === "action" ? PROBLEM_ID : undefined} value={r.action} placeholder="terminal.run git push" onInput={(e) => onChange({ action: (e.target as HTMLInputElement).value })} />
        <Select label="" ariaLabel="Applies to" value={audienceValue(r.appliesTo)} options={audienceOptions(r.appliesTo)} onChange={(appliesTo) => onChange({ appliesTo })} />
        <Select label="" ariaLabel="Decision" value={r.decision} options={RULE_DECISIONS} onChange={(v) => onChange({ decision: v })} />
        {r.decision === "admin" && <>
          <Select label="" ariaLabel="Goes to" value={r.routeTo} options={ROUTES} onChange={(v) => onChange({ routeTo: v })} />
          <NumberField ariaLabel="Answer within, in minutes" invalid={wrong === "slaMinutes"} describedBy={PROBLEM_ID} min={1} width={80} value={Number.isFinite(r.slaMinutes) ? r.slaMinutes : null} onInput={(v) => onChange({ slaMinutes: v ?? Number.NaN })} />
        </>}
        {removable && <IconButton icon="trash" label={`Remove draft rule ${r.action.trim() || "with no action"}`} onClick={onRemove} />}
      </div>
    </li>
  );
}

function CountsLine({ c }: { c: DryRunCounts }) {
  return <>{OUTCOMES.map((o) => `${o.label.toLowerCase()} ${shownCount(c[o.key])}`).join(", ")}</>;
}

/** The result beside the plan: the counts and the detail behind the dots, or what is missing; always that nothing was saved. */
export function DryRunPanel({ result, onClear }: { result: TeamDryRun; onClear: () => void }) {
  return (
    <section class="floor-dry" aria-label={`Dry run on ${result.team.name}`}>
      <h3 class="floor-dryhead">Dry run on {result.team.name}</h3>
      <p class="floor-drylead">{dryRunSentence(result)}</p>
      {result.kind === "counted" ? <>
        <ul class="floor-drycounts" aria-label="Counts">
          {dotsOf(result.counts).map((d) => (
            <li key={d.key} data-outcome={d.key}><span class="floor-dotrow" data-outcome={d.key} aria-hidden="true">{Array.from({ length: Math.max(1, d.dots) }, (_, i) => <i key={i} data-empty={d.dots === 0 || undefined} />)}</span>{d.label}: {d.shown}</li>
          ))}
        </ul>
        {result.lines.length > 0 && (
          <ul class="floor-drylines" aria-label="By kind of action">
            {result.lines.map((l) => <li key={l.action}><span class="mono">{l.action}</span>: <CountsLine c={l.counts} /></li>)}
          </ul>
        )}
        {result.estimated && <Note icon="info">This rule loosens what agents may do, so the counts are estimated: what it would have allowed never reached the log.</Note>}
        <p class="floor-drynote muted">Counts by team only, over the last {result.windowDays} days. A count under 3 shows as “fewer than 3”, so no dot points at a person.</p>
      </> : (
        <>
          <p class="floor-drynote">What a team-scoped dry run against the past still needs:</p>
          <ul class="floor-drymissing">{result.missing.map((m) => <li key={m}>{m}</li>)}</ul>
        </>
      )}
      <Note icon="lock">{NOTHING_SAVED}</Note>
      <div><Button size="sm" onClick={onClear}>Clear</Button></div>
    </section>
  );
}

/**
 * The tray: draft rules (the Policies rule editor's shape), the keyboard way to drop one on a team, the drag, and the
 * result. `result` and `onResult` are held by the caller so the plan can draw the dots.
 */
export function DraftRuleTray({ floor, result, onResult, evaluate = portalTeamDryRun }: { floor: Floor; result: TeamDryRun | null; onResult: (r: TeamDryRun | null) => void; evaluate?: TeamDryRunEvaluator }) {
  const teams = useMemo(() => dropTargets(floor), [floor]);
  const nextId = useRef(2);
  const [rules, setRules] = useState<TrayRule[]>(() => [newTrayRule("r1")]);
  const [ruleId, setRuleId] = useState("r1");
  const [teamId, setTeamId] = useState(teams[0]?.id ?? "");
  const [status, setStatus] = useState("");
  const [problem, setProblem] = useState<{ id: string; field: "action" | "slaMinutes"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const live = useRef(true);
  const box = useRef<HTMLElement>(null);
  const chips = useRef(new Map<string, HTMLButtonElement>());
  const drag = useRef<{ id: string; el: HTMLElement; x: number; y: number; on: boolean } | null>(null);
  const swallow = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  // A team that left the plan (a reload) is not offered; keep a valid choice.
  useEffect(() => { if (!teams.some((t) => t.id === teamId)) setTeamId(teams[0]?.id ?? ""); }, [teams, teamId]);
  useEffect(() => { if (!rules.some((r) => r.id === ruleId) && rules[0]) setRuleId(rules[0].id); }, [rules, ruleId]);

  const run = async (rid: string, team: DryRunTeam) => {
    const r = rules.find((x) => x.id === rid);
    if (!r) return;
    const wrong = trayRuleWrong(r);
    if (wrong) { setProblem({ id: rid, field: wrong.field, text: wrong.problem }); setStatus(`Nothing ran. ${wrong.problem}`); return; }
    setProblem(null);
    const n = ++seq.current;
    setBusy(true);
    setStatus(`Dry-running “${trayRuleShort(r)}” on ${team.name}…`);
    try {
      const out = acceptDryRun(await evaluate(ruleOf(r), team), team);
      if (!live.current || n !== seq.current) return;
      if (!latest.current.teams.some((entry) => entry.id === team.id)) {
        onResult(null);
        setStatus("That team is no longer on the plan. Choose a current team to try again.");
        return;
      }
      setTeamId(team.id);
      onResult(out);
      setStatus(out ? `Dry-ran “${trayRuleShort(r)}” on ${team.name}. Nothing was saved, published or applied.` : "The dry run gave no answer Portal could use. Nothing was saved, published or applied.");
    } catch {
      if (!live.current || n !== seq.current) return;
      onResult(null);
      setStatus("The dry run failed. Nothing was saved, published or applied.");
    } finally {
      if (live.current && n === seq.current) setBusy(false);
    }
  };
  const latest = useRef({ run, teams });
  latest.current = { run, teams };

  // The drag: pointer events, so a mouse, a pen and touch all work. Moving the chip a few pixels starts it; letting go over
  // a team dry-runs there, anywhere else puts the rule down. Escape cancels.
  useEffect(() => {
    const area = () => box.current?.closest(".floor-withtray") ?? null;
    const mark = (id: string | null) => {
      for (const el of area()?.querySelectorAll<HTMLElement>(`[${DROP_ATTR}]`) ?? []) el.classList.toggle("floor-dropover", id !== null && el.getAttribute(DROP_ATTR) === id);
    };
    const reset = (d: NonNullable<typeof drag.current>) => { d.el.classList.remove("floor-chip-dragging"); d.el.style.transform = ""; mark(null); };
    const move = (e: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (!d.on && Math.hypot(dx, dy) < DRAG_START_PX) return;
      d.on = true;
      d.el.classList.add("floor-chip-dragging");
      d.el.style.transform = `translate(${dx}px, ${dy}px)`;
      mark(teamAt(e, area()));
    };
    const end = (e: PointerEvent, cancel: boolean) => {
      const d = drag.current;
      if (!d) return;
      drag.current = null;
      reset(d);
      if (!d.on) return;
      swallow.current = true;
      setTimeout(() => { swallow.current = false; }, 0);
      const id = cancel ? null : teamAt(e, area());
      const team = latest.current.teams.find((t) => t.id === id);
      if (team) { setRuleId(d.id); void latest.current.run(d.id, team); } else setStatus(cancel ? "Put down. Nothing ran." : "Dropped outside a team. Nothing ran.");
    };
    const up = (e: PointerEvent) => end(e, false);
    const cancel = (e: PointerEvent) => end(e, true);
    const key = (e: KeyboardEvent) => {
      const d = drag.current;
      if (e.key !== "Escape" || !d) return;
      drag.current = null;
      reset(d);
      if (d.on) setStatus("Put down. Nothing ran.");
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", cancel);
    addEventListener("keydown", key);
    return () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", cancel);
      removeEventListener("keydown", key);
      if (drag.current) reset(drag.current);
      drag.current = null;
    };
  }, []);

  const startDrag = (id: string) => (e: PointerEvent) => {
    if (e.button !== 0 || busy) return;
    const el = chips.current.get(id);
    if (el) drag.current = { id, el, x: e.clientX, y: e.clientY, on: false };
  };
  /** Pressing a chip (without dragging it) picks that rule and moves to the team list. */
  const pressChip = (id: string) => {
    if (swallow.current) { swallow.current = false; return; }
    setRuleId(id);
    const r = rules.find((x) => x.id === id);
    if (r) setStatus(`Picked “${trayRuleShort(r)}”. Choose a team and press Dry-run.`);
    box.current?.querySelector<HTMLSelectElement>("[data-tray-team] select")?.focus();
  };

  const update = (id: string, patch: Partial<RiskRule>) => setRules((xs) => xs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const add = () => {
    if (rules.length >= MAX_TRAY_RULES) return;
    const id = `r${nextId.current++}`;
    setRules((xs) => [...xs, newTrayRule(id)]);
    setRuleId(id);
  };
  const remove = (id: string) => setRules((xs) => xs.filter((r) => r.id !== id));

  const chosenTeam = teams.find((t) => t.id === teamId);
  return (
    <aside class="floor-tray" aria-label="Draft rules" ref={box}>
      <h3 class="floor-trayhead">Draft rules</h3>
      <p class="floor-traynote muted">Try a high-risk agent rule on one team before it goes anywhere. Rules here stay on this screen: they are never saved or published.</p>
      <ul class="floor-trayrules" aria-label="Draft rules in the tray">
        {rules.map((r) => (
          <RuleFields key={r.id} r={r} wrong={problem?.id === r.id ? problem.field : undefined} removable={rules.length > 1} onChange={(p) => update(r.id, p)} onRemove={() => remove(r.id)} onChip={startDrag(r.id)} onPress={() => pressChip(r.id)}
            chipRef={(el) => { if (el) chips.current.set(r.id, el); else chips.current.delete(r.id); }} />
        ))}
      </ul>
      {rules.length < MAX_TRAY_RULES && <div><Button size="sm" icon="plus" onClick={add}>Add a draft rule</Button></div>}
      <p class="floor-traynote muted">Drag a rule onto a team, or pick a rule and a team here:</p>
      <div class="floor-traypick">
        {rules.length > 1 && <div data-tray-rule><Select label="Rule" value={ruleId} options={rules.map((r) => ({ value: r.id, label: trayRuleShort(r) }))} onChange={setRuleId} /></div>}
        <div data-tray-team>
          <Select label="Team" value={teamId} options={teams.length ? teams.map((t) => ({ value: t.id, label: t.name })) : [{ value: "", label: "No team to try it on" }]} onChange={setTeamId} disabled={!teams.length} />
        </div>
        <Button kind="primary" size="sm" disabled={busy || !chosenTeam} onClick={() => { if (chosenTeam) void run(ruleId, chosenTeam); }}>{chosenTeam ? `Dry-run on ${chosenTeam.name}` : "Dry-run"}</Button>
      </div>
      {/* The line under it says it aloud, once. */}
      {problem && <div id={PROBLEM_ID} class="hint floor-trayproblem">{problem.text}</div>}
      <p class="floor-traystatus muted" aria-live="polite">{status}</p>
      {result && <DryRunPanel result={result} onClear={() => { onResult(null); setStatus("Cleared. Nothing was saved, published or applied."); }} />}
    </aside>
  );
}
