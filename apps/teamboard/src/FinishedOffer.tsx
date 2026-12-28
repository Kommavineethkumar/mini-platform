// "Finished. Tell Asha and Cy?" under a team board, after this person moves a task to Done and somebody would want to know.
// The same line asks for a review after a move to the review column: "Ready for review. Tell Priya?", or who, when no one is named.
// Nothing is sent until "Tell them" is pressed, and only to the names that show. It never takes the keyboard, one shows at a
// time, and it goes with the task: out of Done, or deleted. What was typed is kept in case the task comes back.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Chip, ErrorNote, Icon, IconButton, Listbox } from "@mini/kit";
import { finishedBody, linkedLine, readyBody } from "@mini/briefs/handover";
import type { Person, Task } from "./core";
import { plain } from "./follows";
import type { ReviewAsk } from "./reviewAsk";
import { tellOnce, type TellApi } from "./tellOnce";
import { inWords, whoToTell, type Teller } from "./whoWaits";
import "./waits.css";

/** An offer nobody touched leaves by itself; the line that says who was told stays a moment. */
const LEAVE_MS = 90_000, TOLD_MS = 6000;
/** A press this soon after one offer took the place of another was meant for the one before. */
const SWAP_MS = 400;

type Kind = "finished" | "review";
interface Offer { kind: Kind; /** Where the task was moved: the offer goes when it leaves. */ column: string; /** A review: the people it could be. */ choices: Teller[]; api: TellApi; taskId: string; title: string; tell: Teller[]; at: number; swapped: boolean; /** What is linked to it is left out of the message. */ alone?: boolean; /** The task as it was moved: an older reading of the board that comes in late says nothing about it. */ rev: number }
type Sending = { kind: "idle"; error?: string } | { kind: "sending" } | { kind: "unsure"; error: string; body: string; since: number } | { kind: "told"; names: string; /** Kept here: it is sent when the connection is back. */ waits?: boolean };
const IDLE: Sending = { kind: "idle" };
/** What was sent, or waits here to be sent. */
const toldWords = (names: string, waits?: boolean) => (waits ? `This goes to ${names} once you are online` : `Told ${names}`);
const draftKey = (o: Pick<Offer, "kind" | "taskId">) => `${o.kind}:${o.taskId}`;
/** What the line says for each of the two. */
const WORDS = {
  finished: { title: "Finished.", box: "What was done", about: "is finished" },
  review: { title: "Ready for review.", box: "What to look at", about: "is ready for review" },
} as const;

export interface FinishedOffer {
  /** This person moved `task` here from column `from`. Says the offer in words for a screen reader, or "" when there is none. */
  moved(from: string, task: Task): string;
  offer: Offer | null; tell: Teller[]; text: string; sending: Sending;
  /** What is linked to the task for everyone on this board, by title: it goes with the message. */
  linked: string[];
  leaveLinks(): void;
  setText(text: string): void; remove(id: string): void; choose(id: string): void; send(): Promise<void>; close(): void;
}

export function useFinishedOffer(p: {
  /** A team board this person can change. */
  on: boolean; api: TellApi; tasks: Task[]; people: Person[]; meId: string; doneColumn: string | undefined;
  /** What everyone on this board can open of a task's linked work. */
  links?: ((task: string) => readonly { title: string }[]) | undefined;
  /** Where work waits for a review, and who would look at it. */
  reviewColumn?: string | undefined; reviewer?: (task: Task) => ReviewAsk;
  say: (words: string) => void; onTold: () => void;
}): FinishedOffer {
  const [offer, paintOffer] = useState<Offer | null>(null);
  const [text, paintText] = useState("");
  const [sending, paintSending] = useState<Sending>(IDLE);
  const now = useRef<{ offer: Offer | null; text: string; sending: Sending }>({ offer: null, text: "", sending: IDLE });
  const latest = useRef(p);
  latest.current = p;
  const drafts = useRef(new Map<string, string>());
  const setText = (value: string) => { now.current.text = value; paintText(value); };
  const setSending = (value: Sending) => { now.current.sending = value; paintSending(value); };
  const show = (next: Offer | null) => {
    now.current.offer = next;
    paintOffer(next);
    setText((next && drafts.current.get(draftKey(next))) ?? "");
    setSending(IDLE);
  };
  const change = (next: Offer) => { now.current.offer = next; paintOffer(next); };
  /** Only people who are still on the board can be told. */
  const here = (o: Offer | null) => o ? o.tell.filter((x) => p.people.some((person) => person.id === x.id)) : [];
  const tell = here(offer);
  const choices = offer?.choices.filter((x) => p.people.some((person) => person.id === x.id)) ?? [];
  const task = offer && p.tasks.find((t) => t.id === offer.taskId);
  const linkedOf = (o: Offer | null) => (o && !o.alone ? latest.current.links?.(o.taskId) ?? [] : []).map((l) => plain(l.title, 60)).filter(Boolean);
  const left = !!offer && task?.column !== offer.column && !(task && task.updatedAt < offer.rev);
  const gone = !!offer && (!p.on || offer.api !== p.api || left || (tell.length === 0 && sending.kind !== "told" && !choices.length));
  useEffect(() => {
    const o = now.current.offer;
    if (!gone || !o) return;
    if (now.current.text.trim() && now.current.sending.kind === "idle") drafts.current.set(draftKey(o), now.current.text);
    show(null);
  }, [gone, offer]);

  return {
    offer: gone || !offer ? null : { ...offer, choices }, tell, text, sending, setText, linked: linkedOf(offer),
    leaveLinks() { const o = now.current.offer; if (o && now.current.sending.kind === "idle") change({ ...o, alone: true }); },
    moved(from, moved) {
      const l = latest.current, was = now.current;
      const kind: Kind | undefined = moved.column === l.doneColumn ? "finished" : moved.column === l.reviewColumn ? "review" : undefined;
      // Out of Done again, or in the same column: nothing is newly ready.
      if (!l.on || !kind || from === moved.column || from === l.doneColumn) return "";
      // Half written, or on its way: the newer one does not push it out.
      if (was.offer && was.offer.taskId !== moved.id && was.sending.kind !== "told" && (was.text.trim() || was.sending.kind !== "idle")) return "";
      const ask = kind === "review" ? l.reviewer?.(moved) : undefined;
      const people = ask ? ask.tell : kind === "review" ? [] : whoToTell(moved, l.tasks, l.people, l.meId, l.doneColumn);
      if (!people.length && !ask?.choices.length) { if (was.offer) show(null); return ""; }
      show({ kind, column: moved.column, choices: ask?.choices ?? [], api: l.api, taskId: moved.id, title: moved.title, tell: people, at: Date.now(), swapped: !!was.offer, rev: moved.updatedAt });
      return people.length ? `You can tell ${inWords(people.map((x) => x.name))} that it ${WORDS[kind].about}.` : "You can choose who should look at it.";
    },
    // A review goes to one person: without them, somebody else is chosen.
    remove(id) {
      const o = now.current.offer;
      if (o && now.current.sending.kind === "idle" && (o.kind === "review" || here(o).length > 1)) change({ ...o, tell: o.tell.filter((x) => x.id !== id) });
    },
    choose(id) {
      const o = now.current.offer, person = o?.choices.find((x) => x.id === id);
      if (o && person && now.current.sending.kind === "idle") change({ ...o, tell: [person] });
    },
    async send() {
      const { offer: o, sending: was } = now.current;
      if (!o || o !== offer || gone || !tell.length || was.kind === "sending" || was.kind === "told") return;
      if (o.swapped && Date.now() - o.at < SWAP_MS) return;
      const retry = was.kind === "unsure" ? was : null;
      const words = [now.current.text.trim(), linkedLine(linkedOf(o))].filter(Boolean).join("\n");
      const body = retry?.body ?? (o.kind === "review" ? readyBody(tell[0]?.id ?? "", words) : finishedBody(tell.map((x) => x.id), words));
      const since = retry?.since ?? Date.now(), names = inWords(tell.map((x) => x.name));
      setSending({ kind: "sending" });
      const told = await tellOnce(o.api, { taskId: o.taskId, body, meId: p.meId, since, check: !!retry });
      if (told.ok) { drafts.current.delete(draftKey(o)); latest.current.onTold(); }
      if (now.current.offer !== o) { if (told.ok && latest.current.api === o.api) latest.current.say(told.waits ? `${names} will be told that ${o.title} ${WORDS[o.kind].about} once you are online.` : `Told ${names} that ${o.title} ${WORDS[o.kind].about}.`); return; }
      if (told.ok) { setText(""); setSending({ kind: "told", names, waits: told.waits }); latest.current.say(`${toldWords(names, told.waits)}.`); }
      else setSending(told.unsure ? { kind: "unsure", error: told.error, body, since } : { kind: "idle", error: told.error });
    },
    close() { const o = now.current.offer; if (o) drafts.current.delete(draftKey(o)); show(null); },
  };
}

/** The line itself, docked under the board so it covers no card. */
export function FinishedBar({ finished: f }: { finished: FinishedOffer }) {
  const root = useRef<HTMLElement>(null);
  const box = useRef<HTMLInputElement>(null);
  const { offer, tell, text, sending } = f;
  const latest = useRef(f);
  latest.current = f;
  const told = sending.kind === "told";
  // Wherever the bar goes from, keepPlace.ts gives the keyboard back to the card it was about (`data-undo`).
  useEffect(() => {
    if (!offer) return;
    let timer = 0;
    const wait = () => {
      timer = window.setTimeout(() => {
        const busy = !told && (!!latest.current.text.trim() || latest.current.sending.kind !== "idle");
        if (busy || root.current?.contains(document.activeElement) || root.current?.matches(":hover")) wait();
        else latest.current.close();
      }, told ? TOLD_MS : LEAVE_MS);
    };
    wait();
    return () => window.clearTimeout(timer);
  }, [offer?.taskId, offer?.at, told]);
  // "Tell them" and the box are gone once it is sent: the keyboard stays with the line that says so.
  const hadFocus = useRef(false);
  useEffect(() => { if (told && document.activeElement === document.body && hadFocus.current) root.current?.focus({ preventScroll: true }); }, [told]);
  if (!offer) return null;
  if (sending.kind === "told") return (
    <section ref={root} class="done-tell" data-undo={offer.taskId} aria-label={sending.waits ? "Waits to be sent" : "People told"} tabIndex={-1}>
      <div class="done-tell-line">
        <span class="done-tell-words">{toldWords(sending.names, sending.waits)}<span class="muted"> · {offer.title}</span></span>
        <IconButton icon="x" label="Dismiss" size={12} onClick={f.close} />
      </div>
    </section>
  );
  const names = inWords(tell.map((x) => x.name)), words = WORDS[offer.kind], review = offer.kind === "review";
  const locked = sending.kind !== "idle"; // on its way, or perhaps there already: the words must stay the same
  return (
    <section ref={root} class="done-tell mini-settle-sm" data-undo={offer.taskId} aria-label={names ? `${words.title} Tell ${names}?` : `${words.title} Who should look at it?`} onFocusCapture={() => { hadFocus.current = true; }}
      onFocusOut={(e) => { if (e.relatedTarget && !root.current?.contains(e.relatedTarget as Node)) hadFocus.current = false; }}>
      <form class="done-tell-line" onSubmit={(e) => { e.preventDefault(); void f.send(); }}>
        <span class="done-tell-words">{words.title}{names ? " Tell" : ""}</span>
        {/* The last name stays: with nobody to tell, closing is the answer. */}
        <span class="done-tell-names">{!tell.length && <span class="done-tell-who"><Listbox ariaLabel="Reviewer" placeholder="Who should look at it?" value="" options={offer.choices.map((x) => ({ value: x.id, label: x.name }))}
          onChange={(id) => { f.choose(id); requestAnimationFrame(() => box.current?.focus({ preventScroll: true })); }} /></span>}{tell.map((x) => (
          <Chip key={x.id} title={x.why} disabled={locked} {...(review ? (offer.choices.length > 1 ? { removeLabel: `Choose somebody other than ${x.name}`, onRemove: () => {
            f.remove(x.id);
            requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(".done-tell-who button")?.focus({ preventScroll: true }));
          } } : {}) : tell.length > 1 ? { removeLabel: `Do not tell ${x.name}`, onRemove: () => {
            if (tell.length === 2) box.current?.focus({ preventScroll: true }); // the last name has nothing to press
            f.remove(x.id);
          } } : {})}>{x.name}</Chip>
        ))}</span>
        <span class="done-tell-about muted ell" title={offer.title}>about {offer.title}</span>
        {f.linked.length > 0 && <Chip title={f.linked.join(", ")} disabled={locked} removeLabel={f.linked.length === 1 ? `Do not mention ${f.linked[0]}` : "Do not mention the linked work"} onRemove={() => { box.current?.focus({ preventScroll: true }); f.leaveLinks(); }}><Icon name="link" size={12} /> <span class="done-tell-link ell">{f.linked.length === 1 ? f.linked[0] : `${f.linked.length} linked items`}</span></Chip>}
        <input ref={box} class="inp sm done-tell-what" aria-label={`${words.box}, optional`} placeholder={`${words.box} (optional)`} value={text} maxLength={2000} readOnly={locked}
          onInput={(e) => { if (!locked) f.setText(e.currentTarget.value); }}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.isComposing || e.keyCode === 229 || e.repeat || !e.currentTarget.value.trim())) e.preventDefault(); }} />
        <span class="done-tell-acts">
          <Button size="sm" kind="primary" type="submit" busy={sending.kind === "sending"} disabled={!tell.length}>{sending.kind === "sending" ? "Telling…" : sending.kind === "unsure" ? "Try again" : "Tell them"}</Button>
          <IconButton icon="x" label="Do not tell anybody" size={12} disabled={sending.kind === "sending"} onClick={f.close} />
        </span>
      </form>
      {"error" in sending && <ErrorNote error={sending.error} />}
    </section>
  );
}
