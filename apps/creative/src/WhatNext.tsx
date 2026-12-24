// What a session leads on to: one button, "What next", with the jobs that usually follow a session. It is at the foot of the recap,
// and once the session has ended, beside Start again, where the end is said and no scrolling is needed. Never in both places.
// Each row sends the session's words to an app the person picks, or opens it on a board or in Builder; nothing is made here.
// "Make tasks…" first shows which cards, each ticked, on a sheet like the one a new session is offered on (StartOffer.tsx).
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Icon, MenuItem, MenuSep, Popover } from "@mini/kit";
import { ADD_TO_TASK, TASK_ICON } from "./addToTask";
import { MAKE_A_NOTE } from "./recapNote";
import { Picks } from "./StartOffer";
import type { NextCard } from "./nextJobs";

export interface NextJobs {
  /** The session after this one, once it has ended: started from here, or opened when it is there already (nextSession.ts). */
  nextOne?: { label: string; run: () => void };
  /** Send to…: the whole recap as words. */
  send?: () => void;
  /** Make tasks…: opens the sheet; absent when no card could be one. */
  tasks?: () => void;
  followUp?: () => void;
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
          {row("cal", "Plan a follow-up", jobs.followUp)}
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

/** Make tasks…: the cards, those that ask for something ticked, then where they go. */
export function MakeTasks({ cards, onSend, onClose }: {
  cards: readonly NextCard[];
  /** Sends the picked ones; true once they were taken, and the sheet closes. */
  onSend: (picked: readonly NextCard[]) => Promise<boolean>;
  onClose: () => void;
}) {
  // By card, so a teammate's change while the sheet is open keeps what this person picked.
  const [changed, setChanged] = useState<ReadonlyMap<string, boolean>>(new Map());
  const isOn = (c: NextCard) => changed.get(c.id) ?? c.on;
  const [busy, setBusy] = useState(false);
  const here = useRef(true);
  useEffect(() => () => { here.current = false; }, []);
  const picked = cards.filter(isOn);
  const send = async () => {
    if (busy || !picked.length) return;
    setBusy(true);
    const ok = await onSend(picked);
    if (!here.current) return;
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Dialog title="Make tasks" class="creative-offer" width={480} onClose={onClose}
      footer={<>
        <span class="grow" />
        <Button onClick={onClose}>Cancel</Button>
        <Button kind="primary" icon="send" disabled={!picked.length || busy} onClick={() => { void send(); }}>Send to…</Button>
      </>}>
      <div class="offer">
        <Picks legend="Cards" cards={cards.map((c) => c.text)} picked={cards.map(isOn)}
          say={(n, all) => (n === 0 ? "Pick at least one card." : n === 1 ? "1 card will become a task." : n === all ? `All ${all} cards will become tasks.` : `${n} of ${all} cards will become tasks.`)}
          onPick={(i, v) => setChanged((was) => { const id = cards[i]?.id; return id ? new Map(was).set(id, v) : was; })} />
      </div>
    </Dialog>
  );
}
