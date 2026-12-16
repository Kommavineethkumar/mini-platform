import { Button, IconButton, Select } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useLayoutEffect, useRef, useState } from "preact/hooks";

const ACTION = "teamboard.portfolio.schedule.v1";
const MAX_ROWS = 250;
const UNAVAILABLE = "Shared portfolio milestones are unavailable.";
export interface PortfolioWeekScope {
  weekStart: string;
  days: readonly string[];
}
export interface SharedMilestone { shareId: string; title: string; projectLabel: string; day: string }
interface Choice { id: string; name: string }
type Phase = "listing" | "choose" | "reading" | "ready" | "unavailable";
interface Panel {
  scope: PortfolioWeekScope;
  phase: Phase;
  choices: Choice[];
  selected: string;
  milestones: SharedMilestone[];
  /** A read started from "Refresh": the button keeps saying Refresh while it runs. */
  refreshing?: boolean;
}

const record = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;
const label = (v: unknown): v is string => typeof v === "string" && !!v.trim() && v.length <= 256;
const idOf = (v: unknown, pattern: RegExp): v is string => typeof v === "string" && pattern.test(v);
const unavailable = () => new Error(UNAVAILABLE);

function portfolioChoices(value: unknown): Choice[] {
  const r = record(value);
  if (r?.kind !== "choices" || !Array.isArray(r.portfolios) || r.portfolios.length > MAX_ROWS) throw unavailable();
  const seen = new Set<string>();
  return r.portfolios.map(raw => {
    const item = record(raw);
    if (!item || !idOf(item.id, /^pf_[a-z0-9]{1,64}$/) || !label(item.name) || seen.has(item.id)) throw unavailable();
    seen.add(item.id);
    return { id: item.id, name: item.name };
  });
}

function milestonesFor(value: unknown, panel: Panel): SharedMilestone[] {
  const r = record(value);
  if (r?.kind !== "week" || r.portfolioId !== panel.selected || r.weekStart !== panel.scope.weekStart ||
      !Array.isArray(r.milestones) || r.milestones.length > MAX_ROWS) throw unavailable();
  const seen = new Set<string>();
  return r.milestones.map(raw => {
    const item = record(raw);
    if (!item || !idOf(item.shareId, /^pfs_[a-z0-9]{1,64}$/) || !label(item.title) || !label(item.projectLabel) ||
        typeof item.day !== "string" || !panel.scope.days.includes(item.day) || seen.has(item.shareId)) throw unavailable();
    seen.add(item.shareId);
    return { shareId: item.shareId, title: item.title, projectLabel: item.projectLabel, day: item.day };
  });
}

/** Read only on a person's explicit click. Unlike the other overlay sources this one is never polled or remembered. */
export function usePortfolioWeek(scope: PortfolioWeekScope | null, ownsRoom: () => boolean) {
  const owner = useRef({ scope, ownsRoom });
  owner.current = { scope, ownsRoom };
  const mounted = useRef(false);
  const ref = useRef<Panel | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const update = (next: Panel | null) => { ref.current = next; setPanel(next); };
  const close = () => { if (ref.current) update(null); };
  const owns = (candidate: PortfolioWeekScope) =>
    mounted.current && owner.current.scope === candidate && owner.current.ownsRoom();
  const current = (candidate: Panel) => ref.current === candidate && owns(candidate.scope) && mini.visible;

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useLayoutEffect(() => {
    close();
    if (!scope) return;
    const offContext = mini.on("context", close);
    const offActive = mini.onActive(active => { if (!active) close(); });
    return () => { offContext(); offActive(); };
  }, [scope]);

  const list = async (reviewed: Panel | null, exact: PortfolioWeekScope) => {
    if (ref.current !== reviewed || !owns(exact) || !mini.visible) return;
    const pending: Panel = { scope: exact, phase: "listing", choices: [], selected: "", milestones: [] };
    update(pending);
    try {
      const choices = portfolioChoices(await mini.call(ACTION, {}));
      if (current(pending)) update({ ...pending, phase: "choose", choices });
    } catch {
      if (current(pending)) update({ ...pending, phase: "unavailable" });
    }
  };
  const select = (selected: string, reviewed: Panel) => {
    if (!current(reviewed) || (selected && !reviewed.choices.some(p => p.id === selected))) return;
    update({ ...reviewed, phase: "choose", selected, milestones: [] });
  };
  const read = async (reviewed: Panel) => {
    if (!current(reviewed) || !reviewed.selected || (reviewed.phase !== "choose" && reviewed.phase !== "ready")) return;
    const pending: Panel = { ...reviewed, phase: "reading", milestones: [], refreshing: reviewed.phase === "ready" };
    update(pending);
    try {
      const rows = milestonesFor(await mini.call(ACTION, { portfolioId: pending.selected, weekStart: pending.scope.weekStart }), pending);
      if (current(pending)) update({ ...pending, phase: "ready", milestones: rows });
    } catch {
      if (current(pending)) update({ ...pending, phase: "unavailable", choices: [], selected: "" });
    }
  };

  const active = scope && panel?.scope === scope && owner.current.ownsRoom() ? panel : null;
  const reading = active?.phase === "reading";
  const toggle = () => {
    if (!scope || ref.current !== active || !owns(scope) || !mini.visible) return;
    if (active) close(); else void list(null, scope);
  };
  // Two portfolios may share a name: they are told apart by their place in the list, never by their id.
  const named = (choice: Choice, index: number, all: Choice[]) => {
    if (!all.some(other => other.id !== choice.id && other.name === choice.name)) return choice.name;
    return `${choice.name} (${all.slice(0, index + 1).filter(other => other.name === choice.name).length})`;
  };
  // The row shows only while the person has it open (from the header's More menu); closed, nothing of it is drawn.
  const controls = active && (
    <fieldset class="show-row portfolio-schedule" aria-label="Shared portfolio milestones">
      {active.phase === "listing" && <span role="status">Checking available portfolios…</span>}
      {active.phase === "unavailable" && <>
        <span role="status">{UNAVAILABLE}</span>
        <Button size="sm" onClick={() => { if (scope) void list(active, scope); }}>Check portfolios again</Button>
      </>}
      {active.phase === "choose" && active.choices.length === 0 && <span role="status">No portfolios shared with you.</span>}
      {active.choices.length > 0 && <>
        <Select ariaLabel="Shared milestones portfolio" value={active.selected} disabled={reading} onChange={value => select(value, active)}
          options={[{ value: "", label: "Choose a portfolio" }, ...active.choices.map((choice, i, all) => ({ value: choice.id, label: named(choice, i, all) }))]} />
        {/* aria-disabled, not disabled, while reading: the button keeps focus, and a second press is ignored by `read`. */}
        <button type="button" class="btn sm" disabled={!active.selected}
          aria-disabled={reading || undefined} aria-busy={reading || undefined} onClick={() => void read(active)}>
          {active.phase === "ready" || (reading && active.refreshing) ? "Refresh shared milestones" : "Show milestones for this week"}
        </button>
        {reading && <span role="status">Checking this week's shared milestones…</span>}
        {active.phase === "ready" && <span role="status">{active.milestones.length ? "Read-only dates. Refresh to check for changes." : "No shared milestones in this week."}</span>}
      </>}
      <span class="grow" />
      <IconButton icon="x" label="Hide shared portfolio milestones" onClick={toggle} />
    </fieldset>
  );
  return {
    controls, close, milestones: active?.milestones, toggle,
    /** Whether the panel can be offered at all: a team week this app instance still owns. */
    applies: !!scope && owner.current.ownsRoom(),
    open: !!active,
  };
}
