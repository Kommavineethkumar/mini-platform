// Team space (Labs): one page for the team this workspace is. What the team is making together, what is going right
// now, what is coming, who has been around and how lively the last weeks were, so a person can feel the team's rhythm
// before they pick a session. Off by default; Settings › Labs › Team space. Only in a team workspace or project: a
// personal space has no team to show.
//
// Reading is quiet. The page opens each recent session's room with presence off (as feedbackLink.ts does), reads its
// cards, votes and reactions, and closes it, so looking at the team never shows the viewer inside a session.
import type { CSSProperties } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Empty, Icon, IconButton, peerHue, peerInitials, useFocusScope, type CollabPeerLike, type CollabRoomState } from "@mini/kit";
import { mini, type CollabScope, type MiniCollab } from "@mini/sdk";
import { KIND_ICON, KIND_LABEL, KINDS, listSessions, roomOf, validItem, type Item, type Kind, type Listed, type Opening, type Person, type SessionInfo } from "./model";
import { sessionPeople, type Room } from "./rooms";
import { roomSettled } from "./trail";
import {
  agoText, comingText, marksOf, PULSE_DAYS, pulseDayText, sessionsToRead, startWords, teamSpaceLab, teamView, hueOfId,
  type HerePeer, type SessionRead,
} from "./teamPulse";
import "./teamSpace.css";

/** How often the page reads the sessions again while it is open and Mini is in front. */
const REREAD_MS = 60_000;
/** Faces shown in a row before "+N". */
const FACES = 4;

const collabApi = (): MiniCollab | undefined => { try { return (mini as { collab?: MiniCollab }).collab; } catch { return undefined; } };

/** Whether the Team space lab is on, following Settings while Creative is open. */
export function useTeamSpaceLab(): boolean {
  const [on, setOn] = useState(() => { try { return teamSpaceLab(mini.settings); } catch { return false; } });
  useEffect(() => {
    try { return mini.on("settings", (s) => setOn(teamSpaceLab(s as Record<string, unknown>))); } catch { return undefined; }
  }, []);
  return on;
}

/** A workspace or project shared with others has a team to show; a personal space does not. */
export const hasTeam = (scope: Pick<CollabScope, "kind"> | undefined | null): boolean => !!scope && scope.kind !== "personal";

/** The team's name: the project when the scope is one, else the workspace. */
export const teamName = (scope: Pick<CollabScope, "label">): string => scope.label.project?.trim() || scope.label.workspace?.trim() || "Your team";

/**
 * The cards, votes and reactions of each session in `sessions`, read with presence off. Each one fills in as it is
 * read, so the page comes alive tile by tile. Read again every minute while Mini is in front; a new scope starts over.
 */
export function useQuietReads(scopeKey: string | null, sessions: readonly string[]): ReadonlyMap<string, SessionRead> {
  const [reads, setReads] = useState<ReadonlyMap<string, SessionRead>>(() => new Map());
  const want = useRef(sessions);
  want.current = sessions;
  const key = sessions.join("\n");
  useEffect(() => { setReads(new Map()); }, [scopeKey]);
  useEffect(() => {
    const c = collabApi();
    if (scopeKey === null || !c || want.current.length === 0) return;
    let live = true;
    let running = false;
    const readAll = async () => {
      if (running) return;
      running = true;
      try {
        for (const session of want.current) {
          if (!live || c.scope().key !== scopeKey) return;
          let room: Awaited<ReturnType<MiniCollab["room"]>> | null = null;
          try {
            // Presence off: looking at the team must never show this person in the session.
            room = await c.room<Item, unknown>(roomOf(session), { validate: validItem, presenceMs: 0 });
            await roomSettled(room as never);
            if (!live || room.scope.key !== scopeKey || room.status === "access-removed" || room.status === "loading") continue;
            const read = marksOf(room.entries());
            setReads((prev) => new Map(prev).set(session, read));
          } catch {
            /* a session that cannot be read stays quiet */
          } finally {
            room?.close();
          }
        }
      } finally {
        running = false;
      }
    };
    let stop: () => void = () => {};
    try { stop = mini.activeInterval(() => void readAll(), REREAD_MS, { immediate: true, resume: "always" }); } catch { void readAll(); }
    return () => { live = false; stop(); };
  }, [scopeKey, key]);
  return reads;
}

function Face({ person, hue, here }: { person: Pick<Person, "id" | "name">; hue?: number; here?: boolean }) {
  return (
    <span class="peer-chip team-face" data-peer-hue={peerHue(hue ?? hueOfId(person.id))} data-here={here || undefined} role="img"
      aria-label={here ? `${person.name}, here now` : person.name} title={person.name}>
      {peerInitials(person.name)}
    </span>
  );
}

function Faces({ people, label }: { people: readonly Person[]; label: string }) {
  if (people.length === 0) return null;
  const shown = people.slice(0, FACES);
  const more = people.length - shown.length;
  return (
    <span class="team-faces">
      <span class="sr-only">{label}</span>
      <span class="team-faces-row" aria-hidden="true">
        {shown.map((p) => <Face key={p.id} person={p} />)}
        {more > 0 && <span class="team-faces-more">+{more}</span>}
      </span>
    </span>
  );
}

const kindVar = (k: Kind) => ({ "data-kind": k, class: k });

export interface TeamSpaceProps {
  room: Room<SessionInfo>;
  state: CollabRoomState<SessionInfo, unknown>;
  now: number;
  onClose: () => void;
  /** Open a session (the page closes first). */
  onOpen: (o: Opening) => void;
  /** Start a session of this kind, as Home's start cards do. */
  onStart: (kind: Kind, trigger: HTMLButtonElement | null) => void;
  /** Starting is in flight. */
  busy?: boolean;
}

export function TeamSpace({ room, state, now, onClose, onOpen, onStart, busy }: TeamSpaceProps) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusScope(ref, { onEscape: onClose, trap: true });
  const scope = room.scope;
  const name = teamName(scope);
  const list = useMemo(() => listSessions(state.entries, now), [state.entries, now]);
  const toRead = useMemo(() => sessionsToRead(list), [list]);
  const reads = useQuietReads(scope.key, toRead);
  const here = useMemo<HerePeer[]>(() => sessionPeople(state.peers as CollabPeerLike[])
    .map((p) => ({ id: p.id?.trim() || p.session || p.name, name: p.name, hue: p.hue })), [state.peers]);
  const view = useMemo(() => teamView({ list, reads, here, now, self: scope.self?.id }), [list, reads, here, now, scope.self?.id]);
  const others = here.filter((p) => p.id !== scope.self?.id);
  const empty = list.now.length + list.next.length + list.earlier.length === 0;
  const open = (row: Listed) => { onClose(); onOpen(row); };
  const nudge = view.nudge;
  const tiles = view.kinds.length > 0 ? view.kinds : [...KINDS];

  const kicker = [
    others.length === 0 ? "Only you here right now" : others.length === 1 ? "1 other person here now" : `${others.length} others here now`,
    view.going.length === 0 ? null : view.going.length === 1 ? "1 session going" : `${view.going.length} sessions going`,
  ].filter(Boolean).join(" · ");

  return (
    <div ref={ref} class="creative-app team-space" role="dialog" aria-modal="true" aria-labelledby="team-space-title">
      <header class="bar team-bar">
        <IconButton icon="left" label="Back to sessions" onClick={onClose} />
        <div class="heading">
          <p class="team-kicker muted">Team space</p>
          <h1 id="team-space-title">{name}</h1>
        </div>
        <span class="grow" />
        {others.length > 0 && <Faces people={others} label={`Here now: ${others.map((p) => p.name).join(", ")}`} />}
      </header>

      <section class="team-hero" aria-label="How the team is doing">
        <ul class="team-tiles" aria-hidden="true">
          {tiles.slice(0, 4).map((k, i) => (
            <li key={k} {...kindVar(k)} style={{ "--i": i } as CSSProperties}><Icon name={KIND_ICON[k]} size={18} /></li>
          ))}
        </ul>
        <div class="team-hero-words">
          <p class="team-hero-kicker" aria-live="polite">
            {view.going.length > 0 && <span class="team-live-dot" aria-hidden="true" />}
            {kicker}
          </p>
          <p class="team-hero-lead">{view.summary}</p>
          {view.rhythm && <p class="muted">{view.rhythm.text}</p>}
        </div>
      </section>

      {nudge && !state.readOnly && view.going.length === 0 && (
        <div class={`team-nudge ${nudge.kind}`}>
          <Icon name="clock" size={16} />
          <p>{nudge.text}</p>
          <Button kind="primary" size="sm" busy={busy} disabled={busy} onClick={(e) => onStart(nudge.kind, e.currentTarget as HTMLButtonElement)}>
            {startWords(nudge.kind)}
          </Button>
        </div>
      )}

      {empty ? (
        <Empty icon="users" title="Nothing made together yet"
          sub="Sessions this team starts show here, with who has been around and how lively the weeks have been."
          action={state.readOnly ? undefined : (
            <Button kind="primary" size="sm" busy={busy} disabled={busy} onClick={(e) => onStart("brainstorm", e.currentTarget as HTMLButtonElement)}>{startWords("brainstorm")}</Button>
          )} />
      ) : (
        <div class="team-grid">
          <div class="team-main">
            <section class="team-section" aria-labelledby="team-going">
              <h2 id="team-going">Going now</h2>
              {view.going.length === 0 ? <p class="team-quiet muted">Nothing is going right now.</p> : (
                <ul class="team-going">
                  {view.going.map((g, i) => (
                    <li key={g.row.session} {...kindVar(g.row.kind)} style={{ "--i": i } as CSSProperties}>
                      <span class="team-going-dot" aria-hidden="true" />
                      <span class="team-row-words">
                        <strong>{g.row.title}</strong>
                        <span class="muted">{g.line}</span>
                      </span>
                      <Faces people={g.writers} label={`Adding to ${g.row.title}: ${g.writers.map((w) => w.name).join(", ")}`} />
                      <Button size="sm" onClick={() => open(g.row)}>Join</Button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {view.coming.length > 0 && (
              <section class="team-section" aria-labelledby="team-coming">
                <h2 id="team-coming">Coming up</h2>
                <ul class="team-list">
                  {view.coming.map((r) => (
                    <li key={r.session}>
                      <button type="button" class="team-row" onClick={() => open(r)}>
                        <span class={`kind-chip ${r.kind}`}><Icon name={KIND_ICON[r.kind]} size={12} />{KIND_LABEL[r.kind]}</span>
                        <span class="team-row-words"><strong>{r.title}</strong>
                          <span class="muted">{r.starts !== undefined ? comingText(r.starts, now) : `Started by ${r.by.name}`}</span></span>
                        <Icon name="right" size={14} />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {view.lately.length > 0 && (
              <section class="team-section" aria-labelledby="team-lately">
                <h2 id="team-lately">Made together lately</h2>
                <ul class="team-lately">
                  {view.lately.map((l, i) => (
                    <li key={l.row.session} {...kindVar(l.row.kind)} style={{ "--i": i } as CSSProperties}>
                      <button type="button" class="team-card" onClick={() => open(l.row)}>
                        <span class="team-card-icon" aria-hidden="true"><Icon name={KIND_ICON[l.row.kind]} size={16} /></span>
                        <strong>{l.row.title}</strong>
                        <span class="muted">
                          {KIND_LABEL[l.row.kind]}
                          {l.cards !== undefined && l.cards > 0 && ` · ${l.cards === 1 ? "1 card" : `${l.cards} cards`}`}
                          {l.lastAt !== undefined && ` · ${agoText(l.lastAt, now)}`}
                        </span>
                        <Faces people={l.makers} label={`Made by ${l.makers.map((m) => m.name).join(", ")}`} />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>

          <aside class="team-side">
            <section class="team-section team-pulse" aria-labelledby="team-pulse">
              <h2 id="team-pulse">Team pulse</h2>
              <ol class="pulse-bars" aria-hidden="true" data-going={view.going.length > 0 || undefined}>
                {view.pulse.map((d, i) => (
                  <li key={d.day} data-level={d.level} data-today={d.today || undefined} title={pulseDayText(d)} style={{ "--i": i } as CSSProperties} />
                ))}
              </ol>
              <p class="pulse-axis muted" aria-hidden="true"><span>{PULSE_DAYS / 7} weeks ago</span><span>Today</span></p>
              <p>{view.week}</p>
            </section>

            <section class="team-section" aria-labelledby="team-people">
              <h2 id="team-people">Around the team</h2>
              {view.people.length === 0 ? <p class="team-quiet muted">When others join in, you'll see them here.</p> : (
                <ul class="team-people">
                  {view.people.map((p) => {
                    const row = p.session ? [...list.now, ...list.next, ...list.earlier].find((r) => r.session === p.session) : undefined;
                    return (
                      <li key={p.id}>
                        <Face person={p} hue={p.hue} here={p.here} />
                        <span class="team-row-words">
                          <strong>{p.name}</strong>
                          <span class="muted">
                            {p.here ? "Here now" : null}
                            {p.here && p.did ? " · " : null}
                            {p.did && row ? <button type="button" class="team-link" onClick={() => open(row)}>{p.did}</button> : p.did}
                            {!p.here && p.lastAt !== undefined && ` · ${agoText(p.lastAt, now)}`}
                          </span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </aside>
        </div>
      )}
    </div>
  );
}

/** Home's header button that opens the page: shown only in a team scope with the lab on. */
export function TeamButton({ onClick, going }: { onClick: (e: MouseEvent) => void; going: boolean }) {
  return (
    <Button kind="ghost" size="sm" class="team-open" haspopup="dialog" onClick={onClick}>
      <Icon name="users" size={14} />Team{going && <><span class="team-live-dot" aria-hidden="true" /><span class="sr-only">, a session is going</span></>}
    </Button>
  );
}
