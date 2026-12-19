// Kudos (Labs): your kudos wall on Creative's Home. Every kudos given in any session of the workspace is kept in the "kudos"
// room (KudosLayer.tsx writes it there); this reads that room and shows the ones given to you, or by you, as a wall of
// tilted notes, like the profile page of the "Apps made together" prototype. What is Mini's own: each note keeps the card it
// was for and opens the session it was given in, the wall says in one line what you are thanked for most, and the notes
// that came in since you last looked pin themselves on, one after another, so the wall greets you rather than lists.
import { useEffect, useMemo, useState } from "preact/hooks";
import { Button, Dialog, Icon, peerHue, peerInitials, Segmented } from "@mini/kit";
import type { Entry, Listed, Opening, Person } from "./model";
import { useRoom } from "./rooms";
import { KudosNote } from "./KudosLayer";
import { KUDOS_ROOM, kudosCount, kudosIn, markWallSeen, newSince, thankedBy, validWall, wallLine, wallOf, wallSeen, type WallKudos } from "./kudos";
import { hashOf } from "./lightUp";
import "./kudos.css";

type Side = "to" | "from";

/** The button in Home's header, and the wall it opens. Shown only while the lab is on and a room is open. */
export function KudosWallButton({ me, sessions, now, onOpen }: { me: Person; sessions: readonly Listed[]; now: number; onOpen: (o: Opening) => void }) {
  const { room } = useRoom<WallKudos>(KUDOS_ROOM, validWall);
  const [entries, setEntries] = useState<readonly Entry<WallKudos>[]>([]);
  useEffect(() => {
    if (!room) return undefined;
    const read = () => setEntries(kudosIn<WallKudos>(room.entries() as Iterable<Entry<unknown>>));
    read();
    return room.subscribe("change", read);
  }, [room]);
  const toMe = useMemo(() => wallOf(entries, me.id, "to"), [entries, me.id]);
  const [seen, setSeen] = useState(() => wallSeen(me.id));
  const fresh = newSince(toMe, seen);
  const [open, setOpen] = useState<{ since: number } | null>(null);

  const show = () => {
    // The notes after the last look are new this time; the next look starts from now.
    setOpen({ since: seen });
    const at = Math.max(Date.now(), ...toMe.map((e) => e.value.at));
    markWallSeen(me.id, at);
    setSeen(at);
  };

  return (
    <>
      <button type="button" class={`kd-chip${fresh ? " kd-chip-has" : ""}`} aria-haspopup="dialog"
        aria-label={fresh ? `Your kudos wall, ${kudosCount(fresh)} new` : "Your kudos wall"} title="Your kudos wall" onClick={show}>
        <Icon name="sun" size={14} />
        <span>{fresh ? `${fresh} new` : "Kudos"}</span>
      </button>
      {open && <Wall entries={entries} me={me} sessions={sessions} now={now} since={open.since} onOpen={(o) => { setOpen(null); onOpen(o); }} onClose={() => setOpen(null)} />}
    </>
  );
}

function Face({ p }: { p: Person }) {
  return <span class="peer-chip kd-face" data-peer-hue={peerHue(hashOf(p.id))} aria-hidden="true">{peerInitials(p.name)}</span>;
}

function Wall({ entries, me, sessions, now, since, onOpen, onClose }: {
  entries: readonly Entry<WallKudos>[]; me: Person; sessions: readonly Listed[]; now: number; since: number;
  onOpen: (o: Opening) => void; onClose: () => void;
}) {
  const toMe = useMemo(() => wallOf(entries, me.id, "to"), [entries, me.id]);
  const fromMe = useMemo(() => wallOf(entries, me.id, "from"), [entries, me.id]);
  const [side, setSide] = useState<Side>(toMe.length === 0 && fromMe.length > 0 ? "from" : "to");
  const shown = side === "to" ? toMe : fromMe;
  const byId = useMemo(() => new Map(sessions.map((s) => [s.session, s])), [sessions]);
  const givers = useMemo(() => thankedBy(toMe), [toMe]);
  let fresh = 0;

  return (
    <Dialog title="Your kudos wall" sub={wallLine(toMe, now)} width={720} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <div class="kd-wallhead">
        <Segmented<Side> label="Which kudos" value={side} onChange={setSide}
          items={[{ value: "to", label: `To you (${toMe.length})` }, { value: "from", label: `From you (${fromMe.length})` }]} />
        {side === "to" && givers.length > 0 && (
          <p class="kd-givers">
            <span class="kd-faces">{givers.map((p) => <Face key={p.id} p={p} />)}</span>
            <span>{`Thanked most by ${givers.map((p) => p.name).join(", ")}`}</span>
          </p>
        )}
      </div>
      {shown.length === 0 ? (
        <p class="kd-empty">{side === "to" ? "Nothing here yet. When someone thanks you in a session, the note is kept on this wall." : "You have not thanked anyone yet. In a session, open a card's menu and give its writer kudos."}</p>
      ) : (
        <ul class="kd-wall kd-wall-big" aria-label={side === "to" ? "Kudos to you" : "Kudos from you"}>
          {shown.map((e) => {
            const isNew = side === "to" && e.value.at > since;
            const listed = byId.get(e.value.session);
            return (
              <li key={e.id} class={isNew ? "kd-new" : undefined} style={isNew ? { "--kd-i": String(fresh++) } as Record<string, string> : undefined}>
                <KudosNote id={e.id} k={e.value} me={me.id} title={e.value.title} />
                {listed
                  ? <button type="button" class="kd-open" onClick={() => onOpen({ session: listed.session, title: listed.title, kind: listed.kind, starts: listed.starts, ends: listed.ends })}>
                      <Icon name="right" size={12} />{`Open ${listed.title}`}
                    </button>
                  : null}
                {isNew && <span class="sr-only">New</span>}
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}
