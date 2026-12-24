// Sidebar panel: routines with their next run, and one-click recipes. Recipes that need inputs or confirmation open the main view.
import { Empty, ErrorNote, Icon, IconButton, Skeleton } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { type Recipe, appInfo, askSteps, deviceTzOffset, formatWhen, lastRan } from "../core";
import { type RoutineRow, api, explain, handOff } from "./api";
import { isQuestion } from "../question";
import { useData } from "./parts";
import { nextRunOf } from "../skip";
import { whenWords } from "../when";
import { useSidebarRows } from "./sidebarRows";

const openMain = (params: Record<string, unknown>) => mini.ui.openView({ view: "main", params });
/** When a routine runs next, past any runs being skipped: "14:30" today, else "Tomorrow 09:00". */
const nextWhen = (r: RoutineRow, tz: number) => {
  const now = Date.now(), next = nextRunOf(r, now);
  return next ? formatWhen(next, tz, now, r.schedule.timeZone).replace(/^Today /, "") : "";
};
/** The panel shows at most this many rows at rest; the rest are one "N more" press away, in place. */
const LIMIT = 10;

export function Sidebar() {
  const d = useData();
  const running = useRef(new Set<string>());
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const tz = deviceTzOffset();
  // A recipe's row in Mini's sidebar opens it in the main view, where its inputs and Run are.
  const show = (params: Record<string, unknown>) => { Promise.resolve(openMain(params)).catch(() => undefined); };
  useSidebarRows((recipeId) => show({ recipeId }), (draft) => show({ draft }));

  const run = async (r: Recipe) => {
    if (!active.current || running.current.has(r.id)) return;
    if (askSteps(r).length || r.steps.some(isQuestion) || r.inputs.some((i) => i.required && !i.default) || r.apps.some((a) => d.installed.size > 0 && !d.installed.has(a))) { openMain({ recipeId: r.id }); return; }
    const { account, workspace } = mini.context;
    const isCurrent = () => active.current && mini.context.account === account && mini.context.workspace === workspace;
    running.current.add(r.id);
    setBusy(new Set(running.current));
    try {
      const out = await api.run(r.id, {});
      if (!isCurrent()) return;
      if (out.handoff) handOff(out);
      mini.ui.toast(`${r.title}: ${out.summary}`);
    } catch (e) { if (isCurrent()) mini.ui.toastError(explain(e)); }
    finally { running.current.delete(r.id); if (active.current) setBusy(new Set(running.current)); }
  };

  // Routines take up to 5 rows and recipes fill the rest (at least 3); a running recipe always shows. Data order is kept.
  const [showAllRoutines, setShowAllRoutines] = useState(false);
  const [showAllRecipes, setShowAllRecipes] = useState(false);
  const routineCount = d.routines?.length ?? 0;
  const cut = routineCount + (d.recipes?.length ?? 0) > LIMIT;
  const routineCap = Math.min(routineCount, 5);
  const routineRows = d.routines && cut && !showAllRoutines ? d.routines.slice(0, routineCap) : d.routines;
  const recipeCap = Math.max(3, LIMIT - routineCap);
  const recipeRows = d.recipes && cut && !showAllRecipes ? d.recipes.filter((r, i) => i < recipeCap || busy.has(r.id)) : d.recipes;
  const more = (hidden: number, show: () => void) => hidden > 0 && (
    <div class="item"><button type="button" class="t rc-sub" onClick={show}>{hidden} more</button></div>
  );

  return (
    <div class="rc-side mini-root">
      <div class="scroll" data-mini-region="sidebar" data-mini-region-label="Routines and recipes">
        {(routineRows === null || routineRows.length > 0 || d.routineError) && <div class="sec">Routines</div>}
        {d.routineError && <div class="rc-err" role="alert">{d.routineError}</div>}
        {routineRows === null ? <div style={{ padding: "var(--sp-2)" }}><Skeleton height={10} /></div> : routineRows.map((r) => { const last = lastRan(r.history), waits = r.enabled && r.when ? whenWords(r.when) : ""; return (
          <div class="item" key={r.id}>
            <Icon name="clock" size={12} color="var(--muted)" />
            <button type="button" class="t" onClick={() => openMain({ tab: "routines", routineId: r.id })}>{r.label}</button>
            <span class={waits ? "w wh-side" : "w"} title={waits || (last ? `Last run: ${last.note ?? last.summary}` : undefined)}>{!r.enabled ? "Paused" : waits || nextWhen(r, tz)}</span>
          </div>
        ); })}
        {routineRows && more(routineCount - routineRows.length, () => setShowAllRoutines(true))}
        <div class="sec">Recipes</div>
        {d.error && <div class="rc-err" role="alert">{d.error}</div>}
        {recipeRows === null ? <div style={{ padding: "var(--sp-2)" }}><Skeleton height={10} /></div> : recipeRows.length === 0 ? !d.error && <Empty icon="wand" title="No recipes" /> : recipeRows.map((r) => (
          <div class="item" key={r.id}>
            <Icon name={r.icon || appInfo(r.apps[0] ?? "").icon} size={12} color="var(--muted)" />
            <button type="button" class="t" onClick={() => openMain({ recipeId: r.id })} title={r.description ? `${r.title}: ${r.description}` : r.title}>{r.title}</button>
            <IconButton icon="play" label={`Run ${r.title}`} onClick={() => void run(r)} disabled={busy.has(r.id)} size={13} />
          </div>
        ))}
        {recipeRows && more((d.recipes?.length ?? 0) - recipeRows.length, () => setShowAllRecipes(true))}
      </div>
    </div>
  );
}
