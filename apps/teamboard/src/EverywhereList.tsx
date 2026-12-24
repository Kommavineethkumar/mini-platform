// My tasks everywhere (Labs, off by default): the open tasks of every workspace the person has, in one list by day. It is
// the other half of My tasks ("Here | Everywhere"), in an organisation (MyTasks.tsx) and in a personal workspace (PersonalTasks.tsx).
// What each place holds is read by useEverywhere.ts and put together by everywhere.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { AVATAR_COLORS, Badge, Button, Chip, ChipGroup, Dot, Empty, Icon, Segmented, Skeleton, useListMotion } from "@mini/kit";
import { dueInfo } from "./core";
import type { Ctx } from "./core";
import { CHIPS_FROM, contextOf, everyGroups, folded, listed, onThisBoard, placeColours, placeLabels, placesWithTasks } from "./everywhere";
import type { DayKey, EveryTask, Source } from "./everywhere";
import type { Everywhere, Where } from "./useEverywhere";
import { walkRows } from "./walkRows";

const tasksOf = (every: Everywhere): EveryTask[] => every.sources.flatMap((s) => every.read(s).tasks);
export const countEverywhere = (every: Everywhere): number => tasksOf(every).length;
const offline = (): boolean => { try { return navigator.onLine === false; } catch { return false; } };

/** "Here | Everywhere", only where there is a second place to look. */
export function WhereChoice({ every }: { every: Everywhere }) {
  if (!every.choice) return null;
  return <Segmented<Where> kind="choice" label="Whose tasks to show" value={every.where} onChange={every.choose}
    items={[{ value: "here", label: "Here" }, { value: "everywhere", label: "Everywhere" }]} />;
}

/** Why there is no choice, when the person turned the lab on and could expect one. */
export function WhereNote({ every }: { every: Everywhere }) {
  const words = every.quiet ? "Only this workspace shows while Mini is locked or you are presenting." : every.error;
  return words ? <p class="every-note" role="status">{words}</p> : null;
}

export function EverywhereList({ every, ctx, today }: { every: Everywhere; ctx: Ctx; today: string }) {
  const [only, setOnly] = useState<string | null>(null);
  const [unfolded, setUnfolded] = useState<ReadonlySet<DayKey>>(new Set());
  const box = useRef<HTMLDivElement>(null), toFocus = useRef<string | null>(null);
  const tasks = tasksOf(every), reads = every.sources.map((source) => ({ source, ...every.read(source) }));

  const at = placesWithTasks(tasks, every.places), chips = at.length >= CHIPS_FROM;
  // A place whose last task is done has no chip to press again, so its filter goes with it.
  const picked = chips && at.some((x) => x.place.key === only) ? only : null;
  const names = placeLabels([...new Map([...every.places, ...at.map((x) => x.place)].map((p) => [p.key, p])).values()]);
  const colours = placeColours(at.map((x) => x.place), AVATAR_COLORS.length);
  const dot = (key: string) => <Dot color={AVATAR_COLORS[colours.get(key) ?? 0]} />;
  const groups = everyGroups(picked ? tasks.filter((t) => t.place.key === picked) : tasks, today).map((g) => ({ ...g, shown: folded(g.items, unfolded.has(g.key)) }));
  useListMotion(box, groups.flatMap((g) => [`sec:${g.key}`, ...g.shown.map((t) => t.key)]), { view: picked ?? "" });

  const loading = reads.filter((r) => r.state === "loading"), failed = reads.filter((r) => r.state === "failed");
  const never = reads.filter((r) => r.never), more = reads.filter((r) => r.more);
  const wait = !tasks.length && loading.length > 0, settled = every.sources.length > 0 && !loading.length;
  const away = tasks.some((t) => !onThisBoard(t, ctx));

  // "N more" gives way to the rows it opened: the keyboard goes to the first of them.
  useEffect(() => {
    if (!toFocus.current) return;
    const row = [...(box.current?.querySelectorAll<HTMLElement>("[data-flip-key]") ?? [])].find((n) => n.dataset.flipKey === toFocus.current);
    toFocus.current = null;
    row?.querySelector<HTMLElement>("button")?.focus();
  }, [unfolded]);
  const unfold = (key: DayKey, first: EveryTask | undefined) => { toFocus.current = first?.key ?? null; setUnfolded((was) => new Set(was).add(key)); };
  // The button leaves while the place is read again: the list keeps the keyboard.
  const again = (sources: Source[]) => { for (const s of sources) every.retry(s); box.current?.focus({ preventScroll: true }); };

  const open = (t: EveryTask) => mini.ui.openView({ view: "main", params: { task: t.id }, ...(onThisBoard(t, ctx) ? {} : { context: contextOf(t) }) });

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys are a second way between the tasks inside it
    <div ref={box} class="panel-scroll every" tabIndex={-1} onKeyDown={(e) => walkRows(e, box.current)}>
      <p class="sr-only" role="status">{settled ? `${tasks.length} open ${tasks.length === 1 ? "task" : "tasks"}` : ""}</p>
      {chips && (
        <ChipGroup label="Show one place" class="every-chips">
          {at.map(({ place, count }) => (
            <Chip key={place.key} size="sm" lead={dot(place.key)} count={count} pressed={picked === place.key} title={names.get(place.key)}
              onClick={() => setOnly(picked === place.key ? null : place.key)}><span class="ell">{names.get(place.key)}</span></Chip>
          ))}
        </ChipGroup>
      )}
      {away && <p class="every-note">A task in another workspace opens there, and this window moves with it.</p>}
      {offline() && failed.length > 1 ? (
        <div class="every-failed" role="status">
          <p>You are offline, so {listed(failed.map((r) => r.source.name))} could not be read.</p>
          <Button size="sm" icon="refresh" onClick={() => again(failed.map((r) => r.source))}>Try again</Button>
        </div>
      ) : failed.map((r) => (
        <div key={r.source.key} class="every-failed" role="status">
          <p><b>Could not read {r.source.name}.</b> {offline() ? "You are offline." : r.why}{r.tasks.length > 0 && " Its tasks are shown as they were last read."}</p>
          <Button size="sm" icon="refresh" label={`Try again to read ${r.source.name}`} onClick={() => again([r.source])}>Try again</Button>
        </div>
      ))}
      {wait && <div class="panel-skel" role="status" aria-busy="true" aria-label="Loading your tasks">{[0, 1, 2].map((i) => <div key={i}><Skeleton width={i % 2 ? "70%" : "85%"} height={11} /><div class="every-gap" /><Skeleton width="40%" height={9} /></div>)}</div>}
      {settled && !tasks.length && !failed.length && <Empty icon="check"
        title="Nothing open anywhere" sub="Open tasks from all your workspaces show up here." />}
      {groups.map((g) => (
        <div key={g.key}>
          <div class="sec" data-flip-key={`sec:${g.key}`}>{g.label}<Badge>{g.items.length}</Badge></div>
          {g.shown.map((t) => {
            const d = dueInfo(t.due, today), name = names.get(t.place.key) ?? t.place.name;
            return (
              <div key={t.key} data-flip-key={t.key}><button type="button" class="mine" title={onThisBoard(t, ctx) ? undefined : `Opens in ${name}. This window moves there.`} onClick={() => open(t)}>
                <span class="every-dot" aria-hidden="true">{dot(t.place.key)}</span>
                <span class="mine-main">
                  <span class="mine-title" title={t.title}>{t.title}</span>
                  <span class="mine-meta"><span class="ell">{[name, t.project?.name, t.column].filter(Boolean).join(" · ")}</span>{d && <><span class="mine-sep"> · </span><span class={`due ${d.tone}`}>{d.label}</span></>}</span>
                </span>
                <Icon name="right" size={12} />
              </button></div>
            );
          })}
          {g.shown.length < g.items.length && <Button size="sm" kind="ghost" label={`Show ${g.items.length - g.shown.length} more under ${g.label}`} onClick={() => unfold(g.key, g.items[g.shown.length])}>{g.items.length - g.shown.length} more</Button>}
        </div>
      ))}
      {!wait && loading.length > 0 && <p class="every-note" role="status">Reading {listed(loading.map((r) => r.source.name))}…</p>}
      {more.map((r) => <p key={r.source.key} class="every-note">{r.source.name} has {r.more} more open {r.more === 1 ? "task" : "tasks"} on its board.</p>)}
      {never.length > 0 && <p class="every-note">Not here yet: {listed(never.map((r) => r.source.name))}. Open the board there once and its tasks show here.</p>}
    </div>
  );
}
