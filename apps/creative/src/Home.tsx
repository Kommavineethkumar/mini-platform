// The sessions of this workspace or project, and the form that starts a new one.
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, CollabStatusPill, Dialog, Empty, ErrorNote, Field, Icon, IconButton, Segmented, Spinner, type CollabRoomState } from "@mini/kit";
import { KIND_ICON, KIND_LABEL, KINDS, LIMITS, listSessions, newSessionId, type Kind, type Listed, type Opening, type SessionInfo } from "./model";
import { explain, ME, type Room } from "./rooms";

const KIND_ITEMS = KINDS.map((k) => ({ value: k, label: <span class="kind-item"><Icon name={KIND_ICON[k]} size={12} />{KIND_LABEL[k]}</span> }));

const SHORT: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" };

function whenText(row: Listed): string {
  if (row.starts === undefined || row.ends === undefined) return `Created ${new Date(row.at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
  const end = new Date(row.ends).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return `${new Date(row.starts).toLocaleString(undefined, SHORT)} – ${end}`;
}

export interface HomeProps {
  room: Room<SessionInfo> | null;
  state: CollabRoomState<SessionInfo, unknown>;
  error: string | null;
  now: number;
  onOpen: (o: Opening) => void;
}

export function Home({ room, state: rs, error, now, onOpen }: HomeProps) {
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<Kind>("brainstorm");
  const pending = useRef<{ room: Room<SessionInfo> }>();
  const [startingRoom, setStartingRoom] = useState<Room<SessionInfo>>();
  const [removal, setRemoval] = useState<{ row: Listed; seq: number } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const busy = !!room && room === startingRoom;
  useLayoutEffect(() => {
    setStartingRoom(undefined);
    setTitle("");
    setNotice(null);
    setRemoval(null);
    return () => { pending.current = undefined; };
  }, [room]);

  const list = useMemo(() => listSessions(rs.entries, now), [rs.entries, now]);
  const count = list.now.length + list.boards.length + list.next.length + list.earlier.length;
  // A personal workspace is named by its id, which says nothing to the person reading it.
  const place = !room ? "" : room.scope.kind === "personal" ? "on this device" : `in ${room.scope.label.project ?? room.scope.label.workspace}`;

  const start = async () => {
    const named = title.trim();
    if (!room || room.status === "closed" || rs.readOnly || pending.current || named === "") return;
    const request = { room };
    pending.current = request;
    setStartingRoom(room);
    setNotice(null);
    try {
      const session = newSessionId(Date.now(), Math.random());
      await room.update(session, { title: named, kind, by: room.scope.self ?? ME, at: Date.now() });
      if (pending.current !== request) return;
      setTitle("");
      onOpen({ session, title: named, kind });
    } catch (e) {
      if (pending.current === request) setNotice(`The session could not be started: ${explain(e)}`);
    } finally {
      if (pending.current === request) {
        pending.current = undefined;
        setStartingRoom(undefined);
      }
    }
  };

  const forget = (row: Listed) => {
    const entry = room?.get(row.session);
    if (entry) setRemoval({ row, seq: entry.seq });
  };

  const confirmRemoval = () => {
    if (!room || !removal || rs.readOnly || room.status === "closed") return;
    setRemoval(null);
    room.remove(removal.row.session, { ifSeq: removal.seq }).catch((e: unknown) => {
      if (room.status !== "closed") setNotice(`Could not remove the session. ${explain(e)}`);
    });
  };

  const section = (label: string, rows: Listed[]) => rows.length > 0 && (
    <section class="sessions" aria-label={label}>
      <h2>{label}</h2>
      <ul>
        {rows.map((row) => (
          <li key={row.session} class={`session-row ${row.kind}`}>
            <button type="button" class="session-open" onClick={() => onOpen(row)}>
              <span class="session-title"><Icon name={KIND_ICON[row.kind]} size={13} /><span class="t">{row.title}</span></span>
              <span class="session-meta">{KIND_LABEL[row.kind]} · {whenText(row)} · {row.by.name}</span>
            </button>
            {!rs.readOnly && <IconButton icon="x" label={`Remove ${row.title} from this list`} onClick={() => forget(row)} />}
          </li>
        ))}
      </ul>
    </section>
  );

  return (
    <main class="creative-app home">
      <header class="bar">
        <div class="heading">
          <h1>Creative</h1>
          <p class="muted">{place ? `Live sessions ${place}` : "Live sessions"}</p>
        </div>
        <span class="grow" />
        {room && <CollabStatusPill scope={room.scope} peers={rs.peers} status={rs.status} compact />}
      </header>

      {error && <ErrorNote error={error} />}
      {notice && <Banner class="creative-notice" tone="danger" role="alert" onDismiss={() => setNotice(null)}>{notice}</Banner>}

      {room && (rs.readOnly ? (
        <p class="hint">You can join the sessions here. Your role cannot start one.</p>
      ) : (
        <form class="new" onSubmit={(e) => { e.preventDefault(); void start(); }}>
          <Field label="Board name" value={title} onInput={(v) => setTitle(v.slice(0, LIMITS.title))} placeholder="What is it about?" />
          <Segmented label="Kind of session" items={KIND_ITEMS} value={kind} onChange={setKind} />
          <Button kind="primary" icon="plus" type="submit" disabled={busy || title.trim() === ""}>{busy ? "Creating…" : "Create board"}</Button>
        </form>
      ))}

      {!room && !error && <p class="hint"><Spinner /> Opening…</p>}
      {section("On now", list.now)}
      {section("Session boards", list.boards)}
      {section("Coming up", list.next)}
      {section("Earlier", list.earlier)}
      {room && rs.status !== "loading" && count === 0 && (
        <Empty icon="zap" title="No sessions yet" sub={room.scope.kind === "personal"
          ? "Boards here stay on this device. Switch to a team workspace to work together."
          : rs.readOnly ? "When someone creates a board here, select its name to join."
          : "Create a board here or choose Join in Mini on a live event in Schedule."} />
      )}
      {removal && room && !rs.readOnly && (
        <Dialog title="Remove from the list?" onClose={() => setRemoval(null)}
          footer={<><Button onClick={() => setRemoval(null)}>Cancel</Button><Button kind="danger" onClick={confirmRemoval}>Remove</Button></>}>
          <p>“{removal.row.title}” will disappear from {room.scope.kind === "personal" ? "your list" : "the list for everyone"}. The board and its cards will remain.</p>
        </Dialog>
      )}
    </main>
  );
}
