// One session: its board of cards, with the live-session bar and the people list of the kit on top.
//
// With Doorway on (Labs), people arriving and leaving move in both the stack and the people list (kit doorway.tsx).
//
// The board is always usable. Starting the session adds what a room of people needs while they are together: a host,
// a countdown, raised hands, reactions, and one card put on screen for everyone. All of that is the SDK's live layer.
import { memo } from "preact/compat";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { CollabConflictError, liveSession, mini, type LiveSession } from "@mini/sdk";
import {
  AutoChunkSentinel, Banner, Button, CollabStatusPill, DoorwayPresence, doorwayLab, ErrorNote, Field, Icon, IconButton, LiveBar, LivePeople, liveRefusalText, MenuItem, MenuSep, Popover, PresenceStack, Spinner,
  useAutoChunk, useCollabRoom, useLiveSession,
} from "@mini/kit";
import {
  boardOf, isKind, KIND_ICON, KIND_LABEL, laneOf, LANES, LIMITS, oneLine, removalOf, roomOf, summaryOf, validItem, voteId,
  type Card, type CardView, type Item, type Kind, type Lane, type LaneView, type Opening,
} from "./model";
import { copyText, explain, ME, useRoom, type Room } from "./rooms";

type Order = "written" | "votes";
const ORDERS: { value: Order; label: string }[] = [{ value: "written", label: "Oldest first" }, { value: "votes", label: "Most votes first" }];

/** Where a ⋯ menu opens: under its button, right edges lined up. */
const MENU_WIDTH = 220;
type MenuAt = { x: number; y: number };
const menuAt = (e: MouseEvent): MenuAt => {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  return { x: r.right - MENU_WIDTH, y: r.bottom + 4 };
};

interface DecisionAttempt { room: Room<Item>; cardId: string; order: number }
interface Notice { text: string; tone: "ok" | "error"; decision?: DecisionAttempt }

interface CardMenuTarget { room: Room<Item>; role: string; seq: number; card: Card }

type BriefTarget = { room: Room<Item>; scope: string; id: string; seq: number; card: Card };
type Brief = { target: BriefTarget; button: HTMLButtonElement; stop: () => void };

// Only an already visible, live project room can supply a brief. This is not a Portal audience check.
function briefScope(room: Room<Item> | null, name: string, kind: Kind): string | undefined {
  if (!room || room.name !== name || room.status !== "live" || !room.capabilities.canRead || kind !== "brainstorm") return;
  const { key, account, orgId, workspaceId, projectId, self, role, kind: scopeKind } = room.scope;
  if (scopeKind !== "project" || !key || !account || !orgId || !workspaceId || !projectId || !self?.id || !role) return;
  return JSON.stringify([key, account, orgId, workspaceId, projectId, self.id, role]);
}
function confirmedDecision(room: Room<Item>, id: string, card: Card) {
  const entry = room.get(id);
  // Do not substitute a new entry or show a clipped version of the wording a person selected.
  return card.lane === "decided" && card.text.trim() && card.text.length <= LIMITS.text && entry &&
    entry.value === card && !entry.pending && Number.isSafeInteger(entry.seq) && entry.seq > 0 ? entry : undefined;
}

interface CardActions {
  menuTarget(c: CardView): CardMenuTarget | undefined;
  briefTarget(c: CardView, scope: string): BriefTarget | undefined;
  preview(target: BriefTarget, button: HTMLButtonElement): void;
  vote(c: CardView): void;
  move(c: CardView, lane: string, reviewed: CardMenuTarget): void;
  rewrite(c: CardView, text: string): void;
  remove(c: CardView): void;
  show(id: string | null): void;
  look(id: string): void;
}

type LaneOption = { value: string; label: string };
type CardMenu = { at: MenuAt; target: CardMenuTarget; options: LaneOption[] };

interface CardProps { view: CardView; laneOptions: LaneOption[]; lane: Lane; readonly: boolean; onScreen: boolean; canShow: boolean; briefScope?: string; briefId: string; briefCard?: string; pendingDecision: boolean; act: CardActions }

const CardItem = memo(function CardItem({ view, laneOptions, lane, readonly, onScreen, canShow, briefScope, briefId, briefCard, pendingDecision, act }: CardProps) {
  const [draft, setDraft] = useState<string | null>(null);
  // The menu acts on exactly the card and role it was opened for, not whichever view arrives next.
  const [menu, setMenu] = useState<CardMenu | null>(null);
  const menuRef = useRef<{ menu: CardMenu; stopWatchingAccess: () => void } | null>(null);
  const currentMenu = (chosen: CardMenu) => {
    const target = act.menuTarget(view);
    return menuRef.current?.menu === chosen && chosen.options === laneOptions && !!target &&
      chosen.target.room === target.room && chosen.target.role === target.role && chosen.target.seq === target.seq && chosen.target.card === target.card;
  };
  const closeMenu = (chosen: CardMenu) => {
    const current = menuRef.current;
    if (current?.menu !== chosen) return;
    menuRef.current = null;
    current.stopWatchingAccess();
    setMenu(null);
  };
  const shownMenu = menu && !readonly && currentMenu(menu) ? menu : null;
  useLayoutEffect(() => { if (menu && !shownMenu) closeMenu(menu); }, [menu, shownMenu]);
  useLayoutEffect(() => () => {
    const current = menuRef.current;
    menuRef.current = null;
    current?.stopWatchingAccess();
  }, []);
  const toggleMenu = (event: MouseEvent) => {
    if (menuRef.current) { closeMenu(menuRef.current.menu); return; }
    const target = act.menuTarget(view);
    if (!target) return;
    const next = { at: menuAt(event), target, options: laneOptions };
    // Retire at the access event, even if a regrant arrives before the next paint.
    menuRef.current = { menu: next, stopWatchingAccess: target.room.subscribe("access", () => closeMenu(next)) };
    setMenu(next);
  };
  const { card } = view;
  const short = oneLine(card.text, 40);
  const brief = briefScope && draft === null && card.lane === "decided" ? act.briefTarget(view, briefScope) : undefined;
  const save = () => {
    const text = (draft ?? "").trim();
    if (text !== "" && text !== card.text) act.rewrite(view, text);
    setDraft(null);
  };
  const votes = view.votes === 1 ? "1 vote" : `${view.votes} votes`;
  // Recheck synchronously too: a role or a teammate's edit may arrive before the menu repaints.
  const pick = (run: () => void) => () => {
    if (!shownMenu || !currentMenu(shownMenu)) return;
    closeMenu(shownMenu); run();
  };

  return (
    <li class={`card${onScreen ? " on" : ""}${shownMenu ? " menu-open" : ""}`} onPointerDown={() => act.look(view.id)} onFocusIn={() => act.look(view.id)}>
      {draft === null ? (
        <p class="card-text">{card.text}</p>
      ) : (
        <form class="card-edit" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <Field ariaLabel="Card text" value={draft} onInput={(v) => setDraft(v.slice(0, LIMITS.text))} />
          <Button size="sm" kind="primary" type="submit" disabled={draft.trim() === ""}>Save</Button>
          <Button size="sm" onClick={() => setDraft(null)}>Cancel</Button>
        </form>
      )}
      {pendingDecision && <p class="muted" role="status" style={{ fontSize: "var(--fs-sm)" }}>Pending confirmation</p>}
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
            <IconButton icon="more" label={`More for ${short}`} haspopup="menu" expanded={shownMenu !== null} onClick={toggleMenu} />
          </span>
        )}
      </div>
      {brief && <button type="button" class="btn sm ghost" style={{ alignSelf: "start", justifyContent: "start" }}
        aria-expanded={briefCard === view.id} aria-controls={briefCard === view.id ? briefId : undefined}
        onPointerDown={e => e.stopPropagation()} onFocusIn={e => e.stopPropagation()}
        onClick={e => act.preview(brief, e.currentTarget)}>Preview decision brief</button>}
      {shownMenu && (
        <Popover x={shownMenu.at.x} y={shownMenu.at.y} width={MENU_WIDTH} label="Card options" onClose={() => closeMenu(shownMenu)}>
          {canShow && (
            <MenuItem icon={onScreen ? "eyeoff" : "eye"} onClick={pick(() => act.show(onScreen ? null : view.id))}>{onScreen ? "Take off screen" : "Show to everyone"}</MenuItem>
          )}
          <MenuItem icon="edit" onClick={pick(() => setDraft(card.text))}>Edit</MenuItem>
          {laneOptions.filter((o) => o.value !== lane.id).map((o) => (
            <MenuItem key={o.value} icon="move" onClick={pick(() => act.move(view, o.value, shownMenu.target))}>{`Move to ${o.label}`}</MenuItem>
          ))}
          <MenuSep />
          <MenuItem icon="trash" danger onClick={pick(() => act.remove(view))}>Delete</MenuItem>
        </Popover>
      )}
    </li>
  );
});

interface LaneProps { view: LaneView; laneOptions: LaneOption[]; readonly: boolean; spot: string | null; canShow: boolean; briefScope?: string; briefId: string; briefCard?: string; pendingDecisions?: ReadonlySet<string>; act: CardActions; onAdd: (lane: string, text: string) => void }

const LaneColumn = memo(function LaneColumn({ view, laneOptions, readonly, spot, canShow, briefScope, briefId, briefCard, pendingDecisions, act, onAdd }: LaneProps) {
  const [text, setText] = useState("");
  const { lane, cards } = view;
  const chunk = useAutoChunk(cards.length, { initial: 40, step: 40, resetKey: lane.id });
  const visibleCards = chunk.hasMore ? cards.slice(0, chunk.shown) : cards;
  const add = () => {
    const t = text.trim();
    if (t === "") return;
    onAdd(lane.id, t);
    setText("");
  };
  return (
    <section class="lane" aria-label={lane.title}>
      <h2>{lane.title}{cards.length > 0 && <span class="count">{cards.length}</span>}</h2>
      {/* An empty lane you can write to says nothing: its add field is the way in, kept at the foot where it stays. */}
      {cards.length === 0 ? (readonly ? <p class="lane-empty muted">Nothing here yet.</p> : <span class="grow" />) : (
        <ul>
          {visibleCards.map((c) => <CardItem key={c.id} view={c} laneOptions={laneOptions} lane={lane} readonly={readonly} onScreen={spot === c.id} canShow={canShow} briefScope={briefScope} briefId={briefId} briefCard={briefCard} pendingDecision={pendingDecisions?.has(c.id) ?? false} act={act} />)}
          {chunk.hasMore && <li aria-hidden="true" style={{ listStyle: "none", padding: 0, margin: 0 }}><AutoChunkSentinel enabled={chunk.hasMore} onReach={chunk.loadMore} /></li>}
        </ul>
      )}
      {!readonly && (
        <form class="lane-add" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <Field ariaLabel={lane.add} placeholder={lane.add} value={text} onInput={(v) => setText(v.slice(0, LIMITS.text))} />
          {text.trim() !== "" && <IconButton icon="plus" label={lane.add} onClick={add} />}
        </form>
      )}
    </section>
  );
});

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

export function Session({ opening, onBack }: { opening: Opening; onBack: () => void }) {
  const roomName = roomOf(opening.session);
  const { room, error } = useRoom<Item>(roomName, validItem, true);
  const rs = useCollabRoom<Item, unknown>(room);
  const [live, setLive] = useState<LiveSession | null>(null);
  const [order, setOrder] = useState<Order>("written");
  // The person's own choice; until they make one, people show while the session runs or someone else is here.
  const [people, setPeople] = useState<boolean | null>(null);
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [brief, setBrief] = useState<Brief | null>(null);
  const activeBrief = useRef<Brief | null>(null);
  const briefPane = useRef<HTMLElement>(null);
  const briefId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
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
  const pendingDecisions = useMemo(() => new Set(rs.entries.flatMap(entry =>
    "pending" in entry && entry.pending === true && entry.value.t === "card" && entry.value.lane === "decided" ? [entry.id] : [])), [rs.entries]);
  const board = useMemo(() => boardOf(rs.entries, kind, me.id, order === "votes"), [rs.entries, kind, me.id, order]);
  const cards = useMemo(() => new Map(board.lanes.flatMap((l) => l.cards.map((c) => [c.id, c] as const))), [board]);
  const shown = spot === null ? undefined : cards.get(spot);
  const showPeople = people ?? (running || rs.peers.length > 0);
  // The order only matters once a vote could change it; copying needs a card; the people list needs the live layer.
  const sortable = board.votes > 0 || order === "votes";
  const copyable = board.cards > 0;
  const hasMenu = sortable || copyable || live !== null;

  const failed = useCallback((what: string) => (e: unknown) => setNotice({ text: `${what}: ${explain(e)}`, tone: "error" }), []);
  const host = useCallback((p: Promise<{ ok: true } | { ok: false; reason: string }> | undefined) => {
    void p?.then((r) => { if (!r.ok) setNotice({ text: liveRefusalText(r.reason), tone: "error" }); });
  }, []);

  const activeScope = briefScope(room, roomName, kind);
  const ctxRef = useRef({ room, roomName, kind, entries: rs.entries, me, spot, canShow, live, notice });
  ctxRef.current = { room, roomName, kind, entries: rs.entries, me, spot, canShow, live, notice };
  const isCurrentBrief = useCallback((target: BriefTarget) => {
    const now = ctxRef.current;
    return now.room === target.room && briefScope(now.room, now.roomName, now.kind) === target.scope &&
      confirmedDecision(target.room, target.id, target.card)?.seq === target.seq;
  }, []);
  const closeBrief = useCallback((opened: Brief, explicit = false) => {
    if (activeBrief.current !== opened) return;
    activeBrief.current = null;
    opened.stop();
    if (briefPane.current?.contains(opened.button.ownerDocument.activeElement))
      returnFocus.current = explicit && isCurrentBrief(opened.target) ? opened.button : heading.current;
    setBrief(null);
  }, [isCurrentBrief]);
  const shownBrief = brief && activeBrief.current === brief && isCurrentBrief(brief.target) ? brief : null;
  useLayoutEffect(() => {
    if (brief && !shownBrief) closeBrief(brief);
    if (shownBrief) briefPane.current?.focus({ preventScroll: false });
    else {
      const dest = returnFocus.current;
      returnFocus.current = null;
      (dest?.isConnected ? dest : dest ? heading.current : null)?.focus({ preventScroll: true });
    }
  }, [brief, shownBrief, closeBrief]);
  useLayoutEffect(() => () => { activeBrief.current?.stop(); activeBrief.current = null; }, []);
  const decisionOrder = useRef(0);
  const lastLookRef = useRef<{ live: LiveSession | null; id: string | null }>({ live: null, id: null });

  const act = useMemo<CardActions>(() => ({
    briefTarget(c, scope) {
      const now = ctxRef.current;
      if (!now.room || briefScope(now.room, now.roomName, now.kind) !== scope) return;
      const checked = confirmedDecision(now.room, c.id, c.card);
      if (checked) return { room: now.room, scope, id: c.id, seq: checked.seq, card: c.card };
    },
    preview(target, button) {
      if (!button.isConnected || !isCurrentBrief(target)) return;
      const previous = activeBrief.current;
      if (previous?.target.id === target.id && previous.target.room === target.room && previous.target.seq === target.seq) {
        closeBrief(previous, true);
        return;
      }
      previous?.stop();
      const opened: Brief = { target, button, stop: () => { for (const off of offs) off(); } };
      const check = () => { if (!isCurrentBrief(target)) closeBrief(opened); };
      const offs = [
        target.room.subscribe("access", () => closeBrief(opened)),
        target.room.subscribe("replaced", () => closeBrief(opened)),
        target.room.subscribe("status", check),
        target.room.subscribe("change", check),
      ];
      activeBrief.current = opened;
      setBrief(opened);
    },
    menuTarget(c) {
      const r = ctxRef.current.room;
      if (!r || r.readOnly || (r.status !== "live" && r.status !== "offline")) return;
      const entry = r.get(c.id);
      if (!entry || entry.value !== c.card) return;
      return { room: r, role: r.scope.role, seq: entry.seq, card: c.card };
    },
    vote(c) {
      const { room: r, entries, me: self } = ctxRef.current;
      if (!r) return;
      if (!c.mine) { r.update(voteId(c.id, self.id), { t: "vote", card: c.id, by: self, at: Date.now() }).catch(failed("Your vote was not counted")); return; }
      // Every vote of mine for the card, in case another client stored one under a different id.
      const mine = entries.filter((e) => e.value.t === "vote" && e.value.card === c.id && e.value.by.id === self.id);
      r.batch(mine.map((e) => ({ op: "del" as const, id: e.id }))).catch(failed("Your vote could not be taken back"));
    },
    move(c, lane, reviewed) {
      const r = ctxRef.current.room;
      if (!r || lane === c.card.lane) return;
      if (c.card.lane !== "shortlist" || lane !== "decided") {
        r.patch(c.id, { lane }, c.card).catch(failed("The card was not moved"));
        return;
      }
      if (r !== reviewed.room || r.readOnly || r.scope.role !== reviewed.role) return;
      const decision = { room: r, cardId: c.id, order: ++decisionOrder.current };
      const previous = ctxRef.current.notice;
      const report = (text: string) => {
        if (ctxRef.current.room !== r || !r.capabilities.canRead) return;
        setNotice((current) => {
          // A newer attempt may succeed silently; only a newer notice can supersede this failure.
          if (current?.decision && current.decision.order > decision.order) return current;
          // Keep a newer error, but a copy confirmation must not hide a rejected decision.
          if (current?.tone === "error" && !current.decision && current !== previous) return current;
          return { text, tone: "error", decision };
        });
      };
      if (r.status !== "live") {
        report("Reconnect and review this idea before moving it to Decided.");
        return;
      }
      const current = r.get(c.id);
      if (!current || current.pending || !Number.isSafeInteger(reviewed.seq) || reviewed.seq <= 0 ||
        current.seq !== reviewed.seq || current.value !== reviewed.card) {
        report("This version isn’t confirmed. Review the current idea before moving it to Decided.");
        return;
      }
      // A decision is about the words the reviewer saw. Do not merge it into a different revision.
      const unconfirmed = "Mini couldn’t confirm this decision. Check the current card before trying again.";
      void r.update(c.id, { ...reviewed.card, lane }, { ifSeq: reviewed.seq }).then((receipt) => {
        if (receipt.pending) { report(unconfirmed); return; }
        if (ctxRef.current.room !== r || !r.capabilities.canRead) return;
        setNotice((current) => {
          const old = current?.decision;
          return old?.room === r && old.cardId === c.id && old.order < decision.order ? null : current;
        });
      }, (e: unknown) => {
        report(e instanceof CollabConflictError
          ? "This idea changed. Review its current wording before moving it to Decided."
          : unconfirmed);
      });
    },
    rewrite(c, text) {
      ctxRef.current.room?.patch(c.id, { text }, c.card).catch(failed("The card was not changed"));
    },
    remove(c) {
      const { room: r, entries, spot: sp, canShow: cs, live: lv } = ctxRef.current;
      if (!r) return;
      if (sp === c.id && cs) host(lv?.spotlight(null));
      r.batch(removalOf(entries, c.id)).catch(failed("The card was not deleted"));
    },
    show(id) { host(ctxRef.current.live?.spotlight(id)); },
    look(id) {
      const lv = ctxRef.current.live;
      if (!lv) return;
      // Clicking a card fires both pointerdown and focusin in the same gesture; avoid sending duplicate focus updates.
      if (lastLookRef.current.live === lv && lastLookRef.current.id === id) return;
      lastLookRef.current = { live: lv, id };
      lv.lookAt(id);
    },
  }), [closeBrief, failed, host, isCurrentBrief]);

  const add = useCallback((lane: string, text: string) => {
    const { room: r, me: self } = ctxRef.current;
    const card: Card = { t: "card", text, lane, by: self, at: Date.now() };
    r?.update(crypto.randomUUID(), card).catch(failed("The card was not added"));
  }, [failed]);

  const copy = async () => {
    if (!room || room !== ctxRef.current.room || room.name !== roomName || !room.capabilities.canRead) return;
    const before = ctxRef.current.notice;
    // A numbered decision is copyable; the card shown while its save is pending is not.
    const entries = room.entries();
    const confirmed = entries.filter(entry => !entry.pending && Number.isSafeInteger(entry.seq) && entry.seq > 0);
    const ok = await copyText(summaryOf(opening.title, kind, boardOf(confirmed, kind, me.id)));
    if (room !== ctxRef.current.room || !room.capabilities.canRead) return;
    const copied = confirmed.length === entries.length
      ? "Summary copied. Paste it into a note or a message."
      : "Summary copied without changes still awaiting confirmation.";
    setNotice(current => {
      // Clipboard permission can settle after a decision was refused (or another error arrived).
      if (ok && current?.tone === "error" && current !== before) return current;
      return ok ? { text: copied, tone: "ok" } : { text: "The summary could not be copied: Mini was not allowed to use the clipboard.", tone: "error" };
    });
  };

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
          <h1 ref={heading} tabIndex={-1}>{opening.title}</h1>
          <p class="muted"><span class="kind-item"><Icon name={KIND_ICON[kind]} size={12} />{KIND_LABEL[kind]}</span>{board.cards > 0 && ` · ${board.cards === 1 ? "1 card" : `${board.cards} cards`}`}</p>
        </div>
        <span class="grow" />
        {room && (doorway ? <DoorwayPresence peers={rs.peers} onOverflow={() => setPeople(true)} /> : <PresenceStack peers={rs.peers} onOverflow={() => setPeople(true)} />)}
        {room && <CollabStatusPill scope={room.scope} peers={rs.peers} status={rs.status} compact />}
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
      {!room && !error && <p class="hint"><Spinner /> Opening the session…</p>}

      {live && (
        <>
          <LiveHeader live={live} onPeople={() => setPeople(true)} onStart={start} />
          {shown && (
            <section class="stage" aria-label="On screen for everyone" aria-live="polite">
              <p class="stage-text">{shown.card.text}</p>
              <span class="muted stage-meta"><Icon name="eye" size={12} />On screen · {laneOf(shown.card, kind).title} · {shown.card.by.name}</span>
              {canShow && <Button size="sm" onClick={() => act.show(null)}>Take off screen</Button>}
            </section>
          )}
        </>
      )}

      {shownBrief && (
        <section ref={briefPane} id={briefId} role="region" aria-label="Private decision brief" tabIndex={-1}
          class="creative-notice" style={{ padding: "var(--sp-3)", borderBlock: "1px solid var(--hair)" }}
          onKeyDown={e => {
            if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); closeBrief(shownBrief, true); }
          }}>
          <strong>Private decision brief</strong>
          <p class="muted">Not shared. This preview includes only the selected card’s text.</p>
          <p class="card-text">{shownBrief.target.card.text}</p>
          <Button size="sm" onClick={() => closeBrief(shownBrief, true)}>Close preview</Button>
        </section>
      )}

      {room && (
        <div class={`work${showPeople && live ? " with-people" : ""}`}>
          <div class="lanes">
            {board.lanes.map((l) => (
              <LaneColumn key={l.lane.id} view={l} laneOptions={laneOptions} readonly={rs.readOnly} spot={spot} canShow={canShow} briefScope={l.lane.id === "decided" ? activeScope : undefined}
                briefId={briefId} briefCard={shownBrief?.target.id} pendingDecisions={l.lane.id === "decided" ? pendingDecisions : undefined} act={act} onAdd={add} />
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
