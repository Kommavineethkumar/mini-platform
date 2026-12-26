// "Used lately" on an app's page: what the app really did with its permissions, from the host's own count of its calls (access.rs).
// Only what was counted is said; with no uses it says so. Each row's small bars are the last two weeks, a day each.
import type { AppAccessReport, AppAccessUse } from "../../api/client";
import { tileName } from "../common/touchMap";
import { agoWords, timesWords, usedFirst } from "./accessUse";

const SHOWN = 4;

function Bars({ days }: { days: readonly number[] }) {
  const top = Math.max(1, ...days);
  return (
    <svg class="lib-used-bars" viewBox={`0 0 ${days.length * 6} 20`} width={days.length * 6} height="20" aria-hidden="true">
      {days.map((n, i) => { const h = n ? Math.max(3, Math.round((n / top) * 20)) : 1; return <rect key={i} x={i * 6} y={20 - h} width="4" height={h} rx="1" class={n ? "on" : undefined} />; })}
    </svg>
  );
}

export function UsedLately({ appName, report, asks }: { appName: string; report?: AppAccessReport; asks: readonly string[] }) {
  if (!report || !asks.length) return null;
  const used = usedFirst(report.uses, asks);
  if (!used.length) return <p class="lib-used-none muted" data-testid="used-lately">{appName} has used none of these in the last 30 days.</p>;
  const rest = used.length - SHOWN;
  return (
    <section class="lib-used" data-testid="used-lately" aria-label="Used in the last two weeks">
      <h3>Used lately</h3>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
      <ul role="list">
        {used.slice(0, SHOWN).map((u) => (
          <li key={u.capability}>
            <span class="lib-used-name"><b>{tileName(u.capability)}</b><span class="muted">{u.week ? `${timesWords(u.week)} this week` : `${timesWords(u.month)} in 30 days`}{u.agent ? `, also by an agent ${agoWords(u.agent)}` : ""}</span></span>
            <Bars days={u.days} />
            <span class="lib-used-when">{agoWords(u.last)}</span>
          </li>
        ))}
      </ul>
      {rest > 0 && <p class="muted">And {rest} more, in the list below.</p>}
    </section>
  );
}

/** The table's own cell: when it was last used. */
export function UsedCell({ use }: { use?: AppAccessUse }) {
  return <span class="muted" title={use ? `${timesWords(use.month)} in the last 30 days` : "Not in the last 30 days"}>{use ? agoWords(use.last) : "Not lately"}</span>;
}
