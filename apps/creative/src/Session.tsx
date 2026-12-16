// One session: its board of cards, with the live-session bar and the people list of the kit on top.
//
// With Doorway on (Labs), people arriving and leaving move in both the stack and the people list (kit doorway.tsx).
//
// The board is always usable. Starting the session adds what a room of people needs while they are together: a host,
// a countdown, raised hands, reactions, and one card put on screen for everyone. All of that is the SDK's live layer.
import { memo } from "preact/compat";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { CollabError, liveSession, mini, MiniApiError, type LiveSession } from "@mini/sdk";
import {
  AutoChunkSentinel, Banner, Button, CollabStatusPill, DoorwayStack, doorwayLab, ErrorNote, Field, Icon, IconButton, LiveBar, LivePeople, liveRefusalText, MenuItem, MenuSep, Popover, PresenceStack, Spinner,
  useAutoChunk, useCollabRoom, useDoorway, useLiveSession, type CollabPeerLike,
} from "@mini/kit";
import {
  boardOf, isKind, KIND_ICON, KIND_LABEL, laneOf, LANES, LIMITS, oneLine, removalOf, roomOf, STARTERS, summaryOf, validItem, voteId,
  type Card, type CardView, type Item, type Kind, type Lane, type LaneView, type Opening,
} from "./model";
import { copyText, explain, ME, sessionPeople, useRoom, type Room } from "./rooms";

type Order = "written" | "votes";
const ORDERS: { value: Order; label: string }[] = [{ value: "written", label: "Oldest first" }, { value: "votes", label: "Most votes first" }];

/** Where a ⋯ menu opens: under its button, right edges lined up. */
const MENU_WIDTH = 220;
type MenuAt = { x: number; y: number };
const menuAt = (e: MouseEvent): MenuAt => {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  return { x: r.right - MENU_WIDTH, y: r.bottom + 4 };
};

interface Notice { text: string; tone: "ok" | "error" }

interface CardActions {
  vote(c: CardView): void;
  move(c: CardView, lane: string): void;
  rewrite(c: CardView, text: string): void;
  remove(c: CardView): void;
  show(id: string | null): void;
  look(id: string): void;
}

type LaneOption = { value: string; label: string };

interface CardProps { view: CardView; laneOptions: LaneOption[]; lane: Lane; readonly: boolean; onScreen: boolean; canShow: boolean; act: CardActions }

const CardItem = memo(function CardItem({ view, laneOptions, lane, readonly, onScreen, canShow, act }: CardProps) {
  const [draft, setDraft] = useState<{ base: Card; text: string } | null>(null);
  // Kept here, not in the session, so opening one card's menu re-renders only that card.
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const { card } = view;
  const short = oneLine(card.text, 40);
  // A room refresh must not turn a peer's newer text into the base of our older draft.
  const changed = draft !== null && draft.base.text !== card.text;
  const save = () => {
    if (!draft || changed || readonly) return;
    const text = draft.text.trim();
    if (text !== "" && text !== card.text) act.rewrite({ ...view, card: draft.base }, text);
    setDraft(null);
  };
  const votes = view.votes === 1 ? "1 vote" : `${view.votes} votes`;
  // Each row closes the menu first, then acts.
  const pick = (run: () => void) => () => { setMenu(null); run(); };

  return (
    <li class={`card${onScreen ? " on" : ""}${menu ? " menu-open" : ""}`} onPointerDown={() => act.look(view.id)} onFocusIn={() => act.look(view.id)}>
      {draft === null ? (
        <p class="card-text">{card.text}</p>
      ) : (
        <form class="card-edit" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <Field ariaLabel="Card text" value={draft.text} onInput={(v) => setDraft({ ...draft, text: v.slice(0, LIMITS.text) })} />
          {changed && <p class="card-text" role="alert">This card changed. Copy your draft before cancelling to review the new text: {card.text}</p>}
          <Button size="sm" kind="primary" type="submit" disabled={readonly || changed || draft.text.trim() === ""}>Save</Button>
          <Button size="sm" onClick={() => setDraft(null)}>Cancel</Button>
        </form>
      )}
      <div class="card-foot">
        <span class="by">{card.by.name}</span>
        {onScreen && <span class="on-screen"><Icon name="eye" size={12} />On screen</span>}
        <span class="grow" />
        <button
          type="button" class="vote" aria-pressed={view.mine} disabled={readonly}
          aria-label={`${view.mine ? "Take back your vote for" : "Vote for"} ${short}, ${votes}`}
          title={view.voters.length ? `Voted by ${view.voters.join(", ")}` : "No votes yet"}
          onClick={() => act.vote(view)}
        >
          <Icon name="up" size={12} /><span>{view.votes}</span>
        </button>
        {!readonly && draft === null && (
          <span class="card-more">
            <IconButton icon="more" label={`More for ${short}`} haspopup="menu" expanded={menu !== null} onClick={(e) => setMenu(menu ? null : menuAt(e))} />
          </span>
        )}
      </div>
      {menu && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="Card options" onClose={() => setMenu(null)}>
          {canShow && (
            <MenuItem icon={onScreen ? "eyeoff" : "eye"} onClick={pick(() => act.show(onScreen ? null : view.id))}>{onScreen ? "Take off screen" : "Show to everyone"}</MenuItem>
          )}
          <MenuItem icon="edit" onClick={pick(() => setDraft({ base: card, text: card.text }))}>Edit</MenuItem>
          {laneOptions.filter((o) => o.value !== lane.id).map((o) => (
            <MenuItem key={o.value} icon="move" onClick={pick(() => act.move(view, o.value))}>{`Move to ${o.label}`}</MenuItem>
          ))}
          <MenuSep />
          <MenuItem icon="trash" danger onClick={pick(() => act.remove(view))}>Delete</MenuItem>
        </Popover>
      )}
    </li>
  );
});

interface LaneProps {
  view: LaneView; laneOptions: LaneOption[]; readonly: boolean; spot: string | null; canShow: boolean; act: CardActions;
  onAdd: (lane: string, text: string) => void;
  /** First cards to offer while the whole board is empty; pressing one adds it here. */
  starters?: readonly string[];
  /** The lane that "/" jumps to: its add field says so with a small key hint. */
  shortcut?: boolean;
}

const LaneColumn = memo(function LaneColumn({ view, laneOptions, readonly, spot, canShow, act, onAdd, starters, shortcut }: LaneProps) {
  const [text, setText] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const { lane, cards } = view;
  const chunk = useAutoChunk(cards.length, { initial: 40, step: 40, resetKey: lane.id });
  const visibleCards = chunk.hasMore ? cards.slice(0, chunk.shown) : cards;
  const field = () => form.current?.querySelector<HTMLInputElement>("input") ?? null;
  useEffect(() => {
    const input = field();
    if (!input) return;
    if (shortcut) input.setAttribute("aria-keyshortcuts", "/");
    else input.removeAttribute("aria-keyshortcuts");
  }, [shortcut, readonly]);
  const add = () => {
    const t = text.trim();
    if (t === "") return;
    onAdd(lane.id, t);
    setText("");
    // The + button goes away with the text it sent: the field keeps focus so the next card can follow straight away.
    field()?.focus();
  };
  // Escape clears what is typed; pressed again on an empty field, it lets go of the field.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.target !== field()) return;
    e.preventDefault();
    if (text !== "") setText("");
    else field()?.blur();
  };
  const offered = !readonly && cards.length === 0 && starters !== undefined && starters.length > 0;
  return (
    <section class="lane" aria-label={lane.title}>
      <h2>{lane.title}{cards.length > 0 && <span class="count">{cards.length}</span>}</h2>
      {/* An empty lane you can write to says nothing: its add field is the way in, kept at the foot where it stays.
          The dashed space above it is only a picture of where cards go; pressing it puts the pointer in that field.
          On a new board, a lane with suggested first cards shows them there instead, one press each. */}
      {cards.length === 0 ? (readonly ? <p class="lane-empty muted">Nothing here yet.</p> : offered ? (
        <ul class="lane-starters" aria-label={`Suggested cards for ${lane.title}`}>
          {starters.map((s) => (
            <li key={s}>
              {/* The suggestions go once the board has a card: the pointer moves on to this lane's add field. */}
              <button type="button" class="starter" title="Add this card" onClick={() => { onAdd(lane.id, s); field()?.focus(); }}>
                <Icon name="plus" size={12} /><span>{s}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div class="lane-well" aria-hidden="true" onClick={() => field()?.focus()}><Icon name="plus" size={16} /></div>
      )) : (
        <ul>
          {visibleCards.map((c) => <CardItem key={c.id} view={c} laneOptions={laneOptions} lane={lane} readonly={readonly} onScreen={spot === c.id} canShow={canShow} act={act} />)}
          {chunk.hasMore && <li aria-hidden="true" style={{ listStyle: "none", padding: 0, margin: 0 }}><AutoChunkSentinel enabled={chunk.hasMore} onReach={chunk.loadMore} /></li>}
        </ul>
      )}
      {!readonly && (
        <form ref={form} class="lane-add" onSubmit={(e) => { e.preventDefault(); add(); }} onKeyDown={onKeyDown}>
          <Field
            ariaLabel={lane.add} placeholder={lane.add} value={text} onInput={(v) => setText(v.slice(0, LIMITS.text))}
            trailing={shortcut && text === "" ? <span class="kbd key-hint" aria-hidden="true" title="Press / to add a card here">/</span> : undefined}
          />
          {text.trim() !== "" && <IconButton icon="plus" label={lane.add} onClick={add} />}
        </form>
      )}
    </section>
  );
});

/** Whether a key press belongs to something the person is typing in, so a shortcut must leave it alone. */
function typingIn(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

interface LiveBoardState {
  running: boolean;
  liveKind: string | undefined;
  spot: string | null;
  canShow: boolean;
}

function readLiveBoardState(live: LiveSession | null): LiveBoardState {
  const snap = live?.snapshot() ?? null;
  const running = snap?.phase === "live";
  return {
    running,
    liveKind: running ? snap?.state?.kind : undefined,
    spot: running ? snap?.state?.spotlight ?? null : null,
    canShow: running && !!snap?.canControl,
  };
}

/** Subscribes only to the board-relevant slice of a live session so reactions, hands and focus changes do not re-render card lanes. */
function useLiveBoardState(live: LiveSession | null): LiveBoardState {
  const [state, setState] = useState<LiveBoardState>(() => readLiveBoardState(live));
  useEffect(() => {
    const sync = () => {
      const next = readLiveBoardState(live);
      setState((prev) =>
        prev.running === next.running && prev.liveKind === next.liveKind && prev.spot === next.spot && prev.canShow === next.canShow
          ? prev
          : next,
      );
    };
    sync();
    if (!live) return;
    return live.subscribe(sync);
  }, [live]);
  return state;
}

function LiveHeader({ live, onPeople, onStart }: { live: LiveSession; onPeople: () => void; onStart: () => void }) {
  const snap = useLiveSession(live);
  if (!snap) return null;
  return (
    <>
      <LiveBar session={live} kindLabels={KIND_LABEL} showEnded onPeople={onPeople} />
      {/* After the end, someone who cannot start again already reads that in the bar's ended row. */}
      {snap.phase !== "live" && (snap.phase === "idle" || snap.canStart) && (
        <section class="start" aria-label="Start the session">
          <div>
            <strong>{snap.phase === "ended" ? "This session has ended." : "This session has not started."}</strong>
            <span class="muted">
              {snap.canStart ? "Starting adds a countdown, raised hands, reactions and a card on screen." : "Someone who can host has to start it."}
            </span>
          </div>
          {snap.canStart && <Button kind="primary" icon="play" onClick={onStart}>{snap.phase === "ended" ? "Start again" : "Start session"}</Button>}
        </section>
      )}
    </>
  );
}

/** For the away summary, read what is still fresh on return and apply the same person-level projection as the visible stack. */
function SessionDoorway({ room, peers, onOverflow }: { room: Room<Item>; peers: CollabPeerLike[]; onOverflow: () => void }) {
  const returnSource = useMemo(() => ({
    freshPresence: () => sessionPeople(room.freshPresence?.() ?? room.presence()),
  }), [room]);
  const door = useDoorway(peers, { returnSource });
  return <DoorwayStack door={door} onOverflow={onOverflow} />;
}

export function Session({ opening, onBack }: { opening: Opening; onBack: () => void }) {
  const { room, error } = useRoom<Item>(roomOf(opening.session), validItem);
  const rs = useCollabRoom<Item, unknown>(room);
  const peers = useMemo(() => sessionPeople(rs.peers), [rs.peers]);
  const [live, setLive] = useState<LiveSession | null>(null);
  const [, repaintSpotlight] = useState(0);
  const [order, setOrder] = useState<Order>("written");
  // The person's own choice; until they make one, people show while the session runs or someone else is here.
  const [people, setPeople] = useState<boolean | null>(null);
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  // Doorway (Labs): Creative's own `labsDoorway` setting, followed live; off, people come and go as before.
  const [doorway, setDoorway] = useState(() => { try { return doorwayLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setDoorway(doorwayLab(s))); } catch { return undefined; } }, []);

  useEffect(() => {
    if (!room) { setLive(null); return; }
    const s = liveSession(room);
    setLive(s);
    return () => s.close();
  }, [room]);
  const { running, liveKind, spot, canShow } = useLiveBoardState(live);

  useEffect(() => {
    try { mini.ui.setTitle("Creative", opening.title); } catch { /* a host without titles */ }
  }, [opening.title]);

  const me = room?.scope.self ?? ME;
  // While a session runs, everyone sees the lanes of the kind it was started as.
  const kind: Kind = running && isKind(liveKind) ? liveKind : opening.kind;
  const laneOptions = useMemo<LaneOption[]>(() => LANES[kind].map((l) => ({ value: l.id, label: l.title })), [kind]);
  const board = useMemo(() => boardOf(rs.entries, kind, me.id, order === "votes"), [rs.entries, kind, me.id, order]);
  const cards = useMemo(() => new Map(board.lanes.flatMap((l) => l.cards.map((c) => [c.id, c] as const))), [board]);
  // The lane can optimistically show my edit, but that view is not what teammates have on their stage.
  const shown = spot !== null && cards.has(spot) ? room?.get(spot) : undefined;
  const shownCard = shown?.value.t === "card" ? shown.value : undefined;
  const shownPending = shown?.pending === true;
  const showPeople = people ?? (running || peers.length > 0);
  // The order only matters once a vote could change it; copying needs a card; the people list needs the live layer.
  const sortable = board.votes > 0 || order === "votes";
  const canCopy = () => room !== null && (room.status === "live" || room.status === "offline") && room.capabilities.canRead;
  const copyable = board.cards > 0 && canCopy();
  const hasMenu = sortable || copyable || live !== null;
  // A board with nothing on it yet, once the room has loaded: it offers a few first cards.
  const fresh = board.cards === 0 && rs.status !== "loading" && rs.room === room;

  const failed = useCallback((what: string) => (e: unknown) => setNotice({ text: `${what}: ${explain(e)}`, tone: "error" }), []);
  const host = useCallback((p: Promise<{ ok: true } | { ok: false; reason: string }> | undefined) => {
    void p?.then((r) => { if (!r.ok) setNotice({ text: liveRefusalText(r.reason), tone: "error" }); });
  }, []);

  const ctxRef = useRef({ room, entries: rs.entries, me, spot, canShow, live, session: opening.session });
  ctxRef.current = { room, entries: rs.entries, me, spot, canShow, live, session: opening.session };
  const copyRequest = useRef(0);
  useLayoutEffect(() => {
    // A room can lose and regain access without being replaced. An old copy must stay retired.
    const off = room?.subscribe("status", ({ status }) => {
      if (status === "access-removed" || status === "closed") copyRequest.current++;
    });
    return () => { off?.(); copyRequest.current++; };
  }, [room]);

  const patchCard = useCallback((c: CardView, change: Partial<Pick<Card, "lane" | "text">>, failure: string) => {
    const r = ctxRef.current.room;
    if (!r) return;
    void r.patch(c.id, change, c.card).catch(failed(failure)).finally(() => {
      // An unchanged merge receipt clears pending without emitting a card change.
      if (ctxRef.current.room === r && ctxRef.current.spot === c.id) repaintSpotlight(n => n + 1);
    });
  }, [failed]);

  const act = useMemo<CardActions>(() => ({
    vote(c) {
      const { room: r, entries, me: self } = ctxRef.current;
      if (!r) return;
      if (!c.mine) { r.update(voteId(c.id, self.id), { t: "vote", card: c.id, by: self, at: Date.now() }).catch(failed("Your vote was not counted")); return; }
      // Every vote of mine for the card, in case another client stored one under a different id.
      const mine = entries.filter((e) => e.value.t === "vote" && e.value.card === c.id && e.value.by.id === self.id);
      r.batch(mine.map((e) => ({ op: "del" as const, id: e.id }))).catch(failed("Your vote could not be taken back"));
    },
    move(c, lane) {
      if (lane !== c.card.lane) patchCard(c, { lane }, "The card was not moved");
    },
    rewrite(c, text) { patchCard(c, { text }, "The card was not changed"); },
    remove(c) {
      const { room: r, entries, spot: sp, canShow: cs, live: lv } = ctxRef.current;
      if (!r) return;
      if (sp === c.id && cs) host(lv?.spotlight(null));
      r.batch(removalOf(entries, c.id)).catch(failed("The card was not deleted"));
    },
    show(id) { host(ctxRef.current.live?.spotlight(id)); },
    look(id) {
      // The live session deduplicates focus and clears it on stop; an idle gesture does not publish.
      ctxRef.current.live?.lookAt(id);
    },
  }), [failed, host, patchCard]);

  // Keep failed adds apart from both the next draft and ordinary notices. The room can
  // regain access, or be replaced in place, before an earlier write settles.
  const addEpoch = useRef(0);
  const [drafts, setDrafts] = useState<{ id: string; text: string; reason: string }[]>([]);
  useLayoutEffect(() => {
    const retire = () => { addEpoch.current++; setDrafts([]); };
    const off = [
      room?.subscribe("replaced", retire),
      room?.subscribe("access", ({ readOnly }) => { if (readOnly) retire(); }),
      room?.subscribe("status", ({ status }) => { if (status === "closed" || status === "access-removed") retire(); }),
    ];
    return () => { for (const remove of off) remove?.(); retire(); };
  }, [room, opening.session, me.id]);

  const add = useCallback((lane: string, text: string) => {
    const { room: r, me: self, session } = ctxRef.current;
    if (!r) return;
    const epoch = addEpoch.current, scope = r.scope.key, id = crypto.randomUUID();
    const card: Card = { t: "card", text, lane, by: self, at: Date.now() };
    void r.update(id, card).catch((e: unknown) => {
      if (addEpoch.current !== epoch || ctxRef.current.room !== r || ctxRef.current.session !== session ||
        ctxRef.current.me.id !== self.id || r.readOnly || !r.capabilities.canRead ||
        (r.status !== "live" && r.status !== "offline") || mini.collab.scope().key !== scope) return;
      if ((e instanceof MiniApiError && [403, 404, 410].includes(e.status)) ||
        r.unsent?.().some(w => w.id === id && (w.code === "room_changed" || w.code === "room_replaced"))) {
        setNotice({ tone: "error", text: "The card could not be confirmed. Check your access to this session." });
        return;
      }
      const reason = e instanceof CollabError && e.collabCode === "collab_too_large"
        ? "This card was too large to add. Copy the draft before dismissing it."
        : "Could not confirm this card was added. Check the board before adding it again.";
      setDrafts(previous => [...previous, { id, text, reason }]);
    });
  }, []);
  const draft = drafts[0];

  const copy = async () => {
    if (!room || !canCopy()) return;
    const scope = room.scope.key, who = me.id, session = opening.session, attempt = ++copyRequest.current;
    const current = () => copyRequest.current === attempt && ctxRef.current.room === room &&
      ctxRef.current.session === session && ctxRef.current.me.id === who &&
      canCopy() && mini.collab.scope().key === scope;
    const ok = await copyText(summaryOf(opening.title, kind, boardOf(rs.entries, kind, me.id)), current);
    if (!current()) return;
    setNotice(ok ? { text: "Summary copied. Paste it into a note or a message.", tone: "ok" } : { text: "The summary could not be copied: Mini was not allowed to use the clipboard.", tone: "error" });
  };

  // "/" anywhere outside a field puts the pointer in the first lane's add field, as search does elsewhere in Mini.
  const lanesRef = useRef<HTMLDivElement>(null);
  const writable = room !== null && !rs.readOnly;
  useEffect(() => {
    if (!writable) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || typingIn(e.target)) return;
      // An open menu or dialog keeps the keyboard.
      if (document.querySelector('[role="menu"], [role="dialog"]')) return;
      const input = lanesRef.current?.querySelector<HTMLInputElement>(".lane-add input");
      if (!input) return;
      e.preventDefault();
      input.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [writable]);

  const start = useCallback(() => host(ctxRef.current.live?.start({ title: opening.title, kind: opening.kind })), [host, opening.title, opening.kind]);
  const focusLabel = useCallback((id: string): string | null => {
    const c = cards.get(id);
    return c ? oneLine(c.card.text, 40) : null;
  }, [cards]);

  return (
    <main class={`creative-app session ${kind}`}>
      <header class="bar">
        <IconButton icon="left" label="All sessions" onClick={onBack} />
        <div class="heading">
          <h1>{opening.title}</h1>
          <p class="muted"><span class="kind-item"><Icon name={KIND_ICON[kind]} size={12} />{KIND_LABEL[kind]}</span>{board.cards > 0 && ` · ${board.cards === 1 ? "1 card" : `${board.cards} cards`}`}</p>
        </div>
        <span class="grow" />
        {room && (doorway ? <SessionDoorway room={room} peers={rs.room === room ? peers : []} onOverflow={() => setPeople(true)} /> : <PresenceStack peers={peers} onOverflow={() => setPeople(true)} />)}
        {room && <CollabStatusPill scope={room.scope} peers={peers} status={rs.status} compact />}
        {room && hasMenu && <IconButton icon="more" label="More" haspopup="menu" expanded={menu !== null} onClick={(e) => setMenu(menu ? null : menuAt(e))} />}
      </header>
      {menu && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="Session options" onClose={() => setMenu(null)}>
          {sortable && ORDERS.map((o) => (
            <MenuItem key={o.value} check={order === o.value} onClick={() => { setMenu(null); setOrder(o.value); }}>{o.label}</MenuItem>
          ))}
          {sortable && (copyable || live) && <MenuSep />}
          {copyable && <MenuItem icon="copy" onClick={() => { setMenu(null); void copy(); }}>Copy summary</MenuItem>}
          {live && (
            <MenuItem icon="users" onClick={() => { setMenu(null); setPeople(!showPeople); }}>{showPeople ? "Hide people" : "Show people"}</MenuItem>
          )}
        </Popover>
      )}

      {/* One message at a time: a room that failed to open says so before anything else. */}
      {error ? <ErrorNote error={error} /> : notice && (
        <Banner class="creative-notice" tone={notice.tone === "error" ? "danger" : "ok"} role={notice.tone === "error" ? "alert" : "status"} onDismiss={() => setNotice(null)}>{notice.text}</Banner>
      )}
      {draft && !rs.readOnly && canCopy() && (
        <Banner key={draft.id} class="creative-notice" tone="danger" role="alert" title={draft.reason}
          dismissLabel="Dismiss card draft" onDismiss={() => setDrafts(previous => previous.filter(d => d.id !== draft.id))}>
          <input class="inp" aria-label="Card draft" readOnly value={draft.text} />
          {drafts.length > 1 && <span>{drafts.length - 1} more to review</span>}
        </Banner>
      )}
      {!room && !error && <p class="hint"><Spinner /> Opening the session…</p>}

      {live && (
        <>
          <LiveHeader live={live} onPeople={() => setPeople(true)} onStart={start} />
          {shownCard && (
            <section class="stage" aria-label={shownPending ? "Spotlight update pending" : "On screen for everyone"} aria-live="polite">
              {shownPending ? <p class="stage-text">This edit is waiting for confirmation. Teammates may still see the previous version.</p> : <>
                <p class="stage-text">{shownCard.text}</p>
                <span class="muted stage-meta"><Icon name="eye" size={12} />On screen · {laneOf(shownCard, kind).title} · {shownCard.by.name}</span>
              </>}
              {canShow && <Button size="sm" onClick={() => act.show(null)}>Take off screen</Button>}
            </section>
          )}
        </>
      )}

      {room && (
        <div class={`work${showPeople && live ? " with-people" : ""}`}>
          <div class="lanes" ref={lanesRef}>
            {board.lanes.map((l, i) => (
              <LaneColumn
                key={l.lane.id} view={l} laneOptions={laneOptions} readonly={rs.readOnly} spot={spot} canShow={canShow} act={act} onAdd={add}
                starters={fresh ? STARTERS[kind][l.lane.id] : undefined} shortcut={i === 0}
              />
            ))}
          </div>
          {showPeople && live && (
            <aside class="people" aria-label="People">
              <h2>People</h2>
              <LivePeople session={live} focusLabel={focusLabel} doorway={doorway} />
            </aside>
          )}
        </div>
      )}
    </main>
  );
}
