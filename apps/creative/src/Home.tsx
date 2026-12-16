// The sessions of this workspace or project, and the form that starts a new one.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, CollabStatusPill, Empty, ErrorNote, Field, Icon, IconButton, Select, Spinner, type CollabRoomState } from "@mini/kit";
import { KIND_HINT, KIND_ICON, KIND_LABEL, KINDS, LIMITS, listSessions, newSessionId, timeLeft, type Kind, type Listed, type Opening, type SessionInfo } from "./model";
import { explain, ME, type Room } from "./rooms";

const KIND_OPTIONS = KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }));
/** A long list shows this many rows a section until the person asks for the rest. */
const ROW_CAP = 8;

const SHORT: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" };

function whenText(row: Listed): string {
  if (row.starts === undefined || row.ends === undefined) return `Started here ${new Date(row.at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
  const end = new Date(row.ends).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return `${new Date(row.starts).toLocaleString(undefined, SHORT)} – ${end}`;
}

export interface HomeProps {
  room: Room<SessionInfo> | null;
  state: CollabRoomState<SessionInfo, unknown>;
  error: string | null;
  now: number;
  onOpen: (o: Opening) => void;
  /** Another app sent the person to a session whose link Creative does not understand. */
  refused?: boolean;
}

export function Home({ room, state: rs, error, now, onOpen, refused }: HomeProps) {
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<Kind>("brainstorm");
  const pending = useRef<{ room: Room<SessionInfo> }>();
  const [startingRoom, setStartingRoom] = useState<Room<SessionInfo>>();
  const busy = !!room && room === startingRoom;
  useLayoutEffect(() => {
    setStartingRoom(undefined);
    return () => { pending.current = undefined; };
  }, [room]);
  const [notice, setNotice] = useState<string | null>(null);
  /** Sections whose rows past the cap are shown. */
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());

  const list = useMemo(() => listSessions(rs.entries, now), [rs.entries, now]);
  const count = list.now.length + list.next.length + list.earlier.length;
  // A personal workspace is named by its id, which says nothing to the person reading it.
  const place = !room ? "" : room.scope.kind === "personal" ? "on this device" : `in ${room.scope.label.project ?? room.scope.label.workspace}`;

  // With no sessions yet, the only thing to do is name one: the pointer starts in that field, once per list, and only
  // when nothing else on the page has the keyboard.
  const form = useRef<HTMLFormElement>(null);
  const greeted = useRef<Room<SessionInfo> | null>(null);
  const empty = !!room && !rs.readOnly && rs.status !== "loading" && count === 0;
  useEffect(() => {
    if (!empty || greeted.current === room) return;
    greeted.current = room;
    const active = document.activeElement;
    if (active && active !== document.body && active !== document.documentElement) return;
    form.current?.querySelector<HTMLInputElement>("input")?.focus();
  }, [empty, room]);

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
    room?.remove(row.session).catch((e: unknown) => setNotice(`The session could not be removed from the list: ${explain(e)}`));
  };

  const showAll = (label: string, from: HTMLElement) => {
    const list = from.closest("section");
    setOpened((prev) => new Set(prev).add(label));
    // The button goes away with the rows it revealed: focus moves on to the first of them.
    setTimeout(() => list?.querySelectorAll<HTMLElement>(".session-open")[ROW_CAP]?.focus(), 0);
  };

  const section = (label: string, rows: Listed[], on = false) => {
    if (rows.length === 0) return null;
    const shown = opened.has(label) ? rows : rows.slice(0, ROW_CAP);
    const hidden = rows.length - shown.length;
    return (
      <section class="sessions" aria-label={label}>
        <h2>{label}</h2>
        <ul>
          {shown.map((row) => (
            <li key={row.session} class={`session-row ${row.kind}`}>
              <button type="button" class="session-open" title={`Started by ${row.by.name}`} onClick={() => onOpen(row)}>
                <span class="session-title">
                  <span class="t">{row.title}</span>
                  {/* Only a session on now asks to be joined: the one clear next step on the list. */}
                  {on && <span class="join">Join</span>}
                </span>
                <span class="session-meta">
                  {/* A session on now says so in a word beside its dot, and how long it has left; its times stay in the tooltip. */}
                  {on && <span class="live-mark"><span class="live-dot" aria-hidden="true" />Live</span>}
                  <span class="kind-chip"><Icon name={KIND_ICON[row.kind]} size={12} />{KIND_LABEL[row.kind]}</span>
                  {on && row.ends !== undefined && timeLeft(row.ends, now)
                    ? <span class="when" title={whenText(row)}>{timeLeft(row.ends, now)}</span>
                    : <span class="when">{whenText(row)}</span>}
                </span>
              </button>
              {!rs.readOnly && <span class="row-tools"><IconButton icon="x" label={`Remove ${row.title} from this list`} onClick={() => forget(row)} /></span>}
            </li>
          ))}
        </ul>
        {hidden > 0 && <Button kind="ghost" size="sm" class="more-rows" onClick={(e) => showAll(label, e.currentTarget as HTMLElement)}>Show {hidden} more</Button>}
      </section>
    );
  };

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

      {/* One message at a time, the most pressing first. */}
      {error ? <ErrorNote error={error} />
        : notice ? <Banner class="creative-notice" tone="danger" role="alert" onDismiss={() => setNotice(null)}>{notice}</Banner>
        : refused ? <Banner class="creative-notice" tone="danger" role="alert">The session you were sent to could not be opened: its link is not one Creative understands.</Banner>
        : null}

      {room && (rs.readOnly ? (
        <p class="hint">You can join the sessions here. Your role cannot start one.</p>
      ) : (
        <form ref={form} class="new" onSubmit={(e) => { e.preventDefault(); void start(); }}>
          <Field label="New session" value={title} onInput={(v) => setTitle(v.slice(0, LIMITS.title))} placeholder="What is it about?" />
          <Select label="Kind" value={kind} options={KIND_OPTIONS} onChange={setKind} />
          <Button kind="primary" icon="plus" type="submit" disabled={busy || title.trim() === ""}>{busy ? "Starting…" : "Open session"}</Button>
        </form>
      ))}

      {!room && !error && <p class="hint"><Spinner /> Opening…</p>}
      {section("On now", list.now, true)}
      {section("Coming up", list.next)}
      {section("Earlier", list.earlier)}
      {room && rs.status !== "loading" && count === 0 && (
        <Empty
          icon="zap"
          title="No sessions yet"
          sub={rs.readOnly ? "Choose Join in Mini on a live event in the Schedule." : "Give a session a title above and choose its kind, or choose Join in Mini on a live event in the Schedule."}
          action={(
            <ul class="kinds-guide" aria-label="Kinds of session">
              {KINDS.map((k) => (
                <li key={k} class={`kind-guide ${k}`}>
                  <span class="kind-chip"><Icon name={KIND_ICON[k]} size={12} />{KIND_LABEL[k]}</span>
                  <span class="kind-hint">{KIND_HINT[k]}</span>
                </li>
              ))}
            </ul>
          )}
        />
      )}
    </main>
  );
}
