// AsideTime: one quiet button on a thing that has a day (a trip, a payment, a chore). It says when the person set time aside for
// it on their Schedule, and opens that day; before that it offers to. The time is an Only me event in Schedule, and it is read
// from there each time, so one that was moved or deleted there is never shown as it was.
//
// Nothing shows without Schedule, while its Labs switch "Time for your dates" is off, or when it does not answer: Schedule says
// so itself (`dates: true` in `schedule.about.list.v1`), so an app needs no switch of its own. The app declares that action under
// `actions.invoke`, and `shell.views`. `id` is the one the app gives the same date in `dates.items` (developer/dates-items.md).
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "../components";
import "./asideTime.css";

const SCHEDULE = "dev.mini.schedule";
export const ASIDE_LIST = "schedule.about.list.v1";

/** The part of `mini` this uses. */
export interface AsideHost {
  app: { id: string };
  invoke?: (action: string, input: unknown) => Promise<{ status: string; output?: unknown }>;
  on: (name: "visibility", fn: (visible: boolean) => void) => () => void;
  ui: { openView?: (args: { app: string; view: string; params: Record<string, unknown> }) => unknown };
}
export interface AsideDate {
  id: string;
  title: string;
  /** The local day, `YYYY-MM-DD`. */
  day: string;
  /** Where the event leads back to, in the app's own views. */
  open: { view: string; params?: Record<string, unknown> };
}

const rec = (x: unknown): Record<string, unknown> => (typeof x === "object" && x !== null ? x as Record<string, unknown> : {});
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const instant = (x: unknown): number => (typeof x === "string" && STAMP.test(x) ? new Date(x).getTime() : Number.NaN);

export interface Aside { day: string; start: number; end: number }
/** Schedule's answer: null when it does not offer this, else the times that are not over, soonest first. */
export function readAside(out: unknown, id: string, now: number): Aside[] | null {
  const { events, dates } = rec(out);
  if (dates !== true || !Array.isArray(events)) return null;
  return events.flatMap((e): Aside[] => {
    const { task, start, end } = rec(e), from = instant(start), to = instant(end);
    return task === id && to > from && to > now ? [{ day: String(start).slice(0, 10), start: from, end: to }] : [];
  }).sort((a, b) => a.start - b.start);
}
const range = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
/** "Time set aside: Tue, Feb 6, 9:00 – 10:00 AM", with how many more there are. */
export const asideSaid = ([first, ...more]: readonly Aside[]): string =>
  first ? `Time set aside: ${range.formatRange(first.start, first.end)}${more.length ? `, and ${more.length} more` : ""}` : "Set aside time";

export function AsideTime({ host, date }: { host: AsideHost; date: AsideDate }) {
  const [found, setFound] = useState<{ id: string; times: Aside[] | null }>();
  const { id } = date, asked = useRef(0);
  useEffect(() => {
    const look = () => {
      const mine = ++asked.current, settle = (times: Aside[] | null) => { if (mine === asked.current) setFound({ id, times }); };
      // `invoke` and not `call`: an ask that would wait for an approval is one this line goes without.
      const answer = host.invoke?.(ASIDE_LIST, { app: host.app.id, tasks: [id] });
      if (answer) answer.then((r) => settle(r.status === "ok" ? readAside(r.output, id, Date.now()) : null), () => settle(null));
    };
    look();
    window.addEventListener("focus", look);
    const off = host.on("visibility", (visible) => { if (visible) look(); });
    return () => { asked.current++; window.removeEventListener("focus", look); off(); };
  }, [host, id]);
  const times = found?.id === id ? found.times : null;
  if (!times) return null;
  const [first] = times;
  const open = () => {
    const at = Date.now(), params = first ? { day: first.day, at } : { dateFor: { app: host.app.id, id, title: date.title, day: date.day, open: date.open }, at };
    host.ui.openView?.({ app: SCHEDULE, view: "main", params });
  };
  return <Button class="mini-aside" size="sm" kind="ghost" icon={first ? "clock" : "cal"} title={first ? "Open that day in Schedule" : "Pick an hour in Schedule. Only you see it."} onClick={open}>{asideSaid(times)}</Button>;
}
