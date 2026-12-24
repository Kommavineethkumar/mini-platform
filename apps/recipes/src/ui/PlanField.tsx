// The inputs that hold something planned: a task on the Board and an event on Schedule. Each is kept as its id and shown by its
// name, in the same field with a list to search as a note's (ThingField.tsx). Where the Board or Schedule is missing or refuses,
// the field is a plain text one with a hint.
import { Field, Spinner } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { deviceTzOffset, localParts } from "../core";
import { Closed, Row, type ThingFieldProps } from "./ThingField";

interface Choice { value: string; title: string; sub?: string }
interface Listed { rows: Choice[]; /** Said under the list when it does not hold everything. */ left?: string }
interface Kind { icon: string; empty: string; search: string; none: string; finding: string; gone: string; hint: string; load: () => Promise<Listed>; /** What one that is not in the list is called. */ name: (value: string) => Promise<string | undefined> }

const SHOWN = 40;
const DAY = 86_400_000;
const obj = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

const TASKS: Kind = {
  icon: "kanban", empty: "Choose a task", search: "Search tasks", none: "No tasks on the Board yet.", finding: "Finding the task…", gone: "A task that is not here any more",
  hint: "Your tasks can’t be listed here. Open the task on the Board and choose “Run a recipe on this…” in its menu.",
  load: async () => {
    const r = await mini.call<{ tasks?: unknown[] }>("teamboard.tasks.list.v1", { limit: 500 });
    if (!Array.isArray(r?.tasks)) throw new Error("The Board gave no list.");
    const at = (v: unknown) => Number(obj(v).updatedAt) || 0;
    return { rows: [...r.tasks].sort((a, b) => at(b) - at(a)).flatMap((v) => { const t = obj(v), value = str(t.id); return value ? [{ value, title: str(t.title) || "Untitled task", sub: str(t.column) }] : []; }) };
  },
  name: async (id) => str((await mini.call<{ title?: unknown }>("teamboard.task.get.v1", { id }))?.title) || undefined,
};

const ymd = (ms: number, tz: number): string => { const p = localParts(ms, tz); return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`; };
/** "Thu, 24 Dec, 10:00", in the order the person's own language puts it. `stamp` is local wall time. */
function whenSaid(stamp: string): string {
  const d = new Date(stamp);
  return Number.isNaN(d.getTime()) ? "" : new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(d);
}
export const ONLY_ME = "Events only you can see are not listed. To use them here, turn on “Let recipes and routines read my Only me events” in Schedule’s settings.";

const EVENTS: Kind = {
  icon: "cal", empty: "Choose an event", search: "Search events", none: "No events last week or in the next three.", finding: "Finding the event…", gone: "An event that can’t be read here",
  hint: "Your events can’t be listed here. Open the event in Schedule and choose “Run a recipe on this…”.",
  load: async () => {
    const now = Date.now(), tz = deviceTzOffset();
    // What is coming first, then last week's, for a message after a meeting.
    const read = (from: number, to: number) => mini.call<{ events?: unknown[]; problem?: unknown }>("schedule.events.list.v1", { from: ymd(now + from * DAY, tz), to: ymd(now + to * DAY, tz), limit: 100 });
    const [next, last] = await Promise.all([read(0, 21), read(-7, -1)]);
    if (!Array.isArray(next?.events) || !Array.isArray(last?.events) || str(next.problem)) throw new Error("Schedule gave no list.");
    const all = [...next.events, ...last.events.reverse()].map(obj);
    const rows = all.flatMap((e) => {
      const id = str(e.id), day = str(e.day);
      return id ? [{ value: `${e.private === true ? "me:" : ""}${id}${str(e.repeats) ? `@${day}` : ""}`, title: str(e.title) || "An event", sub: whenSaid(str(e.start)) }] : [];
    });
    return { rows, ...(all.some((e) => e.busy === true) ? { left: ONLY_ME } : {}) };
  },
  name: async (id) => str((await mini.call<{ title?: unknown }>("schedule.event.get.v1", { id }))?.title) || undefined,
};

const PlanField = (k: Kind) => function PickField({ label, value, required, onChange, names, error }: ThingFieldProps) {
  /** Null while the list is on its way; "gone": the app is missing or refused. */
  const [list, setList] = useState<Listed | null | "gone">(null);
  const [other, setOther] = useState<{ value: string; title: string } | null>(null);
  useEffect(() => {
    let live = true;
    k.load().then((r) => { if (live) setList(r); }, () => { if (live) setList("gone"); });
    return () => { live = false; };
  }, []);
  const known = names?.[value] ?? (other?.value === value ? other.title : undefined) ?? (list && list !== "gone" ? list.rows.find((r) => r.value === value)?.title : undefined);
  const ask = value && known === undefined && list && list !== "gone" ? value : "";
  useEffect(() => {
    if (!ask) return;
    let live = true;
    k.name(ask).catch(() => undefined).then((t) => { if (live) setOther({ value: ask, title: t ?? k.gone }); });
    return () => { live = false; };
  }, [ask]);
  // One another app handed over keeps its name here even when the rest can't be listed.
  if (list === "gone" && !(value && known)) return <Field label={label} value={value} onInput={onChange} icon={k.icon} error={error} hint={k.hint} />;
  return (
    <Closed label={label} icon={k.icon} error={error} empty={k.empty} shown={value ? known ?? k.finding : ""} onClear={!required && value ? () => onChange("") : undefined}>
      {(close) => <Choices k={k} list={list === "gone" ? { rows: [], left: k.hint } : list} value={value} onPick={(c) => { setOther({ value: c.value, title: c.title }); onChange(c.value); close(); }} />}
    </Closed>
  );
};

function Choices({ k, list, value, onPick }: { k: Kind; list: Listed | null; value: string; onPick: (c: Choice) => void }) {
  const [q, setQ] = useState("");
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = list?.rows.filter((r) => { const hay = `${r.title} ${r.sub ?? ""}`.toLowerCase(); return words.every((w) => hay.includes(w)); }) ?? [];
  const only = words.length && found.length === 1 ? found[0] : undefined;
  return (
    <>
      <Field ariaLabel={k.search} value={q} onInput={setQ} placeholder={k.search} icon="search" onEnter={() => { if (only) onPick(only); }} />
      <div class="tf-list">
        {found.slice(0, SHOWN).map((r) => <Row key={r.value} icon={k.icon} title={r.title} sub={r.sub} on={r.value === value} onClick={() => onPick(r)} />)}
      </div>
      <div class="rc-sub" role="status">{list === null ? <Spinner size={12} /> : [found.length ? "" : words.length ? `Nothing here is called “${q.trim()}”.` : list.left ? "" : k.none, list.left ?? ""].filter(Boolean).join(" ")}</div>
    </>
  );
}

export const TaskField = PlanField(TASKS);
export const EventField = PlanField(EVENTS);
