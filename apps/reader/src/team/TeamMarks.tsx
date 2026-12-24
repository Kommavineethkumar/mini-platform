// Team highlights (Labs, `labsTeamMarks`; docs/design/reader-team-highlights.md), what the person sees of it: the line that
// says a teammate shares highlights here, the questions before sharing and before stopping, and, handed to the Study panel and
// the page view through `onApi`, the teammates' cards, marks and replies. Fetched only with the switch on and in a team.
import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, Icon, LinkButton, peerHue, peerShape, Radio, Segmented } from "@mini/kit";
import type { CollabScope } from "@mini/sdk";
import { focusLost, useFocusBack } from "../keepFocus";
import type { DocState, ReaderSession } from "../session";
import { studyMap, turnBoxes, type Excerpt } from "../study/model";
import type { StudyApi } from "../study/useStudy";
import { sameLine } from "../view/dotPlace";
import { count, freshWords, hueOf, LIMITS, sharedWords, wordsOf, type Reply, type Share, type TeamMark } from "./model";
import type { TeamSpot } from "./ReadingMarks";
import type { TeamApi, TeamPanel } from "./seam";
import { FULL, TeamError, useTeamMarks, type TeamState } from "./useTeamMarks";

const FEW = 3;

type Asking = { kind: "share" } | { kind: "stop"; share?: Share } | { kind: "list" } | null;
const why = (e: unknown, fallback: string): string => (e instanceof TeamError ? e.message : fallback);

export function TeamMarks(p: {
  scope: CollabScope; session: ReaderSession; s: DocState; study: StudyApi;
  /** Something else is said over the pages (someone is followed, a review of excerpts): this waits. */
  quiet: boolean;
  /** Open the Study panel, in place of another panel. */
  openStudy(): void;
  /** The keyboard goes back to the pages. */
  refocus(): void;
  tell(text: string): void; say(text: string): void;
  onApi(api: TeamApi | null): void;
}) {
  const { s, study, onApi } = p;
  const st = useTeamMarks(p);
  const [asking, setAsking] = useState<Asking>(null);
  const deps = useRef(p);
  deps.current = p;
  useEffect(() => { setAsking(null); }, [s.generation]);

  const { team, view } = st, shown = view === "everyone" ? team.marks : [];
  const rot = s.rotation, { focus, setFocus, goTo } = study;
  const marks = useMemo<TeamSpot[]>(() => shown.map((m) => ({ m, rects: turnBoxes(m.excerpt.rects, m.excerpt.rot, rot) })).map(({ m, rects }, i, all) => {
    const e = m.excerpt, line = rects[0];
    return {
      id: e.id, page: e.page, rects, hue: e.hue, focused: e.id === focus, quote: wordsOf(e.quote),
      peer: { hue: peerHue(m.hue), glyph: peerShape(m.hue), slot: all.slice(0, i).filter((o) => o.m.excerpt.page === e.page && line && o.rects[0] && sameLine(o.rects[0], line, rot)).length },
      label: `Open the highlight by ${m.name}: “${e.quote.length > 40 ? `${e.quote.slice(0, 39)}…` : e.quote}”`,
    };
  }), [shown.length ? team.marks : null, rot, focus]);
  const map = useMemo(() => (shown.length ? studyMap({ excerpts: [...study.study.excerpts, ...team.marks.map((m) => m.excerpt)] }, s.outline) : null),
    [shown.length ? team.marks : null, study.study, s.outline]);

  const { keeps, lab } = study, canShare = keeps && !!study.storedAt && st.canWrite && !st.tooBig;
  const fresh = useMemo(() => new Set(st.fresh.map((f) => f.id)), [st.fresh]), { looked } = st;
  const panel = useMemo<TeamPanel>(() => {
    const byId = new Map(team.marks.map((m) => [m.excerpt.id, m]));
    return {
      map, fresh, looked,
      bar: <TeamBar st={st} keeps={keeps} canShare={canShare} ask={setAsking} />,
      card: (e, c) => {
        const m = byId.get(e.id);
        return m ? <TeamCard key={m.entry} m={m} st={st} keeps={keeps} {...c} onGo={() => goTo(m.excerpt)} /> : null;
      },
      under: (e) => <UnderMine e={e} st={st} />,
    };
  }, [st, map, keeps, canShare, goTo, fresh, looked]);
  const row = useMemo<TeamApi["row"]>(() => {
    // One row, whatever the state: with Study's own row out of the menu, this one is also the way to the list.
    if (canShare && !team.mine && (lab || !team.marks.length)) return { label: `Share highlights with ${st.where}…`, run: () => setAsking({ kind: "share" }) };
    if (lab && team.mine && st.canWrite) return { label: "Stop sharing highlights…", run: () => setAsking({ kind: "stop" }) };
    if (!lab && (team.mine || team.marks.length)) return { label: `Team highlights${st.fresh.length ? ` (${st.fresh.length} new)` : ""}`, run: () => deps.current.openStudy() };
    return null;
  }, [canShare, team, lab, st.where, st.canWrite, st.fresh.length]);
  const open = asking !== null, api = useMemo<TeamApi>(() => ({ row, marks, panel, asking: open, fresh: st.fresh.length }), [row, marks, panel, open, st.fresh.length]);
  useEffect(() => { onApi(api); }, [api, onApi]);
  useEffect(() => () => onApi(null), [onApi]);

  // What is new since this PDF was last open here is said once, when everything about it has been read.
  const all = st.known && (!keeps || study.loaded), toldFor = useRef<number>();
  useEffect(() => {
    if (!all || toldFor.current === s.generation) return;
    toldFor.current = s.generation;
    if (st.fresh.length) deps.current.say(`${freshWords(st.fresh)}.`);
  }, [all, s.generation]);

  // ---- a teammate shares here, and this person has not said whether to see it ----------------------------------------
  const offer = st.known && view === undefined && !p.quiet ? sharedWords(team.marks) : "";
  const offered = useRef(false);
  useEffect(() => {
    if (!offer) return;
    if (!offered.current) deps.current.say(`${offer}.`);
    offered.current = true;
  }, [offer]);
  const show = () => {
    const first = team.marks[0]?.excerpt.id ?? null;
    st.setView("everyone");
    p.openStudy();
    setFocus(first);
    // The button that was pressed is gone: the keyboard goes to the first of them, once the panel has drawn it.
    setTimeout(() => { if (first) document.querySelector<HTMLElement>(`[data-excerpt="${CSS.escape(first)}"]`)?.focus(); }, 60);
  };

  const close = () => setAsking(null);
  return (
    <>
      {offer && (
        // biome-ignore lint/a11y/useSemanticElements: a fieldset groups form fields; this is a line of words and its buttons
        <div class="follow-strip team-offer" role="group" aria-label="Team highlights" data-mini-region="team-highlights" data-mini-region-label="Team highlights">
          <p>{offer}</p>
          <Button size="sm" onClick={show}>Show</Button>
          <button type="button" class="tool plain" aria-label="Not now" title="Not now. You can show them from the Study panel."
            onClick={() => { st.setView("mine"); p.refocus(); }}><Icon name="x" size={12} /></button>
        </div>
      )}
      {asking?.kind === "share" && <ShareDialog st={st} title={s.title || s.name} onClose={close} onDone={() => { close(); p.say(`Shared with ${st.where}.`); }} />}
      {asking?.kind === "stop" && <StopDialog st={st} share={asking.share} onClose={close} onDone={(now) => { close(); p.tell(now ? `No longer shared with ${st.where}.` : `Not connected right now. ${st.where} can see your highlights until the connection is back, then they go away.`); }} />}
      {asking?.kind === "list" && (
        <Dialog title="Documents you share highlights in" sub={`Everyone in ${st.where} who has the same file sees your highlights in it.`} width={460} onClose={close}
          footer={<Button kind="ghost" onClick={close}>Close</Button>}>
          <ul class="team-docs">
            {st.others.map((d) => (
              <li key={d.doc} class="team-doc"><span class="team-doc-title">{d.title || "Untitled PDF"}</span>
                <LinkButton size="inline" class="team-doc-stop" onClick={() => setAsking({ kind: "stop", share: d })} label={`Stop sharing highlights in ${d.title || "Untitled PDF"}`}>Stop sharing…</LinkButton></li>
            ))}
          </ul>
          {!st.others.length && <p class="note-status">None but the one that is open.</p>}
        </Dialog>
      )}
    </>
  );
}

function ShareDialog({ st, title, onClose, onDone }: { st: TeamState; title: string; onClose(): void; onDone(): void }) {
  // Counted when the question opens, and then left alone: what the person reads is what they agree to.
  const [n] = useState(st.mine);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useFocusBack(busy);
  const name = useId(), head = useId();
  const go = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try { await st.start(all && n > 0); onDone(); }
    catch (e) { setError(why(e, "Couldn't share your highlights. Nothing was shared. Try again.")); setBusy(false); }
  };
  return (
    <Dialog title={`Share highlights with ${st.where}`} width={460} onClose={() => { if (!busy) onClose(); }}
      footer={<><Button kind="ghost" disabled={busy} onClick={onClose}>Cancel</Button><Button kind="primary" disabled={busy} onClick={() => void go()}>{busy ? "Sharing…" : "Share highlights"}</Button></>}>
      <div class="team-ask">
        <p class="team-line">Teammates in {st.where} will see:</p>
        <ul class="team-sees">
          <li>the title of this document, “{title}”</li>
          <li>the words of each passage you highlight, up to {LIMITS.quote} characters, and where they are on the page</li>
          <li>the notes you write on them</li>
          <li>your name</li>
        </ul>
        <p class="team-line">The file itself is not sent. A code worked out from it goes along, so that Mini can tell when a teammate has the same file. They see your highlights on its pages.</p>
        <p class="team-line">Your highlights are the passages you keep in Study. Each new one, and each change to a note, is shared as you make it, until you stop.</p>
        {n > 0 && (
          <div role="radiogroup" aria-labelledby={head} class="team-which">
            <p id={head} class="team-line">What to share</p>
            <Radio name={name} checked={!all} disabled={busy} onChange={() => setAll(false)} label="Only new ones from now on" />
            <Radio name={name} checked={all} disabled={busy} onChange={() => setAll(true)} label={n === 1 ? "The one I have now, too" : `The ${n} I have now, too`} />
          </div>
        )}
        {error && <p class="team-error" role="alert">{error}</p>}
      </div>
    </Dialog>
  );
}

function StopDialog({ st, share, onClose, onDone }: { st: TeamState; share?: Share; onClose(): void; onDone(now: boolean): void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useFocusBack(busy);
  const n = st.team.own.size;
  const what = share ? `Your highlights in “${share.title || "Untitled PDF"}”` : n ? `Your ${count(n)}` : "Your highlights";
  const go = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try { onDone(await st.stop(share?.doc)); }
    catch (e) { setError(why(e, "Couldn't stop sharing. Your highlights are still shared. Try again.")); setBusy(false); }
  };
  return (
    <Dialog title="Stop sharing highlights?" width={420} alert onClose={() => { if (!busy) onClose(); }}
      footer={<><Button kind="ghost" disabled={busy} onClick={onClose}>Keep sharing</Button><Button kind="danger" disabled={busy} onClick={() => void go()}>{busy ? "Stopping…" : "Stop sharing"}</Button></>}>
      <p>{what} and the replies to {!share && n === 1 ? "it" : "them"} go away for everyone in {st.where}. Your own copies stay in Study. Copies that teammates kept stay with them.</p>
      {error && <p class="team-error" role="alert">{error}</p>}
    </Dialog>
  );
}

/** The card after the open one that has something new on it, or the first, takes the keyboard. */
function showNext(ev: { currentTarget: EventTarget | null }) {
  const list = (ev.currentTarget as Element | null)?.closest(".study-body");
  const news = [...list?.querySelectorAll("[data-news]") ?? []].map((at) => ({ at, card: at.closest(".study-node")?.querySelector<HTMLElement>("[data-excerpt]") }));
  const here = news.map((n) => !!n.card?.hasAttribute("data-focused")).lastIndexOf(true), next = news[here + 1] ?? news[0];
  next?.at.scrollIntoView?.({ block: "center", inline: "nearest" });
  next?.card?.focus({ preventScroll: true });
}

/** The dot and the word: never the dot alone. */
const NewMark = () => <span class="note-new">New </span>;

/** At the top of the Study panel: whose highlights show, and whether mine are shared. */
function TeamBar({ st, keeps, canShare, ask }: { st: TeamState; keeps: boolean; canShare: boolean; ask(a: Asking): void }) {
  const { team, where } = st;
  const share = <LinkButton size="inline" onClick={() => ask({ kind: "share" })}>{team.mine ? "Share these too…" : `Share with ${where}…`}</LinkButton>;
  const stop = st.canWrite && <LinkButton size="inline" onClick={() => ask({ kind: "stop" })}>Stop sharing…</LinkButton>;
  let line: ComponentChildren = null;
  if (team.mine && st.here) line = <>Shared with {where}. {stop}</>;
  else if (team.mine && st.known) line = <>You share highlights in this document from another computer. {canShare && share} {stop}</>;
  else if (st.readOnly) line = <>You can look at your teammates' highlights here, not share your own.</>;
  else if (keeps && st.tooBig) line = <>This PDF is too big to share highlights in.</>;
  else if (canShare) line = <>Only you see your highlights. {share}</>;
  return (
    <section class="team-bar" aria-label="Team highlights">
      {team.marks.length > 0 && (
        <Segmented kind="choice" label="Whose highlights to show" value={st.view === "everyone" ? "everyone" : "mine"} onChange={st.setView}
          items={[{ value: "everyone", label: "Everyone" }, { value: "mine", label: "Mine" }]} />
      )}
      {st.fresh.length > 0 && <p class="team-line">{freshWords(st.fresh)}. <LinkButton size="inline" onClick={showNext}>Show next</LinkButton></p>}
      {line && <p class="team-line">{line}</p>}
      {st.offline && <p role="status" class="team-line">Not connected right now. {team.mine ? "Changes are shared once the connection is back." : "Teammates' new highlights show once the connection is back."}</p>}
      {st.left > 0 && <p role="status" class="team-line">{st.left === 1 ? "1 highlight is" : `${st.left} highlights are`} not shared. {FULL(where)}</p>}
      {st.failed && !st.offline && <p role="status" class="team-line">Couldn't share your last change. <LinkButton size="inline" onClick={st.retry}>Try again</LinkButton></p>}
      {st.others.length > 0 && st.canWrite && <p class="team-line"><LinkButton size="inline" onClick={() => ask({ kind: "list" })}>{st.others.length === 1 ? "1 other document" : `${st.others.length} other documents`} you share highlights in…</LinkButton></p>}
    </section>
  );
}

const Who = ({ id, name }: { id: string; name: string }) => (
  <><span class="peer-chip" data-peer-hue={peerHue(hueOf(id))} aria-hidden="true"><span class="peer-glyph">{peerShape(hueOf(id))}</span></span><span class="team-name">{name}</span></>
);

function TeamCard({ m, st, keeps, focused, onFocus, onStep, onGo }: { m: TeamMark; st: TeamState; keeps: boolean; focused: boolean; onFocus(): void; onStep(by: number): void; onGo(): void }) {
  const e = m.excerpt, fresh = st.fresh.some((f) => f.id === m.entry);
  return (
    <article class="study-card team-card" data-flip-key={e.id} data-excerpt={e.id} data-peer-hue={peerHue(m.hue)} data-focused={focused ? "" : undefined}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: each card is one stop in the list, as the person's own are; Enter goes to its passage
      tabIndex={0} aria-label={`Highlight by ${m.name} on page ${e.page}`}
      onFocus={(ev) => { if (ev.target === ev.currentTarget) onFocus(); }}
      onClick={onFocus}
      onKeyDown={(ev) => {
        if (ev.target !== ev.currentTarget || ev.isComposing) return;
        if (ev.key === "Enter") { ev.preventDefault(); onGo(); }
        else if (ev.key === "ArrowDown" || ev.key === "ArrowUp") { ev.preventDefault(); onStep(ev.key === "ArrowDown" ? 1 : -1); }
      }}>
      <p class="team-who"><Who id={m.by} name={m.name} />{fresh && <NewMark />}</p>
      <blockquote class="study-quote" data-news={fresh ? m.entry : undefined}>{e.quote}</blockquote>
      {e.note && <p class="team-note">{e.note}</p>}
      <div class="study-card-foot">
        <button type="button" class="study-page" onClick={(ev) => { ev.stopPropagation(); onGo(); }} title="Go to the passage (Enter)"><Icon name="doc" size={12} />p. {e.page}</button>
        {keeps && (st.has(m)
          ? <span class="team-kept">In your highlights</span>
          : <LinkButton size="inline" title="Keep this highlight and its note as your own" onClick={() => st.copy(m)}>Keep a copy</LinkButton>)}
      </div>
      <Replies st={st} to={m.entry} about={`${m.name}'s highlight`} />
    </article>
  );
}

/** Under one of the person's own cards, while they share: what teammates said, or that nobody else sees it. */
function UnderMine({ e, st }: { e: Excerpt; st: TeamState }) {
  if (!st.team.mine) return null;
  const entry = st.myEntry(e);
  if (!st.team.own.has(entry)) return st.known && st.here ? <p class="team-only">Only you see this one</p> : null;
  return st.team.replies.has(entry) ? <div class="team-under"><Replies st={st} to={entry} about="your highlight" /></div> : null;
}

function Replies({ st, to, about }: { st: TeamState; to: string; about: string }) {
  const list = st.team.replies.get(to) ?? [];
  const [all, setAll] = useState(false);
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState("");
  const opener = useRef<HTMLSpanElement>(null), said = useRef<HTMLUListElement>(null);
  // "Show all" goes away with the press: the keyboard goes on in the replies it brought.
  useLayoutEffect(() => { if (all && focusLost()) said.current?.focus({ preventScroll: true }); }, [all]);
  // The newest are the ones to read first, in the order they were written; a new one is never folded away, nor is one that was
  // new a moment ago.
  const fresh = new Set(st.fresh.map((f) => f.id)), from = useRef<string>();
  const start = Math.max(0, Math.min(list.length - FEW, ...[list.findIndex((r) => fresh.has(r.id)), list.findIndex((r) => r.id === from.current)].filter((i) => i >= 0)));
  from.current = list[start]?.id;
  const seen = all ? list : list.slice(start);
  const done = () => { setWriting(false); requestAnimationFrame(() => opener.current?.querySelector("button")?.focus()); };
  const remove = (r: Reply) => {
    setError("");
    st.unreply(r.id).catch((e) => setError(why(e, "Couldn't remove your reply. Try again.")));
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it only keeps presses in the replies from being presses on the card
    // biome-ignore lint/a11y/useKeyWithClickEvents: as above; the keyboard has nothing to do here
    <div class="team-replies" onClick={(ev) => ev.stopPropagation()}>
      {list.length > seen.length && <LinkButton size="inline" onClick={() => setAll(true)}>Show all {list.length} replies</LinkButton>}
      {seen.length > 0 && (
        <ul ref={said} tabIndex={-1} class="team-reply-list" aria-label={`Replies to ${about}`}>
          {seen.map((r) => (
            <li key={r.id}>
              <p class="team-who"><Who id={r.by} name={r.by === st.me ? "You" : r.name} />{fresh.has(r.id) && <NewMark />}
                {r.by === st.me && st.canWrite && <button type="button" class="tool plain" aria-label="Remove your reply" title="Remove your reply" onClick={() => remove(r)}><Icon name="trash" size={12} /></button>}</p>
              <p class="team-text" data-news={fresh.has(r.id) ? r.id : undefined}>{r.text}</p>
            </li>
          ))}
        </ul>
      )}
      {error && <p class="team-error" role="alert">{error}</p>}
      {st.canWrite && (writing
        ? <ReplyBox st={st} to={to} about={about} onDone={done} />
        : <span ref={opener}><LinkButton size="inline" label={`Reply to ${about}`} onClick={() => setWriting(true)}>Reply</LinkButton></span>)}
    </div>
  );
}

function ReplyBox({ st, to, about, onDone }: { st: TeamState; to: string; about: string; onDone(): void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useFocusBack(busy);
  const box = useRef<HTMLTextAreaElement>(null), hint = useId();
  useEffect(() => { box.current?.focus(); }, []);
  const send = async () => {
    if (busy || !text.trim()) return;
    setBusy(true);
    setError("");
    try { await st.reply(to, text); onDone(); }
    catch (e) { setError(why(e, "Couldn't send your reply. Try again.")); setBusy(false); }
  };
  return (
    <div class="team-write">
      <textarea ref={box} class="study-note" rows={2} value={text} maxLength={LIMITS.reply} aria-label={`Reply to ${about}`} aria-describedby={hint} readOnly={busy}
        onInput={(ev) => setText(ev.currentTarget.value)}
        onKeyDown={(ev) => {
          if (ev.isComposing) return;
          if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); if (!busy) onDone(); }
          else if (ev.key === "Enter" && !ev.shiftKey) { ev.preventDefault(); void send(); }
        }} />
      <p id={hint} class="team-hint">Everyone in {st.where} can see your name and this reply.</p>
      {error && <p class="team-error" role="alert">{error}</p>}
      <div class="team-send"><Button size="sm" kind="ghost" disabled={busy} onClick={onDone}>Cancel</Button><Button size="sm" kind="primary" disabled={busy || !text.trim()} onClick={() => void send()}>{busy ? "Sending…" : "Send"}</Button></div>
    </div>
  );
}
