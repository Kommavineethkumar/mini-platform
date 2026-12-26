// Some days of the calendar as text to copy, or as a Markdown file: a heading for each day, then who wrote what. Pure.
import { dayFrom, fullDay, dayIn, NO_NAME, passes, type Filter } from "./calendar";
import { healthLabel, type Update } from "./core";
import { plusDays } from "./days";
import { lowered } from "./ownCheckins";
import { plainCheckin } from "./spoken";

export interface Pick { posts: ReadonlyMap<string, Update[]>; nameOf(id: string): string; from: string; to: string; zone: string; filter: Filter; alone: boolean }
export interface PickedDay { day: string; list: { u: Update; name: string }[] }

/** The days that hold something, oldest first, and in each the check-ins in the order they were written. */
export function pickedDays(p: Pick): PickedDay[] {
  const start = dayFrom(p.from, p.zone), end = dayFrom(plusDays(p.to, 1), p.zone), out = new Map<string, PickedDay["list"]>();
  const all = [...p.posts].flatMap(([id, list]) => list.map(u => ({ u, name: id === NO_NAME ? "Name not given" : p.nameOf(id) })));
  for (const x of all.filter(({ u }) => u.createdAt >= start && u.createdAt < end && passes(u, p.filter)).sort((a, b) => a.u.createdAt - b.u.createdAt)) {
    const day = dayIn(x.u.createdAt, p.zone);
    out.set(day, [...(out.get(day) ?? []), x]);
  }
  return [...out].map(([day, list]) => ({ day, list }));
}

/** Whole dates with their year, as the text is read later. */
const kept = (day: string): string => fullDay(day, "");
export function pickedText(p: Pick, format: "text" | "markdown"): string {
  const days = pickedDays(p), md = format === "markdown", title = `Check-ins, ${p.from === p.to ? kept(p.from) : `${kept(p.from)} to ${kept(p.to)}`}`;
  const one = ({ u, name }: PickedDay["list"][number]): string => {
    const health = healthLabel(u.health), who = p.alone ? health : `${name}, ${health.toLowerCase()}`;
    // plainCheckin says a health of its own in front of the words; here it is in the heading.
    return md ? `### ${who}\n\n${lowered(u.body, 2)}` : `${who}\n${plainCheckin({ body: u.body, health: "on_track" })}`;
  };
  return `${[md ? `# ${title}` : title, ...days.flatMap(d => [md ? `## ${kept(d.day)}` : kept(d.day), ...d.list.map(one)])].join("\n\n")}\n`;
}
