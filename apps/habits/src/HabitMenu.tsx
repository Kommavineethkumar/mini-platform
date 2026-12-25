// Everything else that can be done with a habit, behind the More button of its row and of its own page.
import { IconButton, MenuItem, MenuSep, Popover } from "@mini/kit";
import { useState } from "preact/hooks";
import type { HabitView } from "./core";

export type Command = "amount" | "skip" | "unskip" | "pause" | "resume" | "edit" | "up" | "down" | "stop" | "restart" | "delete" | "keep" | "leave" | "away" | "goal" | "end";
export type OnCommand = (h: HabitView, command: Command) => void;

/**
 * `up` and `down`: whether there is a row to move past. Left out on the habit's own page, where Edit and Pause are buttons.
 * `together`: whether it can be kept with others here, or is already (together.ts); left out where there are no others.
 */
export function HabitMenu({ habit, onCommand, up, down, page, together, away, aims }: { habit: HabitView; onCommand: OnCommand; up?: boolean; down?: boolean; page?: boolean; together?: "can" | "is"; /** On a page: the person can say they are away, or already has. */ away?: boolean; /** On the page of one kept with others: whether it has a goal for the week, and a last day. */ aims?: { goal: boolean; end: boolean } }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const item = (command: Command, icon: string, words: string, danger = false) => <MenuItem icon={icon} danger={danger} onClick={() => { setAt(null); onCommand(habit, command); }}>{words}</MenuItem>;
  const { due, state } = habit.today, stopped = habit.status === "stopped", canSkip = state === "skipped" || (due && state !== "done");
  return (
    <>
      <IconButton icon="more" label={page ? "More" : `More for ${habit.name}`} haspopup="menu" expanded={!!at} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt({ x: r.right - 230, y: r.bottom + 4 }); }} />
      {at && (
        <Popover x={at.x} y={at.y} width={230} label={habit.name} onClose={() => setAt(null)}>
          {habit.amount > 1 && habit.status === "active" && item("amount", "plus", "Enter an amount…")}
          {canSkip && (state === "skipped" ? item("unskip", "undo", "Do not skip today") : item("skip", "right", "Skip today"))}
          {!page && (habit.status === "paused" ? item("resume", "play", "Start again") : habit.status === "active" && item("pause", "pause", "Pause until I start again"))}
          {habit.status === "active" && habit.nextPause && item("resume", "undo", "Call off the planned pause")}
          {!page && item("edit", "edit", "Edit")}
          {aims && <>
            {(canSkip || (habit.amount > 1 && habit.status === "active")) && <MenuSep />}
            {item("goal", "flag", aims.goal ? "Change goal for the week" : "Set a goal for the week")}
            {item("end", "cal", aims.end ? "Change last day" : "Set a last day")}
          </>}
          {!stopped && together && (together === "is" ? item("leave", "user", "Stop keeping it together") : item("keep", "users", "Keep it together"))}
          {page && !stopped && together === "is" && away !== undefined && item("away", "cal", away ? "Change when you are back" : "Say you are away")}
          {(up || down) && <MenuSep />}
          {up && item("up", "up", "Move up")}
          {down && item("down", "down", "Move down")}
          {(!page || canSkip || !!habit.nextPause || (!stopped && together)) && <MenuSep />}
          {!stopped && item("stop", "stop", "Stop tracking")}
          {item("delete", "trash", "Delete", true)}
        </Popover>
      )}
    </>
  );
}
