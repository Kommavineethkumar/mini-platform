// Sidebar panel: routines with their next run, and one-click recipes. Recipes that need inputs or confirmation open the main view.
import { Empty, ErrorNote, Icon, IconButton, Skeleton } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { type Recipe, appInfo, askSteps, deviceTzOffset, formatWhen } from "../core";
import { api, explain, handOff } from "./api";
import { useData } from "./parts";
import { useSidebarRows } from "./sidebarRows";

const openMain = (params: Record<string, unknown>) => mini.ui.openView({ view: "main", params });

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
  useSidebarRows((recipeId) => { Promise.resolve(openMain({ recipeId })).catch(() => undefined); });

  const run = async (r: Recipe) => {
    if (!active.current || running.current.has(r.id)) return;
    if (askSteps(r).length || r.inputs.some((i) => i.required && !i.default) || r.apps.some((a) => d.installed.size > 0 && !d.installed.has(a))) { openMain({ recipeId: r.id }); return; }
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

  return (
    <div class="rc-side mini-root">
      <div class="scroll" data-mini-region="sidebar" data-mini-region-label="Routines and recipes">
        <div class="sec">Routines</div>
        {d.routineError && <div class="rc-err" role="alert">{d.routineError}</div>}
        {d.routines === null ? <div style={{ padding: "var(--sp-2)" }}><Skeleton height={10} /></div> : d.routines.length === 0 ? (
          !d.routineError && <div class="rc-sub" style={{ padding: "var(--sp-05) var(--sp-2) var(--sp-15)" }}>None yet. Make one from a recipe.</div>
        ) : d.routines.map((r) => (
          <div class="item" key={r.id}>
            <Icon name="clock" size={12} color="var(--muted)" />
            <button type="button" class="t" onClick={() => openMain({ tab: "routines", routineId: r.id })}>{r.label}</button>
            <span class="w" title={r.history[0] ? `Last run: ${r.history[0].note ?? r.history[0].summary}` : undefined}>{r.enabled ? (r.host?.nextAt ? formatWhen(r.host.nextAt, tz, Date.now(), r.schedule.timeZone).replace(/^Today /, "") : "") : "Paused"}</span>
          </div>
        ))}
        <div class="sec">Recipes</div>
        {d.error && <div class="rc-err" role="alert">{d.error}</div>}
        {d.recipes === null ? <div style={{ padding: "var(--sp-2)" }}><Skeleton height={10} /></div> : d.recipes.length === 0 ? !d.error && <Empty icon="wand" title="No recipes" /> : d.recipes.map((r) => (
          <div class="item" key={r.id}>
            <Icon name={r.icon || appInfo(r.apps[0] ?? "").icon} size={12} color="var(--muted)" />
            <button type="button" class="t" onClick={() => openMain({ recipeId: r.id })} title={r.description}>{r.title}</button>
            <IconButton icon="play" label={`Run ${r.title}`} onClick={() => void run(r)} disabled={busy.has(r.id)} size={13} />
          </div>
        ))}
      </div>
    </div>
  );
}
