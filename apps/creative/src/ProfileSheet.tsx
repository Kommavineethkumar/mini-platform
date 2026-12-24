// Your Creative profile (Labs; profile.ts): a sheet that shows what one person made across this workspace's sessions. It
// opens from the avatar on the list's bar; pressing someone you made things with opens theirs in its place, and Back returns.
//
// The sky at the top is the person's own: one star per session they were in, oldest on the left, higher the more they did
// there, in its kind's colour. The rooms are read here with presence off, newest first, so the sky lights star by star as
// each session is read, and reading never shows this person as in a session.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Avatar, Button, Icon, motionLevel, RollingNumber, Sheet, Tabs } from "@mini/kit";
import { mini, type MiniCollab } from "@mini/sdk";
import { dateText, KIND_ICON, KIND_LABEL, roomOf, validItem, type Entry, type Item, type Opening, type Person, type SessionInfo } from "./model";
import { buildProfile, partWords, profileLab, skyOf, streakWords, introLine, sessionsToRead, STRIP_DAYS, type Profile, type SessionPart } from "./profile";
import { roomSettled } from "./trail";
import "./ProfileSheet.css";

/** Creative's `labsProfile` setting, followed live; off when Creative is not hosted. */
export function useProfileLab(): boolean {
  const [on, setOn] = useState(() => { try { return profileLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(profileLab(s))); } catch { return undefined; } }, []);
  return on;
}

type Read = readonly { id: string; value: unknown }[] | null;
/** Rooms read in this window, per workspace, so a profile opened again shows its sky at once. A minute old is read again. */
const kept = new Map<string, { at: number; entries: Read }>();
const KEEP_MS = 60_000;
/** How many rooms are read at the same time. */
const AT_ONCE = 3;

const collabApi = (): MiniCollab | undefined => { try { return (mini as { collab?: MiniCollab }).collab; } catch { return undefined; } };

/** Read one session's room without joining its presence, then close it. Null when it cannot be read. */
async function readRoom(collab: MiniCollab, session: string): Promise<Read> {
  let room: Awaited<ReturnType<MiniCollab["room"]>> | null = null;
  try {
    room = await collab.room<Item, unknown>(roomOf(session), { validate: validItem, presenceMs: 0 });
    await roomSettled(room as never);
    if (room.status === "access-removed" || room.status === "loading") return null;
    return room.entries().map((e) => ({ id: e.id, value: e.value }));
  } catch {
    return null;
  } finally {
    room?.close();
  }
}

/** The rooms of the newest sessions, read a few at a time while the sheet is open; `pending` holds those still on their way. */
function useSessionRooms(list: readonly Entry<SessionInfo>[], now: number, scopeKey: string) {
  const ids = useMemo(() => sessionsToRead(list, now), [list, now]);
  const [rooms, setRooms] = useState<Map<string, Read>>(() => {
    const m = new Map<string, Read>();
    for (const id of ids) { const k = kept.get(`${scopeKey}\u0001${id}`); if (k && Date.now() - k.at < KEEP_MS) m.set(id, k.entries); }
    return m;
  });
  const key = ids.join(",");
  useEffect(() => {
    const collab = collabApi();
    const todo = ids.filter((id) => !rooms.has(id));
    if (!collab || todo.length === 0) return;
    let live = true;
    let next = 0;
    const worker = async () => {
      while (live && next < todo.length) {
        const id = todo[next++];
        if (id === undefined) return;
        const entries = await readRoom(collab, id);
        if (!live) return;
        kept.set(`${scopeKey}\u0001${id}`, { at: Date.now(), entries });
        setRooms((m) => new Map(m).set(id, entries));
      }
    };
    for (let i = 0; i < AT_ONCE; i++) void worker();
    return () => { live = false; };
    // `rooms` is read once per change of the list; reading it on every update would start the same reads again.
  }, [key, scopeKey]);
  const pending = useMemo(() => new Set(ids.filter((id) => !rooms.has(id))), [ids, rooms]);
  return { rooms, pending };
}

/**
 * The sky: a star per session, in its kind's colour. Stars light one after another as their rooms are read; once every room
 * is read, a faint line joins them in time order, drawing itself from the oldest to the newest.
 */
function Sky({ profile, done, onStar }: { profile: Profile; done: boolean; onStar: (session: string) => void }) {
  const stars = useMemo(() => skyOf(profile.sessions), [profile.sessions]);
  const titles = useMemo(() => new Map(profile.sessions.map((p) => [p.session, p.title])), [profile.sessions]);
  const read = new Set(profile.sessions.filter((s) => s.read !== "pending").map((s) => s.session));
  const path = done && stars.length > 1 ? stars.map((s, i) => `${i === 0 ? "M" : "L"}${s.x} ${s.y}`).join(" ") : "";
  return (
    <div class="profile-sky" aria-hidden="true">
      {path && <svg class="sky-lines" aria-hidden="true" viewBox="0 0 100 40" preserveAspectRatio="none"><path class="sky-line" d={path} pathLength={1} /></svg>}
      {stars.map((s) => (
        <button type="button" tabIndex={-1} key={s.session} class={`sky-star ${s.kind}${s.live ? " live" : ""}${s.started ? " started" : ""}${read.has(s.session) ? " lit" : ""}`}
          title={titles.get(s.session)} style={{ left: `${s.x}%`, top: `${(s.y / 40) * 100}%`, "--i": s.order, "--r": s.r }} onClick={() => onStar(s.session)}>
          <span class="sky-glow" /><span class="sky-dot" />
        </button>
      ))}
    </div>
  );
}

/** Twelve weeks of making, a column a week, a square a day; the darker, the more was made that day. */
function Strip({ days, streak }: { days: readonly number[]; streak: number }) {
  const most = Math.max(1, ...days);
  const made = days.filter((d) => d > 0).length;
  return (
    <section class="profile-strip" aria-label="Making in the last twelve weeks">
      <div class="strip-head">
        <h3>Making</h3>
        <span class="muted">{made === 0 ? "Nothing in the last twelve weeks" : `${made} ${made === 1 ? "day" : "days"} in twelve weeks`}{streak > 0 && <> · <span class="strip-streak"><Icon name="zap" size={12} />{streakWords(streak)}</span></>}</span>
      </div>
      <div class="strip-grid" aria-hidden="true">
        {days.map((d, i) => <span key={i} class="strip-day" data-level={d === 0 ? 0 : Math.min(4, Math.ceil((d / most) * 4))} style={{ "--i": i }} />)}
      </div>
      <p class="sr-only">{days.length === STRIP_DAYS ? `${made} of the last ${STRIP_DAYS} days had something made.` : ""}</p>
    </section>
  );
}

type Tab = "sessions" | "with" | "remixes";

function SessionRow({ part, flash, onOpen }: { part: SessionPart; flash: boolean; onOpen: () => void }) {
  return (
    <li class={`profile-row ${part.kind}${flash ? " flash" : ""}`} data-session={part.session}>
      <button type="button" class="profile-row-open" onClick={onOpen}>
        <span class="profile-row-icon" aria-hidden="true"><Icon name={KIND_ICON[part.kind]} size={14} /></span>
        <span class="profile-row-words">
          <span class="profile-row-title">{part.title}</span>
          <span class="profile-row-sub muted">{KIND_LABEL[part.kind]} · {dateText(part.at, { month: "short", day: "numeric" })} · {partWords(part)}</span>
        </span>
        {part.live ? <span class="profile-live"><span class="profile-live-dot" aria-hidden="true" />On now</span> : <Icon name="right" size={14} />}
      </button>
    </li>
  );
}

export interface ProfileSheetProps {
  /** The list of sessions in this workspace or project. */
  list: readonly Entry<SessionInfo>[];
  /** The person whose profile opens first: usually the person looking. */
  person: Person;
  /** The person looking, so their own profile says "You". */
  me: Person;
  scopeKey: string;
  now: number;
  onOpen: (o: Opening) => void;
  onClose: () => void;
}

export function ProfileSheet({ list, person, me, scopeKey, now, onOpen, onClose }: ProfileSheetProps) {
  /** Whose profiles were opened, in order; the last is shown. */
  const [trail, setTrail] = useState<Person[]>([person]);
  const who = trail[trail.length - 1] ?? person;
  const [tab, setTab] = useState<Tab>("sessions");
  const [flash, setFlash] = useState<string>();
  const [turn, setTurn] = useState<"in" | "back" | undefined>();
  const body = useRef<HTMLDivElement>(null);
  const { rooms, pending } = useSessionRooms(list, now, scopeKey);
  const profile = useMemo(() => buildProfile(who, list, rooms, now, pending), [who, list, rooms, now, pending]);
  const mine = who.id === me.id;
  const name = mine ? "You" : who.name;
  const remixCount = profile.remixes.mine.length + profile.remixes.ofTheirs.length;

  const go = (p: Person) => { setTurn("in"); setTrail((t) => [...t, p]); setTab("sessions"); setFlash(undefined); };
  const back = () => { setTurn("back"); setTrail((t) => t.slice(0, -1)); setTab("sessions"); setFlash(undefined); };
  useEffect(() => { if (!turn) return; const t = setTimeout(() => setTurn(undefined), motionLevel() === "full" ? 420 : 0); return () => clearTimeout(t); }, [turn, who.id]);

  // Pressing a star shows its session's row: the Sessions tab, scrolled to the row, which glows once.
  const onStar = (session: string) => {
    setTab("sessions");
    setFlash(session);
    requestAnimationFrame(() => body.current?.querySelector<HTMLElement>(`[data-session="${CSS.escape(session)}"]`)?.scrollIntoView({ block: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" }));
  };
  useEffect(() => { if (!flash) return; const t = setTimeout(() => setFlash(undefined), 1600); return () => clearTimeout(t); }, [flash]);

  const open = (s: { session: string; title: string; kind: SessionPart["kind"] }) => {
    const info = list.find((e) => e.id === s.session)?.value;
    onOpen({ session: s.session, title: s.title, kind: s.kind, ...(info?.starts !== undefined && info.ends !== undefined ? { starts: info.starts, ends: info.ends } : {}) });
  };

  const tabs: { value: Tab; label: string }[] = [
    { value: "sessions", label: `Sessions ${profile.totals.sessions}` },
    { value: "with", label: "Made with" },
    ...(remixCount > 0 ? [{ value: "remixes" as const, label: `Remixes ${remixCount}` }] : []),
  ];
  const shown: Tab = tab === "remixes" && remixCount === 0 ? "sessions" : tab;
  const reading = pending.size;

  return (
    <Sheet title={mine ? "Your profile" : `${who.name}'s profile`} label={mine ? "Your profile" : `${who.name}'s profile`} width={460} scrim onClose={onClose}>
      <div ref={body} class={`creative-profile${turn ? ` turn-${turn}` : ""}`} key={who.id} aria-busy={reading > 0 ? "true" : undefined}>
        {trail.length > 1 && (
          <Button kind="ghost" size="sm" class="profile-back" onClick={back}><Icon name="left" size={14} />Back to {trail.length === 2 && (trail[0]?.id === me.id) ? "your profile" : trail[trail.length - 2]?.name}</Button>
        )}
        <div class="profile-head">
          <Sky profile={profile} done={reading === 0} onStar={onStar} />
          <div class="profile-who">
            <span class="profile-avatar"><Avatar name={who.name} size={56} /></span>
            <div class="profile-name">
              <h2>{name}</h2>
              <p class="muted">{introLine(profile)}</p>
            </div>
          </div>
        </div>

        <dl class="profile-stats">
          <div><dt>Sessions</dt><dd><RollingNumber value={profile.totals.sessions} /></dd></div>
          <div><dt>Started</dt><dd><RollingNumber value={profile.totals.started} /></dd></div>
          <div><dt>Cards</dt><dd><RollingNumber value={profile.totals.cards} /></dd></div>
          <div><dt>Votes</dt><dd><RollingNumber value={profile.totals.votes} /></dd></div>
        </dl>
        <p class="profile-reading muted" aria-live="polite">{reading > 0 ? `Reading ${reading} ${reading === 1 ? "session" : "sessions"}…` : ""}</p>

        <Strip days={profile.days} streak={profile.streak} />

        <Tabs label="Profile" items={tabs} value={shown} onChange={setTab} />
        <div class="profile-pane" role="tabpanel">
          {shown === "sessions" && (profile.sessions.length === 0 ? (
            <p class="profile-empty muted">{reading > 0 ? "Looking through the sessions…" : mine ? "Start a session or add a card to one, and it shows here." : `${who.name} has not made anything here yet.`}</p>
          ) : (
            <ul class="profile-list">
              {profile.sessions.map((p) => <SessionRow key={p.session} part={p} flash={flash === p.session} onOpen={() => open(p)} />)}
            </ul>
          ))}
          {shown === "with" && (profile.madeWith.length === 0 ? (
            <p class="profile-empty muted">{reading > 0 ? "Looking through the sessions…" : "Nobody else has made things in the same sessions yet."}</p>
          ) : (
            <ul class="profile-people">
              {profile.madeWith.slice(0, 12).map(({ person: p, sessions }) => (
                <li key={p.id}>
                  <button type="button" class="profile-person" onClick={() => go(p)}>
                    <Avatar name={p.name} size={32} />
                    <span class="profile-row-words">
                      <span class="profile-row-title">{p.id === me.id ? "You" : p.name}</span>
                      <span class="profile-row-sub muted">{sessions === 1 ? "1 session together" : `${sessions} sessions together`}</span>
                    </span>
                    <Icon name="right" size={14} />
                  </button>
                </li>
              ))}
            </ul>
          ))}
          {shown === "remixes" && (
            <div class="profile-remixes">
              {profile.remixes.mine.length > 0 && (
                <section aria-label={mine ? "Your remixes" : `Remixes by ${who.name}`}>
                  <h3>{mine ? "Your remixes" : `Remixes by ${who.name}`}</h3>
                  <ul class="profile-list">
                    {profile.remixes.mine.map((r) => (
                      <li key={r.session} class={`profile-row ${r.kind}`}>
                        <button type="button" class="profile-row-open" onClick={() => open(r)}>
                          <span class="profile-row-icon" aria-hidden="true"><Icon name="branch" size={14} /></span>
                          <span class="profile-row-words"><span class="profile-row-title">{r.title}</span><span class="profile-row-sub muted">Remix of {r.from.title}</span></span>
                          <Icon name="right" size={14} />
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {profile.remixes.ofTheirs.length > 0 && (
                <section aria-label={mine ? "Remixes of your sessions" : `Remixes of ${who.name}'s sessions`}>
                  <h3>{mine ? "Others carried your work forward" : `Others carried ${who.name}'s work forward`}</h3>
                  <ul class="profile-list">
                    {profile.remixes.ofTheirs.map((r) => (
                      <li key={r.session} class={`profile-row ${r.kind}`}>
                        <button type="button" class="profile-row-open" onClick={() => open(r)}>
                          <span class="profile-row-icon" aria-hidden="true"><Icon name="branch" size={14} /></span>
                          <span class="profile-row-words"><span class="profile-row-title">{r.title}</span><span class="profile-row-sub muted">{r.by.id === me.id ? "You" : r.by.name} remixed {r.from.title}</span></span>
                          <Icon name="right" size={14} />
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )}
        </div>
        <p class="profile-foot muted">Shows what people did in a session here: starting it, writing, voting, reacting and stacking cards. Only watching leaves nothing to show.</p>
      </div>
    </Sheet>
  );
}

/** The avatar on the list's bar that opens your profile. */
export function ProfileButton({ me, onClick }: { me: Person; onClick: () => void }) {
  return (
    <button type="button" class="profile-open" aria-label="Your profile" title="Your profile" aria-haspopup="dialog" onClick={onClick}>
      <Avatar name={me.name} size={24} />
    </button>
  );
}
