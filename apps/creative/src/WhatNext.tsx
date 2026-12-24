// What a session leads on to, at the foot of its recap: one button, "What next", with the jobs that usually follow a session.
// Each row sends the session's words to an app the person picks, or opens it on a board or in Builder; nothing is made here.
// "Make tasks…" first shows which cards, each ticked, on a sheet like the one a new session is offered on (StartOffer.tsx).
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Icon, MenuItem, MenuSep, Popover } from "@mini/kit";
import { Picks } from "./StartOffer";
import type { NextCard } from "./nextJobs";

export interface NextJobs {
  /** Send to…: the whole recap as words. */
  send?: () => void;
  /** Make tasks…: opens the sheet; absent when no card asks for something to be done. */
  tasks?: () => void;
  followUp?: () => void;
  board?: () => void;
  app?: () => void;
  save?: () => void;
}

const MENU_W = 230;

export function WhatNext({ jobs }: { jobs: NextJobs }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const row = (icon: string, label: string, run: (() => void) | undefined) => run && <MenuItem icon={icon} onClick={() => { setAt(null); run(); }}>{label}</MenuItem>;
  return (
    <>
      <Button size="sm" kind="primary" haspopup="menu" expanded={at !== null} onClick={(e) => {
        if (at) { setAt(null); return; }
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        // The recap's foot is the last thing on the screen, so the menu opens over it.
        setAt({ x: r.right - MENU_W, y: r.top - 4 });
      }}>What next<Icon name="down" size={12} /></Button>
      {at && (
        <Popover x={at.x} y={at.y} width={MENU_W} up label="What next" onClose={() => setAt(null)}>
          {row("send", "Send to…", jobs.send)}
          {row("check", "Make tasks…", jobs.tasks)}
          {row("cal", "Plan a follow-up", jobs.followUp)}
          {(jobs.board || jobs.app) && <MenuSep />}
          {row("note", "Put on a board", jobs.board)}
          {row("puzzle", "Make an app from this", jobs.app)}
          {jobs.save && <MenuSep />}
          {row("download", "Save as file", jobs.save)}
        </Popover>
      )}
    </>
  );
}

/** Make tasks…: the cards that ask for something, each ticked so any can be left out, then where they go. */
export function MakeTasks({ cards, onSend, onClose }: {
  cards: readonly NextCard[];
  /** Sends the picked ones; true once they were taken, and the sheet closes. */
  onSend: (picked: readonly NextCard[]) => Promise<boolean>;
  onClose: () => void;
}) {
  // By card, so a teammate's change while the sheet is open keeps what this person picked.
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const here = useRef(true);
  useEffect(() => () => { here.current = false; }, []);
  const picked = cards.filter((c) => !left.has(c.id));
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
        <Picks legend="Cards" cards={cards.map((c) => c.text)} picked={cards.map((c) => !left.has(c.id))}
          say={(n, all) => (n === 0 ? "Pick at least one card." : n === 1 ? "1 card will become a task." : n === all ? `All ${all} cards will become tasks.` : `${n} of ${all} cards will become tasks.`)}
          onPick={(i, v) => setLeft((was) => { const id = cards[i]?.id, next = new Set(was); if (id) { if (v) next.delete(id); else next.add(id); } return next; })} />
      </div>
    </Dialog>
  );
}
