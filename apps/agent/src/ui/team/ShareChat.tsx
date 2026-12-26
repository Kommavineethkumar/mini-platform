// "Share with <workspace>…": every message as it would go, word for word, each with its own tick, and one button that sends them.
// Until that button nothing leaves this device.
import { ago, Banner, Button, Checkbox, Dialog, EmptyPanel, Field, Icon, LinkButton, Select, Spinner } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { redactSecrets } from "../../core/memory/safety";
import { titleFrom } from "../../core/store";
import { namesOf } from "../../core/team/checks";
import type { Mine } from "../../core/team/device";
import { shareWords, TOO_LONG } from "../../core/team/jobs";
import { type Choices, type Choice, cleanLine, encodeCopy, MAX_COPY_BYTES, MAX_TURNS, messages, NAME_MAX, NOTE_MAX, type Person, type SharedChat, type SharedTurn, STANDS } from "../../core/team/shared";
import { MAX_TOLD } from "../../core/team/watch";
import { Markdown } from "../markdown";
import { Stands } from "./Stands";
import { TellSome } from "./Tell";
import type { TeamHost } from "./useTeamChats";
import "./team.css";

/** Past this a message is cut on screen, with a button that shows the rest: what goes can always be read in full. */
const LONG = 420;
/** How long it stays shared, in days. */
const TERMS = [{ value: "1", label: "For a day" }, { value: "7", label: "For a week" }, { value: "30", label: "For a month" }] as const;
const DAY_MS = 86_400_000;
type Term = "open" | "as" | (typeof TERMS)[number]["value"];
/** "2 January", with the hour when it is close. */
export const endDay = (at: number, now = Date.now()): string => new Date(at).toLocaleString(undefined, at - now < 2 * DAY_MS ? { weekday: "long", hour: "numeric", minute: "2-digit" } : { day: "numeric", month: "long" });
type Ready = { title: string; choices: Extract<Choices, { ok: true }>; before?: { chat: SharedChat; mine: Mine }; from?: SharedChat };

/** What is folded away, as the start of a sentence. */
function staysWords(turns: number, list?: "checklist" | "plan"): string {
  if (!turns) return `The ${list} stays`;
  const n = `${turns.toLocaleString("en-US")} other ${turns === 1 ? "message" : "messages"}`;
  return list ? `${n} and the ${list} stay` : `${n} ${turns === 1 ? "stays" : "stay"}`;
}

/** One answer with what was asked for it: every message of the person's own right before it. */
export function withQuestion(turns: readonly Pick<Choice, "id" | "who">[], answer: string): string[] {
  const at = turns.findIndex((t) => t.id === answer && t.who === "agent");
  let first = at;
  while (first > 0 && turns[first - 1]?.who === "person") first--;
  return at < 0 ? [] : turns.slice(first, at + 1).map((t) => t.id);
}

export function ShareChat({ host, chatId, answer, onDone, onClose }: { host: TeamHost; chatId: string; /** Start from this answer, and what is shared already. */ answer?: string; onDone: (chat: SharedChat, updated: boolean, /** What did not go along, for the person. */ missed?: string) => void; onClose: () => void }) {
  const [found, setFound] = useState<Ready | string>();
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [term, setTerm] = useState<Term>("open");
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  /** The messages on screen while the rest is folded away: those that go when it opens. */
  const [few, setFew] = useState<ReadonlySet<string>>();
  /** Undefined until the person changes it. */
  const [carries, setCarries] = useState<boolean>();
  const [tell, setTell] = useState<readonly Person[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const job = useRef<AbortController>();
  const settled = host.state !== "loading";
  useEffect(() => () => job.current?.abort(), []);
  // The list is waited for: it says whether this chat is shared already, and the dialog then starts from what was agreed before.
  useEffect(() => {
    if (!settled || found !== undefined) return;
    let live = true;
    host.prepare(chatId).then((next) => {
      if (!live) return;
      if (!next) { setFound("That chat is no longer there."); return; }
      if (!next.choices.ok) { setFound(next.choices.message); return; }
      const { choices, before, from } = next, kept = new Set(before?.mine.kept);
      setNote(before?.chat.note ?? "");
      setTerm(before?.chat.until ? "as" : "open");
      const one = answer === undefined ? [] : withQuestion(choices.turns, answer), sent = new Set(before?.mine.sent);
      if (answer !== undefined && !one.length) { setFound("There is nothing in this answer that can be shared."); return; }
      // An answer that is a plan says little without its steps.
      const planAt = choices.stands?.plan?.from;
      const start = new Set([...choices.turns.map((t) => t.id), STANDS].filter((id) => one.length ? sent.has(id) || one.includes(id) || (id === STANDS && !!planAt && one.includes(planAt)) : !kept.has(id)));
      setTicked(start);
      // A chat is mostly named after its first message. Where that one stays, the name comes from what goes.
      const opens = choices.turns[0], first = one.length && opens && !start.has(opens.id) ? choices.turns.find((t) => t.id === one[0]) : undefined;
      setTitle(before?.chat.title ?? (cleanLine(first ? titleFrom(first.text) : redactSecrets(next.title).text, NAME_MAX) || "Chat"));
      if (one.length && (choices.turns.some((t) => !start.has(t.id)) || (choices.stands && !start.has(STANDS)))) setFew(start);
      setFound({ title: next.title, choices, ...(before ? { before } : {}), ...(from ? { from } : {}) });
    }, () => { if (live) setFound("This chat can't be opened right now. Try again in a moment."); });
    return () => { live = false; };
  }, [settled, chatId]);

  const ready = typeof found === "object" ? found : undefined;
  const turns = ready?.choices.turns ?? [];
  const going = useMemo(() => turns.filter((t) => ticked.has(t.id)), [turns, ticked]);
  const stands = ready?.choices.stands, along = stands && ticked.has(STANDS) ? stands : undefined;
  const size = useMemo(() => encodeCopy({ turns: going, stands: along?.items }).length, [going, along]);
  const hidden = going.reduce((n, t) => n + t.hidden, along?.hidden ?? 0);
  const tooLong = size > MAX_COPY_BYTES || going.length > MAX_TURNS;
  const before = ready?.before, name = cleanLine(title, NAME_MAX);
  const follow = before ? host.watchers(before.chat) : [], told = follow.map((p) => p.name);
  const from = ready?.from, carry = carries ?? (before ? !!host.from(before.chat) : true);
  const known = useMemo(() => before && new Set([...before.mine.sent, ...before.mine.kept]), [before]);
  const wait = host.readOnly ? `You can read what is shared in ${host.team}, but not share there.`
    : host.state === "live" ? undefined : host.state === "loading" ? `Connecting to ${host.team}…` : host.state === "removed" ? `You no longer have access to ${host.team}.`
      : host.state === "failed" ? `${host.team} can't be reached right now.` : "You are offline. You can share this when you are back online.";

  const go = async () => {
    if (!ready || sending || wait || tooLong || !going.length || !name) return;
    const mine = new AbortController();
    job.current = mine;
    setError("");
    setSending(true);
    try {
      const plain = going.map(({ who, text, at }): SharedTurn => ({ who, text, ...(at ? { at } : {}) }));
      const ids = going.map((t) => t.id), until = term === "as" ? before?.chat.until : term === "open" ? undefined : Date.now() + Number(term) * DAY_MS;
      const done = await host.send({ title: name, note: cleanLine(note, NOTE_MAX), ...(until ? { until } : {}), turns: plain, ...(along ? { stands: along.items } : {}), mine: { chat: chatId, sent: along ? [...ids, STANDS] : ids, kept: [...turns.map((t) => t.id), STANDS].filter((id) => !ticked.has(id)) } }, before?.chat, mine.signal);
      const chat = done ?? before?.chat;
      // The chat is shared by now. That it goes on from another one is worth saying, and no reason to call the rest a failure.
      const missed = chat && from ? await host.follow(chat, carry ? from : undefined).then(() => undefined, () => `“${from.title}” couldn't be linked. Update the shared chat to try again.`) : undefined;
      if (chat && tell.length) void host.point(chat, tell);
      if (chat && !mine.signal.aborted) onDone(chat, !!before && !!done, missed);
    } catch (e) {
      if (!mine.signal.aborted) setError(shareWords(e));
    } finally { if (!mine.signal.aborted) setSending(false); }
  };
  const tick = (id: string, on: boolean) => setTicked((now) => { const next = new Set(now); if (on) next.add(id); else next.delete(id); return next; });
  const all = turns.length > 0 && going.length === turns.length;
  const listed = few ? turns.filter((t) => few.has(t.id)) : turns, folded = turns.length - listed.length, bare = !!few && !!stands && !few.has(STANDS);
  const list = useRef<HTMLUListElement>(null);

  return <Dialog title={before ? "Update shared chat" : answer !== undefined ? `Share an answer with ${host.team}` : `Share with ${host.team}`} class="tc-dialog" width={620} onClose={onClose}
    footer={<><Button onClick={onClose}>{typeof found === "string" ? "Close" : "Cancel"}</Button>
      {typeof found !== "string" && <Button kind="primary" disabled={!ready || sending || !!wait || tooLong || !going.length || !name} onClick={() => void go()}>{sending ? (before ? "Updating…" : "Sharing…") : before ? "Update shared chat" : answer !== undefined ? "Share answer" : "Share chat"}</Button>}</>}>
    {found === undefined ? <div class="tc-wait" role="status"><Spinner /><p>Opening the chat…</p></div>
      : typeof found === "string" ? <EmptyPanel size="compact" icon="lock" title="This chat can't be shared" body={found} />
        : <div class="tc-share">
          <Field label="Name" value={title} onInput={(text) => setTitle(text.slice(0, NAME_MAX))} disabled={sending} />
          <Field label="Note (optional)" value={note} onInput={(text) => setNote(text.slice(0, NOTE_MAX))} placeholder="What to look at first" disabled={sending} />
          <Select<Term> label="How long" value={term} disabled={sending} onChange={setTerm}
            options={[...(before?.chat.until ? [{ value: "as" as const, label: `Until ${endDay(before.chat.until)}, as it is now` }] : []), { value: "open", label: "Until I stop sharing it" }, ...TERMS]}
            hint={term === "open" ? undefined : `After that nobody in ${host.team} sees it, and the copy is removed the next time you open your Agent here. What someone added to a chat of their own stays with them.`} />
          <p class="tc-says" data-tells>Everyone in {host.team} can read what is ticked below, with your name, this name and your note. What the agent did on the way, files, pictures and attachments stay with you.</p>
          {told.length > 0 && <p class="tc-note"><Icon name="bell" size={14} /><span>{namesOf(told.length > 4 ? [...told.slice(0, 3), `${told.length - 3} others`] : told)} {told.length === 1 ? "follows" : "follow"} this{told.length > MAX_TOLD ? `. The first ${MAX_TOLD} who asked are` : `, and ${told.length === 1 ? "is" : "are"}`} told in Mini's inbox when you change what is in it.</span></p>}
          <TellSome team={host.team} mates={host.mates} chosen={tell} onChange={setTell} disabled={sending} without={follow.map((p) => p.id)} says={told.length ? "Nobody else hears of it by itself." : before ? "Nobody hears of an update by itself." : "They find it under Shared chats. Nobody hears of it by itself."} />
          {from && <section class={carry ? "tc-choice" : "tc-choice out"} aria-label="What it continues">
            <Checkbox checked={carry} disabled={sending} onChange={setCarries} label={<span class="tc-who"><strong>Continues “{from.title}”</strong><small>Shared by {from.by.name}</small></span>} />
            <div class="tc-words"><p class="tc-plain">People who read either chat can open the other.</p></div>
          </section>}
          {stands && !bare && <section class={along ? "tc-choice" : "tc-choice out"} aria-label="Where it stands">
            <Checkbox checked={!!along} disabled={sending} onChange={(v) => tick(STANDS, v)} label={<span class="tc-who"><strong>Where it stands</strong><small>{stands.plan ? "The plan in this chat" : "The checklist in this chat"}</small></span>} />
            <div class="tc-words"><Stands items={stands.items} /></div>
          </section>}
          <section class="tc-pick" aria-label="Messages to share">
            <div class="tc-pick-head">
              <h3>{all ? messages(turns.length) : `${going.length.toLocaleString("en-US")} of ${messages(turns.length)}`}</h3>
              {!few && <Button size="sm" kind="ghost" disabled={sending} onClick={() => setTicked((now) => new Set([...(all ? [] : turns.map((t) => t.id)), ...(now.has(STANDS) ? [STANDS] : [])]))}>{all ? "Untick all" : "Tick all"}</Button>}
            </div>
            <ul ref={list} class="tc-choices">{listed.map((t) => <Message key={t.id} turn={t} on={ticked.has(t.id)} fresh={!!known && !known.has(t.id)} disabled={sending} onTick={tick} />)}</ul>
            {(folded > 0 || bare) && <p class="tc-note"><span>{staysWords(folded, bare ? stands?.plan ? "plan" : "checklist" : undefined)} with you. <LinkButton size="sm" onClick={() => { setFew(undefined); requestAnimationFrame(() => list.current?.querySelector<HTMLElement>("input")?.focus({ preventScroll: true })); }}>{folded + (bare ? 1 : 0) === 1 ? "Show it" : "Show them"}</LinkButton></span></p>}
          </section>
          {ready?.choices.writing && <p class="tc-note"><Icon name="info" size={14} /><span>The answer being written now isn't included. Update the shared chat when it is done.</span></p>}
          {hidden > 0 && <p class="tc-note"><Icon name="shield" size={14} /><span>{hidden === 1 ? "Something that looks like a password or key is" : `${hidden} things that look like passwords or keys are`} replaced with [redacted]. Read the messages for anything else that is private.</span></p>}
          {tooLong && <Banner tone="warn">{TOO_LONG}</Banner>}
          {wait && !sending && <p class="tc-note" role="status"><Icon name="cloudoff" size={14} /><span>{wait}</span></p>}
          {error && <Banner tone="danger" role="alert">{error}</Banner>}
        </div>}
  </Dialog>;
}

function Message({ turn, on, fresh, disabled, onTick }: { turn: Choice; on: boolean; fresh: boolean; disabled: boolean; onTick: (id: string, on: boolean) => void }) {
  const [full, setFull] = useState(false);
  const long = turn.text.length > LONG || turn.text.split("\n").length > 7;
  return <li class={on ? "tc-choice" : "tc-choice out"}>
    <Checkbox checked={on} disabled={disabled} onChange={(v) => onTick(turn.id, v)}
      label={<span class="tc-who"><strong>{turn.who === "person" ? "You" : "Agent"}</strong>{turn.at ? <small>{ago(turn.at)}</small> : null}{fresh && <small class="tc-mark"><i aria-hidden="true" />New</small>}</span>} />
    <div class="tc-words">
      {turn.who === "agent" ? <div class={long && !full ? "tc-cut" : undefined} inert={long && !full}><Markdown text={turn.text} inert /></div> : <p class={long && !full ? "tc-plain cut" : "tc-plain"}>{turn.text}</p>}
      {long && <LinkButton size="sm" onClick={() => setFull((v) => !v)}>{full ? "Show less" : "Show all of it"}</LinkButton>}
    </div>
  </li>;
}
