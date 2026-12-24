// Everything else that can be done with a habit, behind the More button of its row and of its own page.
import { IconButton, MenuItem, MenuSep, Popover } from "@mini/kit";
import { useState } from "preact/hooks";
import type { HabitView } from "./core";

export type Command = "skip" | "unskip" | "pause" | "resume" | "edit" | "up" | "down" | "stop" | "restart" | "delete";
export type OnCommand = (h: HabitView, command: Command) => void;

/** `up` and `down`: whether there is a row to move past. Left out on the habit's own page, where Edit and Pause are buttons. */
export function HabitMenu({ habit, onCommand, up, down, page }: { habit: HabitView; onCommand: OnCommand; up?: boolean; down?: boolean; page?: boolean }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const item = (command: Command, icon: string, words: string, danger = false) => <MenuItem icon={icon} danger={danger} onClick={() => { setAt(null); onCommand(habit, command); }}>{words}</MenuItem>;
  const { due, state } = habit.today, stopped = habit.status === "stopped", canSkip = state === "skipped" || (due && state !== "done");
  return (
    <>
      <IconButton icon="more" label={page ? "More" : `More for ${habit.name}`} haspopup="menu" expanded={!!at} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt({ x: r.right - 230, y: r.bottom + 4 }); }} />
      {at && (
        <Popover x={at.x} y={at.y} width={230} label={habit.name} onClose={() => setAt(null)}>
          {canSkip && (state === "skipped" ? item("unskip", "right", "Do not skip today") : item("skip", "right", "Skip today"))}
          {!page && (habit.status === "paused" ? item("resume", "play", "Start again") : habit.status === "active" && item("pause", "pause", "Pause until I start again"))}
          {!page && item("edit", "edit", "Edit")}
          {(up || down) && <MenuSep />}
          {up && item("up", "up", "Move up")}
          {down && item("down", "down", "Move down")}
          {(!page || canSkip) && <MenuSep />}
          {!stopped && item("stop", "stop", "Stop tracking")}
          {item("delete", "trash", "Delete", true)}
        </Popover>
      )}
    </>
  );
}
