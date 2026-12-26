// The Goals widget (CONTRACT § 3.7): each goal on the way with where it is and how sure people are of it. Pure: the worker reads
// (worker.ts, `goalsHere`), this draws. It says how a goal does and never who said what, so there is no name in it. A press opens the
// goal, where it can be said how it moved. A project's goals are as this device saw them last.
import type { GoalRow, GoalsOut } from "./ownGoals";
import type { Way } from "./places";

const APP_ID = "dev.mini.checkin", LISTED = 5, TITLE_MAX = 120;
type Tint = "ok" | "warn" | "danger";
interface Open { app: string; view: string; params: Way }
interface Item { id: string; title: string; subtitle: string; icon: string; tint?: Tint; badge?: string; open: Open }
export interface GoalsWidget {
  kind: "list" | "empty"; title: string; updatedAt: number; value?: number; subtitle?: string; items?: Item[];
  empty?: { text: string; icon: string }; footer?: { text: string; open: Open }; glance?: { text: string; icon: string };
}
const open = (goal?: string): Open => ({ app: APP_ID, view: "main", params: { place: "goals", ...(goal ? { goal } : {}) } });
const line = (s: string): string => { const t = s.replace(/\s+/g, " ").trim(); return t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1).trimEnd()}…` : t; };
const TINT: Record<string, Tint> = { Likely: "ok", "Not sure": "warn", Unlikely: "danger" };

/** `shared`: they are a project's. `today`: "YYYY-MM-DD" where the person is. */
export function goalsWidget({ known, goals }: Pick<GoalsOut, "known" | "goals">, { shared, today, now }: { shared: boolean; today: string; now: number }): GoalsWidget {
  const base = { title: "Goals", updatedAt: now };
  if (!known) return { ...base, kind: "empty", empty: { text: "Open Check-ins once to see this project’s goals here.", icon: "flag" }, footer: { text: "Open Goals", open: open() } };
  const way = goals.filter(g => g.from <= today);
  if (!way.length) return { ...base, kind: "empty", empty: { text: goals.length ? "No goal has begun yet." : shared ? "This project has no goals yet." : "No goals yet. Only you see the ones you add.", icon: "flag" }, footer: { text: goals.length ? "See what is coming up" : "Add a goal", open: open() } };
  const over = (g: GoalRow) => g.to < today, unsure = way.filter(g => !over(g) && g.sure === "Unlikely").length, ended = way.filter(over).length;
  // What needs a look comes first, and the rest stays in the order of the page.
  const order = [...way].sort((a, b) => Number(over(b)) - Number(over(a)) || Number(b.sure === "Unlikely") - Number(a.sure === "Unlikely"));
  const row = (g: GoalRow): Item => {
    const tint = over(g) ? "warn" : g.sure ? TINT[g.sure] : undefined, blocked = g.inTheWay.length;
    return { id: g.id, title: line(g.title), icon: "flag", ...(tint ? { tint } : {}), open: open(g.id),
      subtitle: line([g.now, over(g) ? "its time is over" : g.sure ? (g.sure === "Not sure" ? "not sure yet" : `${g.sure.toLowerCase()} in time`) : "nothing said yet", blocked ? `${blocked} in its way` : ""].filter(Boolean).join(" · ")) };
  };
  const text = ended ? `${ended} to finish` : unsure ? `${unsure} unlikely in time` : `${way.length} on the way`;
  return { ...base, kind: "list", value: way.length, subtitle: "on the way", items: order.slice(0, LISTED).map(row), ...(way.length > LISTED ? { footer: { text: "See all goals", open: open() } } : {}), glance: { text, icon: "flag" } };
}
