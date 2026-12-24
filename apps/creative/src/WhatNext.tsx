// What a session leads on to: one button, "What next", with the jobs that usually follow a session. It is at the foot of the recap,
// and once the session has ended, beside Start again, where the end is said and no scrolling is needed. Never in both places.
// Each row sends the session's words to an app the person picks, or opens it on a board or in Builder; nothing is made here.
// "Make tasks…" first shows which cards (MakeTasks.tsx).
import { useState } from "preact/hooks";
import { Button, Icon, MenuItem, MenuSep, Popover } from "@mini/kit";
import { ADD_TO_TASK, TASK_ICON } from "./addToTask";
import { MAKE_A_NOTE } from "./recapNote";

export const PLAN_FOLLOW_UP = "Plan a follow-up";
export const OPEN_FOLLOW_UP = "Open the follow-up";

export interface NextJobs {
  /** The session after this one, once it has ended: started from here, or opened when it is there already (nextSession.ts). */
  nextOne?: { label: string; run: () => void };
  /** Send to…: the whole recap as words. */
  send?: () => void;
  /** Make tasks…: opens the sheet; absent when no card could be one. */
  tasks?: () => void;
  /** Plan a follow-up; once there is one on the Schedule (plans.ts), opening it. */
  followUp?: { label: string; run: () => void };
  /** Make a note: Notes' own sheet with the recap in it (recapNote.ts). */
  note?: () => void;
  board?: () => void;
  /** Add to a task…: a link to this session, kept on a task (addToTask.ts). */
  link?: () => void;
  app?: () => void;
  save?: () => void;
}

const MENU_W = 230;

/** `foot`: small, at the foot of the recap, the last thing on the screen, so its menu opens over it. */
export function WhatNext({ jobs, foot = false }: { jobs: NextJobs; foot?: boolean }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const row = (icon: string, label: string, run: (() => void) | undefined) => run && <MenuItem icon={icon} onClick={() => { setAt(null); run(); }}>{label}</MenuItem>;
  return (
    <>
      <Button size={foot ? "sm" : undefined} kind="primary" haspopup="menu" expanded={at !== null} onClick={(e) => {
        if (at) { setAt(null); return; }
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setAt({ x: Math.max(8, r.right - MENU_W), y: foot ? r.top - 4 : r.bottom + 4 });
      }}>What next<Icon name="down" size={12} /></Button>
      {at && (
        <Popover x={at.x} y={at.y} width={MENU_W} up={foot} label="What next" onClose={() => setAt(null)}>
          {jobs.nextOne && row("play", jobs.nextOne.label, jobs.nextOne.run)}
          {row("check", "Make tasks…", jobs.tasks)}
          {jobs.followUp && row("cal", jobs.followUp.label, jobs.followUp.run)}
          {(jobs.tasks || jobs.followUp || jobs.nextOne) && (jobs.note || jobs.board || jobs.app || jobs.link) && <MenuSep />}
          {row("note", MAKE_A_NOTE, jobs.note)}
          {row("grid", "Put on a board", jobs.board)}
          {row("puzzle", "Make an app from this", jobs.app)}
          {row(TASK_ICON, ADD_TO_TASK, jobs.link)}
          {(jobs.note || jobs.board || jobs.app || jobs.link) && (jobs.send || jobs.save) && <MenuSep />}
          {row("send", "Send to…", jobs.send)}
          {row("download", "Save as file", jobs.save)}
        </Popover>
      )}
    </>
  );
}
