// Trail, end to end (docs/design/trail.md, "End to end"): one run through the whole documented chain with the real link and pure
// code of Canvas, Creative and Builder together, the real SDK link client (`makeLink`) in each app's frame and the real shell
// broker (`LinkBroker`) between them, bound by the apps' own manifests. Only the host is faked: each app's kv, the rooms
// (`mini.collab`, in memory), `mini.ui.openView` (each app's own `sendTo` runs against it) and the time.
//
// Where an app's own glue lives in a component or a hook (App.tsx, Session.tsx, `useServe…` in feedbackLink.ts and cardsLink.ts),
// this file repeats that glue in a few lines around the same pure functions, and says so where it does. The steps:
//
//   1. A Canvas frame drawn as a screen goes to Builder (`toBuilder` with `screen`); Builder reads it (`readPromptArrival`).
//   2. The sketch is reviewed before it's built (`toCreative` with `screen` and a sketch key); Creative keeps the key.
//   3. The review follows the sketch into the app: Builder tells Creative `made`; the session's cards come home to Builder.
//   4. Builder tells Canvas `made` and Updates: the frame is kept in step, it remembers the sketch, and `keptCompare` says how.
//   5. Talk it over (`toCreativeTalk`), then again: the same key, only the new difference in `add`.
//   5b. The talk travels with the board: the frame carries the key, so another device (kv of its own, the same board and list of
//       sessions) opens the same session, adds nothing, and its second press reuses the key; Builder's `talk-key` reads it too.
//       The talk finds its board everywhere: Creative on that device, whose Trail path knows no board, asks its own Canvas
//       `talk-board {key}` and its "Where this session is" shows the talk row with the board's name and Open, to the same frame.
//   6. How the talk is going: Canvas asks Creative `talk {key}` and gets counts.
//   6b. The talk in Where this app is: Builder asks Canvas `talkKey {project}`, then Creative `talk {key, back: true}`, and its
//       "Where this app is" panel lists the talk, whose Open opens that session in Creative.
//   6c. Live across apps: Canvas and Builder ask Creative `talk-live {key}`; a count only, from a room already open there.
//   6d. Live in the review too: Canvas asks `review-live {sketch}`, Builder `review-live {sketch, session}` for its review row.
//   6e. The review travels with the board: the frame carries the sketch's key and the review's session is listed with it, so on
//       device B (kv of its own, the same board and list of sessions) Canvas lists the review and Open opens the same session,
//       its live count comes from Creative there, and an app made from the frame on B takes the review over; Builder's review row
//       on B lists it and counts who is in it.
//   6f. Every device knows where the app came from: the review's listing names the app it followed into (`made: { project }`),
//       so on device C (kv of its own for Creative and Builder, no record of the review or the app) Creative answers Builder's
//       `notes` for that app and Builder's "Where this app is" lists the review session with Open, and Creative's "Where this
//       session is" shows "Made from the reviewed sketch" with Open to the app.
//   7. The board knows the session: Creative asks Canvas `boards {session}`; Canvas asks Creative's cards and says `older`.
//   8. Update from the session: Creative's Update link carries `inStep`; Canvas's `readInStepHint` takes it.
//
// Then, with the other apps not there (Say only what was confirmed): each app's Trail rows say plainly what the other app did not
// confirm, in the same shared words for the same situation, and nothing claims the other app's state.
//
// And over everything that crossed between the apps (every link message, call, answer and hand-off): no person's name, id,
// presence or vote, by a deny-list of keys and the values planted in the fixtures.
import { afterEach, describe, expect, it } from "vitest";
import { keepTrail, readTrailFrom, TRAIL_BOARD_NOT_CONFIRMED, TRAIL_REVIEW_NOT_CONFIRMED, TRAIL_REVIEW_STARTED, trailLiveHere, withTrail, withTrailFrom } from "@mini/kit";
import {
  serveWorkCards, serveWorkFeedback, workCardsSource, workFeedbackSource, workTalkLiveHere, type CollabRoomOptions, type Kv, type LinkProvider,
  type MiniCollab, type MiniLink, type WorkFeedbackSource, type WorkOutlineUpdate, type WorkUpdateCounts,
} from "@mini/sdk";
import { makeLink, parseLinkMessage } from "@mini/sdk/link";
import { personalCollabScope, type CollabScope } from "@mini/types";
import { LinkBroker, type BrokerApp, type BrokerFrame } from "./islandLink";
// Canvas
import { arrivalsFrom, readBoardFeedback, markBoardNote, sessionBoardsPane, talkBoardPane, talkBoardsOf, type BoardFeedbackPane } from "../../../../apps/canvas/src/feedbackLink";
import {
  arrivalOps, handoffId as canvasHandoffId, readBoardArrival, selectionOutline, sendTo as canvasSendTo, toBuilder as canvasToBuilder,
  toCreative as canvasToCreative, type CanvasBack,
} from "../../../../apps/canvas/src/handoff";
import { INSTEP_KEY, inStepPlan, keepInStep, readInStep } from "../../../../apps/canvas/src/boardInStep";
import { madeInOf, madeInOps } from "../../../../apps/canvas/src/madeIn";
import { isBox, transact, type BoxShape, type Doc, type DocOp, type ShapeId } from "../../../../apps/canvas/src/model";
import { sketchInStepPlan } from "../../../../apps/canvas/src/screenSketch";
import { readSessionBoards } from "../../../../apps/canvas/src/sessionBoards";
import { arrivalCardIds, keepSessionCards, readSessionCards as readCanvasSessionCards, SESSION_CARDS_KEY, sessionArrivalRecord, sessionArrivals } from "../../../../apps/canvas/src/sessionInStep";
import { frameWhere, liveOf as canvasLiveOf, talkState as canvasTalkState, whereLabel as canvasWhereLabel } from "../../../../apps/canvas/src/frameWhere";
import { readInStepHint, wantedFirst } from "../../../../apps/canvas/src/sessionUpdate";
import {
  frameReviewKey, keepSketchReviewIn as canvasKeepSketchReview, newSketchKey, reviewHere, reviewOps, sketchReviewIn,
} from "../../../../apps/canvas/src/sketchReview";
import { keptCompare } from "../../../../apps/canvas/src/sketchKept";
import { keepMade } from "../../../../apps/canvas/src/sketchMade";
import { selectionScreen } from "../../../../apps/canvas/src/sketchToApp";
import { Layout } from "../../../../apps/canvas/src/spatial";
import { frameTalkKey, readTalkKeyIn, talkAgainIn, talkOps, TALKS_KEY as CANVAS_TALKS_KEY } from "../../../../apps/canvas/src/talkAgain";
import { readTalkBoard } from "../../../../apps/canvas/src/talkBoard";
import { talkedLine } from "../../../../apps/canvas/src/talkGoing";
import { toCreativeTalk } from "../../../../apps/canvas/src/talkOver";
import { boardTrail, keepArrival, readBook as readCanvasBook, TRAIL_BOOK_KEY as CANVAS_TRAIL_BOOK } from "../../../../apps/canvas/src/trail";
import { backArrived as canvasBackArrived } from "../../../../apps/canvas/src/trailArrive";
// Creative
import { aboutLane } from "../../../../apps/creative/src/aboutPart";
import { askSession } from "../../../../apps/creative/src/askLink";
import { readSessionCards as readCreativeSessionCards, cardIdOf } from "../../../../apps/creative/src/cardsLink";
import { markSessionNote, readReviewLive, readSessionFeedback, readTalkLive, readTalkStatus } from "../../../../apps/creative/src/feedbackLink";
import { handoffId as creativeHandoffId, readBack as creativeReadBack, sendTo as creativeSendTo, toCanvas as creativeToCanvas } from "../../../../apps/creative/src/handoff";
import { appOutlineId, boardOf, isAppOutline, newSessionId, parseParams, validItem, type Card, type Item, type Kind, type SessionInfo, type Vote } from "../../../../apps/creative/src/model";
import {
  arrivalSketchKey, followSketch, keepSketchReviewIn as creativeKeepSketchReview, listedMadeOf, madeHere, readSketchReviews, reviewSessionHere, reviewSessionIn, reviewSketchOf,
  SKETCH_REVIEWS_KEY,
} from "../../../../apps/creative/src/reviewFollows";
import { updateSession } from "../../../../apps/creative/src/sessionInStep";
import { boardsAfter, MADE_FROM_SKETCH, sessionFacts, sessionWhere, talkStopOf, type SessionBoard } from "../../../../apps/creative/src/sessionWhere";
import { arrivalSketch, keepSketch as creativeKeepSketch, keptSketch } from "../../../../apps/creative/src/sketchSession";
import { arrivalTalk, keepTalkIn, seedsToAdd, talkSessionHere, talkSessionIn, unseenSeeds } from "../../../../apps/creative/src/talkAgain";
import { keepSessionListing, listedTalkKey, talkBoardAfter, talkBoardOf } from "../../../../apps/creative/src/talkBoard";
import { arrivalSeeds, type SeedCard } from "../../../../apps/creative/src/talkOver";
import { keepOpenRoom, openRoomEntries, openRoomOf, readBook as readCreativeBook, sessionTrail, TRAIL_BOOK_KEY as CREATIVE_TRAIL_BOOK } from "../../../../apps/creative/src/trail";
import { backArrived as creativeBackArrived } from "../../../../apps/creative/src/trailArrive";
// Builder
import { keepSketch as builderKeepSketch, madeArgs, markTold, missingParts, sketchFor, type SketchBook } from "../../../../apps/builder/src/core/arrivedSketch";
import { canvasOutline, readPromptArrival, screenOf, sendTo as builderSendTo, type AppSummary } from "../../../../apps/builder/src/core/handoff";
import { markReviewTold, reviewMadeArgs } from "../../../../apps/builder/src/core/reviewFollows";
import {
  actionWords, askReviewLive, askTalk, askTalkLive, liveOn, reviewKeyOf, reviewLiveAt, rowUpdated, talkAfter, talkState as builderTalkState, wherePlaces,
} from "../../../../apps/builder/src/core/whereItIs";
import { behindShort, behindWords, inStepSaid } from "../../../../apps/builder/src/core/inStep";

// ------------------------------------------------------------------ the people in the fixtures, who must never cross

/** A person in Creative's rooms and scope: her name and id are on her cards and votes, and must never leave Creative. */
const ASHA = { id: "u_asha_7f3k", name: "Asha Verma" };
/** Another person, whose vote is on a card and whose presence id sits in the room's presence. */
const BEN = { id: "u_ben_2m9q", name: "Ben Okafor" };
const PRESENCE_ID = "pr_9c41e7";
/** Keys that would carry a person, their presence or their votes. */
const DENY_KEYS = new Set(["by", "author", "who", "person", "people", "user", "userId", "self", "presence", "presenceId", "voter", "voters", "vote", "votes", "reactions", "hues"]);
const PLANTED = [ASHA.id, ASHA.name, BEN.id, BEN.name, PRESENCE_ID, "Asha", "Okafor"];

// ------------------------------------------------------------------ the faked host

/** One app's kv on this device, in memory. */
function memoryKv(): Kv & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  const copy = (v: unknown) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  return {
    data,
    get: async <T>(key: string) => copy(data.get(key)) as T | undefined,
    set: async (key: string, value: unknown) => { data.set(key, copy(value)); },
    delete: async (key: string) => { data.delete(key); },
  } as Kv & { data: Map<string, unknown> };
}

/** The rooms of one scope, in memory: every write goes through the room's own validator, and every open is recorded. */
function memoryCollab(scope: CollabScope) {
  const stores = new Map<string, Map<string, { value: unknown; at: number }>>();
  const opened: { name: string; presenceMs: number | undefined }[] = [];
  const store = (name: string) => { let s = stores.get(name); if (!s) { s = new Map(); stores.set(name, s); } return s; };
  const collab = {
    scope: () => scope,
    onScope: () => () => {},
    setMode: () => {},
    async room<T>(name: string, opts: CollabRoomOptions<T> = {}) {
      opened.push({ name, presenceMs: opts.presenceMs });
      const s = store(name);
      return {
        scope, status: "live", readOnly: false, capabilities: { canRead: true, canWrite: true },
        // Someone is in the room: the code must not read them out of here.
        presence: [{ id: PRESENCE_ID, name: BEN.name, hue: 3 }],
        get: (id: string) => { const e = s.get(id); return e ? { id, value: e.value, at: e.at } : undefined; },
        entries: () => [...s].map(([id, e]) => ({ id, value: e.value, at: e.at })),
        arrangement: () => new Map(),
        async update(id: string, value: unknown) {
          const problem = (opts.validate as ((id: string, v: unknown) => string | null) | undefined)?.(id, value);
          if (problem) throw new Error(problem);
          s.set(id, { value: JSON.parse(JSON.stringify(value)), at: Date.now() });
        },
        async batch(ops: { op: string; id: string; value?: unknown }[]) { for (const o of ops) if (o.op === "del") s.delete(o.id); else s.set(o.id, { value: o.value, at: Date.now() }); },
        subscribe: () => () => {},
        close() {},
      };
    },
  };
  return { collab: collab as unknown as MiniCollab, store, opened };
}

/** Everything that crossed between the apps in the run, for the privacy check at the end. */
const crossed: { what: string; data: unknown }[] = [];
const closers: (() => void)[] = [];
afterEach(() => { for (const c of closers.splice(0)) c(); crossed.length = 0; });

/**
 * The shell's link broker with each app as a frame: the app side is the real SDK client (`makeLink`) over a bridge that hands
 * each message to the broker the way the shell's message handler does (validated with `parseLinkMessage`), and the broker's posts
 * and commands back to it. Apps and their links come from the apps' own manifests.
 */
async function world() {
  const manifest = async (app: string) => (await import(`../../../../apps/${app}/manifest.json`)).default as BrokerApp & { provides?: BrokerApp["provides"] };
  const apps: BrokerApp[] = (await Promise.all(["canvas", "creative", "builder"].map(manifest))).map((m) => ({
    id: m.id, version: m.version, enabled: true, ...(m.provides ? { provides: m.provides } : {}), ...(m.consumes ? { consumes: m.consumes } : {}),
  }));
  const frames = new Map<string, BrokerFrame>();
  const broker = new LinkBroker({ now: () => Date.now(), apps: () => apps, frame: (id) => frames.get(id), schedule: (fn) => fn(), after: () => () => {} });
  const frame = (frameId: string, appId: string): MiniLink => {
    const listeners = new Map<string, Set<(m: Record<string, unknown>) => void>>();
    const handlers = new Map<string, (args: unknown) => unknown>();
    const f: BrokerFrame = {
      frameId, appId,
      post(m) { crossed.push({ what: `shell → ${appId}`, data: m }); for (const fn of [...(listeners.get(String(m.type)) ?? [])]) fn(m); },
      async command(name, args) {
        crossed.push({ what: `shell → ${appId} ${name}`, data: args });
        const h = handlers.get(name);
        if (!h) return { error: { code: "not_found", message: "no handler" } };
        try { const output = await h(args); crossed.push({ what: `${appId} answers ${name}`, data: output }); return { output }; }
        catch (e) { return { error: { code: (e as { code?: string }).code ?? "upstream_error", message: String(e) } }; }
      },
    };
    frames.set(frameId, f);
    const bridge = {
      on(type: string, fn: (m: Record<string, unknown>) => void) { let s = listeners.get(type); if (!s) { s = new Set(); listeners.set(type, s); } s.add(fn); return () => s?.delete(fn); },
      post(type: string, payload: Record<string, unknown> = {}) {
        const raw = { ...payload, mini: 1, type };
        crossed.push({ what: `${appId} → shell`, data: raw });
        const m = parseLinkMessage(raw);
        if (!m) return;
        if (m.type === "link.hello") broker.hello(f, m);
        else if (m.type === "link.call") void broker.call(frameId, m);
        else if (m.type === "link.bye") broker.bye(frameId, m.link, m.role);
        else if (m.type === "link.ping") broker.ping(frameId, m.link, m.role);
        else broker.publish(frameId, m);
      },
    };
    return makeLink(() => bridge as never, (name, fn) => { handlers.set(name, fn); return () => { handlers.delete(name); }; });
  };
  return { frame };
}

/** The apps installed here, as each app's `sendTo` asks the host; and what each opened, as `mini.ui.openView` was asked. */
const INSTALLED = [{ id: "dev.mini.canvas", enabled: true }, { id: "dev.mini.creative", enabled: true }, { id: "dev.mini.builder", enabled: true }];
const opened: { app: string; view: string; params: unknown }[] = [];
const host = {
  request: async () => INSTALLED,
  openView: (o: { app: string; view: string; params: unknown }) => { opened.push(o); crossed.push({ what: `open ${o.app}`, data: o.params }); },
};
const lastOpened = (app: string) => opened.filter((o) => o.app === app).at(-1)?.params;

// ------------------------------------------------------------------ the board

const shape = (o: Partial<BoxShape>): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 40, rot: 0, fill: "accent", stroke: "accent", ...o });
const F = "f:1" as ShapeId;
const inF = (pos: string) => ({ id: F, pos });
/** A screen drawn by hand on the board: the app's name, a field, a button, a second field, top to bottom. */
const drawn = (): Doc => new Map<ShapeId, BoxShape>([
  [F, shape({ kind: "frame", x: 0, y: 0, w: 360, h: 480, fill: "none", stroke: "neutral", text: "Tally" })],
  ["t:1" as ShapeId, shape({ kind: "text", parent: inF("V"), x: 20, y: 20, w: 300, fill: "none", stroke: "none", text: "Tally" })],
  ["r:1" as ShapeId, shape({ parent: inF("W"), x: 20, y: 80, fill: "none", stroke: "neutral", text: "Name" })],
  ["b:1" as ShapeId, shape({ parent: inF("X"), x: 20, y: 140, text: "Add" })],
  ["r:2" as ShapeId, shape({ parent: inF("Y"), x: 20, y: 200, fill: "none", stroke: "neutral", text: "Due date" })],
]);
const SKETCH = [{ k: "heading", t: "Tally" }, { k: "field", t: "Name" }, { k: "button", t: "Add" }, { k: "field", t: "Due date" }];

/** The app Builder made from the sketch: the field "Due date" left out, "Add" became "Add item", an "Export" button of its own. */
const APP: AppSummary = {
  name: "Tally", ask: "Make an app for Tally", project: "prj_tally",
  parts: [{ kind: "heading", text: "Tally" }, { kind: "field", text: "Name" }, { kind: "button", text: "Add item" }, { kind: "button", text: "Export" }],
};

describe("Trail, end to end", () => {
  it("walks the whole documented chain through Canvas, Creative and Builder's real link code, and nothing about people crosses", async () => {
    const { frame } = await world();
    const canvasLink = frame("f-canvas", "dev.mini.canvas");
    const creativeLink = frame("f-creative", "dev.mini.creative");
    const builderLink = frame("f-builder", "dev.mini.builder");

    // ---------------------------------------------------------------- the three apps on one device

    // Canvas: the shared board of a personal workspace, open here.
    const canvasScope = personalCollabScope("ws_1", { workspace: "Design team" });
    const canvasKv = memoryKv();
    const canvasRooms = memoryCollab(canvasScope);
    const boardKey = `${canvasScope.key}|`;
    let doc = drawn();
    let n = 0;
    const nextId = () => `z:${++n}` as ShapeId;
    /** The board's one commit (App.tsx `commit`): the ops in one step. */
    const commit = (ops: DocOp[]): boolean => { if (!ops.length) return true; doc = transact(doc, ops).doc; return true; };
    const layout = () => { const l = new Layout(doc); return { doc, tree: l.tree, bounds: (id: ShapeId) => l.bounds(id) }; };
    // App.tsx `inStepActs`, around the same pure functions (Keeping the board in step): the newest arrival from that app on the
    // board open here, a sketch kept in step by `sketchInStepPlan`, else its stickies by `inStepPlan`.
    const canvasUpdate = async (u: WorkOutlineUpdate, until: number): Promise<WorkUpdateCounts | null> => {
      const [book, records] = [readCanvasBook(await canvasKv.get(CANVAS_TRAIL_BOOK)), readInStep(await canvasKv.get(INSTEP_KEY))];
      const entry = arrivalsFrom(book, boardKey, u.project).at(-1);
      if (!entry || Date.now() > until) return null;
      const l = layout();
      const stepInput = { ...l, ids: entry.ids ?? [], key: entry.key, record: records.find((x) => x.key === entry.key) ?? null, outline: u.outline, nextId, now: Date.now() };
      const plan = sketchInStepPlan({ ...stepInput, ...(u.screen ? { screen: u.screen } : {}), editedAt: () => undefined }) ?? inStepPlan(stepInput);
      if (!plan) return null;
      commit(plan.ops);
      await canvasKv.set(INSTEP_KEY, keepInStep(records, plan.record));
      if (plan.frames.length || plan.titled) {
        const trail = entry.trail.map((stop, i) => (i === entry.trail.length - 1 && plan.titled ? { ...stop, title: u.outline.title } : stop));
        await canvasKv.set(CANVAS_TRAIL_BOOK, keepTrail(book, { key: entry.key, trail, ids: [...(entry.ids ?? []), ...plan.frames] }));
      }
      return { added: plan.added.length + plan.back.length, gone: plan.gone.length };
    };
    const canvasPane = (): BoardFeedbackPane => ({
      collab: canvasRooms.collab, kv: canvasKv, feedbackRoom: null, doc,
      update: canvasUpdate,
      // App.tsx `madeActs`: the made mark on the board open here, as one step.
      mark: (f, name, board, sketched) => {
        if ((board ?? null) !== null) return null;
        const ops = madeInOps(doc, f, name, Date.now(), sketched);
        return Promise.resolve(!ops.length ? !!madeInOf(doc.get(f)) : commit(ops));
      },
    });
    // `useServeBoardFeedback` (apps/canvas/src/feedbackLink.ts), its handlers as written there; `ask` is not wired here.
    const canvasCards = workCardsSource(canvasLink);
    let asking = 0;
    const served: LinkProvider[] = [];
    served.push(serveWorkFeedback(canvasLink, "canvas", {
      notes: (project) => readBoardFeedback(project, canvasPane()),
      answered: (a) => markBoardNote(a, canvasPane()),
      update: (u, until) => canvasPane().update?.(u, until) ?? null,
      screen: true,
      made: (m, until) => keepMade(m, canvasPane(), until),
      boards: async (session, until) => {
        asking++;
        try { return await readSessionBoards(session, sessionBoardsPane(canvasPane(), canvasCards), until); } finally { if (--asking === 0) canvasCards.rest(); }
      },
      talkKey: (project) => readTalkKeyIn(canvasPane().kv, project, talkBoardsOf(canvasPane())),
      talkBoard: (key) => readTalkBoard(key, talkBoardPane(canvasPane())),
    }));

    // Creative: a shared workspace with Asha in it, the sessions listed in its index.
    const creativeScope: CollabScope = { ...personalCollabScope("ws_1", { workspace: "Design team" }), self: ASHA };
    const creativeKv = memoryKv();
    const creativeRooms = memoryCollab(creativeScope);
    const sessions = new Map<string, SessionInfo>();
    const listed = (s: string) => sessions.get(s);
    const room = (session: string) => creativeRooms.store(`s.${session}`);
    const entries = (session: string) => [...room(session)].map(([id, e]) => ({ id, value: e.value }));
    /** A card as Session.tsx `add` writes it: by the person, in a lane, maybe about a part. */
    let cards = 0;
    const writeCard = (session: string, lane: string, text: string, about?: Card["about"], by = ASHA): string => {
      const id = `00000000-0000-4000-8000-${String(++cards).padStart(12, "0")}`;
      const card: Card = { t: "card", text, lane, by, at: Date.now(), ...(about ? { about } : {}) };
      expect(validItem(id, card)).toBeNull();
      room(session).set(id, { value: card, at: Date.now() });
      return id;
    };
    const vote = (session: string, card: string, by = BEN) => {
      const v: Vote = { t: "vote", card, by, at: Date.now() };
      room(session).set(`v.${card}.${by.id}`, { value: v, at: Date.now() });
    };
    // App.tsx `startOffered`, around the same pure functions: list the session, keep its sketch, key, talk and path.
    const startSession = async (params: unknown, title: string, kind: Kind): Promise<string> => {
      const session = newSessionId(Date.now(), Math.random());
      const sketch = arrivalSketch(params), sketchKey = sketch ? arrivalSketchKey(params) : null, talk = arrivalTalk(params);
      // The talk and the review travel with the board: a talk's session is listed with its key, a sketch's review with the sketch's.
      sessions.set(session, { title, kind, by: ASHA, at: Date.now(), ...(talk ? { talk: talk.key } : {}), ...(sketch && sketchKey && !talk ? { review: sketchKey } : {}) });
      const h = (params as { handoff: { title: string } }).handoff;
      if (sketch) await creativeKeepSketch(creativeRooms.collab, session, h.title, sketch, Date.now(), sketchKey);
      if (sketch && sketchKey) await creativeKeepSketchReview(creativeKv, sketchKey, session);
      if (talk) await keepTalkIn(creativeKv, talk.key, session);
      const trail = sessionTrail(params);
      if (trail?.length) await creativeKv.set(CREATIVE_TRAIL_BOOK, keepTrail(readCreativeBook(await creativeKv.get(CREATIVE_TRAIL_BOOK)), { key: session, trail }));
      return session;
    };
    // Session.tsx's starting cards: the seeded cards the session does not have yet, each in the lane a card about a part starts in.
    const seed = (session: string, seeds: readonly SeedCard[]) => {
      const kind = sessions.get(session)?.kind ?? "review";
      const fresh = unseenSeeds(seeds, entries(session));
      for (const s of fresh) writeCard(session, aboutLane(kind), s.text, s.about);
      return fresh;
    };
    // `useServeSessionFeedback` (apps/creative/src/feedbackLink.ts) and `useServeSessionCards` (cardsLink.ts), as written there.
    const sessionRows = () => [...sessions].map(([id, value]) => ({ id, value }));
    // App.tsx: the list of sessions' room, so Builder's `made` puts the app on the session's listing (a patch merged over it).
    const sessionList = {
      readOnly: false,
      get: (id: string) => { const v = sessions.get(id); return v ? { value: v } : undefined; },
      patch: async (id: string, fields: Partial<SessionInfo>) => { const v = sessions.get(id); if (v) sessions.set(id, { ...v, ...JSON.parse(JSON.stringify(fields)) }); },
    };
    const creativePane = () => ({ collab: creativeRooms.collab, kv: creativeKv, listed, sessions: sessionRows, list: () => sessionList });
    served.push(serveWorkFeedback(creativeLink, "creative", {
      notes: (project) => readSessionFeedback(project, { ...creativePane(), openEntries: openRoomEntries }),
      answered: (a) => markSessionNote(a, { ...creativePane(), openRoom: openRoomOf }),
      update: (u, until) => updateSession(u, until, { ...creativePane(), openRoom: openRoomOf }),
      screen: true,
      ask: (q, until) => askSession(q, until, { ...creativePane(), openRoom: openRoomOf }),
      reviewMade: (m, until) => followSketch(m, until, { ...creativePane(), openRoom: openRoomOf }),
      talk: (key, o) => readTalkStatus(key, { ...creativePane(), openEntries: openRoomEntries }, o),
      talkBack: true,
      // Live across apps (1.10): Creative's session screen is on screen here (not hidden).
      talkLive: (key) => readTalkLive(key, { ...creativePane(), openEntries: openRoomEntries }, { hidden: () => false }),
      // Live in the review too (1.11): the same, for the review a sketch was sent to, by the sketch's key.
      reviewLive: (ask) => readReviewLive(ask, creativePane(), { hidden: () => false }),
    }));
    served.push(serveWorkCards(creativeLink, (back) => readCreativeSessionCards(back, { ...creativePane(), openEntries: openRoomEntries })));

    // Builder: asks both, through the SDK's consumer source, as its working screen does.
    let sketches: SketchBook = [];
    const builder: WorkFeedbackSource = workFeedbackSource(builderLink);
    const canvasAsks = workFeedbackSource(canvasLink);
    const creativeAsks = workFeedbackSource(creativeLink);
    closers.push(() => { for (const s of served) s.close(); for (const s of [builder, canvasAsks, creativeAsks]) s.rest(); canvasCards.rest(); });

    // ---------------------------------------------------------------- 1. a frame drawn as a screen goes to Builder

    const src = layout();
    const screen = selectionScreen(src, [F]);
    expect(screen).toEqual(SKETCH);
    const outline = selectionOutline(src, [F], () => "Frame");
    if (!screen || !outline) throw new Error("the frame reads as a screen");
    const back: CanvasBack = { go: F };
    expect(await canvasSendTo("builder", canvasToBuilder(outline, canvasHandoffId(), Date.now(), back, screen), host)).toEqual({ ok: true });
    const first = readPromptArrival(lastOpened("dev.mini.builder"), Date.now(), { screen: true });
    expect(first).toMatchObject({ ok: true, value: { from: "canvas", title: "Tally", screen: SKETCH, back: { app: "canvas", params: { go: F } } } });
    expect(first?.ok && first.value.prefill).toBe("Make an app for \"Tally\". In this order, top to bottom:\n- Heading “Tally”\n- Field “Name”\n- Button “Add”\n- Field “Due date”");
    // No review yet, so no key travels with the sketch.
    expect(first?.ok && first.value.review).toBeUndefined();

    // ---------------------------------------------------------------- 2. the sketch is reviewed before it's built

    const sketchKey = newSketchKey();
    expect(await canvasSendTo("creative", canvasToCreative(outline, canvasHandoffId(), Date.now(), back, screen, sketchKey), host)).toEqual({ ok: true });
    await canvasKeepSketchReview(canvasKv, { board: boardKey, frame: F, sketchKey, at: Date.now(), title: "Tally" });
    // App.tsx `sendSelection`, around the same pure rule (`markReviewInRoom`): the frame carries the sketch's key on the board.
    commit(reviewOps(doc, F, sketchKey, { replace: true }));
    expect(frameReviewKey(doc.get(F))).toBe(sketchKey);
    const toReview = lastOpened("dev.mini.creative");
    expect(arrivalSketch(toReview)).toEqual(SKETCH);
    expect(arrivalSketchKey(toReview)).toBe(sketchKey);
    expect((toReview as { handoff: { kind: string; cards: string[] } }).handoff).toMatchObject({ kind: "review", cards: [] });
    const review = await startSession(toReview, "Tally", "review");
    expect(keptSketch(entries(review))).toMatchObject({ t: "sketch", from: "canvas", title: "Tally", screen: SKETCH, sketchKey });
    expect(readSketchReviews(await creativeKv.get(SKETCH_REVIEWS_KEY))).toEqual([{ sketchKey, session: review, at: expect.any(Number) }]);
    expect(reviewSketchOf(sessions.get(review))).toBe(sketchKey);
    // People review the sketch: a card about a part, a general card, and someone's vote.
    const dueCard = writeCard(review, aboutLane("review"), "Due date should be optional", { k: "field", t: "Due date" });
    writeCard(review, "good", "Clear and short");
    vote(review, dueCard);

    // "Make an app from this" on the same frame now carries the review's key.
    const keyNow = await sketchReviewIn(canvasKv, boardKey, F, frameReviewKey(doc.get(F)));
    expect(keyNow).toBe(sketchKey);
    expect(await canvasSendTo("builder", canvasToBuilder(outline, canvasHandoffId(), Date.now(), back, screen, keyNow), host)).toEqual({ ok: true });
    const arrival = readPromptArrival(lastOpened("dev.mini.builder"), Date.now(), { screen: true });
    if (!arrival?.ok) throw new Error("Builder reads the hand-off");
    expect(arrival.value.review).toEqual({ sketchKey });
    // Make it: the app is built and named; Builder keeps the sketch with it (App.tsx), and its note says what it left out.
    sketches = builderKeepSketch(sketches, {
      project: "prj_tally", at: Date.now(), title: arrival.value.title, screen: arrival.value.screen ?? [],
      ...(arrival.value.back?.app === "canvas" ? { back: arrival.value.back.params } : {}), ...(arrival.value.review ? { review: arrival.value.review } : {}),
    });
    // "Add" became "Add item": a rename is kept, so only "Due date" is missing.
    expect(missingParts(SKETCH as never, APP.parts)).toEqual([{ k: "field", t: "Due date" }]);

    // ---------------------------------------------------------------- 3. the review follows the sketch into the app

    const told = reviewMadeArgs(sketchFor(sketches, "prj_tally"), APP.name, screenOf(APP));
    expect(told).toEqual({ sketchKey, project: "prj_tally", name: "Tally", screen: screenOf(APP) });
    if (!told) throw new Error("Builder has a review to tell");
    expect(await builder.reviewMade(told)).toBe("made");
    sketches = markReviewTold(sketches, "prj_tally");
    expect(reviewMadeArgs(sketchFor(sketches, "prj_tally"), APP.name, screenOf(APP))).toBeNull();
    // The session is the app's review session now: it keeps the app's screen beside the sketch, and the device knows which app.
    const kept = room(review).get(appOutlineId("builder"))?.value;
    expect(isAppOutline(kept) && kept.screen).toEqual(screenOf(APP));
    expect(readSketchReviews(await creativeKv.get(SKETCH_REVIEWS_KEY))[0]?.made).toMatchObject({ project: "prj_tally", name: "Tally" });
    // Every device knows where the app came from: the listing names the app, Builder's own way back alone.
    expect(sessions.get(review)?.made).toEqual({ project: "prj_tally" });
    // A key Creative does not know reaches nothing.
    expect(await builder.reviewMade({ ...told, sketchKey: "zzzzzzzzzzzzzzzz" })).toBe("refused");
    // The cards people wrote on the sketch now come home to Builder, words only.
    const home = await builder.ask("prj_tally");
    // (Their order follows when each card was written, which the fixture doesn't pin to the millisecond.)
    expect(home.creative?.notes.map((x) => [x.text, x.part]).sort()).toEqual([["Clear and short", undefined], ["Due date should be optional", "Due date"]]);
    expect(home.creative?.place).toMatchObject({ title: "Tally", back: { session: review, kind: "review" } });

    // ---------------------------------------------------------------- 4. the board keeps the frame in step, and remembers the sketch

    const made = madeArgs(sketchFor(sketches, "prj_tally"), APP.name);
    expect(made).toEqual({ frame: F, project: "prj_tally", name: "Tally" });
    if (!made) throw new Error("Builder has a frame to tell");
    expect(await builder.made(made)).toBe("made");
    sketches = markTold(sketches, "prj_tally");
    expect(madeArgs(sketchFor(sketches, "prj_tally"), APP.name)).toBeNull();
    const frameNow = doc.get(F);
    expect(isBox(frameNow) && frameNow.madeIn).toMatchObject({ app: "builder", name: "Tally" });
    expect(isBox(frameNow) && frameNow.sketched).toEqual(SKETCH);
    // Nothing changed on the board yet, so there is nothing to compare.
    expect(keptCompare(doc, F)).toBeNull();
    // Builder's Update brings the board (and the review session) in step with the app. Before it, Builder's strip says only what
    // it sent (Say only what was confirmed); after it, what Canvas and Creative answered, in its own words.
    expect(behindShort(["canvas", "creative"])).toBe("Sent an older version to the board and the review session");
    expect(behindWords(["canvas", "creative"])).toBe("This app has changed since it was last sent to the board and the review session.");
    expect(await builder.screens("canvas")).toBe(true);
    const boardUpdated = await builder.update("prj_tally", canvasOutline(APP), "canvas", screenOf(APP));
    expect(boardUpdated).toEqual({ state: "updated", added: 2, gone: 2 });
    const sessionUpdated = await builder.update("prj_tally", canvasOutline(APP), "creative", screenOf(APP));
    // The session already had the app's screen (it came with `made` above), so Creative answers that nothing changed.
    expect(sessionUpdated).toEqual({ state: "updated", added: 0, gone: 0 });
    // BoardInStep.tsx `update`, around the same pure function: Canvas's and Creative's own answers, said as confirmed.
    expect(inStepSaid({ canvas: boardUpdated }).text).toBe("Board updated: 2 new, 2 not in the app now.");
    expect(inStepSaid({ canvas: boardUpdated, creative: sessionUpdated })).toEqual({ text: "Updated: board 2 new, 2 not in the app now; session up to date.", ok: true });
    // Creative's answer, not Builder's book, is what says the session already has this version.
    expect(inStepSaid({ creative: sessionUpdated })).toEqual({ text: "The review session already has this version.", ok: true });
    expect(rowUpdated("board", boardUpdated)).toEqual({ text: "Updated", ok: true });
    // The sketch it was made from is still what the frame remembers; the frame shows the app.
    expect(isBox(doc.get(F)) && (doc.get(F) as BoxShape).sketched).toEqual(SKETCH);
    const compared = keptCompare(doc, F);
    expect(compared?.counts).toEqual({ sketched: 4, same: 2, renamed: 1, missing: 1, added: 1 });
    expect(compared?.sketch.map((r) => [r.state, r.words])).toEqual([["same", "Tally"], ["same", "Name"], ["renamed", "Sketch: Add · Frame: Add item"], ["missing", "Due date"]]);
    expect(compared?.added.map((r) => [r.state, r.words])).toEqual([["added", "Export"]]);

    // ---------------------------------------------------------------- 5. talk it over, then again

    const talkCards1 = compared?.talk ?? [];
    expect(talkCards1.map((c) => c.text)).toEqual([
      "Sketch said “Add”, this frame says “Add item”", "Not in this frame now: the field “Due date”", "Only in this frame: the button “Export”",
    ]);
    const talk1 = await talkAgainIn(canvasKv, boardKey, F, talkCards1, undefined, false, frameTalkKey(doc.get(F)));
    if (!talk1) throw new Error("Canvas makes a talk");
    expect(talk1.mark.add).toBeUndefined();
    const nowScreen = selectionScreen(layout(), [F]);
    expect(await canvasSendTo("creative", toCreativeTalk(outline, canvasHandoffId(), Date.now(), back, nowScreen, talkCards1, talk1.mark), host)).toEqual({ ok: true });
    await talk1.keep();
    // App.tsx `sendSelection`, around the same pure rule (`markTalkInRoom`): the frame carries the talk's key on the board.
    commit(talkOps(doc, F, talk1.mark.key));
    expect(frameTalkKey(doc.get(F))).toBe(talk1.mark.key);
    const talkParams1 = lastOpened("dev.mini.creative");
    const t1 = arrivalTalk(talkParams1);
    expect(t1).toEqual({ key: talk1.mark.key });
    expect(await talkSessionIn(creativeKv, talk1.mark.key)).toBeNull();
    const talkSession = await startSession(talkParams1, "Talk: Tally", "review");
    expect(await talkSessionIn(creativeKv, talk1.mark.key)).toBe(talkSession);
    expect(seed(talkSession, arrivalSeeds(talkParams1) ?? []).map((s) => s.text)).toEqual(talkCards1.map((c) => c.text));
    // The app grows a "Share" button; the board is brought in step, and the frame has one more difference.
    const grown: AppSummary = { ...APP, parts: [...APP.parts, { kind: "button", text: "Share" }] };
    expect(await builder.update("prj_tally", canvasOutline(grown), "canvas", screenOf(grown))).toEqual({ state: "updated", added: 1, gone: 0 });
    const talkCards2 = keptCompare(doc, F)?.talk ?? [];
    expect(talkCards2).toHaveLength(4);
    const talk2 = await talkAgainIn(canvasKv, boardKey, F, talkCards2, undefined, false, frameTalkKey(doc.get(F)));
    expect(talk2?.mark).toEqual({ v: 1, key: talk1.mark.key, add: ["Only in this frame: the button “Share”"] });
    if (!talk2) throw new Error("Canvas picks the talk up");
    expect(await canvasSendTo("creative", toCreativeTalk(outline, canvasHandoffId(), Date.now(), back, selectionScreen(layout(), [F]), talkCards2, talk2.mark), host)).toEqual({ ok: true });
    await talk2.keep();
    // Creative (App.tsx): the talk is still here, so it opens again and adds only the new difference.
    const talkParams2 = lastOpened("dev.mini.creative");
    const t2 = arrivalTalk(talkParams2);
    expect(await talkSessionIn(creativeKv, t2?.key ?? "")).toBe(talkSession);
    const toAdd = seedsToAdd(arrivalSeeds(talkParams2), t2?.add);
    expect(toAdd).toEqual([{ text: "Only in this frame: the button “Share”", about: { k: "button", t: "Share" } }]);
    expect(seed(talkSession, toAdd)).toHaveLength(1);
    // Pressed again with nothing new: the same key, nothing to add, and the session gets nothing twice.
    const talk3 = await talkAgainIn(canvasKv, boardKey, F, talkCards2, undefined, false, frameTalkKey(doc.get(F)));
    expect(talk3?.mark).toEqual({ v: 1, key: talk1.mark.key, add: [] });
    expect(seed(talkSession, seedsToAdd(arrivalSeeds(talkParams2), talk3?.mark.add))).toEqual([]);

    // ---------------------------------------------------------------- 5b. the talk travels with the board

    // Another person's device: the same board and the same list of sessions, but Canvas and Creative there have kv of their own,
    // with no record of the talk. The frame's key on the board names the talk; Open sends it, adding nothing.
    const canvasKvB = memoryKv(), creativeKvB = memoryKv();
    const onB = await talkAgainIn(canvasKvB, boardKey, F, talkCards2, undefined, false, frameTalkKey(doc.get(F)));
    expect(onB?.mark).toEqual({ v: 1, key: talk1.mark.key, add: [] });
    if (!onB) throw new Error("device B finds the talk");
    expect(await canvasSendTo("creative", toCreativeTalk(outline, canvasHandoffId(), Date.now(), back, selectionScreen(layout(), [F]), talkCards2, onB.mark), host)).toEqual({ ok: true });
    await onB.keep();
    // Creative on device B (App.tsx): the session listed with that key opens; no start sheet, no second session.
    const tB = arrivalTalk(lastOpened("dev.mini.creative"));
    expect(await talkSessionIn(creativeKvB, tB?.key ?? "")).toBeNull();
    expect(await talkSessionHere(creativeKvB, tB?.key ?? "", sessionRows())).toBe(talkSession);
    expect(seed(talkSession, seedsToAdd(arrivalSeeds(lastOpened("dev.mini.creative")), tB?.add))).toEqual([]);
    // How the talk is going, asked on device B, is Creative's answer there.
    expect(await readTalkStatus(talk1.mark.key, { collab: creativeRooms.collab, kv: creativeKvB, listed, sessions: sessionRows })).toMatchObject({ started: true, cards: 4 });
    // A second press on device B reuses the key: still the same talk, nothing to add, the card words kept on B only.
    const onB2 = await talkAgainIn(canvasKvB, boardKey, F, talkCards2, undefined, false, frameTalkKey(doc.get(F)));
    expect(onB2?.mark).toEqual({ v: 1, key: talk1.mark.key, add: [] });
    expect(sessions.size).toBe(2);
    // Builder's talk row on a device whose Canvas never talked it over: the frame's key on the board answers `talk-key`.
    const bookOnly = memoryKv();
    await bookOnly.set(CANVAS_TRAIL_BOOK, await canvasKv.get(CANVAS_TRAIL_BOOK));
    expect(await bookOnly.get(CANVAS_TALKS_KEY)).toBeUndefined();
    expect(await readTalkKeyIn(bookOnly, "prj_tally", talkBoardsOf(canvasPane()))).toEqual({ key: talk1.mark.key });
    // The talk finds its board everywhere: device B is a shell of its own, its Canvas and Creative linked there. Canvas on B has the
    // shared board open (the same board, synced) and kv of its own; Creative on B has no Trail path for the session.
    const deviceB = await world();
    const canvasLinkB = deviceB.frame("f-canvas-b", "dev.mini.canvas"), creativeLinkB = deviceB.frame("f-creative-b", "dev.mini.creative");
    const canvasPaneB = (): BoardFeedbackPane => ({ collab: canvasRooms.collab, kv: canvasKvB, feedbackRoom: null, doc });
    served.push(serveWorkFeedback(canvasLinkB, "canvas", { notes: () => null, talkBoard: (key) => readTalkBoard(key, talkBoardPane(canvasPaneB())) }));
    const creativeAsksB = workFeedbackSource(creativeLinkB);
    // App.tsx: Where this session is reads a listing's talk key from the list of sessions open here.
    const closeListing = keepSessionListing((s) => sessions.get(s));
    closers.push(() => { creativeAsksB.rest(); closeListing(); });
    // SessionWhereChip.tsx `useSessionWhere`, around the same pure functions: the listing carries the key, the path knows no board.
    const keyB = listedTalkKey(talkSession);
    expect(keyB).toBe(talk1.mark.key);
    const pathB = readCreativeBook(await creativeKvB.get(CREATIVE_TRAIL_BOOK)).find((e) => e.key === talkSession)?.trail ?? [];
    expect(talkStopOf(pathB, true)).toBeNull();
    // Without the ask, device B has no talk row: the gap this closes.
    expect(sessionWhere({ session: talkSession, trail: pathB, ...sessionFacts("review", entries(talkSession)), talk: true })).toEqual([]);
    const answerB = await creativeAsksB.talkBoard(keyB ?? "");
    expect(answerB).toEqual({ state: "known", board: { name: "Design team", back: { go: F } } });
    const knownB = talkBoardAfter(null, talkSession, keyB ?? "", talkBoardOf(answerB));
    const placesB = sessionWhere({ session: talkSession, trail: pathB, ...sessionFacts("review", entries(talkSession)), talk: true, talkBoard: knownB });
    expect(placesB.map((r) => [r.kind, r.name, r.state, r.open?.label ?? null])).toEqual([["talk", "Design team", "The frame this talk is about · 0 of 4 cards done", "Open"]]);
    // Open goes to the same frame on the same board as device A's row, whose path knows the board.
    const pathA = readCreativeBook(await creativeKv.get(CREATIVE_TRAIL_BOOK)).find((e) => e.key === talkSession)?.trail ?? [];
    const rowA = sessionWhere({ session: talkSession, trail: pathA, ...sessionFacts("review", entries(talkSession)), talk: true }).find((r) => r.kind === "talk");
    const rowB = placesB[0];
    if (!rowB?.open || !rowA?.open) throw new Error("both devices offer Open");
    expect(rowB.open.params).toEqual(rowA.open.params);
    // Leave as one motion (SessionWhereChip.tsx): the row's way back also says where it came from, the session's title in words.
    const talkTitle = (sessions.get(talkSession) as SessionInfo).title;
    expect(await creativeSendTo(rowB.open.to, withTrailFrom(rowB.open.params, "creative", talkTitle), host)).toEqual({ ok: true });
    expect(lastOpened("dev.mini.canvas")).toEqual({ go: F, from: { app: "creative", place: talkTitle } });
    // Canvas (App.tsx `linkOpen`): the board opens at the frame, and the arrival is around it, saying where it came from.
    expect(canvasBackArrived(lastOpened("dev.mini.canvas"), true)).toMatchObject({ arrival: { from: "creative", place: talkTitle }, ids: [F] });
    expect(canvasBackArrived({ go: F }, true)).toBeNull();
    expect(frameTalkKey(doc.get(F))).toBe(keyB);
    // A key no frame on the board carries: Canvas says none, and there is no row.
    const noneB = await creativeAsksB.talkBoard("0000000000000000");
    expect(noneB).toEqual({ state: "none" });
    expect(talkBoardAfter(knownB, talkSession, "0000000000000000", talkBoardOf(noneB))).toBeNull();

    // ---------------------------------------------------------------- 6. how the talk is going

    const talkCardIds = [...room(talkSession)].filter(([, e]) => (e.value as Item).t === "card").map(([id]) => id);
    expect(talkCardIds).toHaveLength(4);
    // Someone settles one of them in "Works well".
    const settled = talkCardIds[0] as string;
    room(talkSession).set(settled, { value: { ...(room(talkSession).get(settled)?.value as Card), lane: "good" }, at: Date.now() });
    const going = await canvasAsks.talk(talk1.mark.key);
    expect(going).toEqual({ state: "started", cards: 4, done: 1 });
    expect(talkedLine(going)).toBe("Review started in Creative · 1 of 4 cards done");
    // Where this frame went says the same counts, in the same words Builder's Where this app is uses (6b).
    expect(canvasTalkState(going)).toBe("1 of 4 cards done");
    expect(await canvasAsks.talk("0000000000000000")).toEqual({ state: "none" });

    // ---------------------------------------------------------------- 6b. the talk in Where this app is

    // Builder (ui/talkHome.ts `useTalkHere`, around `askTalk`): Canvas names the talk about the frame the app was made from, by its
    // key alone; Creative says how it is going and its way back.
    expect(await builder.talkKey("prj_tally")).toEqual({ state: "known", key: talk1.mark.key });
    expect(await builder.talkKey("prj_other")).toEqual({ state: "none" });
    const builderTalk = await askTalk(builder, "prj_tally");
    expect(builderTalk).toEqual({ cards: 4, done: 1, back: { app: "creative", params: { session: talkSession, title: "Talk: Tally", kind: "review" } } });
    // Canvas still asks `talk` as 1.6 did, and gets counts only.
    expect(await canvasAsks.talk(talk1.mark.key)).toEqual({ state: "started", cards: 4, done: 1 });
    // App.tsx: the panel's rows, in order; the talk sits after the review session and before the sketch.
    const builderPlaces = wherePlaces({
      board: { sent: true, behind: false, answer: home.canvas }, session: { sent: true, behind: false, answer: home.creative },
      talk: builderTalk, sketch: sketchFor(sketches, "prj_tally"), notes: [], questions: [],
    });
    expect(builderPlaces.map((p) => p.kind)).toEqual(["board", "session", "talk", "sketch"]);
    const talkRow = builderPlaces.find((p) => p.kind === "talk");
    expect(talkRow).toMatchObject({ app: "creative", name: "Talk about the differences", state: "1 of 4 cards done", action: "open" });
    // One vocabulary: the same answer reads the same in Canvas's Where this frame went.
    expect(talkRow?.state).toBe(canvasTalkState(going));
    // The board and the session say what Builder sent there, not what they show now.
    expect(builderPlaces.slice(0, 2).map((p) => p.state)).toEqual(["Sent this version", "Sent this version"]);
    expect(talkRow && actionWords(talkRow)).toEqual({ text: "Open", label: "Open the talk about the differences in Creative" });
    // Open (App.tsx `openBack`): Builder's own `sendTo`, and Creative opens that very session.
    if (!talkRow?.back) throw new Error("the talk has a way back");
    // Leave as one motion (App.tsx `openBack`): the way back also says where it came from, the app's name in words.
    expect(await builderSendTo(talkRow.back.app, withTrailFrom(talkRow.back.params, "builder", APP.name), host)).toEqual({ ok: true });
    expect(parseParams(lastOpened("dev.mini.creative"))).toMatchObject({ session: talkSession, kind: "review" });
    expect(creativeBackArrived(lastOpened("dev.mini.creative"), true)).toMatchObject({ from: "builder", place: "Tally" });
    // A `from` that would carry anything more (a person) is no `from`: the session opens as before, with no moment.
    expect(readTrailFrom({ ...(lastOpened("dev.mini.creative") as object), from: { app: "builder", place: "Tally", by: ASHA.name } })).toBeNull();

    // ---------------------------------------------------------------- 6c. live across apps

    // Nobody has the talk's session open on this device's Creative: it cannot see who is there, and never opens the room to look
    // (that would put the person in it). Canvas and Builder show nothing more, and never say that nobody is there.
    const opensBefore = creativeRooms.opened.length;
    expect(await canvasAsks.talkLive(talk1.mark.key)).toEqual({ state: "unseen" });
    expect(await askTalkLive(builder, talk1.mark.key)).toBeNull();
    expect(creativeRooms.opened.length).toBe(opensBefore);
    // Asha has the session open here (Session.tsx keeps its room open); Ben is in it on his device, and Asha on another one too.
    const liveRoom = {
      scope: creativeScope, status: "live",
      presence: () => [{ id: BEN.id, name: BEN.name, hue: 3, session: PRESENCE_ID }, { id: ASHA.id, name: ASHA.name, hue: 1, session: "pr_asha_2" }],
    };
    const leaveRoom = keepOpenRoom(talkSession, liveRoom as unknown as Parameters<typeof keepOpenRoom>[1]);
    try {
      // A count, one per person: Asha (here and on her other device) and Ben. Only the key went; only the count came back.
      expect(await canvasAsks.talkLive(talk1.mark.key)).toEqual({ state: "known", here: 2 });
      const n = await askTalkLive(builder, talk1.mark.key);
      expect(n).toBe(2);
      // Canvas's mark and Builder's row say it in the same shared words.
      expect(canvasLiveOf({ talked: true, going, live: n })).toBe(2);
      expect(canvasWhereLabel(APP.name, n)).toBe("Made in Builder · Tally, Live in Creative · 2 here, see where this frame went");
      expect(liveOn({ kind: "talk" }, n)).toBe(2);
      expect(trailLiveHere(n)).toBe("Live in Creative · 2 here");
      // A key no talk has, or a session not listed here: nothing seen, nothing said.
      expect(await canvasAsks.talkLive("0000000000000000")).toEqual({ state: "unseen" });
      // The answers that crossed carry the count alone.
      const liveAnswers = crossed.filter((c) => JSON.stringify(c.data).includes("talk-live"));
      expect(liveAnswers.length).toBeGreaterThan(0);
    } finally { leaveRoom(); }
    // The session screen closed here: no count again, not "nobody".
    expect(await canvasAsks.talkLive(talk1.mark.key)).toEqual({ state: "unseen" });

    // ---------------------------------------------------------------- 6d. live in the review too

    // The review the sketch was sent to in step 2, asked by the sketch's key: Canvas keeps it with the frame on this device
    // (MadeMark.tsx reads it into the mark), and Builder with the app's sketch, alongside the session its review row names.
    expect(await sketchReviewIn(canvasKv, boardKey, F)).toBe(sketchKey);
    const builderReview = reviewLiveAt(builderPlaces, reviewKeyOf(sketchFor(sketches, "prj_tally"), "prj_tally"));
    expect(builderReview).toEqual({ sketch: sketchKey, session: review });
    // Nobody has the review open on this device's Creative: nothing seen, and no room opened to look.
    const opensBeforeReview = creativeRooms.opened.length;
    expect(await canvasAsks.reviewLive(sketchKey)).toEqual({ state: "unseen" });
    expect(await askReviewLive(builder, sketchKey, review)).toBeNull();
    expect(creativeRooms.opened.length).toBe(opensBeforeReview);
    // Asha has the review open here (Session.tsx), Ben is in it on his device.
    const reviewRoom = {
      scope: creativeScope, status: "live", entries: () => entries(review),
      presence: () => [{ id: BEN.id, name: BEN.name, hue: 3, session: PRESENCE_ID }],
    };
    const leaveReview = keepOpenRoom(review, reviewRoom as unknown as Parameters<typeof keepOpenRoom>[1]);
    try {
      expect(await canvasAsks.reviewLive(sketchKey)).toEqual({ state: "known", here: 2 });
      const n = await askReviewLive(builder, sketchKey, review);
      expect(n).toBe(2);
      // Builder's row naming another session (a later Get feedback) is not the sketch's review: nothing is counted for it.
      expect(await builder.reviewLive(sketchKey, talkSession)).toEqual({ state: "unseen" });
      // The talk's key is not a sketch's, and the sketch's key is not a talk's.
      expect(await canvasAsks.reviewLive(talk1.mark.key)).toEqual({ state: "unseen" });
      expect(await canvasAsks.talkLive(sketchKey)).toEqual({ state: "unseen" });
      // Canvas: the review's row says it; the mark, with nobody in the talk now, shows the review's count, one dot.
      const reviewWhere = { app: APP.name, project: "prj_tally", review: { title: "Tally", key: sketchKey }, talked: true, going, reviewLive: n };
      expect(frameWhere(reviewWhere).filter((r) => r.live !== undefined).map((r) => [r.place, r.live])).toEqual([["review", 2]]);
      expect(canvasLiveOf({ ...reviewWhere, live: null })).toBe(2);
      // With the talk live too, the mark keeps the talk's count, and each row its own.
      expect(canvasLiveOf({ ...reviewWhere, live: 3 })).toBe(3);
      // Builder: the review session's row, in the same shared words.
      expect(liveOn({ kind: "session" }, null, n)).toBe(2);
      expect(trailLiveHere(n)).toBe("Live in Creative · 2 here");
      expect(crossed.filter((c) => JSON.stringify(c.data).includes("review-live")).length).toBeGreaterThan(0);
    } finally { leaveReview(); }
    // The review closed here: no count again, not "nobody".
    expect(await canvasAsks.reviewLive(sketchKey)).toEqual({ state: "unseen" });

    // ---------------------------------------------------------------- 6e. the review travels with the board

    // Device B (5b): the same board and list of sessions, Canvas and Creative with kv of their own and no record of the review.
    // The frame still carries the sketch's key after Builder's Update brought it in step.
    expect(frameReviewKey(doc.get(F))).toBe(sketchKey);
    expect(await sketchReviewIn(canvasKvB, boardKey, F)).toBeNull();
    // MadeMark.tsx `useMadeMarks`, around the same pure rule: the board's key names the review; the name it was offered under stays
    // on device A, so B names it as a review kept without one, in the state the board says.
    const reviewOnB = reviewHere(null, frameReviewKey(doc.get(F)));
    expect(reviewOnB).toEqual({ key: sketchKey });
    expect(frameWhere({ app: APP.name, review: reviewOnB }).map((r) => [r.place, r.name, r.state, r.action?.label ?? null])).toEqual([
      ["app", "Tally", "Made from this frame", null], ["review", "Review of the sketch", "Sketch sent for review", "Open"],
    ]);
    // Open on device B (App.tsx `sendSelection` with `again`): the sketch again with the board's key.
    const keyOnB = await sketchReviewIn(canvasKvB, boardKey, F, frameReviewKey(doc.get(F)));
    expect(keyOnB).toBe(sketchKey);
    expect(await canvasSendTo("creative", canvasToCreative(outline, canvasHandoffId(), Date.now(), back, selectionScreen(layout(), [F]), keyOnB), host)).toEqual({ ok: true });
    // Opening again never moves the board's key.
    commit(reviewOps(doc, F, keyOnB ?? "", { replace: false }));
    expect(frameReviewKey(doc.get(F))).toBe(sketchKey);
    // Creative on device B (App.tsx): the session listed with the key opens; no start sheet, no second session. Without the
    // listing's key, B's own record knows nothing: the gap this closes.
    const openedOnB = arrivalSketchKey(lastOpened("dev.mini.creative"));
    expect(openedOnB).toBe(sketchKey);
    expect(await reviewSessionIn(creativeKvB, openedOnB ?? "")).toBeNull();
    expect(await reviewSessionHere(creativeKvB, openedOnB ?? "", sessionRows())).toBe(review);
    const sessionsBefore = sessions.size;

    // Device B's Creative serves `work.feedback.creative` there, as `useServeSessionFeedback` does (feedbackLink.ts): the list of
    // sessions is the same, the kv is B's own.
    const creativePaneB = () => ({ collab: creativeRooms.collab, kv: creativeKvB, listed, sessions: sessionRows, list: () => sessionList });
    served.push(serveWorkFeedback(creativeLinkB, "creative", {
      notes: (project) => readSessionFeedback(project, { ...creativePaneB(), openEntries: openRoomEntries }),
      reviewMade: (m, until) => followSketch(m, until, { ...creativePaneB(), openRoom: openRoomOf }),
      reviewLive: (ask) => readReviewLive(ask, creativePaneB(), { hidden: () => false }),
    }));
    const canvasAsksB = workFeedbackSource(canvasLinkB);
    const builderLinkB = deviceB.frame("f-builder-b", "dev.mini.builder");
    const builderB = workFeedbackSource(builderLinkB);
    closers.push(() => { canvasAsksB.rest(); builderB.rest(); });

    // "Make an app from this" on device B carries the review device A sent, read from the board.
    const madeOnB = await sketchReviewIn(canvasKvB, boardKey, F, frameReviewKey(doc.get(F)));
    expect(await canvasSendTo("builder", canvasToBuilder(outline, canvasHandoffId(), Date.now(), back, screen, madeOnB), host)).toEqual({ ok: true });
    const arrivalB = readPromptArrival(lastOpened("dev.mini.builder"), Date.now(), { screen: true });
    if (!arrivalB?.ok) throw new Error("Builder on B reads the hand-off");
    expect(arrivalB.value.review).toEqual({ sketchKey });
    // Builder on device B makes it (App.tsx): a sketch book of its own.
    let sketchesB: SketchBook = builderKeepSketch([], {
      project: "prj_tally_b", at: Date.now(), title: arrivalB.value.title, screen: arrivalB.value.screen ?? [],
      ...(arrivalB.value.back?.app === "canvas" ? { back: arrivalB.value.back.params } : {}), ...(arrivalB.value.review ? { review: arrivalB.value.review } : {}),
    });
    const toldB = reviewMadeArgs(sketchFor(sketchesB, "prj_tally_b"), APP.name, screenOf(APP));
    if (!toldB) throw new Error("Builder on B has a review to tell");
    // Creative on B finds the review by the listing's key; by B's own record alone, it could not.
    expect(await followSketch(toldB, Date.now() + 5000, { ...creativePaneB(), sessions: undefined })).toBe(false);
    expect(await builderB.reviewMade(toldB)).toBe("made");
    sketchesB = markReviewTold(sketchesB, "prj_tally_b");
    expect(readSketchReviews(await creativeKvB.get(SKETCH_REVIEWS_KEY))).toEqual([expect.objectContaining({ sketchKey, session: review, made: expect.objectContaining({ project: "prj_tally_b" }) })]);
    // Builder's Where this app is on B: the review session's row, with Open to that session, from Creative's own answer there.
    const homeB = await builderB.ask("prj_tally_b");
    expect(homeB.creative?.place).toMatchObject({ back: { session: review, kind: "review" } });
    const placesOnB = wherePlaces({
      board: { sent: false, behind: false, answer: null }, session: { sent: true, behind: false, answer: homeB.creative },
      sketch: sketchFor(sketchesB, "prj_tally_b"), notes: [], questions: [],
    });
    const sessionRowB = placesOnB.find((p) => p.kind === "session");
    expect(sessionRowB).toMatchObject({ app: "creative", action: "open", back: { app: "creative", params: { session: review } } });
    const reviewAtB = reviewLiveAt(placesOnB, reviewKeyOf(sketchFor(sketchesB, "prj_tally_b"), "prj_tally_b"));
    expect(reviewAtB).toEqual({ sketch: sketchKey, session: review });
    // Live on device B: nothing seen while nobody has the review open there; with it open on B, the count, on Canvas's mark and on
    // Builder's row alike.
    expect(await canvasAsksB.reviewLive(sketchKey)).toEqual({ state: "unseen" });
    const leaveReviewB = keepOpenRoom(review, { scope: creativeScope, status: "live", entries: () => entries(review), presence: () => [{ id: BEN.id, name: BEN.name, hue: 3, session: PRESENCE_ID }] } as unknown as Parameters<typeof keepOpenRoom>[1]);
    try {
      const onB = await canvasAsksB.reviewLive(sketchKey);
      expect(onB).toEqual({ state: "known", here: 2 });
      expect(frameWhere({ app: APP.name, review: reviewOnB, reviewLive: workTalkLiveHere(onB) }).find((r) => r.place === "review")?.live).toBe(2);
      const nB = await askReviewLive(builderB, sketchKey, review);
      expect(nB).toBe(2);
      expect(liveOn({ kind: "session" }, null, nB)).toBe(2);
    } finally { leaveReviewB(); }
    // Nothing started a second session anywhere.
    expect(sessions.size).toBe(sessionsBefore);
    // What the review travels on is the random key alone: on the frame, exactly { sketch }; on the listing, the key string.
    expect((doc.get(F) as BoxShape).review).toEqual({ sketch: sketchKey });
    expect((sessions.get(review) as SessionInfo).review).toBe(sketchKey);
    // The app made on B took the review over: the listing names B's app now, the same for every device.
    expect(sessions.get(review)?.made).toEqual({ project: "prj_tally_b" });

    // ---------------------------------------------------------------- 6f. every device knows where the app came from

    // Device C: the same list of sessions and rooms; Creative and Builder there with kv of their own, which never saw the review sent
    // or the app made. Builder there has the app B made (its project), but no sketch of it and no book of what it sent.
    const deviceC = await world();
    const creativeLinkC = deviceC.frame("f-creative-c", "dev.mini.creative"), builderLinkC = deviceC.frame("f-builder-c", "dev.mini.builder");
    const creativeKvC = memoryKv();
    const creativePaneC = () => ({ collab: creativeRooms.collab, kv: creativeKvC, listed, sessions: sessionRows, list: () => sessionList });
    served.push(serveWorkFeedback(creativeLinkC, "creative", { notes: (project) => readSessionFeedback(project, { ...creativePaneC(), openEntries: openRoomEntries }) }));
    const builderC = workFeedbackSource(builderLinkC);
    closers.push(() => builderC.rest());
    expect(readSketchReviews(await creativeKvC.get(SKETCH_REVIEWS_KEY))).toEqual([]);
    expect(creativeKvC.data.size).toBe(0);
    // Builder's Where this app is on C: the review session's row from Creative's answer there, which found it by the listing's app.
    const homeC = await builderC.ask("prj_tally_b");
    expect(homeC.creative?.place).toMatchObject({ title: "Tally", back: { session: review, kind: "review" } });
    expect(homeC.creative?.notes.map((x) => x.text).sort()).toEqual(["Clear and short", "Due date should be optional"]);
    const placesOnC = wherePlaces({
      board: { sent: false, behind: false, answer: null }, session: { sent: false, behind: false, answer: homeC.creative }, sketch: null, notes: [], questions: [],
    });
    expect(placesOnC.map((p) => [p.kind, p.name, p.state, p.action])).toEqual([["session", "Tally", "Sent here", "open"]]);
    expect(actionWords(placesOnC[0] ?? { kind: "session", app: "creative", name: "", action: null })?.label).toBe("Open Tally in Creative");
    expect(placesOnC[0]?.back).toEqual({ app: "creative", params: { session: review, title: "Tally", kind: "review" } });
    // No sketch on C, so no key to ask who is in the review by: nothing is claimed.
    expect(reviewLiveAt(placesOnC, reviewKeyOf(null, "prj_tally_b"))).toBeNull();
    // Creative's Where this session is on C (SessionWhereChip.tsx `keptFor`): no path, no record; the listing's app and the room's name.
    const madeOnC = madeHere(sessions.get(review), null);
    expect(madeOnC).toEqual({ project: "prj_tally_b", name: "" });
    const rowsOnC = sessionWhere({ session: review, trail: null, ...sessionFacts("review", entries(review)), made: madeOnC });
    expect(rowsOnC.map((r) => [r.kind, r.name, r.state, r.open?.label ?? null])).toEqual([["app", "Tally", MADE_FROM_SKETCH, "Open"]]);
    const openApp = rowsOnC[0]?.open;
    if (!openApp) throw new Error("the app row offers Open");
    expect(await creativeSendTo(openApp.to, openApp.params, host)).toEqual({ ok: true });
    expect(lastOpened("dev.mini.builder")).toMatchObject({ project: "prj_tally_b" });
    // Without the listing's app (an older listing): exactly as before on C, no row and no answer.
    const { made: _made, ...beforeMade } = sessions.get(review) as SessionInfo;
    expect(sessionWhere({ session: review, trail: null, ...sessionFacts("review", entries(review)), made: madeHere(beforeMade, null) })).toEqual([]);
    expect(await readSessionFeedback("prj_tally_b", { ...creativePaneC(), sessions: () => sessionRows().map((r) => (r.id === review ? { id: r.id, value: beforeMade } : r)) })).toBeNull();
    // Device A still finds the review for its own app by its own record, as before.
    expect((await builder.ask("prj_tally")).creative?.place).toMatchObject({ back: { session: review } });

    // ---------------------------------------------------------------- 7. the board knows the session

    // The talk's session is put on the board (Session.tsx "Put on a board", Canvas App.tsx `arrivalPut`).
    const talkInfo = sessions.get(talkSession) as SessionInfo;
    const talkTrail = readCreativeBook(await creativeKv.get(CREATIVE_TRAIL_BOOK)).find((e) => e.key === talkSession)?.trail ?? [];
    const valid = entries(talkSession).filter((e) => validItem(e.id, e.value) === null) as { id: string; value: Item }[];
    const putOn = withTrail(creativeToCanvas({ session: talkSession, title: talkInfo.title, kind: talkInfo.kind }, boardOf(valid, talkInfo.kind, "", false), false, creativeHandoffId(), Date.now(), (e) => cardIdOf(talkSession, e)), talkTrail);
    expect(await creativeSendTo("canvas", putOn, host)).toEqual({ ok: true });
    const onBoard = lastOpened("dev.mini.canvas");
    const read = readBoardArrival(onBoard, Date.now(), { screen: true });
    if (!read?.ok) throw new Error("Canvas reads the session");
    const l = layout();
    const placed = arrivalOps(read.value, { doc: l.doc, tree: l.tree, beside: { x: 0, y: 0, w: 360, h: 480 }, anchor: { x: 0, y: 0 }, nextId, source: "From Creative" });
    commit(placed.ops);
    const trail = boardTrail(onBoard);
    expect(trail?.map((s) => s.from)).toEqual(["canvas", "creative"]);
    await canvasKv.set(CANVAS_TRAIL_BOOK, keepArrival(readCanvasBook(await canvasKv.get(CANVAS_TRAIL_BOOK)), boardKey, read.value.id, placed.top, trail ?? []));
    const cardIds = arrivalCardIds(onBoard);
    if (!cardIds) throw new Error("the cards' ids came along");
    await canvasKv.set(SESSION_CARDS_KEY, keepSessionCards(readCanvasSessionCards(await canvasKv.get(SESSION_CARDS_KEY)), sessionArrivalRecord(`${boardKey}#${read.value.id}`, placed.ops, cardIds)));
    // As put: the board shows this session.
    const shown = await creativeAsks.boards(talkSession);
    expect(shown).toEqual({ state: "known", boards: [{ name: "Design team", older: false, back: { go: expect.any(String) } }] });
    // A new card in the session: the board shows an older version now.
    writeCard(talkSession, "question", "Who can export?");
    const older = await creativeAsks.boards(talkSession);
    expect(older).toMatchObject({ state: "known", boards: [{ name: "Design team", older: true }] });
    // Creative's chip (SessionWhereChip.tsx `boardsOf`): each way back read again by Creative's own rule.
    const boards: SessionBoard[] = older.state === "known" ? older.boards.flatMap((b) => {
      const ok = creativeReadBack("canvas", b.back)?.params;
      return ok ? [{ name: b.name, ...(b.older === undefined ? {} : { older: b.older }), back: ok }] : [];
    }) : [];
    const places = sessionWhere({ session: talkSession, trail: talkTrail, ...sessionFacts("review", entries(talkSession)), talk: true, boards });
    const row = places.find((p) => p.kind === "board");
    expect(row).toMatchObject({ name: "Design team", state: "Older version on the board", open: { label: "Update", to: "canvas" } });

    // ---------------------------------------------------------------- 8. update from the session

    const update = row?.open;
    if (!update) throw new Error("the row offers Update");
    expect(await creativeSendTo(update.to, update.params, host)).toEqual({ ok: true });
    const hintParams = lastOpened("dev.mini.canvas");
    expect(hintParams).toMatchObject({ go: boards[0]?.back.go, inStep: { v: 1, session: talkSession } });
    const hint = readInStepHint(hintParams);
    expect(hint).toEqual({ session: talkSession, board: null });
    // Canvas looks at that session's arrival first (App.tsx `findNews`).
    const arrivals = sessionArrivals(readCanvasBook(await canvasKv.get(CANVAS_TRAIL_BOOK)), boardKey);
    expect(wantedFirst(arrivals, hint?.session ?? null)[0]?.session).toBe(talkSession);
    // A hint with anything more, or without a link, is no hint.
    expect(readInStepHint({ ...(hintParams as object), inStep: { v: 1, session: talkSession, by: ASHA.name } })).toBeNull();
    expect(readInStepHint({ inStep: { v: 1, session: talkSession } })).toBeNull();

    // ---------------------------------------------------------------- privacy: nothing about people crossed

    // Every room another app's call opened was opened with presence off.
    for (const o of [...creativeRooms.opened, ...canvasRooms.opened]) expect(o, o.name).toMatchObject({ presenceMs: 0 });
    expect(crossed.length).toBeGreaterThan(50);
    const leaks: string[] = [];
    const walk = (v: unknown, path: string) => {
      if (typeof v === "string") { for (const p of PLANTED) if (v.includes(p)) leaks.push(`${path}: “${p}”`); return; }
      if (Array.isArray(v)) { for (const [i, x] of v.entries()) walk(x, `${path}[${i}]`); return; }
      if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (DENY_KEYS.has(k)) leaks.push(`${path}.${k}`); walk(x, `${path}.${k}`); }
    };
    for (const c of crossed) walk(c.data, c.what);
    // The fields the talk and the review travel on, which the board and the list of sessions sync to everyone: the random key alone.
    const KEY_ONLY = /^[A-Za-z0-9]{16}$/;
    for (const [id, s] of doc) for (const k of ["talk", "review"] as const) {
      const v = (s as Partial<Record<typeof k, Record<string, unknown>>>)[k];
      if (v === undefined) continue;
      walk(v, `board ${id}.${k}`);
      expect(Object.values(v).every((x) => typeof x === "string" && KEY_ONLY.test(x)), `board ${id}.${k}`).toBe(true);
      expect(Object.keys(v), `board ${id}.${k}`).toEqual([k === "talk" ? "key" : "sketch"]);
    }
    for (const [id, info] of sessions) for (const k of ["talk", "review"] as const) {
      if (info[k] === undefined) continue;
      walk(info[k], `listing ${id}.${k}`);
      expect(info[k], `listing ${id}.${k}`).toMatch(KEY_ONLY);
    }
    // The app a review became: Builder's own way back alone, exactly { project }, no name, person or card.
    const madeListed = [...sessions].filter(([, info]) => info.made !== undefined);
    expect(madeListed.length).toBeGreaterThan(0);
    for (const [id, info] of madeListed) {
      walk(info.made, `listing ${id}.made`);
      expect(Object.keys(info.made ?? {}), `listing ${id}.made`).toEqual(["project"]);
      expect(listedMadeOf(info), `listing ${id}.made`).toBe(info.made?.project);
      expect(JSON.stringify(info.made)).not.toContain(APP.name);
    }
    expect(leaks).toEqual([]);
    // The fixtures did hold them, so the check above could have failed.
    const held = JSON.stringify([...room(review).values(), ...room(talkSession).values(), creativeScope]);
    for (const p of [ASHA.name, ASHA.id, BEN.id]) expect(held).toContain(p);
  });

  it("with the other app not there, each app says what it could not confirm, in the same words, and claims nothing of it", async () => {
    // The three apps' frames on the real broker, but nobody serves `work.feedback`: Canvas and Creative are closed, older, or have
    // their lab off. Only the asking side runs, through the real SDK sources, which give up after a short wait (as when late).
    const { frame } = await world();
    const wait = { timeoutMs: 40 };
    const canvasAsks = workFeedbackSource(frame("f-canvas", "dev.mini.canvas"), wait);
    const creativeAsks = workFeedbackSource(frame("f-creative", "dev.mini.creative"), wait);
    const builder = workFeedbackSource(frame("f-builder", "dev.mini.builder"), wait);
    closers.push(() => { for (const s of [canvasAsks, creativeAsks, builder]) s.rest(); });
    const KEY = "a1b2c3d4e5f6g7h8";
    const SESSION = "s1-talk";
    const TALK_BACK = { session: SESSION, title: "Talk: Tally", kind: "review" };

    // Canvas: a frame made into Tally, its sketch sent for review and talked over from this device; Creative gives no answer.
    const going = await canvasAsks.talk(KEY);
    expect(going).toEqual({ state: "absent" });
    expect(talkedLine(going)).toBe(TRAIL_REVIEW_NOT_CONFIRMED);
    const frameRows = frameWhere({ app: "Tally", project: "prj_tally", review: { title: "Tally" }, talked: true, going, kept: "Keeps 3 of 4 sketched parts" });
    expect(frameRows.map((r) => [r.place, r.state, r.action?.label ?? null])).toEqual([
      ["app", "Made from this frame", "Open"],
      ["review", "Sketch sent for review", "Open"],
      ["talk", "Creative review not confirmed", "Open"],
      ["kept", "Keeps 3 of 4 sketched parts", "Compare"],
    ]);
    // Live across apps: no answer is not "nobody is there". The mark and the talk's row say nothing more.
    const live = await canvasAsks.talkLive(KEY);
    expect(live).toEqual({ state: "absent" });
    expect(canvasWhereLabel("Tally", canvasLiveOf({ talked: true, going, live: workTalkLiveHere(live) }))).toBe("Made in Builder · Tally, see where this frame went");
    expect(frameWhere({ app: "Tally", talked: true, going, live: workTalkLiveHere(live) }).some((r) => r.live !== undefined)).toBe(false);
    expect(await askTalkLive(builder, KEY)).toBeNull();
    // Live in the review too: the same for the review of the sketch, by its key; no answer shows nothing on its row or the mark.
    const inReview = await canvasAsks.reviewLive(KEY);
    expect(inReview).toEqual({ state: "absent" });
    const reviewKnown = { app: "Tally", review: { title: "Tally", key: KEY }, talked: true, going, live: workTalkLiveHere(live), reviewLive: workTalkLiveHere(inReview) };
    expect(canvasLiveOf(reviewKnown)).toBeNull();
    expect(frameWhere(reviewKnown).some((r) => r.live !== undefined)).toBe(false);
    expect(await askReviewLive(builder, KEY, SESSION)).toBeNull();

    // Builder: Creative counted the talk when the working screen opened; now Canvas (and Creative) give no answer.
    expect(await builder.talkKey("prj_tally")).toEqual({ state: "absent" });
    const now = await askTalk(builder, "prj_tally");
    expect(now).toBeUndefined();
    const before = { cards: 4, done: 1, back: { app: "creative" as const, params: TALK_BACK } };
    const builderRows = wherePlaces({
      board: { sent: true, behind: true, answer: null }, session: { sent: true, behind: false, answer: null },
      talk: talkAfter(before, now), sketch: null, notes: [], questions: [],
    });
    expect(builderRows.map((p) => [p.kind, p.name, p.state, p.action])).toEqual([
      ["board", "The board", "Sent an older version", "update"],
      ["session", "The review session", "Sent this version", null],
      ["talk", "Talk about the differences", "Creative review not confirmed", "open"],
    ]);
    // The talk's Open still works, through the way back Creative gave before.
    const builderTalk = builderRows.find((p) => p.kind === "talk");
    expect(builderTalk && actionWords(builderTalk)).toEqual({ text: "Open", label: "Open the talk about the differences in Creative" });
    // Builder's strip under the app's name (AroundThisApp.tsx): what this device sent the board, never what the board shows; and
    // Update, pressed with nobody serving it, says the board and the session are not confirmed, in the kit's words, with one Update.
    const stripLine = behindShort(["canvas", "creative"]);
    expect(stripLine).toBe("Sent an older version to the board and the review session");
    const outlineNow = { title: "Tally", groups: [{ title: "Buttons", items: ["Add item"] }] };
    const pressed = { canvas: await builder.update("prj_tally", outlineNow, "canvas"), creative: await builder.update("prj_tally", outlineNow, "creative") };
    expect(pressed).toEqual({ canvas: { state: "absent" }, creative: { state: "absent" } });
    const stripSaid = inStepSaid(pressed);
    expect(stripSaid).toEqual({
      text: `${TRAIL_BOARD_NOT_CONFIRMED}. ${TRAIL_REVIEW_NOT_CONFIRMED}.`, ok: false, hint: "Canvas and Creative didn't answer. Open them and press Update again.",
    });
    expect(inStepSaid({ canvas: pressed.canvas }).text).toBe(TRAIL_BOARD_NOT_CONFIRMED);
    expect(inStepSaid({ creative: pressed.creative }).text).toBe(TRAIL_REVIEW_NOT_CONFIRMED);
    // Where this app is's row says the same for its own Update.
    expect(rowUpdated("board", pressed.canvas)).toEqual({ text: TRAIL_BOARD_NOT_CONFIRMED, ok: false });
    expect(rowUpdated("session", pressed.creative)).toEqual({ text: TRAIL_REVIEW_NOT_CONFIRMED, ok: false });
    // Never asked, never known: no row at all.
    expect(wherePlaces({ board: { sent: false, behind: false, answer: null }, session: { sent: false, behind: false, answer: null }, talk: talkAfter(null, now), sketch: null, notes: [], questions: [] })).toEqual([]);

    // Creative: Canvas named the boards that show the session when it opened; now it gives no answer.
    const boardsNow = await creativeAsks.boards(SESSION);
    expect(boardsNow).toEqual({ state: "absent" });
    // SessionWhereChip.tsx `boardsOf`, around the same pure function: no answer is no list.
    const list: SessionBoard[] | null = boardsNow.state === "known" ? [] : null;
    const named = boardsAfter(null, SESSION, [{ name: "Design team", older: true, back: { go: "f:3" } }, { name: "Copy of the board", back: { go: "f:7", board: "canvas.copy.abc" } }]);
    const known = boardsAfter(named, SESSION, list);
    expect(known?.confirmed).toBe(false);
    const sessionRows = sessionWhere({
      session: SESSION, trail: [{ from: "canvas", title: "Launch board", at: 1, back: { go: "f1:2" } }], boards: known?.list ?? null, boardsConfirmed: known?.confirmed ?? true,
    });
    expect(sessionRows.map((r) => [r.kind, r.name, r.state, r.open?.label ?? null])).toEqual([
      // The board the session came from is also the shared board Canvas named: one row, its own words kept.
      ["board", "Launch board", "This session started here · Canvas board not confirmed", "Open"],
      ["board", "Copy of the board", "Canvas board not confirmed", "Open"],
    ]);
    expect(TRAIL_BOARD_NOT_CONFIRMED).toBe("Canvas board not confirmed");
    // The talk finds its board everywhere: Canvas named the talk's board before; now it gives no answer. The row keeps its Open and
    // says Canvas did not confirm it; with nothing named before, no row.
    const talkBoardNow = await creativeAsks.talkBoard(KEY);
    expect(talkBoardNow).toEqual({ state: "absent" });
    const talkNamed = talkBoardAfter(null, SESSION, KEY, { name: "Design team", back: { go: "f:1" } });
    const talkRows = sessionWhere({ session: SESSION, talk: true, talkBoard: talkBoardAfter(talkNamed, SESSION, KEY, talkBoardOf(talkBoardNow)) });
    expect(talkRows.map((r) => [r.kind, r.name, r.state, r.open?.label ?? null])).toEqual([["talk", "Design team", TRAIL_BOARD_NOT_CONFIRMED, "Open"]]);
    expect(sessionWhere({ session: SESSION, talk: true, talkBoard: talkBoardAfter(null, SESSION, KEY, talkBoardOf(talkBoardNow)) })).toEqual([]);

    // One vocabulary: the same situation reads the same in Canvas and Builder.
    expect(canvasTalkState(going)).toBe(builderTalkState({ unconfirmed: true }));
    expect(canvasTalkState({ state: "started" })).toBe(builderTalkState({}));
    expect(builderTalkState({})).toBe(TRAIL_REVIEW_STARTED);
    expect(canvasTalkState({ state: "started", cards: 4, done: 4 })).toBe(builderTalkState({ cards: 4, done: 4 }));

    // Nothing claims the other app's state: no counts, no start, no version it shows, no "talked over".
    const said = [talkedLine(going), ...frameRows, ...builderRows, ...sessionRows, ...talkRows, stripLine, behindWords(["canvas", "creative"]), stripSaid.text, stripSaid.hint ?? ""]
      .map((r) => (typeof r === "string" ? r : r.state));
    for (const w of said) expect(w, w).not.toMatch(/talked over|cards? done|Review started|\bshows?\b|Older version on the board|isn't open|already has|updated|told/i);
  });
});
