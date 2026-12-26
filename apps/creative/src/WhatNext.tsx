// What a session leads on to: one button, "What next", with the jobs that usually follow a session. It is at the foot of the recap,
// and once the session has ended, beside Start again, where the end is said and no scrolling is needed. Never in both places.
// Each row opens the session on a board, in Builder or in an app the person picks; nothing is made here. The recap itself as words to
// send, keep or save is `SendOrSave`, always beside Copy summary.
// "Make tasks…" first shows which cards (MakeTasks.tsx).
import { Fragment } from "preact";
import { useState } from "preact/hooks";
import { Button, Icon, MenuItem, MenuSep, Popover } from "@mini/kit";
import { ADD_TO_TASK, TASK_ICON } from "./addToTask";
import { MAKE_A_NOTE } from "./recapNote";
import { MAKE_A_REPORT } from "./report";

export const PLAN_FOLLOW_UP = "Plan a follow-up";
export const OPEN_FOLLOW_UP = "Open the follow-up";

export const ON_A_TIMELINE = "Plan on a timeline";

export interface NextJobs {
  /** The session after this one, once it has ended: started from here, or opened when it is there already (nextSession.ts). */
  nextOne?: { label: string; run: () => void };
  /** Make tasks…: opens the sheet; absent when no card could be one. */
  tasks?: () => void;
  /** Plan on a timeline: the cards by when they happen (Timeline.tsx). */
  timeline?: () => void;
  /** Plan a follow-up; once there is one on the Schedule (plans.ts), opening it. */
  followUp?: { label: string; run: () => void };
  /** Make a report… (ReportDialog.tsx). At the foot of the recap it is in Send or save, so it is not said there twice. */
  report?: () => void;
  board?: () => void;
  /** Add to a task…: a link to this session, kept on a task (addToTask.ts). */
  link?: () => void;
  app?: () => void;
  /** Ask the Agent about this: attaches the session recap to a draft chat in Agent (askAgent.ts). */
  agent?: () => void;
}
/** The recap as words, out of here. */
export interface ShareJobs {
  /** Send to…: to an app the person picks. */
  send?: () => void;
  /** Make a note: Notes' own sheet with the recap in it (recapNote.ts). */
  note?: () => void;
  save?: () => void;
  /** Make a report…: the session as a document to print, save or hand on. */
  report?: () => void;
}

const MENU_W = 230;

type Row = { icon: string; label: string; run: () => void } | undefined;
const rowOf = (icon: string, label: string, run: (() => void) | undefined): Row => run && { icon, label, run };

/** A button with its jobs in one menu, a line between the groups. `foot`: small, at the foot of the recap, the last thing on
 *  the screen, so its menu opens over it. */
function JobMenu({ name, primary = false, foot = false, groups }: { name: string; primary?: boolean; foot?: boolean; groups: readonly (readonly Row[])[] }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const shown = groups.map((g) => g.filter((r) => !!r)).filter((g) => g.length > 0);
  if (shown.length === 0) return null;
  return (
    <>
      <Button size={foot ? "sm" : undefined} kind={primary ? "primary" : undefined} haspopup="menu" expanded={at !== null} onClick={(e) => {
        if (at) { setAt(null); return; }
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setAt({ x: Math.max(8, r.right - MENU_W), y: foot ? r.top - 4 : r.bottom + 4 });
      }}>{name}<Icon name="down" size={12} /></Button>
      {at && (
        <Popover x={at.x} y={at.y} width={MENU_W} up={foot} label={name} onClose={() => setAt(null)}>
          {shown.map((g, i) => (
            <Fragment key={g[0]?.label}>
              {i > 0 && <MenuSep />}
              {g.map((r) => <MenuItem key={r.label} icon={r.icon} onClick={() => { setAt(null); r.run(); }}>{r.label}</MenuItem>)}
            </Fragment>
          ))}
        </Popover>
      )}
    </>
  );
}

export function WhatNext({ jobs, foot = false }: { jobs: NextJobs; foot?: boolean }) {
  return <JobMenu name="What next" primary foot={foot} groups={[
    [rowOf("play", jobs.nextOne?.label ?? "", jobs.nextOne?.run), rowOf("check", "Make tasks…", jobs.tasks), rowOf("cal", ON_A_TIMELINE, jobs.timeline), rowOf("cal", jobs.followUp?.label ?? "", jobs.followUp?.run)],
    [rowOf("doc", MAKE_A_REPORT, foot ? undefined : jobs.report), rowOf("grid", "Put on a board", jobs.board), rowOf("puzzle", "Make an app from this", jobs.app), rowOf("agent", "Ask the Agent about this", jobs.agent), rowOf(TASK_ICON, ADD_TO_TASK, jobs.link)],
  ]} />;
}

export const SEND_OR_SAVE = "Send or save";
/** Beside Copy summary at the foot of the recap, whether or not What next is there too. */
export function SendOrSave({ jobs }: { jobs: ShareJobs }) {
  return <JobMenu name={SEND_OR_SAVE} foot groups={[[rowOf("doc", MAKE_A_REPORT, jobs.report)], [rowOf("send", "Send to…", jobs.send), rowOf("note", MAKE_A_NOTE, jobs.note), rowOf("download", "Save as file", jobs.save)]]} />;
}
