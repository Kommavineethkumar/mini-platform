// What was done, week by week. A week without a workout is simply not there.
import { Button, Chip, EmptyPanel, KindTile, LinkButton, ListRow, pictureOf, useListMotion } from "@mini/kit";
import { WORKOUT } from "./workoutPicture";
import { useEffect, useRef } from "preact/hooks";
import { underTitle, type WorkoutOut } from "./answers";
import type { Desk } from "./api";
import { dayTitle, weekdayShort, weekOf, weekTitle } from "./days";
import { STARTERS } from "./exercises";
import { More, Words } from "./parts";
import { moveRows } from "@mini/kit/src/rowStops";
import { counted } from "./sets";

export function WorkoutsTab({ desk, workouts, more, onMore, newest, onStart, onImport }: { desk: Desk; workouts: readonly WorkoutOut[]; more: boolean; onMore: () => void; newest: string | null; onStart: () => void; onImport: () => void }) {
  const box = useRef<HTMLDivElement>(null), { today } = desk, { weekStart } = desk.setup;
  useListMotion(box, workouts.map((w) => w.id));
  useEffect(() => { if (newest) box.current?.querySelector(`[data-workout="${CSS.escape(newest)}"]`)?.scrollIntoView?.({ block: "nearest" }); }, [newest, workouts]);
  if (!workouts.length) {
    return (
      <EmptyPanel level={2} icon="note" title="Write down your first workout" body={desk.busy ? "It joins this list when you finish it." : "Start one now and fill in the sets as you go, or type what you did in the line above."} action={desk.busy ? undefined : { label: "Start a workout", onClick: onStart }}>
        {!desk.busy && <div class="first"><p class="muted">Or begin with one of these. You can change it later.</p><div class="starters">{STARTERS.map((s) => <Chip key={s.id} onClick={() => desk.start({ starter: s.id })}>{s.name}</Chip>)}</div><p class="muted">Coming from another app? <LinkButton size="inline" onClick={onImport}>Import your workouts</LinkButton></p></div>}
      </EmptyPanel>
    );
  }
  const weeks: { from: string; list: WorkoutOut[] }[] = [];
  for (const w of workouts) { const from = weekOf(w.date, weekStart), last = weeks[weeks.length - 1]; if (last?.from === from) last.list.push(w); else weeks.push({ from, list: [w] }); }
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys move between the buttons inside, from week to week too
    <div ref={box} class="weeks" onKeyDown={moveRows}>
      {weeks.map(({ from, list }, n) => (
        <section key={from} class="week">
          {/* The oldest week shown may go on in what is not read yet. */}
          <h2 class="mini-home-label">{weekTitle(from, today, weekStart)}{!(more && n === weeks.length - 1) && <span class="muted num">{counted(list.length, "workout")}</span>}</h2>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul role="list" class="rows mini-home-list">
            {list.map((w) => (
              <li key={w.id} data-workout={w.id} data-flip-key={w.id} data-new={w.id === newest || undefined}>
                <ListRow wrap data-col="open" title={<Words>{w.title}</Words>} sub={underTitle(w)} lead={<KindTile {...pictureOf(w.title, WORKOUT)} />} meta={<span class="day num" title={dayTitle(w.date, today)}>{w.date === today ? "Today" : weekdayShort(w.date)}</span>} aria-keyshortcuts="Delete"
                  onClick={() => desk.openWorkout(w.id)} onKeyDown={(e) => { if (e.key === "Delete") { e.preventDefault(); desk.remove(w); } }}
                  actions={<span data-col="more"><More label={`More for ${w.title}, ${dayTitle(w.date, today)}`} items={workoutMenu(desk, w)} /></span>} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {more && <div><Button onClick={onMore}>Show earlier workouts</Button></div>}
    </div>
  );
}

const workoutMenu = (desk: Desk, w: WorkoutOut) => [
  ...(desk.busy ? [] : [{ label: "Do it again", icon: "play" as const, onSelect: () => desk.start({ workout: w.id }) }]),
  { label: "Edit", icon: "edit" as const, onSelect: () => desk.edit(w) },
  { label: "Delete", icon: "trash" as const, danger: true, shortcut: "Delete", onSelect: () => desk.remove(w) },
];
