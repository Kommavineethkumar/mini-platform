// The sessions of this workspace or project, and the form that starts a new one.
import type { ComponentChildren } from "preact";
import { cut } from "./cut";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { OpenFailed } from "./OpenFailed";
import { Banner, Button, CollabStatusPill, Empty, Field, frameHidden, Icon, IconButton, inProjectFirst, inProjectLabel, LinkButton, MenuItem, MenuSep, motionLevel, Popover, rovingNext, Spinner, useFieldId, useProjectHere, type CollabRoomState } from "@mini/kit";
import { shortLinks } from "./CardWords";
import { hopFrom } from "./hop";
import { mini, MiniApiError, type MiniCollab } from "@mini/sdk";
import { carryShape, takeCarry, TAKE_SHAPE, type Told } from "./carry";
import { useCarryLab } from "./CarrySheet";
import { copySettings, copyTitle, setupIn } from "./duplicate";
import { dateText, defaultTitle, filterSessions, isKind, KIND_HINT, KIND_ICON, KIND_LABEL, KINDS, LIMITS, listSessions, newSessionId, SEARCH_FROM, sessionCount, timeLeft, type Kind, type Listed, type Person, type SessionList, type Opening, type SessionInfo } from "./model";
import { kindFromWords } from "./kindFromWords";
import type { Begin } from "./handoff";
import { useFlipSettled } from "./flipSettled";
import { onDevice } from "./kept";
import { liveRooms } from "./liveNow";
import { LiveNow } from "./LiveRooms";
import { KeyboardSheet, SHORTCUTS_TITLE, useHelpKey } from "./KeyboardSheet";
import { HOME_SHORTCUTS, KEYS } from "./shortcuts";
import { explain, ME, type Room } from "./rooms";
import { fadeOutRow } from "./slide";
import { RENAMED, RENAME_PASSED, RENAME_UNDO_FAILED, UndoNotice, useUndo } from "./undo";
import { useKeepFocus } from "./keepFocus";
import { useTouchOnly } from "./LaneSwitch";
import { markWhen, rememberedCards } from "./marks";
import { SessionMark, useMarksLab } from "./SessionMark";
import { landOn } from "./landing";
import { useWaitingFor } from "./WaitingLine";
import type { Waiting } from "./waitingFor";
import { TitleForm, type TitleDraft } from "./SessionTitle";
import { Elsewhere, LookElsewhere, useElsewhere, type WhenWords } from "./ElsewhereList";
import { LiveTiles, SoonTiles, TemplateDeck, useWelcomeLab, WelcomeHero } from "./WelcomeHome";
import { useEndedRooms } from "./endedRooms";
import { freshRows, insideRows, placedCards, soonRows, templateTitle, type Template, type TemplateSeed } from "./welcome";
import { KudosWallButton } from "./KudosWall";
import { useKudosSwitch } from "./KudosLayer";
import { ProfileButton, ProfileSheet, useProfileLab } from "./ProfileSheet";
import { useRemixLab } from "./RemixLine";
import { Asks, useAsksLab } from "./OpenAsks";
import { FollowBell } from "./LiveNotify";
import { hasTeam, TeamButton, TeamSpace, useTeamSpaceLab } from "./TeamSpace";
import { LaunchShelf } from "./LaunchShelf";
import { useLaunchCardLab } from "./LaunchSheet";
import { useTemplatesLab } from "./TemplateGallery";
import { MadeGallery } from "./MadeGallery";
import { NOT_PLANTED, startTemplate, TEMPLATES, type TemplateChoice } from "./templates";
import { SessionDaysLine } from "./OverDaysStrip";
import { ArchiveFold, GroupDot, GroupHead, GroupRows, GroupSheet, ListTools } from "./ShelfParts";
import { SessionPicture } from "./SessionPicture";
import { archivedText, archiveSub, backText, heldAt, NO_SHELF, OLD_FROM, oldOnes, organise, PINNED_NOTE, PIN_SUB, searchSessions, wasArchived, withoutArchived, type Group } from "./shelf";
import type { ShelfHere, TakeBack } from "./useShelf";
import { Library, LibraryDoor, useLibraryDoor } from "./LibraryDoor";

/** A second plain sentence under "Could not start. Try again." for the causes a person can do something about; null
 *  for anything else, so an unknown cause shows only the first sentence. Never a code or the technical message. */
export function startFailedWhy(e: unknown): string | null {
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  if (!(e instanceof MiniApiError)) return offline ? "You seem to be offline." : null;
  if (e.code === "network_error" || offline) return "You seem to be offline.";
  if (e.code === "forbidden" || e.code === "unauthenticated" || e.status === 401 || e.status === 403) return "You do not have access to start a session here.";
  if ((e.detail as { lock?: unknown } | undefined)?.lock !== undefined) return "Mini is locked. Unlock it first.";
  if (e.status === 410 || e.status === 413) return "This list cannot take new sessions any more.";
  return null;
}

const KIND_ITEMS = KINDS.map((k) => ({ value: k }));
/** Where this device remembers the kind the person last chose for a new session. */
export const KIND_KEY = "mini.creative.newKind";

function rememberedKind(): Kind {
  const saved = onDevice.getItem(KIND_KEY);
  return isKind(saved) ? saved : "brainstorm";
}

/** The four kinds as one row of choices, each with its icon and word; arrow keys move the choice (one Tab stop), and the
 *  chosen kind says what it is for underneath. A pointer choice hands the keyboard back to the title. */
function KindChoice({ value, onChange, back }: { value: Kind; onChange: (k: Kind) => void; back: () => void }) {
  const group = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ x: number; y: number; w: number; h: number }>();
  const [ready, setReady] = useState(false);
  const hintId = useFieldId("kind-hint");
  useLayoutEffect(() => {
    const node = group.current;
    if (!node) return;
    const measure = () => {
      const on = node.querySelector<HTMLElement>('[aria-checked="true"]');
      if (!on || on.offsetWidth === 0) { setBox(undefined); return; }
      const next = { x: on.offsetLeft, y: on.offsetTop, w: on.offsetWidth, h: on.offsetHeight };
      setBox((b) => (b && b.x === next.x && b.y === next.y && b.w === next.w && b.h === next.h ? b : next));
    };
    measure();
    // The row folds into two by two on a phone: the indicator follows its kind there.
    if (typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    return () => ro.disconnect();
  }, [value]);
  // The indicator takes its first place without moving; only later choices slide it.
  useEffect(() => { if (box && !ready) { const r = requestAnimationFrame(() => setReady(true)); return () => cancelAnimationFrame(r); } }, [box, ready]);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const key = e.key === "ArrowDown" ? "ArrowRight" : e.key === "ArrowUp" ? "ArrowLeft" : e.key;
    const next = rovingNext(KIND_ITEMS, value, key);
    if (!next) return;
    e.preventDefault();
    onChange(next.value);
    group.current?.querySelector<HTMLElement>(`[data-kind="${next.value}"]`)?.focus();
  };
  return (
    <div class="kind-pick">
      <div ref={group} role="radiogroup" aria-label="Kind of session" aria-describedby={`${hintId}-${value}`}
        class={`kind-seg ${value}${box ? " measured" : ""}${ready ? " ready" : ""}`} onKeyDown={onKeyDown}>
        {box && <span class="kind-thumb" aria-hidden="true" style={{ width: box.w, height: box.h, transform: `translate(${box.x}px, ${box.y}px)` }} />}
        {KINDS.map((k) => (
          <button key={k} type="button" role="radio" data-kind={k} aria-checked={k === value} tabIndex={k === value ? 0 : -1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => { onChange(k); if (e.detail > 0) back(); }}>
            <Icon name={KIND_ICON[k]} size={14} />{KIND_LABEL[k]}
          </button>
        ))}
      </div>
      {/* Every hint sits in the one line, so the line keeps its height and a new choice fades its words in over the old. */}
      <p class="kind-pick-hint">
        {KINDS.map((k) => <span key={k} id={`${hintId}-${k}`} class={k === value ? "on" : undefined} aria-hidden={k === value ? undefined : "true"}>{KIND_HINT[k]}</span>)}
      </p>
    </div>
  );
}
/** Names a person might give a session of each kind, on its start card. Typed as a title, each picks that kind (kindFromWords.ts). */
export const KIND_EXAMPLES: Record<Kind, string> = {
  meeting: "Weekly sync, a 1:1, planning",
  brainstorm: "Offsite ideas, choose a name",
  build: "Hack day, ship the release",
  review: "Retro, design review, demo",
};
const RENAME_FAILED = "The title was not changed";
const NONE: ReadonlySet<string> = new Set(), NO_PINS: ReadonlyMap<string, number> = new Map();
const NO_SESSIONS: SessionList = { now: [], next: [], earlier: [] };
const ROW_MENU_WIDTH = 220, SHELF_MENU_WIDTH = 256, TAKE_MENU_WIDTH = 288;
/** Welcome home (Labs): at most this many sessions on now show as tiles; more stay a list. */
const TILE_CAP = 6;
/** A template's name and the cards it places once its session opens. */
const seedOf = (t: Template): TemplateSeed => ({ name: t.name, cards: placedCards(t) });
/** A long list shows this many rows a section until the person asks for the rest. */
const ROW_CAP = 8, TILE_ROWS = 12;
/** A search that leaves at most this many rows shows them all, whatever the cap. */
const SEARCH_ALL = 2 * ROW_CAP;
/** A row plays its arrival only within this long of first being in the list, so a row a search hid comes back still. */
const ARRIVAL_MS = 400;

/** Whether a key press lands in something the person types into. */
function typingIn(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

const SHORT: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" };
const DAY: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" };
const TIME: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };

/** How many calendar days from `now` to `at`: 0 today, 1 tomorrow, -1 yesterday. */
function daysAway(at: number, now: number): number {
  return Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);
}

/** A planned session this close to its start says how long that is. */
export const SOON_MS = 60 * 60_000;
/** Whether a planned session starts within the hour. */
export const startsSoon = (starts: number, now: number): boolean => starts > now && starts - now <= SOON_MS;

/** When a planned session is, said from now: "In 12 min · 3:00 PM – 4:00 PM" within the hour, then "Today, …", "Tomorrow, …" or
 *  "Yesterday, …", else its date. */
export function plannedText(starts: number, ends: number, now: number): string {
  const hours = `${dateText(starts, TIME)} – ${dateText(ends, TIME)}`;
  if (startsSoon(starts, now)) return `In ${Math.ceil((starts - now) / 60_000)} min · ${hours}`;
  const day = ({ "-1": "Yesterday", "0": "Today", "1": "Tomorrow" } as Record<string, string>)[String(daysAway(starts, now))];
  return day ? `${day}, ${hours}` : `${dateText(starts, SHORT)} – ${dateText(ends, TIME)}`;
}

/** When a session without set times was started, in the plainest words that fit: a few minutes ago, today, yesterday,
 *  else the date. `said` is what it opens with: a session of another project was not started here. */
export function startedText(at: number, now: number, said = "Started here"): string {
  const ago = now - at;
  if (ago >= 0 && ago < 60_000) return `${said} just now`;
  if (ago >= 0 && ago < 60 * 60_000) return `${said} ${Math.floor(ago / 60_000)} min ago`;
  const days = daysAway(at, now);
  if (days === 0) return `${said} today at ${dateText(at, TIME)}`;
  if (days === -1) return `${said} yesterday`;
  return `${said} ${dateText(at, DAY)}`;
}

export function whenText(row: Listed, now: number): string {
  return row.starts === undefined || row.ends === undefined ? startedText(row.at, now) : plannedText(row.starts, row.ends, now);
}

/** A planned session's exact date and times, for the tooltip of its plainer words. */
const exactText = (row: Listed): string | undefined =>
  row.starts === undefined || row.ends === undefined ? undefined : `${dateText(row.starts, SHORT)} – ${dateText(row.ends, TIME)}`;

/** When a session was put away: "today", "yesterday", else the date. */
export function archivedWhen(at: number, now: number): string {
  const days = daysAway(at, now);
  return days === 0 ? "today" : days === -1 ? "yesterday" : dateText(at, DAY);
}

/** When a session of another project is, and its exact time. */
export const whenThere = (row: Listed, live: boolean, now: number): { text: string; title?: string } => ({
  text: (live && row.ends !== undefined && timeLeft(row.ends, now)) || (row.starts === undefined ? startedText(row.at, now, "Started") : whenText(row, now)),
  title: exactText(row),
});

/** How many sessions of each kind the list holds. */
export function countKinds(list: SessionList): Record<Kind, number> {
  const out = Object.fromEntries(KINDS.map((k) => [k, 0])) as Record<Kind, number>;
  for (const r of [...list.now, ...list.next, ...list.earlier]) out[r.kind]++;
  return out;
}

/** The list narrowed to one kind of session, or as it is for null. */
export function onlyKind(list: SessionList, kind: Kind | null): SessionList {
  if (kind === null) return list;
  const keep = (r: Listed) => r.kind === kind;
  return { now: list.now.filter(keep), next: list.next.filter(keep), earlier: list.earlier.filter(keep) };
}

/** The list narrowed to the sessions where this person left a card unfinished. */
export function onlyUnfinished(list: SessionList, unfinished: ReadonlySet<string>): SessionList {
  const keep = (r: Listed) => unfinished.has(r.session);
  return { now: list.now.filter(keep), next: list.next.filter(keep), earlier: list.earlier.filter(keep) };
}

/** A session counts as new on the list for this long after it was started. */
export const FRESH_MS = 15 * 60_000;
/** Whether a session was started recently enough to wear a "New" badge on the list. */
export function isFresh(row: Pick<Listed, "at">, now: number): boolean {
  return now >= row.at && now - row.at < FRESH_MS;
}

/** Brings a session's row into view when it is off screen: smoothly, or at once under reduced motion. */
function revealRow(el: HTMLElement) {
  el.scrollIntoView?.({ block: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
}

/** One session in the list. When the session leaves the list (it was removed, here or by someone else), a still
 *  picture of the row fades where it was; the rows below move up into its place (useFlip in Home). */
/** Where a session stands in the list (shelf.ts), and what this person may do about it. */
interface RowShelf {
  pinned: boolean;
  /** Who put it away and when; absent while it is on the list. */
  archived?: { by: Person; at: number };
  /** It is over, so it can be put away. */
  over: boolean;
  group: Group | undefined; groups: readonly Group[];
  /** The row says its group: it does not stand under it. */
  sayGroup: boolean;
  canShare: boolean; place: string | null; me: string;
  onPin: (row: Listed) => void; onArchive: (row: Listed) => void; onBack: (row: Listed) => void;
  onMove: (row: Listed, group: string | null) => void; onNewGroup: (row: Listed) => void;
  onDrag: (session: string | null) => void;
}
/** What a row that is being dragged is, for the places it can be dropped on. */
const DRAG_TYPE = "application/x-mini-creative-session";

function SessionRow({ row, flip, shelf, picture, scope, own, on, now, arrive, readOnly, marks, remembered, unfinished, waiting, remix, gone, onOpen, onForget, onRename, onDuplicate, onTakeShape }: {
  row: Listed; flip: string; on: boolean;
  shelf?: RowShelf;
  /** The gallery: the row is a tile with a picture of the session's board. */
  picture: boolean; scope: string | undefined;
  /** This person started it, on this device or another. */
  own: boolean; now: number; arrive: boolean; readOnly: boolean;
  /** Session marks (Labs): the row leads with the session's mark, as full as it was when this person last looked. */
  marks: boolean;
  /** Changes when that has been read again. */
  remembered: number;
  /** A card this person was writing in the session is not finished: new words, or an edit. */
  unfinished: boolean;
  /** Waiting for you (waitingFor.ts): what is new or waits in the session, when something does. */
  waiting?: Waiting | null;
  /** Remix (Labs): a remix says which session it came from. */
  remix: boolean;
  /** The sessions that have just left the list, as Home last rendered it. */
  gone: { current: ReadonlySet<string> };
  onOpen: (row: Listed) => void; onForget: (row: Listed) => void;
  /** Gives the session a new title, against the one the edit started from. Settles false when it was not changed (Home says why). */
  onRename: (row: Listed, title: string, base: string) => Promise<boolean>;
  /** Starts a new session like this one, without its cards. */
  onDuplicate: (row: Listed) => void;
  /** Use this shape in another project (Labs, carry.ts); absent while the lab is off. */
  onTakeShape?: (row: Listed) => void;
}) {
  const el = useRef<HTMLLIElement>(null);
  const session = row.session;
  useLayoutEffect(() => () => { if (gone.current.has(session)) fadeOutRow(el.current); }, [session, gone]);
  // Renaming happens in the row itself. The keyboard goes into the field, and back to the row once it closes.
  const [draft, setDraft] = useState<TitleDraft | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const renaming = draft !== null && !readOnly;
  const moves = useRef(false);
  useLayoutEffect(() => {
    if (!moves.current) return;
    moves.current = false;
    if (renaming) { field.current?.focus(); if (draft?.text === draft?.base) field.current?.select(); }
    else el.current?.querySelector<HTMLElement>(".session-open")?.focus();
  }, [renaming]);
  const touch = useTouchOnly();
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const begin = () => { if (readOnly) return; moves.current = true; setDraft({ base: row.title, text: row.title }); };
  const close = () => { moves.current = true; setDraft(null); };
  const save = () => {
    if (!draft || draft.base !== row.title) return;
    const text = draft.text.trim(), base = draft.base;
    close();
    if (text === "" || text === base) return;
    // Not changed: the words come back in the field, unless another rename has begun.
    void onRename(row, text, base).then((ok) => {
      if (ok || !alive.current) return;
      const opener = el.current?.querySelector(".session-open");
      moves.current = !!opener && document.activeElement === opener;
      setDraft((d) => d ?? { base, text });
    });
  };
  // What else can be done with the session waits behind one button, so a row shows its title and little more.
  const [menu, setMenu] = useState<{ x: number; y: number; groups?: true } | null>(null);
  const pick = (run: () => void) => () => { setMenu(null); run(); };
  const menuWidth = onTakeShape ? TAKE_MENU_WIDTH : shelf ? SHELF_MENU_WIDTH : ROW_MENU_WIDTH;
  const hasMenu = !readOnly || !!shelf;
  const canArchive = !!shelf?.canShare && shelf.over && !shelf.archived, away = shelf?.archived;
  const openMenu = (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu(menu ? null : { x: r.right - menuWidth, y: r.bottom + 4 });
  };
  const seen = useMemo(() => (marks ? rememberedCards(session) : undefined), [marks, session, remembered]);
  const mark = marks && <SessionMark session={session} kind={row.kind} cards={seen} when={markWhen(row, now, on)} />;
  const meta = (
    <span class="session-meta">
      {/* A session on now says so in a word beside its dot, and how long it has left; its times stay in the tooltip. */}
      {on && <span class="live-mark"><span class="live-dot" aria-hidden="true" />Live</span>}
      <span class="kind-chip"><Icon name={KIND_ICON[row.kind]} size={12} />{KIND_LABEL[row.kind]}</span>
      {remix && row.from && <span class="remix-chip" title={`Remix of ${row.from.title}`}><Icon name="branch" size={12} /><span class="remix-chip-t">{`Remix of ${row.from.title}`}</span></span>}
      {on && row.ends !== undefined && timeLeft(row.ends, now)
        ? <span class="when" title={exactText(row)}>{timeLeft(row.ends, now)}</span>
        : <span class={`when${row.starts !== undefined && startsSoon(row.starts, now) ? " soon" : ""}`} title={exactText(row)}>{whenText(row, now)}</span>}
      {shelf?.sayGroup && shelf.group && <span class="group-chip" title={`In the group ${shelf.group.name}`}><GroupDot color={shelf.group.color} /><span class="ell">{shelf.group.name}</span></span>}
      {away && <span class="when">{wasArchived(away, shelf?.me ?? "", archivedWhen(away.at, now))}</span>}
      {unfinished && <span class="unfinished" title="What you were writing here is kept on this device"><Icon name="edit" size={12} /><span class="ell">Unfinished card</span></span>}
      {/* Sessions over days (Labs): the part that is on and what comes next, as this device last saw it. */}
      <SessionDaysLine session={session} now={now} />
    </span>
  );
  return (
    <li ref={el} data-session={session} data-flip-key={flip} class={`session-row ${row.kind}${arrive ? " arrive" : ""}${marks ? " marked" : ""}${menu ? " menu-open" : ""}${picture ? " tile" : ""}${on ? " is-live" : ""}`}
      draggable={!!shelf && !renaming && !touch} onDragStart={(e) => {
        if (!shelf || !e.dataTransfer) return;
        e.dataTransfer.setData(DRAG_TYPE, session); e.dataTransfer.effectAllowed = "move";
        shelf.onDrag(session);
      }} onDragEnd={() => shelf?.onDrag(null)}>
      {draft && renaming ? (
        <div class="session-editing">
          {picture && <SessionPicture scope={scope} session={session} kind={row.kind} live={on} />}
          {mark}
          <TitleForm draft={draft} title={row.title} input={field} onInput={(text) => setDraft({ ...draft, text })} onSave={save} onCancel={close} />
          {meta}
        </div>
      ) : <>
      <button type="button" class="session-open" title={`Started by ${row.by.name}`} aria-keyshortcuts={[...(readOnly ? [] : ["F2"]), ...(shelf ? ["P"] : []), ...(canArchive || (away && shelf?.canShare) ? ["A"] : [])].join(" ") || undefined} onClick={() => { hopFrom(el.current); landOn(session, waiting?.to); onOpen(row); }}
        onKeyDown={(e) => {
          if (e.key === "F2" && !readOnly) { e.preventDefault(); begin(); return; }
          if (!shelf || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.repeat || e.isComposing) return;
          const key = e.key.toLowerCase();
          if (key === KEYS.pinRow && !away) { e.preventDefault(); shelf.onPin(row); }
          else if (key === KEYS.archiveRow && (canArchive || (away && shelf.canShare))) { e.preventDefault(); if (away) shelf.onBack(row); else shelf.onArchive(row); }
        }}>
        {picture && <SessionPicture scope={scope} session={session} kind={row.kind} live={on} />}
        {mark}
        <span class="session-title">
          <span class="t">{shortLinks(row.title)}</span>
          {shelf?.pinned && !away && <span class="pin-mark" title={PIN_SUB}><Icon name="pin" size={12} /><span class="sr-only">Pinned</span></span>}
          {/* A session somebody started in the last few minutes says so, so a newcomer to the list stands out. One's own is no news. */}
          {isFresh(row, now) && !own && <span class="new-mark fresh-mark" title={`Started by ${row.by.name}`}><span class="new-dot" aria-hidden="true" />New</span>}
          {/* Only a session on now asks to be joined: the one clear next step on the list. */}
          {on && <span class="join">Join</span>}
        </span>
        {meta}
        {waiting && <span class={`session-waiting${waiting.quiet ? " quiet" : ""}`}>{waiting.text}</span>}
      </button>
      {/* Tell me when it's live (Labs): the session's bell; nothing while the lab is off. */}
      <FollowBell session={session} title={row.title} kind={row.kind} live={on} />
      {away && shelf?.canShare && <Button size="sm" class="row-back" label={`Bring back ${shortLinks(row.title)}`} onClick={() => shelf.onBack(row)}>Bring back</Button>}
      {hasMenu && <span class="row-tools">
        <IconButton icon="more" label={`More for ${shortLinks(row.title)}`} haspopup="menu" expanded={menu !== null} onClick={openMenu} />
      </span>}
      {menu?.groups && shelf?.canShare ? (
        <Popover key="groups" x={menu.x} y={menu.y} width={menuWidth} label={`Group for ${shortLinks(row.title)}`} onClose={() => setMenu(null)}>
          <GroupRows groups={shelf.groups} now={shelf.group} onPick={(g) => pick(() => shelf.onMove(row, g))()} onNew={pick(() => shelf.onNewGroup(row))} />
        </Popover>
      ) : menu && hasMenu && (
        <Popover key="row" x={menu.x} y={menu.y} width={menuWidth} label="Session options" onClose={() => setMenu(null)}>
          {shelf && !away && <MenuItem icon="pin" shortcut="P" sub={shelf.pinned ? undefined : PIN_SUB} onClick={pick(() => shelf.onPin(row))}>{shelf.pinned ? "Unpin" : "Pin"}</MenuItem>}
          {shelf?.canShare && <MenuItem icon="folder" sub={shelf.group?.name} onClick={() => setMenu({ x: menu.x, y: menu.y, groups: true })}>{shelf.group ? "Change group…" : "Add to a group…"}</MenuItem>}
          {canArchive && <MenuItem icon="box" shortcut="A" sub={archiveSub(shelf.place)} onClick={pick(() => shelf.onArchive(row))}>Archive</MenuItem>}
          {away && shelf?.canShare && <MenuItem icon="undo" shortcut="A" onClick={pick(() => shelf.onBack(row))}>Bring back</MenuItem>}
          {!readOnly && <>
            {shelf && (shelf.canShare || !away) && <MenuSep />}
            <MenuItem icon="edit" shortcut="F2" onClick={pick(begin)}>Rename</MenuItem>
            <MenuItem icon="copy" onClick={pick(() => onDuplicate(row))}>Duplicate without cards</MenuItem>
            {onTakeShape && <MenuItem icon="popout" onClick={pick(() => onTakeShape(row))}>{TAKE_SHAPE}</MenuItem>}
            <MenuSep />
            <MenuItem icon="trash" onClick={pick(() => onForget(row))}>Remove from this list</MenuItem>
          </>}
        </Popover>
      )}
      </>}
    </li>
  );
}

export interface HomeProps {
  room: Room<SessionInfo> | null;
  state: CollabRoomState<SessionInfo, unknown>;
  error: string | null;
  /** Opens the list again after it could not be opened. */
  onRetry?: () => void;
  now: number;
  /** `via` "form": started from the form's title field. `seed`: a template's cards to place once the session opens. `note`: said once in the session. */
  onOpen: (o: Opening, via?: "form", seed?: TemplateSeed, note?: string) => void;
  /**
   * Welcome home: how many people are inside each session right now (from presence on the sessions list), so a session
   * people are in joins the live tiles even when its time is not now. Left out, only times and fresh starts count.
   */
  inside?: ReadonlyMap<string, number>;
  /** Welcome home: what each live tile shows of who is inside it (faces, who is writing); nothing by default. */
  tileHere?: (row: Listed) => ComponentChildren;
  /** Another app sent the person to a session whose link Creative does not understand. */
  refused?: boolean;
  /** A hand-off from another app that could not be used (handoff.ts), in plain words. */
  problem?: string;
  onDismissProblem?: () => void;
  /** The session the person has just come back from: its row is brought into view. */
  back?: string;
  /** The session was started from the form, so coming back gives the keyboard to the title rather than its row. */
  backTo?: "title";
  /** A return from an exact row opened from this same list, not an offer from another app. */
  revealCappedReturn?: boolean;
  /** Live sessions from the Schedule (Labs, LiveTickets.tsx): the tickets shown above the list. */
  ahead?: ComponentChildren;
  /** Sessions a ticket already shows, left out of "Coming up" so one session is not shown twice. */
  aheadSessions?: ReadonlySet<string>;
  /** The sessions where this person left a card unfinished. */
  unfinished?: ReadonlySet<string>;
  /** A session to begin (handoff.ts): the form is filled with it once it is there, and `onBegun` says it was taken. */
  begin?: Begin;
  onBegun?: () => void;
  /** What's happening (Labs): show Live now, the sessions others are in right now. */
  live?: boolean;
  /** Pins, groups, the archive and the gallery (shelf.ts). Left out, the list has none of them. */
  shelf?: ShelfHere;
}

export function Home({ room, state: rs, error, onRetry, now, onOpen, inside, tileHere, refused, problem, onDismissProblem, back, backTo, revealCappedReturn, ahead, aheadSessions, unfinished, begin, onBegun, live = false, shelf }: HomeProps) {
  const [title, setTitle] = useState("");
  const marks = useMarksLab();
  const welcome = useWelcomeLab();
  // Your Creative profile (Labs; ProfileSheet.tsx): the avatar on the bar opens it.
  const profileOn = useProfileLab();
  const [profileOpen, setProfileOpen] = useState(false);
  const remix = useRemixLab();
  // Open asks (Labs, asks.ts): people post what they need help with; others hop in, and the asker starts a session with them.
  const asks = useAsksLab();
  // Team space (Labs): the team's own page, opened from the header in a workspace shared with others.
  const teamLab = useTeamSpaceLab();
  const teamable = teamLab && !!room && hasTeam(room.scope);
  const [teamOpen, setTeamOpen] = useState(false);
  const teamButton = useRef<HTMLElement | null>(null);
  useEffect(() => { if (!teamable) setTeamOpen(false); }, [teamable, room]);
  const closeTeam = () => { setTeamOpen(false); requestAnimationFrame(() => teamButton.current?.focus()); };
  // Launch cards (Labs): the workspace's Launches shelf, under the sessions.
  const launchOn = useLaunchCardLab();
  const [kind, setKind] = useState<Kind>(rememberedKind);
  /** The person chose the kind themselves: the words of the title no longer move it, until the title is empty again. */
  const [kindChosen, setKindChosen] = useState(false);
  /** What the kind goes by when what this device remembers comes in late: the title's words (none once the person chose a kind,
   *  which is remembered), or a kind that came with the title, which stays. */
  const said = useRef<{ words: string; given?: boolean }>({ words: "" });
  const chooseKind = (k: Kind) => { said.current = { words: "" }; setKind(k); setKindChosen(true); onDevice.setItem(KIND_KEY, k); };
  // The kind follows the title as it is typed ("Retro" is a review), and goes back to the person's usual one when the words
  // no longer name a kind (kindFromWords.ts). What the words picked is not remembered: only a choice is.
  const nameSession = (v: string) => {
    const words = cut(v, LIMITS.title);
    setTitle(words); setFailed(false);
    const chosen = kindChosen && words.trim() !== "";
    setKindChosen(chosen);
    said.current = { words: chosen ? "" : words, given: chosen && !!said.current.given };
    if (!chosen) setKind(kindFromWords(words) ?? rememberedKind());
  };
  /** Goes up when what this device remembers has come in after the list was drawn. */
  const [remembered, setRemembered] = useState(0);
  useEffect(() => onDevice.onArrive(() => { if (!said.current.given) setKind(kindFromWords(said.current.words) ?? rememberedKind()); setRemembered((n) => n + 1); }), []);
  const pending = useRef<{ room: Room<SessionInfo>; releaseFocus(): void }>();
  const [startingRoom, setStartingRoom] = useState<Room<SessionInfo>>();
  const busy = !!room && room === startingRoom;
  /** The last start from this screen failed: said beside the form until the person tries again or edits the title. */
  const [failed, setFailed] = useState(false);
  const [failedWhy, setFailedWhy] = useState<string | null>(null);
  const failedId = useFieldId("start-failed");
  useLayoutEffect(() => {
    setStartingRoom(undefined);
    setFailed(false);
    return () => { pending.current?.releaseFocus(); pending.current = undefined; };
  }, [room]);
  const [notice, setNotice] = useState<string | null>(null);
  /** Sections whose rows past the cap are shown. */
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());

  const all = useMemo(() => listSessions(rs.entries, now), [rs.entries, now]);
  const count = sessionCount(all);
  // Pins, groups and the archive (shelf.ts). `active`: what people work with, without what was put away.
  const order = shelf?.shelf ?? NO_SHELF, asTiles = shelf?.view === "gallery";
  const active = useMemo(() => withoutArchived(all, order), [all, order]);
  // Sessions in your other projects (Labs, ElsewhereList.tsx): once looked at, the search and the chips go over them too.
  const other = useElsewhere(room?.scope.key ?? null, now);
  const total = other.groups.reduce((n, g) => n + sessionCount(g.list), count);
  const waiting = useWaitingFor(room, active, now);
  // Decisions and actions (Library.tsx): what every session of this list came to, on a screen of its own over it.
  const library = useLibraryDoor(room, back, count > 0);
  // Live now (Labs, What's happening): the sessions others are in right now, from their presence on this list.
  const byId = useMemo(() => new Map([...all.now, ...all.next, ...all.earlier].map((r) => [r.session, r] as const)), [all]);
  const known = useMemo(() => new Set(byId.keys()), [byId]);
  const me = room?.scope.self?.id ?? "";
  // A session a Schedule ticket already shows is not shown again here.
  const rooms = useMemo(() => (live ? liveRooms(rs.peers, me, known, now).filter((r) => !aheadSessions?.has(r.session)) : []),
    [live, rs.peers, me, known, now, aheadSessions]);
  // Kudos (Labs, KudosWall.tsx): your kudos wall, from the header.
  const kudosOn = useKudosSwitch();
  const everySession = useMemo(() => [...all.now, ...all.next, ...all.earlier], [all]);
  const [query, setQuery] = useState("");
  /** The one kind the list is narrowed to by its chips, or null for every kind. */
  const [only, setOnly] = useState<Kind | null>(null);
  /** Only the sessions with a card this person had not finished, by the chip of that name. */
  const [left, setLeft] = useState(false);
  const mine = !rs.readOnly && unfinished ? unfinished : NONE;
  const unfinishedCount = useMemo(() => sessionCount(onlyUnfinished(all, mine)), [all, mine]);
  // Keep a way to clear either filter even when another person makes the list shorter.
  const searchable = total > SEARCH_FROM || query !== "" || only !== null || left;
  const kindCounts = useMemo(() => {
    const each = [all, ...other.groups.map((g) => g.list)].map(countKinds);
    return Object.fromEntries(KINDS.map((k) => [k, each.reduce((n, c) => n + c[k], 0)])) as Record<Kind, number>;
  }, [all, other.groups]);
  // The chips show beside the search when the list holds more than one kind or an unfinished card, and stay while one is chosen.
  const kinds = KINDS.filter((k) => kindCounts[k] > 0 || only === k);
  const chips = searchable && (kinds.length > 1 || only !== null || unfinishedCount > 0 || left);
  const list = useMemo(() => {
    const kept = onlyKind(searchSessions(all, query, order.groupOf), only);
    return left ? onlyUnfinished(kept, mine) : kept;
  }, [all, query, only, left, mine, order]);
  const shown = useMemo(() => organise(list, order, shelf?.pins ?? NO_PINS), [list, order, shelf?.pins]);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const found = sessionCount(list);
  // An unfinished card is known only for the sessions here, so that chip leaves the other projects' rows out.
  const narrowOther = useCallback((l: SessionList) => (left ? NO_SESSIONS : onlyKind(filterSessions(l, query), only)), [query, only, left]);
  const foundAll = useMemo(() => other.groups.reduce((n, g) => n + sessionCount(narrowOther(g.list)), found), [other.groups, narrowOther, found]);
  const searching = query.trim() !== "" || only !== null || left;
  /** Words find what is folded or put away too, so those places open; a chip alone leaves the archive closed. */
  const archiveShown = archiveOpen || ((query.trim() !== "" || left) && shown.archived.length > 0);
  const cap = asTiles ? TILE_ROWS : ROW_CAP;
  const searchBox = useRef<HTMLElement>(null);
  const searchInput = () => searchBox.current?.querySelector<HTMLInputElement>("input");
  const clearSearch = () => { setQuery(""); setOnly(null); setLeft(false); searchInput()?.focus(); };

  // The time each session was first in the list. Only a row new to the list plays its arrival; one that a search hid
  // and showed again, or that sat past the cap, comes back without moving.
  // A session that left the list is forgotten here, so when it comes back (Undo) it arrives the same way again.
  const firstSeen = useRef(new Map<string, number>());
  const seenAt = Date.now();
  const allRows = [...all.now, ...all.next, ...all.earlier];
  // What was just put away leaves the list as a removed one does, while the archive is closed.
  const ids = new Set((archiveShown ? allRows : [...active.now, ...active.next, ...active.earlier]).map((r) => r.session));
  for (const r of allRows) if (ids.has(r.session) && !firstSeen.current.has(r.session)) firstSeen.current.set(r.session, seenAt);
  const arriving = (session: string) => seenAt - (firstSeen.current.get(session) ?? seenAt) < ARRIVAL_MS;
  // The sessions that have just left the list of this same room: their rows fade out where they were. A row a search
  // hides, or a whole list going with its room, just goes.
  const was = useRef<{ room: Room<SessionInfo> | null; ids: ReadonlySet<string>; archiveShown: boolean }>({ room, ids, archiveShown });
  const gone = useRef<ReadonlySet<string>>(new Set());
  gone.current = was.current.room === room && was.current.archiveShown === archiveShown && rs.status !== "loading" ? new Set([...was.current.ids].filter((id) => !ids.has(id))) : new Set();
  for (const id of gone.current) firstSeen.current.delete(id);
  was.current = { room, ids, archiveShown };

  // The rows below a row that left (or above one that arrived) move to their new place rather than jump. A search
  // gives every row a fresh key (each row's data-flip-key), so typing in it just shows the rows that match, with
  // nothing moving.
  const lists = useRef<HTMLDivElement>(null);
  const screen = useRef<HTMLElement | null>(null);
  const shownBy = `${asTiles ? "g" : ""}${query}\u0002${only ?? ""}${left ? "\u0002" : ""}\u0001`;
  const flipFor = (session: string) => shownBy + session;
  const flipKeys = useMemo(() => [...opened, ...(shelf?.folded ?? []), String(archiveShown), ...[shown.now, shown.pinned, shown.next, ...shown.groups.map((g) => g.rows), shown.earlier, shown.archived].flatMap((rows) => ["", ...rows.map((r) => shownBy + r.session)])], [shown, shownBy, opened, shelf?.folded, archiveShown]);
  useFlipSettled(flipKeys, lists, { selector: ".session-row[data-flip-key]" });

  // A row the person put back, or came back from, is brought into view once it is in the list.
  const reveal = useRef<string | undefined>(back);
  useEffect(() => {
    const id = reveal.current;
    if (!id) return;
    const el = document.querySelector<HTMLElement>(`[data-session="${CSS.escape(id)}"]`);
    if (el) { reveal.current = undefined; revealRow(el); return; }
    // It is in the list but not shown (past the cap, or hidden by a search): nothing to bring into view.
    if (ids.has(id)) reveal.current = undefined;
  });

  // "/" on Home goes to the search, when there is one and nothing else has the keyboard.
  useEffect(() => {
    if (!searchable) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== KEYS.find || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || typingIn(e.target)) return;
      if (document.querySelector('[role="menu"], [role="dialog"]')) return;
      const input = searchInput();
      if (!input) return;
      e.preventDefault();
      input.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [searchable]);
  // `?` outside a field, or the keyboard button in the header, lists the keys of this screen.
  const [keysOpen, setKeysOpen] = useState(false);
  const openKeys = useCallback(() => setKeysOpen(true), []);
  useHelpKey(openKeys);
  // A personal workspace is named by its id, which says nothing to the person reading it.
  const place = !room ? "" : room.scope.kind === "personal" ? "on this device" : `in ${room.scope.label.project ?? room.scope.label.workspace}`;

  // "N" on Home goes to the title of a new session, for someone who can start one; its field says so with a small key hint.
  const canStart = !!room && !rs.readOnly;
  useEffect(() => {
    if (!canStart) return;
    titleInput()?.setAttribute("aria-keyshortcuts", KEYS.create.toUpperCase());
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== KEYS.create || e.defaultPrevented || e.isComposing || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || typingIn(e.target)) return;
      if (document.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"]')) return;
      const input = titleInput();
      if (!input) return;
      e.preventDefault();
      input.focus();
      input.scrollIntoView?.({ block: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [canStart]);

  // A session to begin: its words and kind go into the form, the cursor after them, and nothing starts before the person does. Words
  // typed here stay when none came. The kind counts as chosen for this title, and is not remembered as the person's usual one.
  const [begun, setBegun] = useState(0);
  useEffect(() => {
    if (!begin || !room || rs.status === "loading" || busy) return;
    onBegun?.();
    if (rs.readOnly) return;
    const words = begin.title || title;
    said.current = { words, given: !!begin.kind };
    setTitle(words); setFailed(false);
    setKindChosen(!!begin.kind);
    setKind(begin.kind ?? kindFromWords(words) ?? rememberedKind());
    setBegun((n) => n + 1);
  }, [begin, room, rs.status, rs.readOnly, busy]);
  useLayoutEffect(() => {
    const input = begun ? titleInput() : null;
    if (!input) return;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
    input.scrollIntoView?.({ block: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
  }, [begun]);

  // With no sessions yet, the only thing to do is name one: the pointer starts in that field, once per list, and only
  // when nothing else on the page has the keyboard.
  const form = useRef<HTMLFormElement>(null);
  const greeted = useRef<Room<SessionInfo> | null>(null);
  const titleInput = () => form.current?.querySelector<HTMLInputElement>("input") ?? null;
  const empty = !!room && !rs.readOnly && rs.status !== "loading" && count === 0;
  useEffect(() => {
    if (!empty || greeted.current === room) return;
    greeted.current = room;
    const active = document.activeElement;
    if (active && active !== document.body && active !== document.documentElement) return;
    titleInput()?.focus();
  }, [empty, room]);

  // Coming back from a session, the keyboard returns to what opened it: its row, or the title when it was started from
  // the form (or its row is no longer shown).
  const returning = useRef(back);
  useEffect(() => {
    const id = returning.current;
    if (!id || rs.status === "loading") return;
    const pane = lists.current, doc = pane?.ownerDocument;
    if (!pane || !doc) return;
    const active = doc.activeElement;
    const idle = !active || active === doc.body || active === doc.documentElement;
    const row = backTo === "title" ? null : pane.querySelector<HTMLElement>(`[data-session="${CSS.escape(id)}"] .session-open`)
      ?? screen.current?.querySelector<HTMLElement>(`:is(.live-tile, .soon-tile)[data-session="${CSS.escape(id)}"] .session-open`) ?? null;
    if (!row && idle && revealCappedReturn && backTo !== "title" && !searching &&
        room?.status === "live" && rs.status === "live" && doc.hasFocus() && !frameHidden(doc)) {
      const entry = room.get(id);
      if (entry && !entry.pending && Number.isSafeInteger(entry.seq) && entry.seq > 0) {
        const places: [string, readonly Listed[]][] = [["On now", shown.now], ["Pinned", shown.pinned], ["Coming up", shown.next], ...shown.groups.map((g): [string, readonly Listed[]] => [g.group.id, g.rows]), ["Earlier", shown.earlier], ["Archived", shown.archived]];
        const group = places.find(([label, rows]) => { const at = rows.findIndex((r) => r.session === id); return at >= 0 && ((!opened.has(label) && at >= cap) || (label === "Archived" && !archiveOpen)); });
        if (group) {
          // Restore only the section containing this exact still-listed session, then let the normal return focus it.
          reveal.current = id;
          setOpened((current) => new Set(current).add(group[0]));
          if (group[0] === "Archived") setArchiveOpen(true);
          return;
        }
      }
    }
    returning.current = undefined;
    if (!idle) return;
    if (row) row.focus({ preventScroll: true });
    else titleInput()?.focus();
  });

  // The form and the start cards share this one path: one start at a time, the same notice when it fails, the same open.
  const start = async (named: string, of: Kind, fromForm: boolean, trigger: HTMLButtonElement | null, seed?: TemplateSeed) => {
    if (!room || room.status === "closed" || rs.readOnly || pending.current || named === "") return;
    const field = titleInput();
    const doc = field?.ownerDocument;
    const before = doc?.activeElement;
    let ownsFocus = !!before && !!doc?.hasFocus() && !frameHidden(doc) && (before === field || before === trigger);
    // A disabled trigger can leave the keyboard on the document. Only recover it if no newer control took it.
    const moved = (e: FocusEvent) => { if (e.target !== before && e.target !== doc?.body) ownsFocus = false; };
    if (ownsFocus) doc?.addEventListener("focusin", moved, true);
    const request = { room, releaseFocus: () => doc?.removeEventListener("focusin", moved, true) };
    pending.current = request;
    setStartingRoom(room);
    setNotice(null);
    setFailed(false);
    try {
      const session = newSessionId(Date.now(), Math.random());
      await room.update(session, { title: named, kind: of, by: room.scope.self ?? ME, at: Date.now() });
      if (pending.current !== request) return;
      if (fromForm) {
        // The field is empty and keeps the keyboard, ready for the next one, should this screen stay.
        nameSession("");
        const input = form.current?.querySelector<HTMLInputElement>("input");
        if (input && form.current?.contains(document.activeElement)) input.focus();
      }
      reveal.current = session;
      const opening = { session, title: named, kind: of };
      if (fromForm && seed) onOpen(opening, "form", seed); else if (fromForm) onOpen(opening, "form"); else if (seed) onOpen(opening, undefined, seed); else onOpen(opening);
    } catch (e) {
      // Say it beside the form and keep the title. Only the same foreground start can return the keyboard there.
      if (pending.current === request) {
        setFailedWhy(startFailedWhy(e));
        setFailed(true);
        const at = doc?.activeElement;
        if (ownsFocus && doc?.hasFocus() && !frameHidden(doc) && field?.isConnected && field === titleInput() &&
          (at === before || (before === trigger && (at === doc.body || at === doc.documentElement)))) field.focus();
      }
    } finally {
      request.releaseFocus();
      if (pending.current === request) {
        pending.current = undefined;
        setStartingRoom(undefined);
      }
    }
  };

  // Session templates (Labs; templates.ts): a gallery of ready-made sessions, opened from the header.
  const templatesOn = useTemplatesLab();
  const [gallery, setGallery] = useState(false);
  const [tplBusy, setTplBusy] = useState(false);
  const [tplFailed, setTplFailed] = useState<string | null>(null);
  const tplBlocked = !room || rs.status === "loading" ? "Creative is still opening this workspace's sessions."
    : rs.readOnly ? "You can only view the sessions here, so a new one cannot be started." : null;
  const startFrom = async (c: TemplateChoice) => {
    if (!room || tplBlocked || tplBusy) return;
    setTplBusy(true); setTplFailed(null);
    try {
      const { opening, planted } = await startTemplate(room, mini.collab, c, room.scope.self ?? ME, Date.now(), Math.random(), () => crypto.randomUUID());
      reveal.current = opening.session;
      setGallery(false);
      if (planted) onOpen(opening); else onOpen(opening, undefined, undefined, NOT_PLANTED);
    } catch (e) {
      setTplFailed(`The session could not be started: ${explain(e)}`);
    } finally {
      setTplBusy(false);
    }
  };

  // A session taken off the list can be put back for a few seconds, with the same link and details.
  const { offer: undoOffer, offerUndo, undo, drop: dropUndo, hold: holdUndo } = useUndo<SessionInfo>(room);
  const forget = (row: Listed) => {
    if (!room || rs.readOnly) return;
    // The keyboard moves on to the row after it (or before it, at the end) once it has gone.
    const rows = [...(lists.current?.querySelectorAll<HTMLElement>(".session-row[data-session]") ?? [])];
    const i = rows.findIndex((r) => r.dataset.session === row.session);
    nextRow.current = i < 0 ? undefined : (rows[i + 1] ?? rows[i - 1])?.dataset.session;
    const entry = rs.entries.find((e) => e.id === row.session);
    const offered = entry ? offerUndo(room, { text: "Session removed from the list", items: [{ id: entry.id, value: entry.value }] }) : null;
    room.remove(row.session).catch((e: unknown) => {
      if (offered?.()) dropUndo();
      setNotice(`The session could not be removed from the list: ${explain(e)}`);
    });
  };
  const renameRow = async (row: Listed, title: string, base: string): Promise<boolean> => {
    const have = room?.get(row.session)?.value;
    if (!room || !have || rs.readOnly) return false;
    // Against the title the edit started from: a rename someone else made meanwhile is not overwritten.
    try { await room.patch(row.session, { title }, { ...have, title: base }); }
    catch (e) { setNotice(`${RENAME_FAILED}: ${explain(e)}`); return false; }
    setNotice((n) => (n?.startsWith(RENAME_FAILED) || n === RENAME_PASSED ? null : n));
    offerUndo(room, { text: RENAMED, items: [], of: row.session, failed: RENAME_UNDO_FAILED, restore: async () => {
      const now = room.get(row.session)?.value;
      if (now?.title !== title) { setNotice(RENAME_PASSED); return false; }
      await room.patch(row.session, { title: base }, now);
      return true;
    } });
    return true;
  };
  // A new session of the same kind, with the same voting rules and no cards; its times stay with the one it came from.
  const duplicating = useRef(false);
  const duplicate = (row: Listed) => {
    if (!room || rs.readOnly || duplicating.current) return;
    duplicating.current = true;
    setNotice(null);
    const session = newSessionId(Date.now(), Math.random()), by = room.scope.self ?? ME;
    const collab = (() => { try { return (mini as { collab?: MiniCollab }).collab; } catch { return undefined; } })();
    void copySettings(collab, row.session, session, by, row.kind).then(async (copied) => {
      await room.update(session, { title: copyTitle(row.title), kind: row.kind, by, at: Date.now() });
      reveal.current = session;
      offerUndo(room, { text: "Session duplicated, without its cards", items: [], failed: "The new session could not be removed from the list", restore: async () => {
        if (room.get(session) === undefined) return false;
        await room.remove(session);
        return true;
      } });
      if (!copied) setNotice("The session was duplicated, but its own lanes and voting rules could not be copied. Set them in the new session. Voting is under More.");
    }).catch((e: unknown) => setNotice(`The session could not be duplicated: ${explain(e)}`)).finally(() => { duplicating.current = false; });
  };
  // Pins, groups and the archive (shelf.ts). What is shared can be taken back for a few seconds, as a removal can.
  const [groupSheet, setGroupSheet] = useState<{ group: Group | null; first?: string } | null>(null);
  useLayoutEffect(() => { setGroupSheet(null); setArchiveOpen(false); }, [room]);
  const shelfNow = useRef(shelf);
  shelfNow.current = shelf;
  /** Waits for a shared change and offers it back; says so when it did not go through. Resolves with why, or null. */
  const share = async (change: Promise<TakeBack>, text: string, failed: string, of?: string): Promise<string | null> => {
    const at = room;
    try {
      const back = await change;
      if (at && roomNow.current === at) offerUndo(at, { text, items: [], of, failed: "That could not be taken back", restore: back });
      return null;
    } catch (e) {
      const why = `${failed}: ${explain(e)}`;
      if (roomNow.current === at) setNotice(why);
      return why;
    }
  };
  /** The keyboard goes on to the row after these ones, once they have gone. */
  const goOnFrom = (sessions: readonly string[]) => {
    const rows = [...(lists.current?.querySelectorAll<HTMLElement>(".session-row[data-session]") ?? [])], away = new Set(sessions);
    const i = rows.findIndex((r) => away.has(r.dataset.session ?? "")), stays = (r: HTMLElement) => !away.has(r.dataset.session ?? "");
    nextRow.current = i < 0 ? undefined : (rows.slice(i).find(stays) ?? rows.slice(0, i).reverse().find(stays))?.dataset.session;
  };
  const archiveThese = (rows: readonly Listed[]) => {
    if (!shelf || rows.length === 0) return;
    const them = rows.map((r) => r.session);
    if (!archiveShown) goOnFrom(them);
    void share(shelf.archive(them), archivedText(them.length, shelf.place), "The session could not be archived", them.length === 1 ? them[0] : undefined);
  };
  const bringBack = (row: Listed) => {
    if (!shelf) return;
    reveal.current = row.session;
    void share(shelf.unarchive([row.session]), backText(1), "The session could not be brought back", row.session);
  };
  const moveTo = (row: Pick<Listed, "session">, group: string | null) => {
    if (!shelf) return;
    const to = order.groups.find((g) => g.id === group), from = order.groupOf.get(row.session);
    if (to?.id === from?.id) return;
    void share(shelf.move([row.session], group), to ? `Session added to ${to.name}` : `Session taken out of ${from?.name ?? "its group"}`, "The session was not moved", row.session);
  };
  // The latest of these, in an object that stays, so a row is not told of a new one each time the list is drawn.
  const rowActs = useRef({ archiveThese, bringBack, moveTo });
  rowActs.current = { archiveThese, bringBack, moveTo };
  // A row dragged with a mouse or a pen onto a group, the pins or the archive. Everything it does is in the row's menu too.
  const [drag, setDrag] = useState<string | null>(null), [over, setOver] = useState<string | null>(null);
  const dropOn = (key: string, take: (row: Listed) => void, may: (row: Listed) => boolean) => {
    const row = drag === null ? undefined : byId.get(drag);
    if (!row || !may(row)) return {};
    return {
      "data-drop": over === key ? "over" : "may",
      onDragOver: (e: DragEvent) => { if (!e.dataTransfer?.types.includes(DRAG_TYPE)) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (over !== key) setOver(key); },
      onDragLeave: (e: DragEvent) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) setOver((o) => (o === key ? null : o)); },
      onDrop: (e: DragEvent) => { e.preventDefault(); setDrag(null); setOver(null); take(row); },
    };
  };
  const dragging = useCallback((session: string | null) => { setDrag(session); if (session === null) setOver(null); }, []);

  // Use this shape in another project (Labs, carry.ts): the kind, the voting rules and the lanes go, never a card. Nothing changes here.
  const carryOn = useCarryLab();
  const [told, setTold] = useState<Told | null>(null);
  useLayoutEffect(() => { setTold(null); }, [room]);
  const taking = useRef(false), roomNow = useRef(room);
  roomNow.current = room;
  const takeShape = (row: Listed) => {
    if (!room || taking.current) return;
    taking.current = true;
    setTold(null);
    const collab = (() => { try { return (mini as { collab?: MiniCollab }).collab; } catch { return undefined; } })();
    void setupIn(collab, row.session, row.kind).then((is) => (roomNow.current === room ? takeCarry(carryShape(row.kind, is?.rules ?? null, undefined, undefined, is?.lanes), row.title) : null))
      .then((said) => { if (roomNow.current === room) setTold(said); }).finally(() => { taking.current = false; });
  };
  type UndoFocus = { from: HTMLButtonElement; fallback: HTMLElement | null; release(): void };
  const undoFocus = useRef<UndoFocus>();
  useLayoutEffect(() => () => undoFocus.current?.release(), [room]);
  const watchUndoFocus = (from: HTMLButtonElement | null | undefined): UndoFocus | undefined => {
    undoFocus.current?.release();
    const doc = from?.ownerDocument;
    if (!from || !doc?.hasFocus() || frameHidden(doc) || (doc.activeElement !== from && doc.activeElement !== doc.body)) return;
    const attempt: UndoFocus = { from, fallback: null, release() {
      doc.removeEventListener("focusin", moved, true);
      if (undoFocus.current === attempt) undoFocus.current = undefined;
    } };
    const moved = (e: FocusEvent) => {
      if (e.target !== from && e.target !== attempt.fallback) attempt.release();
    };
    undoFocus.current = attempt;
    doc.addEventListener("focusin", moved, true);
    return attempt;
  };
  const undoForget = () => {
    const back = undoOffer?.of ?? undoOffer?.items[0]?.id, why = undoOffer?.failed ?? "The session could not be put back on the list", list = lists.current, scope = room?.scope;
    const focus = watchUndoFocus(screen.current?.querySelector<HTMLButtonElement>(".creative-undo .mini-banner-actions button"));
    undo().then((ok) => {
      if (!ok || !back || !focus || undoFocus.current !== focus) { focus?.release(); return; }
      // The restored row gets focus only while the same visible list still owns the Undo's keyboard.
      setTimeout(() => {
        const doc = focus.from.ownerDocument, at = doc.activeElement;
        const owns = undoFocus.current === focus && list?.isConnected && lists.current === list &&
          scope?.key === room?.scope.key && scope?.self?.id === room?.scope.self?.id &&
          doc.hasFocus() && !frameHidden(doc) && (at === focus.from || at === focus.fallback || at === doc.body);
        focus.release();
        if (!owns) return;
        const row = list?.querySelector<HTMLElement>(`[data-session="${CSS.escape(back)}"]`);
        if (!row) return;
        revealRow(row);
        row.querySelector<HTMLElement>(".session-open")?.focus({ preventScroll: true });
      }, 0);
    }, (e: unknown) => {
      focus?.release();
      setNotice(`${why}: ${explain(e)}`);
    });
  };

  // What had the keyboard went away (a row removed, the undo notice put away): it goes to the next row, else the first
  // row, else the first start card, else the title field. Focus that is somewhere is left alone.
  const nextRow = useRef<string | undefined>();
  useKeepFocus(screen, lost => {
    if (lost.matches(".more-rows") && !lost.ownerDocument.hasFocus()) return;
    const next = nextRow.current;
    nextRow.current = undefined;
    const to = (next ? lists.current?.querySelector<HTMLElement>(`[data-session="${CSS.escape(next)}"] .session-open`) : null)
      ?? lists.current?.querySelector<HTMLElement>(".session-open")
      ?? screen.current?.querySelector<HTMLElement>(".kind-start:not(:disabled), .tpl-open:not(:disabled)")
      ?? titleInput();
    const pending = undoFocus.current;
    if (pending?.from === lost) pending.fallback = to ?? null;
    to?.focus();
  });

  const revealFocus = useRef<{ from: HTMLElement; section: HTMLElement; session: string; room: typeof room }>();
  useLayoutEffect(() => {
    const target = revealFocus.current;
    revealFocus.current = undefined;
    if (!target || target.room !== room || !target.section.isConnected || target.from.isConnected) return;
    const doc = target.section.ownerDocument;
    const active = doc.activeElement;
    if (!doc.hasFocus() || (active !== target.from && active !== doc.body && active !== doc.documentElement)) return;
    target.section.querySelector<HTMLElement>(`[data-session="${CSS.escape(target.session)}"] .session-open`)?.focus();
  });
  const showAll = (label: string, from: HTMLElement, first: Listed | undefined) => {
    const section = from.closest<HTMLElement>("section");
    const doc = from.ownerDocument;
    // A focused button that disappears may pass its focus to the exact row it reveals, not a later search result.
    revealFocus.current = section && first && doc.hasFocus() && doc.activeElement === from
      ? { from, section, session: first.session, room } : undefined;
    setOpened((prev) => new Set(prev).add(label));
  };

  // In a project (labs): its sessions come right after what is on now, and not again below. A search looks through all of them.
  const project = useProjectHere();
  const next = inProjectFirst(aheadSessions ? shown.next.filter((r) => !aheadSessions.has(r.session)) : shown.next, searching ? null : project, (r) => r.session);
  const earlier = inProjectFirst(shown.earlier, searching ? null : project, (r) => r.session);

  const rowShelf = (row: Listed, under: string): RowShelf | undefined => {
    if (!shelf) return undefined;
    const group = order.groupOf.get(row.session);
    return {
      pinned: shelf.pins.has(row.session), archived: under === "Archived" ? order.archived.get(row.session) : undefined, over: all.earlier.includes(row),
      group, groups: order.groups, sayGroup: under !== group?.id, canShare: shelf.canShare, place: shelf.place, me: shelf.me,
      onPin: (r) => shelfNow.current?.pin(r.session, !shelfNow.current.pins.has(r.session)),
      onArchive: (r) => rowActs.current.archiveThese([r]), onBack: (r) => rowActs.current.bringBack(r), onMove: (r, g) => rowActs.current.moveTo(r, g),
      onNewGroup: (r) => setGroupSheet({ group: null, first: r.session }), onDrag: dragging,
    };
  };
  /** The rows of a section, or its tiles, up to the cap; `key` says which section it is. */
  const rowsOf = (key: string, rows: readonly Listed[], on = false) => {
    const some = opened.has(key) || (searching && found <= SEARCH_ALL) ? rows : rows.slice(0, cap), hidden = rows.length - some.length;
    return (
      <>
        <ul class={asTiles ? "tiles" : undefined}>
          {some.map((row) => (
            <SessionRow key={row.session} row={row} flip={flipFor(row.session)} shelf={rowShelf(row, key)} picture={asTiles} scope={room?.scope.key} own={row.by.id === (room?.scope.self ?? ME).id} on={on} now={now} arrive={arriving(row.session)} readOnly={rs.readOnly}
              marks={marks} remembered={remembered} unfinished={mine.has(row.session)} waiting={waiting.get(row.session)} remix={remix} gone={gone} onOpen={onOpen} onForget={forget} onRename={renameRow} onDuplicate={duplicate} onTakeShape={carryOn ? takeShape : undefined} />
          ))}
        </ul>
        {hidden > 0 && <Button kind="ghost" size="sm" class="more-rows" onClick={(e) => showAll(key, e.currentTarget as HTMLElement, rows[some.length])}>Show {hidden} more</Button>}
      </>
    );
  };
  const section = (label: string, rows: readonly Listed[], o: { on?: boolean; color?: string; note?: string; end?: ComponentChildren; drop?: object } = {}) => rows.length === 0 ? null : (
    <section class="sessions" aria-label={label} {...o.drop}>
      <h2>{o.color && <i class="mini-project-dot" style={{ background: o.color }} aria-hidden="true" />}{label}<span class="section-count" aria-hidden="true">{rows.length}</span>
        {o.note && <span class="section-note">{o.note}</span>}{o.end}</h2>
      {rowsOf(label, rows, o.on)}
    </section>
  );
  const groupSection = ({ group, rows, away }: (typeof shown.groups)[number]) => {
    if (!shelf || (searching && rows.length === 0)) return null;
    const folded = shelf.folded.has(group.id);
    return (
      <section key={group.id} class="sessions group" aria-label={group.name} {...dropOn(group.id, (r) => moveTo(r, group.id), (r) => shelf.canShare && order.groupOf.get(r.session)?.id !== group.id)}>
        <GroupHead group={group} count={rows.length} away={searching ? 0 : away} folded={folded} place={shelf.place} locked={searching} canShare={shelf.canShare} archivable={rows.length}
          onFold={(v) => shelf.fold(group.id, v)} onEdit={() => setGroupSheet({ group })} onArchive={() => archiveThese(rows)}
          onRemove={() => { void share(shelf.removeGroup(group.id), `The group ${group.name} was removed`, "The group was not removed"); }} />
        {(searching || !folded) && (rows.length > 0 ? rowsOf(group.id, rows)
          : away === 0 && <p class="group-empty">No sessions in this group yet.{shelf.canShare && <> <LinkButton size="inline" onClick={() => setGroupSheet({ group })}>Add some…</LinkButton></>}</p>)}
      </section>
    );
  };
  // One press for a long tail: what ended over a month ago, is not pinned and is in no group.
  const old = useMemo(() => (shelf?.canShare && !searching ? oldOnes(shown.earlier, now) : []), [shelf?.canShare, searching, shown.earlier, now]);
  const tidyOld = old.length >= OLD_FROM && shown.earlier.length > ROW_CAP
    ? <LinkButton size="inline" tone="muted" class="tidy-old" title={`The ones that ended before ${dateText(Math.max(...old.map(heldAt)) + 86_400_000, DAY)}`} onClick={() => archiveThese(old)}>{`Archive ${old.length} older than a month`}</LinkButton> : undefined;
  // Until the groups and the archive are read, the sections they change wait a moment, so nothing shows only to leave again.
  const settled = !shelf || shelf.ready;

  const noMatch = count > 0 && searching && foundAll === 0;
  const lookInEmpty = noMatch && !left && other.offer && other.look === null;
  const whenOther: WhenWords = (row, live) => whenThere(row, live, now);

  // Welcome home (Labs): the sessions on now leave the list for tiles, unless a search is narrowing the list or there are
  // more than a screenful of them; who else has Creative open shows in the greeting.
  // Sessions someone made a few minutes ago join them as "Just started", and the ones starting within 12 hours show as
  // tiles of their own; each leaves its place in the list while it is a tile.
  const tiles = welcome && !searching && all.now.length <= TILE_CAP;
  const ended = useEndedRooms(room && welcome ? freshRows(active, now).slice(0, 2 * TILE_CAP).map((r) => r.session) : []);
  const fresh = useMemo(() => (tiles ? freshRows(active, now, ended).slice(0, TILE_CAP - all.now.length) : []), [tiles, all, active, now, ended]);
  const occupied = useMemo(() => (tiles ? insideRows(active, now, inside, ended).slice(0, Math.max(0, TILE_CAP - all.now.length - fresh.length)) : []), [tiles, all, active, now, inside, fresh, ended]);
  const soon = useMemo(() => (welcome && !searching ? soonRows(all, now).filter((r) => !occupied.some((o) => o.session === r.session) && !aheadSessions?.has(r.session)) : []), [welcome, searching, all, now, occupied, aheadSessions]);
  const tiled = useMemo(() => new Set([...fresh, ...occupied, ...soon].map((r) => r.session)), [fresh, occupied, soon]);
  // A session shown as a tile leaves its place in the list, in the project's section too.
  const untiled = (rows: Listed[]): Listed[] => (tiled.size ? rows.filter((r) => !tiled.has(r.session)) : rows);
  const selfId = room?.scope.self?.id;
  const here = useMemo(() => (welcome ? rs.peers.filter((p) => p.id !== selfId && p.id !== ME.id) : []), [welcome, rs.peers, selfId]);

  return (
    <>
    <main ref={screen} class={`creative-app home${asTiles ? " gallery" : ""}${drag ? " dragging" : ""}`} inert={teamOpen || library.open || undefined}>
      <header class="bar">
        <div class="heading">
          <h1>Creative</h1>
          <p class="muted">{place ? `Live sessions ${place}` : "Live sessions"}</p>
        </div>
        <span class="grow" />
        {room && kudosOn && <KudosWallButton me={room.scope.self ?? ME} sessions={everySession} now={now} onOpen={onOpen} />}
        {teamable && <TeamButton going={all.now.length > 0} onClick={(e) => { teamButton.current = e.currentTarget as HTMLElement; setTeamOpen(true); }} />}
        {templatesOn && room && !rs.readOnly && (
          <Button size="sm" kind="ghost" icon="layers" haspopup="dialog" onClick={() => { setTplFailed(null); setGallery(true); }}>Templates</Button>
        )}
        {room && <CollabStatusPill scope={room.scope} peers={rs.peers} status={rs.status} compact onWho={() => mini.collab.who?.()} />}
        {profileOn && room && <ProfileButton me={room.scope.self ?? ME} onClick={() => setProfileOpen(true)} />}
        <IconButton icon="keyboard" label={SHORTCUTS_TITLE} haspopup="dialog" onClick={openKeys} />
      </header>
      {profileOn && profileOpen && room && (
        <ProfileSheet list={rs.entries} person={room.scope.self ?? ME} me={room.scope.self ?? ME} scopeKey={room.scope.key} now={now}
          onOpen={(o) => { setProfileOpen(false); onOpen(o); }} onClose={() => setProfileOpen(false)} />
      )}
      {groupSheet && shelf?.canShare && (
        <GroupSheet key={groupSheet.group?.id ?? "new"} group={groupSheet.group} groups={order.groups} list={all} groupOf={order.groupOf} first={groupSheet.first} place={shelf.place} onClose={() => setGroupSheet(null)}
          onSave={async (g) => { const why = await share(shelf.saveGroup(g), g.id ? `The group ${g.name} was changed` : `The group ${g.name} is on the list`, "The group was not saved"); if (why === null) setGroupSheet(null); else setNotice(null); return why; }} />
      )}
      {keysOpen && <KeyboardSheet groups={HOME_SHORTCUTS} readonly={rs.readOnly} onClose={() => setKeysOpen(false)} />}
      {templatesOn && gallery && (
        <MadeGallery templates={TEMPLATES} now={now} busy={tplBusy} blocked={tplBlocked} failed={tplFailed}
          onStart={(c) => { void startFrom(c); }} onClose={() => setGallery(false)} />
      )}

      {/* One message at a time, the most pressing first. */}
      {error ? <OpenFailed error={error} retry={onRetry} />
        : notice ? <Banner class="creative-notice" tone="danger" role="alert" onDismiss={() => setNotice(null)}>{notice}</Banner>
        : told ? <Banner class="creative-notice" tone={told.problem ? "danger" : "info"} toneLabel={told.problem ? undefined : ""} role={told.problem ? "alert" : "status"} onDismiss={() => setTold(null)}>{told.text}</Banner>
        : undoOffer && !rs.readOnly ? <UndoNotice text={undoOffer.text} onUndo={undoForget} onDismiss={dropUndo} hold={holdUndo} />
        : problem ? <Banner class="creative-notice" tone="danger" role="alert" onDismiss={onDismissProblem}>{problem}</Banner>
        : refused ? <Banner class="creative-notice" tone="danger" role="alert">The session you were sent to could not be opened: its link is not one Creative understands. Ask for a new link.</Banner>
        : null}

      {welcome && room && rs.status !== "loading" && (
        <WelcomeHero now={now} name={room.scope.self?.name} selfId={selfId} list={all} ended={ended} here={here} personal={room.scope.kind === "personal"} canStart={!rs.readOnly} />
      )}
      {tiles && <LiveTiles rows={all.now} fresh={fresh} inside={occupied} insideCount={inside} now={now} onOpen={onOpen} here={tileHere} />}
      {soon.length > 0 && <SoonTiles rows={soon} now={now} onOpen={onOpen} />}
      {room && (rs.readOnly ? (
        <p class="hint">You can join the sessions here, but not start one. <LinkButton onClick={() => mini.collab.who?.({ ask: true })}>Ask for access…</LinkButton></p>
      ) : (
        <form ref={form} class="new" onSubmit={(e) => { e.preventDefault(); void start(title.trim() || defaultTitle(kind, Date.now()), kind, true, e.currentTarget.querySelector<HTMLButtonElement>(".start-go")); }}>
          {/* The placeholder suggests a title for the chosen kind; Open session with the field empty uses it, as a start
              card does. */}
          <Field label="New session" value={title} onInput={nameSession} placeholder={defaultTitle(kind, now)}
            invalid={failed} describedBy={failedId}
            trailing={title === "" ? <span class="kbd key-hint new-key" aria-hidden="true" title="Press N to name a new session">N</span> : undefined} />
          {/* While it starts, the button says so with a spinner in the icon's place; both words share one slot, so its width holds. */}
          <Button kind="primary" type="submit" class="start-go" busy={busy} disabled={busy}>
            <span class="start-go-icon" aria-hidden="true">{busy ? <Spinner size={14} color="currentColor" /> : <Icon name="plus" size={14} />}</span>
            <span class="start-go-words" data-alt={busy ? "Open session" : "Starting…"}><span>{busy ? "Starting…" : "Open session"}</span></span>
          </Button>
          {failed && <p id={failedId} class="start-failed" role="alert"><Icon name="warn" size={14} />
            <span class="start-failed-words">Could not start. Try again.{failedWhy && <> <span class="start-failed-why">{failedWhy}</span></>}</span></p>}
          {/* An empty list already offers each kind as a start card below, so the kind shows there once the title is typed or a kind came with it. */}
          {(!empty || welcome || title.trim() !== "" || kindChosen) && <KindChoice value={kind} onChange={chooseKind} back={() => titleInput()?.focus()} />}
        </form>
      ))}

      {!room && !error && <p class="hint"><Spinner /> Opening…</p>}
      {ahead}
      {welcome && room && !rs.readOnly && (
        <TemplateDeck disabled={busy || room.status === "closed"} personal={room.scope.kind === "personal"} place={place}
          onPick={(t, from) => { const typed = title.trim(); void start(typed || templateTitle(t, Date.now()), t.kind, typed !== "", from, seedOf(t)); }} />
      )}
      {rooms.length > 0 && <LiveNow rooms={rooms} rows={byId} now={now} onOpen={(row) => onOpen(row)} />}
      {asks && room && <Asks list={rs.readOnly ? null : room} now={now} onOpen={(o, note) => { if (note) onOpen(o, undefined, undefined, note); else onOpen(o); }} />}
      {room && rs.status !== "loading" && count > 0 && <LibraryDoor onOpen={library.show} />}
      {searchable && (
        <search ref={searchBox} class="session-search"
          onKeyDown={(e) => {
            // Escape clears the words first, then the chips.
            if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.keyCode === 229 || (query === "" && only === null && !left)) return;
            e.preventDefault(); e.stopPropagation();
            if (query !== "") setQuery(""); else { setOnly(null); setLeft(false); }
          }}>
          <Field ariaLabel="Search sessions" placeholder="Search sessions" icon="search" value={query} onInput={(v) => setQuery(v.slice(0, LIMITS.title))}
            trailing={query !== "" ? <IconButton icon="x" label="Clear search" size={14} onClick={clearSearch} />
              : <span class="kbd key-hint search-key" aria-hidden="true" title="Press / to search">/</span>} />
          {chips && (
            <div class="kind-filter" role="group" aria-label="Show only some sessions">
              <button type="button" class="filter-chip" aria-pressed={only === null && !left} onClick={() => { setOnly(null); setLeft(false); }}>All<span class="n">{total}</span></button>
              {(kinds.length > 1 || only !== null) && kinds.map((k) => (
                <button key={k} type="button" class={`filter-chip ${k}`} data-kind={k} aria-pressed={only === k} onClick={() => setOnly(only === k ? null : k)}>
                  <Icon name={KIND_ICON[k]} size={12} />{KIND_LABEL[k]}<span class="n">{kindCounts[k]}</span>
                </button>
              ))}
              {(unfinishedCount > 0 || left) && (
                <button type="button" class="filter-chip" aria-pressed={left} title="Sessions with a card you had not finished" onClick={() => setLeft(!left)}>
                  <Icon name="edit" size={12} />Unfinished<span class="n">{unfinishedCount}</span>
                </button>
              )}
            </div>
          )}
          {/* While a search or a chip narrows the list, how many sessions are left is said under it; with none left, the
              empty note below says so instead. */}
          <p class={searching && foundAll > 0 ? "search-count muted" : "sr-only"} aria-live="polite">{!searching ? "" : foundAll === 0 ? "No sessions match" : foundAll < total ? `${foundAll} of ${total} sessions match` : foundAll === 1 ? "1 session matches" : `${foundAll} sessions match`}</p>
        </search>
      )}
      {shelf && room && count > 0 && <ListTools view={shelf.view} onView={shelf.setView} onNewGroup={shelf.canShare && count > 1 ? () => setGroupSheet({ group: null }) : undefined} />}
      <div ref={lists} class="session-lists">
        {!tiles && section("On now", shown.now, { on: true })}
        {project && settled && section(inProjectLabel(project), untiled(next.inside.concat(earlier.inside)), { color: project.color })}
        {settled && section("Pinned", untiled(shown.pinned), { note: PINNED_NOTE, drop: dropOn("Pinned", (r) => shelf?.pin(r.session, true), (r) => !!shelf && !shelf.pins.has(r.session)) })}
        {section("Coming up", untiled(next.rest))}
        {settled && shown.groups.map((g) => groupSection({ ...g, rows: untiled(g.rows) }))}
        {settled && section("Earlier", untiled(earlier.rest), { end: tidyOld, drop: dropOn("Earlier", (r) => moveTo(r, null), (r) => !!shelf?.canShare && order.groupOf.has(r.session)) })}
        {shelf && settled && shown.archived.length > 0 && (
          <ArchiveFold count={shown.archived.length} open={archiveShown} locked={archiveShown && !archiveOpen} place={shelf.place} onOpen={setArchiveOpen}
            drop={dropOn("Archived", (r) => archiveThese([r]), (r) => shelf.canShare && all.earlier.includes(r) && !order.archived.has(r.session))}>
            {rowsOf("Archived", shown.archived)}
          </ArchiveFold>
        )}
      </div>
      {launchOn && room && <LaunchShelf onOpen={(o) => onOpen(o)} />}
      {noMatch && (
        <div class="no-match">
          <Empty icon="search" title="No sessions match" sub={query.trim() !== "" ? shelf ? "No session or group has those words." : "No session title has those words." : left ? "No session here has a card you had not finished." : "No session of that kind is on the list."} action={<><Button size="sm" onClick={clearSearch}>{query.trim() === "" ? "Show all sessions" : "Clear search"}</Button>{lookInEmpty && <LookElsewhere second onLook={other.read} />}</>} />
        </div>
      )}
      {room && rs.status !== "loading" && count === 0 && !(welcome && !rs.readOnly) && (
        rs.readOnly ? <Empty icon="zap" title="No sessions yet" sub="Sessions your team starts show up here, for you to join." /> : (
          <section class="first-session" aria-label="No sessions yet">
            <h2>No sessions yet</h2>
            <p class="muted">Name one above, or open one of these.</p>
            {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back. */}
            <ul class="kinds-guide" role="list" aria-label="Kinds of session">
              {/* One press starts a session of that kind, through the same path as the form: with the title typed above,
                  else a plain default one. */}
              {KINDS.map((k) => (
                <li key={k} class={`kind-guide ${k}`}>
                  <button type="button" class="kind-start" data-kind={k} disabled={busy} aria-label={`Open ${KIND_LABEL[k]}`}
                    aria-describedby={`kind-start-hint-${k}`} onClick={(e) => { const typed = title.trim(); void start(typed || defaultTitle(k, Date.now()), k, typed !== "", e.currentTarget); }}>
                    <span class="kind-chip"><Icon name={KIND_ICON[k]} size={12} />{KIND_LABEL[k]}</span>
                    <span id={`kind-start-hint-${k}`} class="kind-hint">{KIND_HINT[k]}</span>
                    <span class="kind-example">{KIND_EXAMPLES[k]}</span>
                    <span class="kind-start-go" aria-hidden="true">Open<Icon name="right" size={12} /></span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )
      )}
      <Elsewhere st={other} now={now} narrow={narrowOther} narrowed={shownBy} all={searching && foundAll <= SEARCH_ALL} offered={lookInEmpty} when={whenOther} />
    </main>
    {library.open && room && rs.status !== "loading" && <Library room={room} list={all} readOnly={rs.readOnly} now={now} from={library.from} onOpen={(o) => onOpen(o)} onClose={library.hide} />}
    {teamOpen && teamable && room && (
      <TeamSpace room={room} state={rs} now={now} busy={busy} onClose={closeTeam} onOpen={(o) => onOpen(o)}
        onStart={(k) => { closeTeam(); void start(defaultTitle(k, Date.now()), k, false, teamButton.current as HTMLButtonElement | null); }} />
    )}
    </>
  );
}
