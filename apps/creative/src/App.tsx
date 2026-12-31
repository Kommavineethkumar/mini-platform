// Creative: live sessions for a workspace or project. One screen lists them, the other is a session.
//
// A session is opened from the list, or by another app handing over `{ session, title, kind, starts, ends }`
// (Schedule's "Join in Mini"). A session someone was sent to is added to the list, so it can be found again.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, parseIntentBack, type WorkOutline, type WorkScreen } from "@mini/sdk";
import { frameHidden, keepTrail, readSent, sentId, Trail, TRAIL_APP_ICON, TrailArrive, TRAIL_APP_NAME, TRAIL_HERE_WHERE, trailFor, armTrailSendOff, trailSendOff, useCollabRoom, type TrailArrival, type TrailEntry, type TrailHere, type TrailStop } from "@mini/kit";
import { Home } from "./Home";
import { listSession } from "./listing";
import { FREE_VOTES, LANES, listedFields, listSessions, newSessionId, parseParams, remixedFrom, RULES_ID, sameSession, sessionProblem, SESSIONS_ROOM, validSession, type Item, type Kind, type Opening, type SessionInfo } from "./model";
import { addSeen, APP_NAME, APPS_PATH, readBegin, readSeen, readSessionArrival, sendTo, HANDOFF_SEEN_KEY, type Back, type Begin, type SessionArrival } from "./handoff";
import { paneRelay } from "./panes";
import { StartOffer } from "./StartOffer";
import { pictureBlob, readSentPicture } from "@mini/sdk/picture";
import { shrinkPicture } from "./media";
import { pictureArrival, readCardsArrival, senderName, sentArrival, sentProblem, type CardsArrival } from "./arrivals";
import { AddToSession, type AddTo } from "./AddToSession";
import { openCardSource } from "./cardSource";
import type { CardsSent } from "./cardsSent";
import { peekSession, sessionChoices } from "./sessionChoices";
import { readBook, sessionTrail, TRAIL_BOOK_KEY, trailLab, useServeSessionHere, useStopsHere } from "./trail";
import { useServeSessionFeedback } from "./feedbackLink";
import { useServeSessionCards } from "./cardsLink";
import { useLiveWindowLab, useServeSessionGlance } from "./glanceLink";
import { arrivalOutline, arrivalScreen, keepArrivalOutline } from "./sessionInStep";
import { arrivalSketch, keepSketch } from "./sketchSession";
import { arrivalSketchKey, keepSketchReviewIn, listedMadeOf, listReviewOn, reviewSessionHere, reviewSketchOf } from "./reviewFollows";
import { arrivalSeeds, type SeedCard } from "./talkOver";
import { arrivalTalk, keepTalkIn, listTalkOn, seedsToAdd, talkKeyOf, talkSessionHere, type TalkArrival } from "./talkAgain";
import { keepSessionListing } from "./talkBoard";
import { backArrived, sessionArrived, sessionScreen } from "./trailArrive";
import { ME, SessionScope, useRoom } from "./rooms";
import { LiveTickets, StartingNow, useLiveAhead, useLiveAheadLab } from "./LiveTickets";
import type { Ahead } from "./liveAhead";
import { Session } from "./later";
import type { Carried } from "./Session";
import { carriedCards, hasCarry, readCarry, type Carry } from "./carry";
import { CarrySheet, type CarryPress } from "./CarrySheet";
import { copyTargets, inSession } from "./copyCards";
import { onDevice } from "./kept";
import { ownerOf, UnfinishedCards, unfinishedIn, type UnfinishedKv } from "./unfinished";
import { tidyCameTo } from "./cameTo";
import { useSideSessions } from "./sideSessions";
import { withoutArchived } from "./shelf";
import { useShelf } from "./useShelf";
import { activityLab } from "./activity";
import { HERE_KEY, WELCOME_SETTING } from "./liveNow";
import { useRemixLab, type RemixHooks, type RemixStart } from "./RemixLine";
import { writeRemixCards } from "./remix";
import { CalmAway, type Away } from "./CalmRoom";
import { useFrameHidden, useLiveDoor, useLiveDoorLab } from "./LiveDoorBand";
import { slideOut } from "./slide";
import { INVITE_GONE, LINK_WAITS, readInvite } from "./invite";
import { copyLanes, copySettings } from "./duplicate";
import { shapeWrites } from "./laneShape";
import { NEXT_NO_RULES, nextSession, nextTitle } from "./nextSession";
import { cardAsked } from "./landing";
import { UNDO_MS } from "./undo";
import { SHARED_GONE, useSharedSession } from "./sharedSession";
import type { TemplateSeed } from "./welcome";
import { LiveNotify } from "./LiveNotify";

/** `from`: "home" when the person opened it from the list, so the screen slides in; a handover just appears. */
/** `via`: "form" when it was started from the list's title field, so coming back returns the keyboard there. */
/** `remixed`: made just now as a remix on this device (Remix, Labs), so its cards deal in. */
type ScopedOpening = { opening: Opening; scope: string; from?: "home"; via?: "form"; listVisit?: object; /** Said once in the session as it opens. */ note?: string; remixed?: true };

/** How long a session waits for the words kept on this device before it opens without them. */
const UNFINISHED_WAIT_MS = 1500;
/** How long a list that is back online is given to be read before a session it does not have counts as gone. */
const LINK_READ_MS = 4000;
/** Turns the small choices kept on this device (kept.ts) to whoever is here now. Null when there is nothing to wait for. */
export function openKept(): Promise<void> | null {
  let scope: ReturnType<typeof mini.collab.scope> | undefined;
  try { scope = mini.collab.scope(); } catch { /* no host yet, or an old one */ }
  // A workspace that does not say who is signed in still has one set of choices on this device.
  return onDevice.open({ person: scope?.self?.id || "me", ...(scope?.workspaceId ? { workspace: scope.workspaceId } : {}) }, unfinishedKv());
}

/** This app's storage, or nothing where it cannot keep and list words (no host yet, an old one). */
function unfinishedKv(): UnfinishedKv | undefined {
  try {
    const kv = (mini as { kv?: Partial<UnfinishedKv> }).kv;
    return kv?.get && kv.set && kv.delete && kv.list ? (kv as UnfinishedKv) : undefined;
  } catch { return undefined; }
}

export function App() {
  const [open, setOpen] = useState<ScopedOpening | null>(null);
  // The session's code (later.ts) is read while the words kept on this device are, not after them.
  useLayoutEffect(() => { if (open) Session.ready().catch(() => { /* the session says so, with a button to try again */ }); }, [open]);
  // Keep the room calm (calm.ts): the session this person was asked to step out of, or found closed to new people. The
  // session closes (so they leave the room's presence) and a calm screen says why, with the way back and a way to try again.
  const [away, setAway] = useState<{ session: string; why: Away } | null>(null);
  /** A session another app sent the person to, until the list knows it. */
  const [sent, setSent] = useState<ScopedOpening | null>(null);
  const [refused, setRefused] = useState(false);
  /** A session an invite link (invite.ts) or a teammate's shared item (sharedSession.ts, `shared`) opened, until the list says what it is. A link names only the session: its title and
   *  kind come from this workspace's list, and an opening by link never writes to that list. */
  const [linked, setLinked] = useState<{ session: string; scope: string; shared?: true; /** It waited for the connection, so the list may still be on its way. */ waited?: true } | null>(null);
  /** A link to one card (a task made from it, on Board): the session shows that card once, also when it was open already. */
  const [land, setLand] = useState<{ session: string; card: string } | null>(null);
  // Opened from the inbox or a teammate's link: what waits there for this person's look is shown first (lookArrive.ts).
  const [arrivedLook, setArrivedLook] = useState<{ session: string } | null>(null);
  /** The session the person last came back from, so the list brings its row into view. */
  const [back, setBack] = useState<{ session: string; to?: "title"; listVisit?: object }>();
  const [now, setNow] = useState(() => Date.now());
  // Start a session about this (Canvas), Get feedback in a session (Builder): a session to start, offered on a sheet until the
  // person starts it or not (handoff.ts). A send that cannot be used is said on the list. Started, the session shows where
  // it came from and adds the starting cards the person kept, once. Each hand-off is offered once on this device.
  const [offer, setOffer] = useState<(SessionArrival & { trail?: TrailStop[]; outline?: WorkOutline; screen?: WorkScreen; sketch?: WorkScreen; sketchKey?: string; reviewChecked?: true; seeds?: SeedCard[]; talk?: TalkArrival & { checked?: true } }) | null>(null);
  const [offerFailed, setOfferFailed] = useState<string | undefined>(undefined);
  const [offerReturnProblem, setOfferReturnProblem] = useState<{ offer: string; message: string }>();
  const offerReturnPress = useRef<object | null>(null);
  useLayoutEffect(() => {
    setOfferReturnProblem(undefined);
    return () => { offerReturnPress.current = null; };
  }, [offer?.id]);
  const [offerBusy, setOfferBusy] = useState(false);
  // Cards another app sent, or "Send to…" (arrivals.ts): offered on a sheet over whatever is on screen, the open session too, since
  // that is where they most often go. `sentIn`: what the person chose to add, until that session's board has taken it in.
  const [adding, setAdding] = useState<(CardsArrival & { n: number }) | null>(null);
  const [addState, setAddState] = useState<{ busy?: boolean; failed?: string; back?: string }>({});
  const [sentIn, setSentIn] = useState<{ session: string; sent: CardsSent } | null>(null);
  const sends = useRef(0);
  const [handoffProblem, setHandoffProblem] = useState<string | undefined>(undefined);
  // A session to begin, from the launcher's "New" rows (handoff.ts readBegin): the list's form is filled with it once, and waits
  // for the person to start it. Going anywhere else first lets go of it.
  const [begin, setBegin] = useState<(Begin & { scope: string }) | null>(null);
  // Taken here from another project (Labs, carry.ts): a sheet over the list, in this place alone, until the person adds it or not.
  // `session` is the id a new one gets, the same on a second try. `carried`: what was just added, for the session to offer back.
  const [carry, setCarry] = useState<{ carry: Carry; scope: string; session: string; busy?: boolean; failed?: string } | null>(null);
  const [carried, setCarried] = useState<(Carried & { session: string }) | null>(null);
  // Words typed in a lane's add field and not added yet, and card edits not saved: they are there again when the person comes back
  // to the session, also after Creative was closed. Kept on this device, for this person in this workspace (unfinished.ts).
  const [cards] = useState(() => new UnfinishedCards(unfinishedKv));
  // `read` counts how often those words were read or let go of, so the list says which sessions hold some. A session waits for the first, so its fields open with them.
  const [mine, setMine] = useState<{ person: string; ready: boolean; read: number }>({ person: "", ready: false, read: 0 });
  const [started, setStarted] = useState<Map<string, { from: string; title: string; back?: Back; cards: string[]; seeds?: SeedCard[] }>>(() => new Map());
  // Welcome home (Labs, welcome.ts): a session started from a template places the template's cards in their lanes, once.
  const [templated, setTemplated] = useState<ReadonlyMap<string, TemplateSeed>>(() => new Map());
  // Trail (Labs, trail.ts): Creative's own `labsTrail` setting, followed live. On, a session started from a hand-off keeps the
  // path the work came by (on this device) and shows it under its title; off, no trail is read, kept or sent.
  const [trailOn, setTrailOn] = useState(() => { try { return trailLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  const trailOnNow = useRef(trailOn);
  trailOnNow.current = trailOn;
  useEffect(() => { if (trailOn) armTrailSendOff(); }, [trailOn]);
  useEffect(() => { try { return mini.on("settings", (s) => setTrailOn(trailLab(s))); } catch { return undefined; } }, []);
  const [book, setBook] = useState<TrailEntry[]>([]);
  // Arrive where you were sent (Labs, Trail; trailArrive.ts): the session a hand-off started or opened again, once.
  const [arrived, setArrived] = useState<TrailArrival | null>(null);
  useEffect(() => {
    if (!trailOn) return;
    let live = true;
    void Promise.resolve().then(() => mini.kv.get(TRAIL_BOOK_KEY)).then((stored) => { if (live) setBook(readBook(stored)); }, () => undefined);
    return () => { live = false; };
  }, [trailOn]);
  const index = useRoom<SessionInfo>(SESSIONS_ROOM, validSession);
  const list = useCollabRoom<SessionInfo, unknown>(index.room);
  // Pins, groups and the archive of the list (shelf.ts), for the list itself and for Mini's sidebar.
  const shelf = useShelf(index.room);
  // Live now (Labs, What's happening; liveNow.ts): while a session is open, this window says so in its presence on the list
  // of sessions (which session, since when, and while I write, where), so Home elsewhere can show the room as live. Off,
  // nothing is said; presence goes with the window, so nothing is stored.
  const [activityOn, setActivityOn] = useState(() => { try { return activityLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setActivityOn(activityLab(s))); } catch { return undefined; } }, []);
  // Welcome home (Labs, first-run stream) has Home's one live area, its "On now" tiles; while it is on, Live now's own band
  // stays away and its here lines go in those tiles (design-lanes.md, Dec 18).
  const [welcomeOn, setWelcomeOn] = useState(() => { try { return mini.settings[WELCOME_SETTING] === true; } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setWelcomeOn(s[WELCOME_SETTING] === true)); } catch { return undefined; } }, []);
  const [doing, setDoing] = useState<string | null>(null);
  // Knock first: I keep this session's door closed, so Live now asks others to knock.
  const [doorShut, setDoorShut] = useState(false);
  const [cardCount, setCardCount] = useState<{ session: string; n: number } | null>(null);
  const hereSince = useRef<{ session: string; since: number }>();
  const hereSession = activityOn && open && !offer && index.room && open.scope === index.room.scope.key ? open.opening.session : null;
  useEffect(() => {
    const room = index.room;
    if (!room || !hereSession) return;
    if (hereSince.current?.session !== hereSession) hereSince.current = { session: hereSession, since: Date.now() };
    const n = cardCount?.session === hereSession ? cardCount.n : undefined;
    const here = { session: hereSession, since: hereSince.current.since, ...(doing ? { doing } : {}), ...(n !== undefined ? { cards: n } : {}), ...(doorShut ? { knock: true } : {}) };
    try { room.setPresence({ live: { [HERE_KEY]: here } }); } catch { /* a closed room says nothing */ }
  }, [index.room, hereSession, doing, cardCount, doorShut]);
  const countCards = useCallback((n: number) => { const s = open?.opening.session; if (s) setCardCount((c) => (c?.session === s && c.n === n ? c : { session: s, n })); }, [open?.opening.session]);
  useEffect(() => {
    const room = index.room;
    if (!room || !hereSession) return;
    return () => { try { room.setPresence({ live: null }); } catch { /* a closed room says nothing */ } };
  }, [index.room, hereSession]);
  // Identify this mounted list without retaining a closed SDK room in the return cue.
  const listVisit = useMemo(() => ({}), [index.room]);

  /** The session open here now, and when the person last did something in this pane, for the other panes of Creative (panes.ts). */
  const openNow = useRef(open), usedAt = useRef(Date.now());
  openNow.current = open;
  /** To the list, with its form ready: the plus in the sidebar, and a session to begin. */
  const toList = () => { setCarry(null); setOffer(null); setOpen(null); setBack({ session: "", to: "title" }); };

  useEffect(() => {
    const collab = mini.collab;
    let mounted = true;
    let scope = collab?.scope();
    let waiting: ReturnType<typeof setTimeout> | undefined;
    let readings = 0;
    const openCards = (of: typeof scope) => {
      const owner = ownerOf(of), words = cards.open(owner), choices = openKept();
      const reading = words || choices ? Promise.all([words, choices]) : null;
      clearTimeout(waiting);
      setMine((m) => ({ person: owner?.person ?? "", ready: !reading, read: m.read + 1 }));
      if (!reading) return;
      const turn = ++readings;
      const ready = () => { if (mounted && turn === readings) setMine((m) => ({ ...m, ready: true, read: m.read + 1 })); };
      void reading.then(() => { clearTimeout(waiting); ready(); });
      // Storage that does not answer must not keep anyone out of a session.
      waiting = setTimeout(ready, UNFINISHED_WAIT_MS);
    };
    const offScope = collab?.onScope((next) => {
      const { key } = next;
      if (key !== scope?.key || next.self?.id !== scope?.self?.id) {
        offerReturnPress.current = null;
        setOfferReturnProblem(undefined);
        scope = next;
        openCards(next);
      }
      scope = next;
      setOpen(current => current?.scope === key ? current : null);
      setSent(current => current?.scope === key ? current : null);
      setLinked(current => current?.scope === key ? current : null);
      setCarry(current => current?.scope === key ? current : null);
      setBegin(current => current?.scope === key ? current : null);
      setHandoffProblem((p) => (p === LINK_WAITS ? undefined : p));
      setRefused(false);
    });
    openCards(scope);
    const leaving = () => { if (document.visibilityState === "hidden") cards.flush(); };
    const flush = () => cards.flush(true);
    document.addEventListener("visibilitychange", leaving);
    window.addEventListener("pagehide", flush);
    const handedIn = new Set<string>();
    const begun = new Set<string>();
    // A local receipt read can finish after a newer offer or explicit session reached this view.
    let delivery = 0;
    let accepted = 0;
    /** Whether a hand-off is to be offered now: once on this device, and not when a newer one is here already. */
    const offeredFirst = async (id: string): Promise<boolean> => {
      if (handedIn.has(id)) return false;
      handedIn.add(id);
      const order = ++delivery;
      let seen: string[] = [];
      try { seen = readSeen(await mini.kv.get(HANDOFF_SEEN_KEY)); } catch { /* this view still remembers it */ }
      if (!mounted || order < accepted || seen.includes(id)) return false;
      accepted = order;
      void Promise.resolve().then(() => mini.kv.set(HANDOFF_SEEN_KEY, addSeen(seen, id))).catch(() => undefined);
      return true;
    };
    const refuse = (why: string) => { setOffer(null); setAdding(null); setCarry(null); setOpen(null); setHandoffProblem(why); };
    const ask = (arrival: CardsArrival) => { setHandoffProblem(undefined); setOffer(null); setCarry(null); setAddState({}); setNow(Date.now()); setAdding({ ...arrival, n: ++sends.current }); };
    const deliver = async (params: unknown, how?: { initial?: boolean; id?: string; redelivered?: boolean; resume?: boolean }) => {
      // From another project (carry.ts): one that is old, used or malformed leaves the list as it is.
      if (hasCarry(params)) {
        const came = readCarry(params, Date.now()), at = collab?.scope().key;
        if (!came || at === undefined || !(await offeredFirst(came.id)) || collab?.scope().key !== at) return;
        setHandoffProblem(undefined); setOffer(null); setAdding(null);
        setCarry({ carry: came, scope: at, session: newSessionId(Date.now(), Math.random()) });
        return;
      }
      // Words and pages from any app (arrivals.ts). An intent carries no id, so one that comes with the view's first params, or
      // again, is checked against those already offered here; any other is a fresh press.
      const picture = readSentPicture(params), words = picture ? null : readSent(params, parseIntentBack);
      if (picture || words) {
        const id = sentId((() => { try { return mini.view.instance ?? ""; } catch { return ""; } })(), params);
        const order = ++delivery;
        let seen: string[] = [];
        try { seen = readSeen(await mini.kv.get(HANDOFF_SEEN_KEY)); } catch { /* it is offered */ }
        if ((how?.initial || how?.redelivered) && seen.includes(id)) return;
        const here = openNow.current ? undefined : collab?.scope().key;
        if (here !== undefined && await relay.pass(params, here)) { void Promise.resolve().then(() => mini.kv.set(HANDOFF_SEEN_KEY, addSeen(seen, id))).catch(() => undefined); return; }
        const from = picture ? (picture === "unreadable" ? (params as { from?: string }).from : picture.from) : words?.ok ? words.value.from : words?.from;
        // The installed apps name an app Mini does not know; asking is refused where Creative may not read them.
        const apps = from && !senderName(from) ? await Promise.resolve().then(() => mini.request("GET", APPS_PATH)).catch(() => null) : null;
        // A picture is drawn again here, small: that copy is all the session keeps of it.
        const blob = picture && picture !== "unreadable" ? pictureBlob(picture) : null, media = blob && await shrinkPicture(blob);
        if (!mounted || order < accepted) return;
        accepted = order;
        setCarry(null);
        void Promise.resolve().then(() => mini.kv.set(HANDOFF_SEEN_KEY, addSeen(seen, id))).catch(() => undefined);
        const value = picture ? (picture !== "unreadable" && media ? pictureArrival(picture, media, apps) : null) : words?.ok ? sentArrival(words.value, params, apps) : null;
        if (value?.cards.length) ask(value);
        else refuse(sentProblem(picture ? "picture" : !words || words.ok ? "empty" : words.reason, senderName(from, apps)));
        return;
      }
      const cards = readCardsArrival(params, Date.now());
      if (cards) {
        if (!cards.ok) refuse(cards.reason);
        else {
          // The hand-off's own id lets it be offered once, wherever that is: it is passed on before it is taken here.
          const here = openNow.current || how?.redelivered ? undefined : collab?.scope().key;
          if (here !== undefined && !handedIn.has(cards.id) && await relay.pass(params, here)) { handedIn.add(cards.id); return; }
          if (await offeredFirst(cards.id)) ask(cards.value);
        }
        return;
      }
      const arrival = readSessionArrival(params, Date.now());
      if (arrival) {
        // Said on the list, where nothing else covers it.
        if (!arrival.ok) { refuse(arrival.reason); return; }
        const h = arrival.value;
        if (!(await offeredFirst(h.id))) return;
        setCarry(null);
        const trail = trailOnNow.current ? sessionTrail(params) : null;
        // Keeping the session in step (Labs, sessionInStep.ts): what the Builder app was when it was sent.
        const outline = trailOnNow.current ? arrivalOutline(params) : null;
        // The screen in the session (Labs): the app's parts in page order, kept with the outline for a small sketch of the app.
        const screen = outline ? arrivalScreen(params) : null;
        // Review a sketch before it's built (Labs, sketchSession.ts): a screen drawn on a board, kept in the session for all to see.
        const sketch = trailOnNow.current ? arrivalSketch(params) : null;
        // The review follows the sketch into the app (Labs, reviewFollows.ts): the sketch's key, for when it is made into an app.
        const sketchKey = sketch ? arrivalSketchKey(params) : null;
        // Talk over the differences (Labs, talkOver.ts): cards about how the app differs from its sketch, to start with.
        const seeds = trailOnNow.current ? arrivalSeeds(params) : null;
        // Pick the talk up again (Labs, talkAgain.ts): the talk this frame had, to open again when it is still here.
        const talk = trailOnNow.current ? arrivalTalk(params) : null;
        setHandoffProblem(undefined); setOfferFailed(undefined); setAdding(null);
        setOffer({ ...h, ...(trail ? { trail } : {}), ...(outline ? { outline } : {}), ...(screen ? { screen } : {}), ...(sketch ? { sketch } : {}), ...(sketchKey ? { sketchKey } : {}), ...(seeds ? { seeds } : {}), ...(talk ? { talk } : {}) });
        return;
      }
      const invite = readInvite(params);
      if (invite && collab) {
        accepted = ++delivery;
        setCarry(null); setSent(null); setLinked({ session: invite.session, scope: collab.scope().key }); setRefused(false);
        return;
      }
      const opening = parseParams(params);
      if (opening && collab) {
        setCarry(null); setLinked(null);
        accepted = ++delivery;
        const next = { opening, scope: collab.scope().key };
        setOpen(next); setSent(next); setRefused(false);
        // A layout that comes back opens the session again, and not the card: that was shown when the link was pressed.
        const card = how?.resume ? null : cardAsked(params);
        setLand(card ? { session: opening.session, card } : null);
        // Leave as one motion (Labs, Trail; trailArrive.ts): a way back that says where it came from arrives with the session.
        const back = backArrived(params, trailOnNow.current);
        if (back) setArrived(back);
      } else if (typeof params === "object" && params !== null && "session" in params) setRefused(true);
      else {
        // Only the form is filled, and only by a press: a layout that comes back, or the same hand-off again, changes nothing.
        const asked = readBegin(params);
        if (!asked || !collab || how?.resume || (how?.id && begun.has(how.id))) return;
        if (how?.id) begun.add(how.id);
        accepted = ++delivery;
        setAdding(null); setLinked(null); setRefused(false); setHandoffProblem(undefined);
        toList();
        setBegin({ ...asked, scope: collab.scope().key });
      }
    };
    // Several panes of Creative (panes.ts): what is sent while this one shows the list goes to the one with an open session.
    const relay = paneRelay(mini, () => {
      const at = openNow.current;
      return at && !frameHidden() && at.scope === collab?.scope().key ? { scope: at.scope, used: usedAt.current } : null;
    }, (params) => { void deliver(params); try { mini.ui.focus(); } catch { /* it is offered all the same */ } });
    const offParams = mini.onViewParams(deliver);
    const touch = () => { usedAt.current = Date.now(); };
    window.addEventListener("pointerdown", touch, true); window.addEventListener("keydown", touch, true);
    return () => {
      mounted = false; offScope?.(); offParams(); relay.stop();
      window.removeEventListener("pointerdown", touch, true); window.removeEventListener("keydown", touch, true);
      clearTimeout(waiting);
      document.removeEventListener("visibilitychange", leaving);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  // A session offered by another app is offered over the list (Home), never over whichever session happens to be open: the
  // open one stays as it is, listed there, and comes back on Cancel.
  const home = !open || !!carry || !!offer;

  useEffect(() => { if (open || offer || carry || adding || linked) setBegin(null); }, [open, offer, carry, adding, linked]);

  // The list sorts by what is on now, so it needs the time; a minute is fine for that.
  useEffect(() => {
    if (!home) return;
    // Active means the shell shows this frame and the document is visible; a parked frame keeps no timer.
    return mini.activeInterval(() => setNow(Date.now()), 60_000, { immediate: true, resume: "always" });
  }, [home]);

  useEffect(() => {
    if (home) try { mini.ui.setTitle("Creative"); } catch { /* a host without titles */ }
  }, [home]);

  // A way back carries only the session, its title then and its kind (a task on Board keeps one for weeks). One the list already
  // has opens as it is listed, so an old link never puts back an old title or takes the times off. Schedule sends the times,
  // and those are the newest word on them.
  useEffect(() => {
    const room = index.room;
    if (!sent || !room || list.status === "loading" || room.scope.key !== sent.scope || mini.collab.scope().key !== sent.scope) return;
    setSent(null);
    const have = room.get(sent.opening.session)?.value;
    if (have && sent.opening.starts === undefined) {
      const { session } = sent.opening, { title, kind, starts, ends } = have;
      setOpen((o) => (o?.scope === sent.scope && o.opening.session === session ? { ...o, opening: { session, title, kind, ...(starts !== undefined && ends !== undefined ? { starts, ends } : {}) } } : o));
      return;
    }
    if (list.readOnly || sameSession(have, sent.opening)) return;
    const { session } = sent.opening;
    const rest = listedFields(sent.opening);
    // Listing the session is a convenience: when it cannot be written the session itself still opens, so say nothing.
    // The talk and the review travel with the board (talkAgain.ts, reviewFollows.ts): a listing's keys and app stay with it.
    const talk = talkKeyOf(have), review = reviewSketchOf(have), made = listedMadeOf(have), from = remixedFrom(have);
    listSession(room, session, { ...rest, by: have?.by ?? room.scope.self ?? ME, at: have?.at ?? Date.now(), ...(talk ? { talk } : {}), ...(review ? { review } : {}), ...(made ? { made: { project: made } } : {}), ...(from ? { from } : {}) }, have).catch(() => undefined);
  }, [sent, index.room, list.status, list.readOnly]);

  // Words left in a session that has gone from the list go too. Undo of a removal has its time: this looks once, on opening.
  useEffect(() => {
    const room = index.room;
    if (!mine.ready || sent || linked || !room || room.status !== "live" || list.status !== "live" || room.scope.key !== mini.collab.scope().key) return;
    if (cards.tidy(new Set(room.entries().map((e) => e.id)), open?.opening.session)) setMine((m) => ({ ...m, read: m.read + 1 }));
  }, [mine.ready, mine.read, index.room, list.status, sent, linked]);

  // What a session came to (cameTo.ts) is let go of when it leaves the list, once its Undo has passed, and all of it with the access.
  const listedIds = list.entries.map((e) => e.id).join("\n"), openId = open?.opening.session;
  const lookedThrough = useRef("");
  useEffect(() => {
    const room = index.room, key = room?.scope.key;
    if (!mine.ready || !room || !key || key !== mini.collab.scope().key) return;
    if (list.status === "access-removed") { tidyCameTo(key, new Set()); return; }
    if (sent || linked || list.status !== "live") return;
    const look = () => {
      if (room.status !== "live") return;
      lookedThrough.current = key;
      tidyCameTo(key, new Set(room.entries().map((e) => e.id)), openId);
    };
    if (lookedThrough.current !== key) { look(); return; }
    const t = setTimeout(look, UNDO_MS + 1000);
    return () => clearTimeout(t);
  }, [mine.ready, index.room, list.status, listedIds, openId, sent, linked]);

  // An invite opens the session the list knows by that id, as it is listed; one the list does not have is said on Home.
  useEffect(() => {
    const room = index.room;
    if (!linked || !room || list.status === "loading" || room.scope.key !== linked.scope || mini.collab.scope().key !== linked.scope) return;
    const info = room.get(linked.session)?.value;
    // Without a connection the list is only what this device kept, and a session started since is not in it: that is no reason to say
    // it has gone. It opens once the list has been read, unless the person goes somewhere else first.
    if (!info && list.status === "offline") { if (!linked.waited) setLinked({ ...linked, waited: true }); setOpen(null); setHandoffProblem(LINK_WAITS); return; }
    if (!info && linked.waited) {
      // Back online, a list is live a moment before it has been read.
      const t = setTimeout(() => setLinked((l) => (l === linked ? { session: l.session, scope: l.scope, ...(l.shared ? { shared: true } : {}) } : l)), LINK_READ_MS);
      return () => clearTimeout(t);
    }
    setLinked(null);
    if (!info) { setOpen(null); setHandoffProblem(linked.shared ? SHARED_GONE : INVITE_GONE); return; }
    setHandoffProblem(undefined);
    setOpen({ opening: { session: linked.session, title: info.title, kind: info.kind, ...(info.starts !== undefined ? { starts: info.starts } : {}), ...(info.ends !== undefined ? { ends: info.ends } : {}) }, scope: room.scope.key });
  }, [linked, index.room, list.status, list.entries]);
  const elsewhereNow = !!(offer || carry || adding);
  useEffect(() => {
    if (!open && !elsewhereNow) return;
    setLinked(null);
    setHandoffProblem((p) => (p === LINK_WAITS ? undefined : p));
  }, [open, elsewhereNow]);

  const sendHost = { request: (m: string, path: string) => mini.request(m, path), openView: (o: { app: string; view: string; params: unknown }) => mini.ui.openView(o as Parameters<typeof mini.ui.openView>[0]) };
  const openBack = async (back: Back | { app: TrailStop["from"]; params: Record<string, unknown> }) => {
    // Keep failure feedback in the offer that owns this press, not on the Home behind it.
    const forOffer = offer?.id;
    const press = {};
    offerReturnPress.current = press;
    setOfferReturnProblem(undefined);
    // Leave as one motion (Labs, Trail): the send-off on the press. No session is open here yet, so the way back names no place.
    const leaving = trailOnNow.current && back.app !== "agent" ? trailSendOff(back.app) : null;
    const sent = await sendTo(back.app, back.params, sendHost);
    if (!sent.ok) leaving?.cancel();
    if (forOffer && offerReturnPress.current === press && !sent.ok) setOfferReturnProblem({ offer: forOffer, message: sent.message });
  };
  const offerBlocked = index.error ? "The sessions here could not be opened, so a new one cannot be started. Close this, then press Try again." : !index.room || list.status === "loading" ? "Creative is still opening this workspace's sessions."
    : list.readOnly ? "You can only view the sessions here, so a new one cannot be started. Ask for edit access." : null;
  const startOffered = async (o: { title: string; kind: Kind; cards: string[]; seeds?: SeedCard[] }) => {
    const room = index.room, h = offer;
    if (!room || !h || offerBlocked) return;
    setOfferBusy(true); setOfferFailed(undefined);
    try {
      const session = newSessionId(Date.now(), Math.random());
      // The talk and the review travel with the board (Labs, talkAgain.ts, reviewFollows.ts): a talk's session is listed with its
      // key, a sketch's review with the sketch's key, so every device finds it.
      await room.update(session, { title: o.title, kind: o.kind, by: room.scope.self ?? ME, at: Date.now(), ...(trailOnNow.current && h.talk ? { talk: h.talk.key } : {}),
        ...(trailOnNow.current && h.sketch && h.sketchKey && !h.talk ? { review: h.sketchKey } : {}) });
      setStarted((m) => new Map(m).set(session, { from: APP_NAME[h.from], title: h.title, ...(h.back ? { back: h.back } : {}), cards: o.cards, ...(trailOnNow.current && o.seeds?.length ? { seeds: o.seeds } : {}) }));
      // Trail (Labs): the session keeps the path the work came by. Kept on this device; the session starts either way.
      const trail = h.trail;
      // Keeping the session in step (Labs): the new session is told what the app was then, so an update can say what changed.
      if (trailOnNow.current && trail?.length && h.outline) void keepArrivalOutline(mini.collab, session, h.outline, Date.now(), h.screen);
      if (trailOnNow.current && h.sketch) void keepSketch(mini.collab, session, h.title, h.sketch, Date.now(), h.sketchKey);
      if (trailOnNow.current && h.sketch && h.sketchKey) void keepSketchReviewIn(mini.kv, h.sketchKey, session);
      if (trailOnNow.current && h.talk) void keepTalkIn(mini.kv, h.talk.key, session);
      if (trailOnNow.current && trail?.length) {
        setBook((b) => {
          const next = keepTrail(b, { key: session, trail });
          void Promise.resolve().then(() => mini.kv.set(TRAIL_BOOK_KEY, next)).catch(() => undefined);
          return next;
        });
      }
      setOffer(null);
      setArrived(sessionArrived(h, trailOnNow.current));
      setOpen({ opening: { session, title: o.title, kind: o.kind }, scope: room.scope.key });
    } catch (e) {
      setOfferFailed(`The session could not be started: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setOfferBusy(false);
    }
  };
  // Pick the talk up again (Labs, talkAgain.ts): a talk this device started, still listed here, opens again in place of the sheet,
  // with only the new differences to add; one it cannot find is offered as a new session, as before.
  useEffect(() => {
    const room = index.room, h = offer, t = h?.talk;
    if (!h || !t || t.checked || !room || list.status === "loading") return;
    let live = true;
    // The talk travels with the board: the session listed with the key (the earliest), else the one this device's record names,
    // which then gets the key on its listing so other devices find it too.
    void talkSessionHere(mini.kv, t.key, room.entries()).then((session) => {
      const info = session ? room.get(session)?.value : undefined;
      if (!live) return;
      if (!session || !info || mini.collab.scope().key !== room.scope.key) { setOffer({ ...h, talk: { ...t, checked: true } }); return; }
      void listTalkOn(room, session, t.key);
      const seeds = seedsToAdd(h.seeds, t.add);
      setStarted((m) => new Map(m).set(session, { from: APP_NAME[h.from], title: h.title, ...(h.back ? { back: h.back } : {}), cards: [], ...(seeds.length ? { seeds } : {}) }));
      setOffer(null);
      setArrived(sessionArrived(h, trailOnNow.current));
      setOpen({ opening: { session, title: info.title, kind: info.kind, ...(info.starts !== undefined ? { starts: info.starts } : {}), ...(info.ends !== undefined ? { ends: info.ends } : {}) }, scope: room.scope.key });
    });
    return () => { live = false; };
  }, [offer, index.room, list.status]);
  // Where this frame went (Labs, reviewFollows.ts): a board's sketch sent again with a key that started a review, still listed here,
  // opens that review in place of the sheet; a key it cannot find is offered as a new review, as before. The review travels with the
  // board: the session listed with the key (the earliest), else the one this device's record names, which then gets the key on its
  // listing so other devices find it too.
  useEffect(() => {
    const room = index.room, h = offer, key = h?.sketchKey;
    if (!h || !key || h.talk || h.reviewChecked || !room || list.status === "loading") return;
    let live = true;
    void reviewSessionHere(mini.kv, key, room.entries()).then((session) => {
      const info = session ? room.get(session)?.value : undefined;
      if (!live) return;
      if (!session || !info || mini.collab.scope().key !== room.scope.key) { setOffer({ ...h, reviewChecked: true }); return; }
      void listReviewOn(room, session, key);
      setOffer(null);
      setArrived(sessionArrived(h, trailOnNow.current));
      setOpen({ opening: { session, title: info.title, kind: info.kind, ...(info.starts !== undefined ? { starts: info.starts } : {}), ...(info.ends !== undefined ? { ends: info.ends } : {}) }, scope: room.scope.key });
    });
    return () => { live = false; };
  }, [offer, index.room, list.status]);
  // What came from another project is written on the press alone: the cards first, then a new session's place in the list, so a try
  // that fails half way leaves nothing to find.
  const addCarried = async ({ title, into, cards }: CarryPress) => {
    const room = index.room, came = carry;
    if (!room || !came || came.busy || list.readOnly || list.status === "loading" || room.scope.key !== came.scope) return;
    const collab = mini.collab, here = () => mini.collab.scope().key === came.scope;
    if (!here()) return;
    const of = (o: { busy?: boolean; failed?: string }) => setCarry((c) => (c?.carry.id === came.carry.id ? { carry: c.carry, scope: c.scope, session: c.session, ...o } : c));
    of({ busy: true });
    try {
      const have = into === null ? undefined : room.get(into)?.value;
      if (into !== null && !have) throw new Error("That session is not on the list any more.");
      const session = into ?? came.session, by = room.scope.self ?? ME, at = Date.now(), { rules } = came.carry;
      const info: SessionInfo = have ?? { title, kind: came.carry.kind, by, at };
      // The same ids on a second try, so cards that did get there are not added twice.
      const made = carriedCards(cards, info.kind, by, at, (c) => `${came.carry.id}-${came.carry.cards.indexOf(c)}`);
      const ops = made.map((m) => ({ op: "set" as const, id: m.id, value: m.card as Item }));
      if (!have && rules && (rules.votes !== FREE_VOTES.votes || rules.hidden !== FREE_VOTES.hidden)) ops.push({ op: "set", id: RULES_ID, value: { t: "rules", votes: rules.votes, hidden: rules.hidden, by, at } });
      if (!have) ops.push(...shapeWrites(info.kind, came.carry.lanes, by, at).map((w) => ({ op: "set" as const, ...w })));
      if (ops.length > 0) await inSession(collab, came.scope, session, (o) => o.batch(ops));
      if (!have) await room.update(session, info);
      if (!here()) return;
      // Undo of a session that was started for this: off the list, unless somebody has renamed or planned it since.
      const forget = have ? undefined : async () => {
        const now = room.get(session)?.value;
        if (!now || now.title !== title || now.starts !== undefined || room.readOnly || !here()) return false;
        await room.remove(session);
        setOpen((o) => (o?.opening.session === session ? null : o));
        return true;
      };
      setCarried({ id: came.carry.id, session, at, made, ...(forget ? { forget } : {}) });
      setCarry(null); setLand(null);
      const { title: named, kind, starts, ends } = info;
      setOpen({ opening: { session, title: named, kind, ...(starts !== undefined && ends !== undefined ? { starts, ends } : {}) }, scope: came.scope, from: "home", listVisit });
    } catch (e) {
      of({ failed: `${into === null ? "The session could not be started" : "The cards could not be added"}: ${e instanceof Error ? e.message : String(e)}` });
    }
  };
  /** Trail (Labs): the chips of a path, each earlier stop opening the work there again by that app's own way back. */
  const trailView = (stops: readonly TrailStop[], here: string, people: readonly (TrailHere | undefined)[] = []) => (
    <Trail stops={stops.map((s, i) => ({ app: TRAIL_APP_NAME[s.from], icon: TRAIL_APP_ICON[s.from], title: s.title, where: TRAIL_HERE_WHERE[s.from], ...(people[i] ? { here: people[i] } : {}), ...(s.back ? { onOpen: () => { const b = s.back; if (b) void openBack({ app: s.from, params: b }); } } : {}) }))}
      here={{ app: "Creative", icon: TRAIL_APP_ICON.creative, title: here }} />
  );
  const offerTrail = trailOn && offer?.trail && offer.trail.length > 1 ? offer.trail : null;
  // Trail (Labs): Creative says who is in the sessions it has open, and the offer's trail asks who is at its stops now.
  useServeSessionHere(trailOn);
  // Feedback comes home (Labs, Trail): the cards of a review session a Builder app started go back to that app over
  // `work.feedback.creative` (feedbackLink.ts), read without joining the session. Off, nothing answers.
  // Every device knows where the app came from: Builder's `made` also puts the app on the session's listing (`list`).
  useServeSessionFeedback(trailOn, () => ({ collab: mini.collab, kv: mini.kv, listed: (s) => index.room?.get(s)?.value, sessions: () => index.room?.entries() ?? [], list: () => index.room }));
  // The talk finds its board everywhere (Labs, talkBoard.ts): Where this session is reads a listing's talk key from this list.
  useEffect(() => keepSessionListing((s) => index.room?.get(s)?.value), [index.room]);
  // New cards from the session (Labs, Trail; cardsLink.ts): a board made from a session asks for the cards added since.
  useServeSessionCards(trailOn, () => ({ collab: mini.collab, listed: (s) => index.room?.get(s)?.value }));
  // Live sessions at the top of Mini (Labs): while Creative is out of sight, the sessions on now wait as one entry in Mini's top band.
  const liveDoorOn = useLiveDoorLab(), frameAway = useFrameHidden();
  const doorScope = index.room?.scope.key ?? null;
  useLiveDoor({ on: liveDoorOn, entries: list.entries, ready: !!index.room && list.status !== "loading", scope: doorScope, me: index.room?.scope.self?.id,
    inSession: open && open.scope === doorScope ? open.opening.session : null, hidden: frameAway });
  // Live windows (Labs): a session's link pasted in a note becomes a small window on it, served from here while the lab is on.
  const liveWindowOn = useLiveWindowLab();
  useServeSessionGlance(liveWindowOn, () => ({ collab: mini.collab, listed: (s) => index.room?.get(s)?.value }));
  const offerHere = useStopsHere(offerTrail, trailOn);
  // The title the list holds now, so a rename shows on the session screen as soon as it is written.
  const listed = open ? list.entries.find((e) => e.id === open.opening.session)?.value : undefined;
  // Somebody took the session off the list while it is open here: it is kept as it was listed, so it can go back.
  const onList = useRef<{ session: string; scope: string; info: SessionInfo } | null>(null);
  if (open && listed) onList.current = { session: open.opening.session, scope: open.scope, info: listed };
  const was = onList.current, takenOff = open && !listed && list.status === "live" && index.room?.scope.key === open.scope && was?.session === open.opening.session && was.scope === open.scope ? was.info : null;
  const relist = useCallback(async () => {
    const room = index.room, o = onList.current;
    if (!room || !o || room.scope.key !== o.scope) throw new Error("The sessions here could not be opened.");
    if (!room.get(o.session)) await room.update(o.session, o.info);
  }, [index.room]);
  const title = listed?.title ?? takenOff?.title ?? open?.opening.title;
  const opening = useMemo(() => open && title !== undefined ? { ...open.opening, title } : null, [open, title]);
  const offerSheet = offer && (!offer.talk || offer.talk.checked) && (!offer.sketchKey || !!offer.talk || offer.reviewChecked) && (
    <StartOffer key={offer.id} offer={offer} sketched={!!offer.sketch} seeds={offer.seeds} trail={offerTrail ? trailView(offerTrail, offer.title, offerHere) : undefined} blocked={offerBlocked} failed={offerFailed} returnProblem={offerReturnProblem?.offer === offer.id ? offerReturnProblem.message : undefined} busy={offerBusy} onStart={(o) => { void startOffered(o); }}
      onBack={offer.back ? () => { const b = offer.back; if (b) void openBack(b); } : undefined} onCancel={() => setOffer(null)} />
  );

  // Add to a session (AddToSession.tsx): a new session is listed first, then its board, or that of the session chosen, takes them in.
  const addBlocked = index.error ? "The sessions here could not be opened, so nothing can be added. Close this, then press Try again." : !index.room || list.status === "loading" ? "Creative is still opening this workspace's sessions."
    : list.readOnly ? "You can only view the sessions here, so cards cannot be added. Ask for edit access." : null;
  const addCards = async (o: AddTo) => {
    const room = index.room, a = adding;
    if (!room || !a || addBlocked) return;
    const scope = room.scope.key, sent = { n: a.n, from: a.from, cards: o.cards };
    if (o.to !== null) {
      const at = choices.find((c) => c.session === o.to);
      if (!at) return;
      const { session, title, kind, starts, ends } = at;
      setAdding(null); setSentIn({ session, sent: { ...sent, lane: o.lane } });
      if (open?.opening.session !== session) setOpen({ opening: { session, title, kind, ...(starts !== undefined && ends !== undefined ? { starts, ends } : {}) }, scope, ...(open ? {} : { from: "home" as const, listVisit }) });
      return;
    }
    setAddState({ busy: true });
    try {
      const session = newSessionId(Date.now(), Math.random());
      await room.update(session, { title: o.title, kind: o.kind, by: room.scope.self ?? ME, at: Date.now() });
      if (a.from && a.title) setStarted((m) => new Map(m).set(session, { from: a.from, title: a.title, cards: [] }));
      setAdding(null); setAddState({});
      if (o.cards.length) setSentIn({ session, sent: { ...sent, lane: LANES[o.kind][0]?.id ?? "" } });
      setOpen({ opening: { session, title: o.title, kind: o.kind }, scope });
    } catch (e) {
      setAddState({ failed: `The session could not be started: ${e instanceof Error ? e.message : String(e)}` });
    }
  };
  const choices = useMemo(() => (adding ? sessionChoices(withoutArchived(listSessions(list.entries, now), shelf.shelf), open?.opening ?? null, now) : []), [adding, list.entries, shelf.shelf, open, now]);
  const addBack = adding?.back;
  const addSheet = adding && (
    <AddToSession key={adding.n} arrival={adding} choices={choices} now={now} blocked={addBlocked} busy={addState.busy} failed={addState.failed} returnProblem={addState.back}
      peek={(session) => peekSession(mini.collab, index.room?.scope.key ?? "", session)} onAdd={(o) => { void addCards(o); }} onCancel={() => setAdding(null)}
      onBack={addBack ? () => { setAddState({}); void openCardSource(addBack, sendHost).then((sent) => { if (!sent.ok) setAddState({ back: sent.message }); }); } : undefined} />
  );

  const carryHere = !!index.room && list.status !== "loading" && index.room.scope.key === carry?.scope;
  const carrySheet = carry && (
    <CarrySheet key={carry.carry.id} carry={carry.carry} scope={carryHere ? index.room?.scope ?? null : null} readOnly={carryHere && list.readOnly}
      blocked={index.error ? "The sessions here could not be opened, so nothing can be added." : carryHere ? null : "Creative is still opening the sessions here."}
      sessions={copyTargets(list.entries, "", now)} busy={carry.busy} failed={carry.failed} onAdd={(press) => { void addCarried(press); }} onCancel={() => setCarry(null)} />
  );

  // Live sessions from the Schedule (Labs, LiveTickets.tsx): tickets on the list, and a "starting now" bar over any screen.
  // "Go in" opens the session the way Schedule's own Join in Mini does, so the session's waiting room is the same.
  const aheadOn = useLiveAheadLab();
  const ahead = useLiveAhead(aheadOn);
  const goLive = (a: Ahead) => {
    let scope: string | undefined;
    try { scope = mini.collab.scope().key; } catch { scope = undefined; }
    if (!scope) return;
    const next = { opening: a.opening, scope, from: "home" as const };
    setCarry(null); setOffer(null); setOpen(next); setSent(next); setRefused(false);
  };
  const listedNow = useMemo(() => aheadOn ? new Set(listSessions(list.entries, now).now.map((r) => r.session)) : new Set<string>(), [aheadOn, list.entries, now]);
  const aheadSessions = useMemo(() => new Set(ahead.aheads.map((a) => a.opening.session)), [ahead.aheads]);
  // Once what was already said on this device is known, so a note someone put away does not come back for a moment.
  const startingNow = mine.ready && <StartingNow st={ahead} inSession={open && !offer && !carry ? open.opening.session : undefined} onGo={goLive} />;

  // The sessions as rows in Mini's sidebar (sideSessions.ts): a press opens one, the plus goes to the list with its title field ready.
  const listReady = !!index.room && list.status !== "loading" && list.status !== "closed";
  const sideList = useMemo(() => (listReady ? listSessions(list.entries, now) : null), [listReady, list.entries, now]);
  useSideSessions({
    list: sideList, shelf, scope: mine.ready ? index.room?.scope.key : undefined, open: open && !offer && !carry ? open.opening.session : null, elsewhere: carry ?? offer ?? linked ?? begin,
    onOpen: (opening) => { const scope = index.room?.scope.key; if (scope && scope === mini.collab.scope().key) { setCarry(null); setOffer(null); setOpen({ opening, scope, from: "home", listVisit }); } },
    onHome: toList,
  });

  // Mini's own discussion, faces and hand-over for the session on this screen; a teammate's opens as an invite link does.
  const listScope = index.room?.scope;
  useSharedSession(!home && listScope?.key === open?.scope ? list.entries.find((e) => e.id === open?.opening.session) : undefined,
    !!listScope && listScope.kind !== "personal" && mini.collab.scope().key === listScope.key, (session) => {
      if (session === null) { setOpen(null); setHandoffProblem(SHARED_GONE); return; }
      setSent(null); setRefused(false); setLinked({ session, scope: mini.collab.scope().key, shared: true }); setArrivedLook({ session });
    });
  const canRename = !!open && !!index.room && !list.readOnly && list.status !== "loading" && index.room.scope.key === open.scope;
  const rename = useCallback(async (next: string, base: string) => {
    const room = index.room;
    if (!room || !open || room.scope.key !== open.scope || mini.collab.scope().key !== open.scope) throw new Error("This session is not in the list of this workspace any more.");
    const { session } = open.opening;
    const rest = listedFields(open.opening);
    const have = room.get(session)?.value;
    // Against the title the edit started from, as a card edit is: a rename someone else made meanwhile is not overwritten.
    if (have) return room.patch(session, { title: next }, { ...have, title: base });
    return room.update(session, { ...rest, title: next, by: room.scope.self ?? ME, at: Date.now() });
  }, [index.room, open]);

  // The next one (nextSession.ts): from a session that has ended to the one after it, listed already or started here.
  const next = open && index.room?.scope.key === open.scope ? nextSession(list.entries, open.opening) : null;
  const goNext = async () => {
    const room = index.room, from = open?.opening;
    if (!room || !from || !open || room.scope.key !== open.scope || mini.collab.scope().key !== open.scope) throw new Error("This session is not in the list of this workspace any more.");
    // Read again at the press: a teammate may have started it a moment ago.
    let opening = nextSession(room.entries(), from), note: string | undefined;
    if (!opening) {
      const session = newSessionId(Date.now(), Math.random()), by = room.scope.self ?? ME, title = nextTitle(from.title, from.kind);
      if (!(await copySettings(mini.collab, from.session, session, by, from.kind))) note = NEXT_NO_RULES;
      const { seq, pending } = await room.update(session, { title, kind: from.kind, by, at: Date.now() });
      // Two who start it in the same moment: whoever was first on the list has it, and the other goes there too.
      const first = pending ? null : nextSession(room.entries().filter((e) => e.seq < seq), from);
      if (first) { note = undefined; await room.remove(session).catch(() => { /* an empty one more on the list */ }); }
      opening = first ?? { session, title, kind: from.kind };
    }
    const to = opening;
    // Only from the session it was pressed in: someone who has gone elsewhere meanwhile stays there, and finds it in the list.
    setOpen((o) => (o?.opening.session === from.session && o.scope === room.scope.key ? { opening: to, scope: o.scope, from: "home", listVisit, note } : o));
  };

  /** Another session of the list this one is in, read as it is now. */
  const openListed = (session: string) => {
    const room = index.room, info = room?.get(session)?.value;
    if (!room || !info || sessionProblem(info) !== null || room.scope.key !== open?.scope || mini.collab.scope().key !== open.scope) return;
    const { title, kind, starts, ends } = info;
    setOpen({ opening: { session, title, kind, ...(starts !== undefined ? { starts } : {}), ...(ends !== undefined ? { ends } : {}) }, scope: open.scope, from: "home", listVisit });
  };
  // Remix (Labs, RemixLine.tsx): a remix's cards go into its new room first, then the list names it with its credit line, so
  // the session never shows up empty in someone else's list. It opens at once, its cards dealing in.
  const remixOn = useRemixLab();
  const startRemix = useCallback(async (r: RemixStart) => {
    const room = index.room;
    if (!room || !open || room.scope.key !== open.scope || mini.collab.scope().key !== open.scope || list.readOnly) throw new Error("This workspace's sessions cannot be written here.");
    const session = newSessionId(Date.now(), Math.random());
    if (r.from.kind === r.kind) await copyLanes(mini.collab, r.from.session, session, index.room?.scope.self ?? ME, r.kind);
    await writeRemixCards(mini.collab, session, r.cards);
    await room.update(session, { title: r.title, kind: r.kind, by: { ...(room.scope.self ?? ME), from: r.from }, at: Date.now(), from: r.from });
    setOpen({ opening: { session, title: r.title, kind: r.kind }, scope: room.scope.key, remixed: true });
  }, [index.room, open, list.readOnly]);
  const openRemix = useCallback((session: string) => {
    const room = index.room;
    const info = room?.get(session)?.value;
    if (!room || !info || !open || room.scope.key !== open.scope) return;
    setOpen({ opening: { session, title: info.title, kind: info.kind, ...(info.starts !== undefined ? { starts: info.starts } : {}), ...(info.ends !== undefined ? { ends: info.ends } : {}) }, scope: room.scope.key, from: "home" });
  }, [index.room, open]);
  const remixHooks = useMemo((): RemixHooks | undefined => {
    if (!remixOn || !open || !index.room || index.room.scope.key !== open.scope) return undefined;
    return { entries: list.entries, me: (index.room.scope.self ?? ME).id, canStart: !list.readOnly && list.status !== "loading", start: startRemix, open: openRemix, arrived: !!open.remixed };
  }, [remixOn, open, index.room, list.entries, list.readOnly, list.status, startRemix, openRemix]);

  const origin = open ? started.get(open.opening.session) : undefined;
  const kept = trailOn && open ? trailFor(book, open.opening.session) : [];
  const leave = () => {
    if (!open) return;
    const current = open.listVisit === listVisit && mini.collab.scope();
    const returnedVisit = current && current.key === open.scope &&
      current.self?.id === index.room?.scope.self?.id ? listVisit : undefined;
    setBack({ session: open.opening.session, to: open.via === "form" ? "title" : undefined, listVisit: returnedVisit });
    setOpen(null); setLand(null); setArrivedLook(null);
  };
  // Tell me when it's live (Labs, LiveNotify.tsx): the same element on every screen, so it keeps listening as the person moves.
  const liveNotify = <LiveNotify here={open && !home ? open.opening.session : null} listed={(s) => index.room?.get(s)?.value}
    onHop={(o) => { const scope = index.room?.scope.key; setOffer(null); if (scope && scope === mini.collab.scope().key) setOpen({ opening: o, scope, from: "home", listVisit }); }} />;
  if (open && opening && !home && !mine.ready) return liveNotify;
  if (open && opening && !home && away?.session === open.opening.session) {
    return <>{liveNotify}<CalmAway why={away.why} title={opening.title} onBack={() => { setAway(null); leave(); }} onRetry={() => setAway(null)} /></>;
  }
  if (open && opening && !home) return <>{liveNotify}{startingNow}{addSheet}<SessionScope.Provider value={open.scope}>
    <Session key={JSON.stringify([mine.person, open.opening.session])} onAway={(why) => setAway({ session: open.opening.session, why })} opening={opening} enter={open.from === "home"} rename={canRename ? rename : undefined}
      origin={origin && {
        from: origin.from, text: `From ${origin.from}: ${origin.title}`, cards: origin.cards, ...(origin.seeds?.length ? { seeds: origin.seeds } : {}),
        ...(origin.back ? { back: origin.back } : {}),
      }}
      land={land?.session === open.opening.session ? land : undefined} onLanded={() => setLand(null)}
      arrivedLook={arrivedLook?.session === open.opening.session ? arrivedLook : undefined} onArrivedLook={() => setArrivedLook(null)}
      carried={carried?.session === open.opening.session ? carried : undefined} onCarried={() => setCarried(null)}
      trail={kept.length ? kept : undefined} sessions={list.entries} unsent={cards.unsent} unsaved={cards.unsaved}
      sent={sentIn?.session === open.opening.session ? sentIn.sent : undefined} onSent={() => setSentIn(null)}
      unlisted={takenOff ? relist : undefined} note={open.note} onward={next ? "open" : canRename ? "start" : undefined} onNext={goNext} onOpenSession={openListed}
      template={templated.get(open.opening.session)}
      onTemplated={() => setTemplated((m) => { if (!m.has(open.opening.session)) return m; const next = new Map(m); next.delete(open.opening.session); return next; })}
      onDoing={activityOn ? setDoing : undefined}
      onCards={activityOn ? countCards : undefined}
      onDoor={activityOn ? setDoorShut : undefined}
      remix={remixHooks}
      onSeeded={() => setStarted((m) => { const was = m.get(open.opening.session); return was?.cards.length || was?.seeds?.length ? new Map(m).set(open.opening.session, { ...was, cards: [], seeds: [] }) : m; })}
      onBack={() => {
        slideOut(document.querySelector("main.creative-app.session"));
        leave();
      }} />
  </SessionScope.Provider><TrailArrive arrival={trailOn ? arrived : null} target={sessionScreen} edge /></>;
  return (
    <>
    {liveNotify}
    {carrySheet}
    {offerSheet}
    {addSheet}
    {startingNow}
    <Home shelf={shelf} ahead={aheadOn ? <LiveTickets st={ahead} onGo={goLive} listedNow={listedNow} canPlan={!list.readOnly} /> : undefined} aheadSessions={aheadOn ? aheadSessions : undefined}
      begin={begin ?? undefined} onBegun={() => setBegin(null)}
      unfinished={unfinishedIn(cards.unsent, cards.unsaved)}
      room={index.room} live={activityOn && !welcomeOn} problem={handoffProblem} onDismissProblem={() => { setHandoffProblem(undefined); setLinked(null); }} state={list} error={index.error} onRetry={index.retry} now={now} refused={refused}
      back={open ? open.opening.session : back?.session} backTo={open ? undefined : back?.to}
      revealCappedReturn={!open && !offer && back?.listVisit === listVisit}
      onOpen={(opening, via, seed, note) => {
        const scope = index.room?.scope.key;
        if (!scope || scope !== mini.collab.scope().key) return;
        if (seed?.cards.length) setTemplated((m) => new Map(m).set(opening.session, seed));
        setOpen({ opening, scope, from: "home", via, listVisit, note });
      }} />
    </>
  );
}
