// Team highlights (Labs): one open PDF and the team's shared space (model.ts says what is in it). Finds out on this device
// whether a teammate shares highlights in this same file, keeps what this person shares as it is in their study, and holds
// what this device remembers about it. Nothing is written to the space before `start`, but for a reply the person sends.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, type CollabScope } from "@mini/sdk";
import { sha256Hex } from "../review";
import { onTop } from "../stored";
import type { DocState, ReaderSession } from "../session";
import { cannotAdd, addExcerpt, excerptId, readStudy, type Excerpt } from "../study/model";
import type { StudyApi } from "../study/useStudy";
import { chapterAt } from "../reading/queries";
import {
  fits, freshOf, keptKey, leftovers, markId, news, plan, readKept, readShares, readTeam, remember, replyId, replyValue, sameWords, seenIds, shareId, shareValue, stopOps,
  toShare, type Entry, type Fresh, type Kept, type Op, type Share, type TeamDoc, type TeamMark,
} from "./model";
import { useSpace } from "./useSpace";

/** A bigger file is not read whole just to be recognised. */
export const MAX_FILE = 100 * 1024 * 1024;
/** How long changes settle before they are sent: a note being typed is not a write for every word. */
const SETTLE_MS = 500;

export interface TeamDeps {
  scope: CollabScope;
  session: ReaderSession;
  s: DocState;
  study: StudyApi;
  tell(text: string): void;
  say(text: string): void;
}

export interface TeamState {
  me: string;
  /** The team's name, for a sentence. */
  where: string;
  team: TeamDoc;
  /** Whose highlights show; undefined while the person has not said and does not share. */
  view: "everyone" | "mine" | undefined;
  /** What this device remembers about this document has been read. */
  known: boolean;
  /** This person may write in the space, and it has been read. */
  canWrite: boolean;
  /** The space is open, and this person may only look. */
  readOnly: boolean;
  offline: boolean;
  /** This computer sends the highlights made on it. */
  here: boolean;
  /** Highlights that found no space, and whether the last sending failed. */
  left: number;
  failed: boolean;
  tooBig: boolean;
  /** The person's own highlights that would go, were they all shared now. */
  mine: number;
  /** Other documents this person shares highlights in. */
  others: Share[];
  /** What teammates added since this person last looked, on this device. Empty while only their own show. */
  fresh: readonly Fresh[];
  looked(ids: readonly string[]): void;
  setView(v: "everyone" | "mine"): void;
  start(all: boolean): Promise<void>;
  /** Stop sharing this document, or another one of mine. False when the connection dropped: it stops once that is back. */
  stop(doc?: string): Promise<boolean>;
  retry(): void;
  reply(to: string, text: string): Promise<void>;
  unreply(id: string): Promise<void>;
  /** Keep a teammate's highlight as one's own. */
  copy(m: TeamMark): void;
  has(m: TeamMark): boolean;
  myEntry(e: Excerpt): string;
}

const NOTHING_NEW: readonly Fresh[] = [];

/** What went wrong, in words for the person. Anything else is said by whoever asked. */
export class TeamError extends Error {}
export const FULL = (where: string): string => `${where} has no space for these. Stop sharing highlights in a document you are done with, then try again.`;
const isFull = (e: unknown): boolean => (e as { collabCode?: string } | null)?.collabCode === "collab_too_large";
const readKv = (key: string, workspace: string): Promise<unknown> => mini.kv.get(key, workspace);

export function useTeamMarks(p: TeamDeps): TeamState {
  const { scope, session, s, study } = p;
  const me = scope.self?.id ?? "", workspace = scope.workspaceId, where = (scope.label.project || scope.label.workspace || "this workspace").trim();
  const latest = useRef(p);
  latest.current = p;
  const { space, at } = useSpace(scope.key);
  const entries = at.entries as Entry[];
  const live = at.status === "live", canWrite = !!space && !at.readOnly && (live || at.status === "offline");
  const gen = s.generation, ready = s.status === "ready", size = ready ? session.size() : null;

  // ---- is it the same file? ------------------------------------------------------------------------------------------
  // Worked out here, and only when somebody shares a file of exactly this size or the person asks to share this one.
  const [print, setPrint] = useState<{ gen: number; doc: string } | null>(null);
  const reading = useRef<{ gen: number; doc: Promise<string> }>();
  const fingerprint = useCallback((): Promise<string> => {
    const g = session.state.generation;
    if (reading.current?.gen !== g) {
      const run = { gen: g, doc: session.bytes().then(sha256Hex) };
      reading.current = run;
      run.doc.catch(() => { if (reading.current === run) reading.current = undefined; });
    }
    return reading.current.doc;
  }, [session]);
  const shares = useMemo(() => readShares(entries), [entries]);
  const tooBig = size !== null && size > MAX_FILE;
  const wanted = size !== null && !tooBig && shares.some((x) => x.size === size);
  useEffect(() => {
    if (!wanted) return;
    let on = true;
    fingerprint().then((doc) => { if (on && session.state.generation === gen) setPrint({ gen, doc }); }, () => { /* Not read: nobody's highlights show, as with a file nobody shares. */ });
    return () => { on = false; };
  }, [wanted, gen, fingerprint]);
  const doc = ready && print?.gen === gen ? print.doc : null;
  const team = useMemo(() => readTeam(entries, doc, me, s.pages), [entries, doc, me, s.pages]);

  // ---- what this device remembers ------------------------------------------------------------------------------------
  const [held, setHeld] = useState<{ doc: string; kept: Kept } | null>(null);
  const kept = held && held.doc === doc ? held.kept : null;
  const now = useRef({ doc, storedAt: study.storedAt, pages: s.pages });
  now.current = { doc, storedAt: study.storedAt, pages: s.pages };
  const writes = useRef<Promise<unknown>>(Promise.resolve()), asked = useRef(0);
  const keep = useCallback((d: string, fn: (k: Kept) => Kept): Promise<void> => {
    const mine = ++asked.current;
    const run = writes.current.then(async () => {
      let next: Kept = {};
      await onTop(mini.kv, keptKey(scope.key, d), workspace, (raw) => { next = fn(readKept(raw)); return { v: 1, ...next }; });
      // One asked for after it shows already, and answers for both.
      if (mine === asked.current && (now.current.doc === d || now.current.doc === null)) setHeld({ doc: d, kept: next });
    });
    writes.current = run.catch(() => {});
    return run;
  }, [scope.key, workspace]);
  // Read again when my share comes or goes: another Reader here may have started or stopped it.
  useEffect(() => {
    if (!doc) return;
    let on = true;
    // After any write on its way, so an older answer never lands on a newer one.
    void writes.current.then(() => readKv(keptKey(scope.key, doc), workspace)).then((v) => readKept(v), () => ({})).then((k: Kept) => { if (on) setHeld({ doc, kept: k }); });
    return () => { on = false; };
  }, [doc, team.mine, scope.key, workspace]);
  const setView = useCallback((view: "everyone" | "mine") => {
    const d = now.current.doc;
    if (!d) return;
    setHeld((h) => ({ doc: d, kept: { ...(h?.doc === d ? h.kept : {}), view } }));
    void keep(d, (k) => ({ ...k, view })).catch(() => { /* It holds until this PDF is closed. */ });
  }, [keep]);

  // ---- keeping what is shared as it is here --------------------------------------------------------------------------
  const [left, setLeft] = useState(0);
  const [failed, setFailed] = useState(false);
  const busy = useRef(0), tidying = useRef(false), again = useRef(false);
  /** The last writes tried, so that a refused one, or one that another person keeps undoing, is not sent over and over. */
  const tried = useRef("");
  const [turn, setTurn] = useState(0);
  const tidy = useCallback(async (r: NonNullable<typeof space>) => {
    if (tidying.current) { again.current = true; return; }
    tidying.current = true;
    try {
      const { doc: d, storedAt, pages } = now.current;
      const ops: Op[] = leftovers(r.entries(), me);
      let after: string[] | undefined;
      if (d && storedAt) {
        const share = readKept(await readKv(keptKey(scope.key, d), workspace)).share;
        if (busy.current) return;
        if (share && r.get(shareId(me, d))?.by !== me) {
          // Stopped from another computer, or by someone clearing the space: nothing here goes on sending.
          await keep(d, ({ share: _gone, ...k }) => k);
        } else if (share) {
          // From storage and not from what is on screen: another Reader may have kept a highlight this one has not heard of.
          const excerpts = readStudy(await readKv(storedAt.key, storedAt.workspace), pages).excerpts;
          const todo = plan(r.entries(), me, d, excerpts, share);
          ops.push(...todo.ops);
          setLeft(todo.left);
          const all = [...new Set([...share.sent, ...todo.sent])];
          // Before they go: a highlight that is out there and not in this list could never be taken back.
          if (all.length > share.sent.length) await keep(d, (k) => (k.share ? { ...k, share: { ...k.share, sent: all } } : k));
          if (todo.sent.length < all.length) after = todo.sent;
        }
      }
      const sig = JSON.stringify(ops);
      if (!ops.length || sig === tried.current || busy.current || r.status === "closed" || r.readOnly) return;
      tried.current = sig;
      await r.batch(ops);
      setFailed(false);
      if (d && after) { const sent = after; await keep(d, (k) => (k.share ? { ...k, share: { ...k.share, sent } } : k)); }
    } catch { if (r.status !== "closed") setFailed(true); }
    finally {
      tidying.current = false;
      if (again.current) { again.current = false; setTurn((n) => n + 1); }
    }
  }, [me, scope.key, workspace, keep]);
  useEffect(() => { tried.current = ""; }, [live]);
  useEffect(() => { setLeft(0); setFailed(false); }, [doc]);
  useEffect(() => {
    if (!space || !live || at.readOnly) return;
    const t = setTimeout(() => { if (!busy.current) void tidy(space); }, SETTLE_MS);
    return () => clearTimeout(t);
  }, [space, live, at.readOnly, entries, study.study, study.storedAt, doc, kept?.share?.since, turn, tidy]);
  const retry = useCallback(() => { tried.current = ""; setFailed(false); setTurn((n) => n + 1); }, []);

  // ---- what the person asks for --------------------------------------------------------------------------------------
  const spaceNow = useRef(space);
  spaceNow.current = space;
  const open = () => {
    const r = spaceNow.current;
    if (r?.status !== "live" || r.readOnly) throw new TeamError(`${where} cannot be reached right now. Try again in a moment.`);
    return r;
  };
  const start = useCallback(async (all: boolean) => {
    const g = session.state.generation, title = session.state.title || session.state.name, bytes = session.size();
    busy.current++;
    try {
      const d = await fingerprint().catch(() => { throw new TeamError("Couldn't read this PDF to share highlights in it. Try again."); });
      const { storedAt, pages } = now.current, r = open();
      if (session.state.generation !== g || !bytes || !storedAt) throw new TeamError("This PDF is no longer open.");
      const excerpts = readStudy(await readKv(storedAt.key, storedAt.workspace), pages).excerpts, since = all ? 0 : Date.now();
      if (session.state.generation !== g) throw new TeamError("This PDF is no longer open.");
      const had = r.get(shareId(me, d))?.by === me;
      const todo = plan(r.entries(), me, d, excerpts, { since, sent: [] });
      const ops: Op[] = [{ op: "set", id: shareId(me, d), value: shareValue(d, bytes, title, scope.self?.name ?? "") }, ...todo.ops];
      if (todo.left || !fits(r.entries(), ops)) throw new TeamError(FULL(where));
      try {
        await r.batch(ops);
        await keep(d, (k) => ({ ...k, view: "everyone", share: { since, sent: [...new Set([...k.share?.sent ?? [], ...todo.sent])] } }));
      } catch (e) {
        // Part of it may have gone, or this device could not remember it: take it back, so that a failed press shares nothing.
        const back = ops.filter((o) => r.get(o.id) && !(had && o.id === shareId(me, d))).map((o): Op => ({ op: "del", id: o.id }));
        if (back.length) await r.batch(back).catch(() => {});
        throw new TeamError(isFull(e) ? FULL(where) : "Couldn't share your highlights. Nothing was shared. Try again.");
      }
      if (session.state.generation === g) setPrint({ gen: g, doc: d });
    } finally { busy.current--; setTurn((n) => n + 1); }
  }, [fingerprint, session, me, scope, where, workspace, keep]);

  const stop = useCallback(async (which?: string) => {
    const d = which ?? now.current.doc;
    if (!d) return true;
    busy.current++;
    try {
      const r = open(), ops = stopOps(r.entries(), me, d).filter((o) => r.get(o.id));
      let gone = 0;
      await r.batch(ops, { onApplied: () => { gone++; } }).catch(() => { throw new TeamError("Couldn't stop sharing. Your highlights are still shared. Try again."); });
      await keep(d, ({ share: _ended, ...k }) => k);
      return gone >= ops.length;
    } finally { busy.current--; setTurn((n) => n + 1); }
  }, [me, where, keep]);

  const reply = useCallback(async (to: string, text: string) => {
    const r = open(), op: Op = { op: "set", id: replyId(me, excerptId()), value: replyValue(to, text, scope.self?.name ?? "") };
    if (!r.get(to)) throw new TeamError("This highlight is no longer shared.");
    if (!fits(r.entries(), [op])) throw new TeamError(FULL(where));
    await r.batch([op]).catch((e) => { throw new TeamError(isFull(e) ? FULL(where) : "Couldn't send your reply. Try again."); });
  }, [me, scope, where]);
  const unreply = useCallback(async (id: string) => { await open().remove(id); }, [where]);

  const has = useCallback((m: TeamMark) => !!sameWords(study.study.excerpts, m.excerpt), [study.study]);
  const copy = useCallback((m: TeamMark) => {
    const { study: st, s: at2, tell, say } = latest.current, e = m.excerpt;
    const n = { page: e.page, quote: e.quote, rects: e.rects, rot: e.rot, note: e.note, from: m.name, chapter: chapterAt(at2.outline, e.page)?.title ?? "" };
    const no = cannotAdd(st.study, n);
    if (no) { tell(no); return; }
    const id = excerptId(), when = Date.now();
    st.change((x) => addExcerpt(x, n, id, when));
    say("Kept in your highlights.");
  }, []);

  // ---- what came while this was open ---------------------------------------------------------------------------------
  const view = kept?.view ?? (team.mine ? "everyone" : undefined);
  const seen = useRef<{ doc: string; ids: Set<string> } | null>(null);
  useEffect(() => {
    if (!doc) { seen.current = null; return; }
    const ids = seenIds(team), was = seen.current?.doc === doc ? seen.current.ids : null;
    seen.current = { doc, ids: new Set([...was ?? [], ...ids]) };
    if (!was) return;
    const { study: st, tell, say } = latest.current;
    const said = news(was, team, me, (entry) => st.study.excerpts.find((e) => markId(me, e.id) === entry)?.page);
    if (view === "everyone" && said.marks) say(said.marks);
    // A reply to me may land on a card that is not on screen, so it is shown too.
    if (said.replies) tell(said.replies);
  }, [doc, team, me]);

  // ---- new since this person looked ----------------------------------------------------------------------------------
  // Kept on this device and never sent. It begins with the first time teammates' highlights show: what is there then is not new.
  const [seenNow, setSeenNow] = useState<{ doc: string; ids: ReadonlySet<string> } | null>(null);
  const teamNow = useRef(team);
  teamNow.current = team;
  const begun = kept?.seen !== undefined, all = view === "everyone";
  useEffect(() => {
    if (!doc || !kept || begun || !all || !live) return;
    void keep(doc, (k) => (k.seen ? k : { ...k, seen: [...seenIds(teamNow.current)] })).catch(() => { /* Then nothing is called new. */ });
  }, [doc, kept, begun, all, live, keep]);
  const fresh = useMemo(() => {
    if (!all || !kept?.seen) return NOTHING_NEW;
    const ids = new Set([...kept.seen, ...(seenNow?.doc === doc ? seenNow.ids : [])]);
    const found = freshOf(team, ids, me, new Set(study.study.excerpts.map((e) => markId(me, e.id))));
    return found.length ? found : NOTHING_NEW;
  }, [all, kept, seenNow, doc, team, me, study.study]);
  const looked = useCallback((ids: readonly string[]) => {
    const d = now.current.doc;
    if (!d || !ids.length) return;
    // At once here, whatever becomes of the write: a mark that went does not come back while this PDF is open.
    setSeenNow((s2) => ({ doc: d, ids: new Set([...(s2?.doc === d ? s2.ids : []), ...ids]) }));
    void keep(d, (k) => ({ ...k, seen: remember(k.seen ?? [], ids, seenIds(teamNow.current)) })).catch(() => {});
  }, [keep]);

  const others = useMemo(() => shares.filter((x) => x.by === me && x.doc !== doc), [shares, me, doc]);
  const mine = useMemo(() => toShare(study.study.excerpts, 0).length, [study.study]);
  const here = !!kept?.share, known = kept !== null, offline = !!space && at.status === "offline", readOnly = !!space && at.readOnly;
  return useMemo(() => ({
    me, where, team, view, known, canWrite, readOnly, offline, here, left, failed, tooBig, mine, others, fresh, looked,
    setView, start, stop, retry, reply, unreply, copy, has, myEntry: (e: Excerpt) => markId(me, e.id),
  }), [me, where, team, view, known, canWrite, readOnly, offline, here, left, failed, tooBig, mine, others, fresh, looked, setView, start, stop, retry, reply, unreply, copy, has]);
}
