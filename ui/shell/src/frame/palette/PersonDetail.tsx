// Beside the list for a person (palette/people.ts): what you already have together, and the first things to do with them.
import { useEffect } from "preact/hooks";
import { Button } from "@mini/kit";
import type { CrossHit } from "../../state/crossSearch";
import type { Together } from "../../state/people";
import type { PaletteItem } from "../../state/rank";
import { parsePick } from "../../state/snoozePick";
import { personOf } from "./people";
import { daySaid } from "./quickAdd";
import { formatRelativeTime } from "./system";
import { PERSON_REST_MS, type People, type PeopleDeps } from "./usePeople";
import "./glance.css";

const TASKS = 4;
interface Part { heading: string; lines: { key: string; what: string; more?: string }[]; says?: string }

/** The parts that hold something. An app that is not here, or did not answer, has no part. */
export function togetherParts(t: Together): Part[] {
  const out: Part[] = [];
  if (t.tasks?.hits.length) {
    const left = t.tasks.hits.length - TASKS + t.tasks.more;
    out.push({ heading: "Their tasks on the board", lines: t.tasks.hits.slice(0, TASKS).map((h) => ({ key: h.id, what: h.title, more: taskMore(h) })), ...(left > 0 ? { says: `${left} more` } : {}) });
  }
  if (t.events?.length) out.push({ heading: "Coming up for you both", lines: t.events.map((h) => ({ key: h.id, what: h.title, more: h.sub })) });
  if (t.thread) out.push({ heading: "Your messages", lines: [{ key: t.thread.id, what: t.thread.line || "A conversation in Portal", more: [t.thread.at ? formatRelativeTime(t.thread.at) : "", t.thread.unread ? `${t.thread.unread} unread` : ""].filter(Boolean).join(" · ") }] });
  return out;
}
/** The column and the day, in words: the person's own name on each of their tasks says nothing. */
function taskMore(h: CrossHit): string {
  const due = h.facts?.due ? parsePick(h.facts.due, "00:00") : null;
  return [h.facts?.columns?.find((c) => c.id === h.facts?.column)?.name, due === null ? "" : `due ${daySaid(due, Date.now()).replace(/^To/, "to")}`].filter(Boolean).join(" · ");
}

export function PersonDetail({ item, people, deps }: { item: PaletteItem; people: People; deps: PeopleDeps }) {
  const r = personOf(item);
  useEffect(() => {
    if (!r) return;
    const t = setTimeout(() => people.look(r.person), PERSON_REST_MS);
    return () => clearTimeout(t);
  }, [r?.person.key, r?.person.kept]);
  if (!r) return null;
  const t = people.togetherWith(r.person), parts = t ? togetherParts(t) : [], verbs = people.verbs(item);
  const team = r.person.from === "team";
  return (
    <div class="pal-glance pal-person">
      {r.person.email && <p dir="auto">{r.person.email}</p>}
      {parts.map((p) => (
        <section key={p.heading} aria-label={p.heading}>
          <h3>{p.heading}</h3>
          {/* biome-ignore lint/a11y/noRedundantRoles: Safari drops the list from a list drawn without its own marks */}
          <ul role="list">{p.lines.map((l) => <li key={l.key}><span class="pal-glance-what"><span dir="auto">{l.what}</span>{l.more && <span class="pal-glance-more" dir="auto">{l.more}</span>}</span></li>)}</ul>
          {p.says && <p>{p.says}</p>}
        </section>
      ))}
      {team && !parts.length && <p role="status">{t ? "Nothing together to show yet." : "Looking at what you have together…"}</p>}
      <div class="pal-glance-acts">
        {verbs.slice(0, 3).map((v, i) => <Button key={v.id} kind={i ? undefined : "primary"} size="sm" icon={v.icon} onClick={() => people.act(v, deps)}>{v.title}</Button>)}
      </div>
    </div>
  );
}
