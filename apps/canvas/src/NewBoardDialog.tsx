// A new board in a workspace or project with other people: its name, and whether the team has it or only this person (useBoards.ts).
// The same dialog shares a board of the person's own: then it says what the team gets, and there is nothing to choose.
import { Button, Dialog, Field, Segmented } from "@mini/kit";
import { useState } from "preact/hooks";
import { TITLE_MAX } from "./boards";

export interface NewBoardAsk {
  kind: "new" | "share";
  /** For the team, to begin with. */
  team: boolean;
  /** The name it starts with, and the one it gets when the field is left empty. */
  title: string; given: string;
  /** The workspace or project. */
  where: string;
  /** The board to share has speaker notes, which so far only whoever presents it reads. */
  notes?: boolean;
}

export function NewBoardDialog({ ask, busy, onMake, onClose }: { ask: NewBoardAsk; busy: boolean; onMake: (title: string, team: boolean) => void; onClose: () => void }) {
  const [title, setTitle] = useState(ask.title);
  const [team, setTeam] = useState(ask.team);
  const share = ask.kind === "share";
  const make = () => { if (!busy) onMake(title.trim() || ask.given, team); };
  return (
    <Dialog title={share ? "Share with the team" : "New board"} width={400} onClose={onClose} first="input" class="canvas-new-board"
      {...(share ? { sub: `Everyone in ${ask.where} gets a copy to work on together. Yours stays on this device.${ask.notes ? " Its speaker notes go along." : ""}` } : {})}
      footer={<><Button kind="ghost" onClick={onClose}>Cancel</Button><Button kind="primary" disabled={busy} onClick={make}>{share ? "Share board" : "Make board"}</Button></>}>
      <Field label="Name" value={title} placeholder={ask.given} onInput={(t) => setTitle(t.slice(0, TITLE_MAX))} onEnter={make} />
      {!share && <div class="new-board-who">
        <Segmented kind="choice" label="Who is it for?" value={team ? "team" : "me"} onChange={(v) => setTeam(v === "team")} items={[{ value: "team", label: "The team" }, { value: "me", label: "Only you" }]} />
        <p class="new-board-means" data-tells>{team ? `Everyone in ${ask.where} sees it and can open it.` : "It stays on this device. Nobody else sees it."}</p>
      </div>}
    </Dialog>
  );
}
