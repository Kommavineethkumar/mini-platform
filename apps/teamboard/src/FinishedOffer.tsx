// "Finished. Tell Asha and Cy?" under a team board, after this person moves a task to Done and somebody would want to know.
// Nothing is sent until "Tell them" is pressed, and only to the names that show. It never takes the keyboard, one shows at a
// time, and it goes with the task: out of Done, or deleted. What was typed is kept in case the task comes back.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Chip, ErrorNote, IconButton } from "@mini/kit";
import { finishedBody } from "@mini/briefs/handover";
import type { Person, Task } from "./core";
import { tellOnce, type TellApi } from "./tellOnce";
import { inWords, whoToTell, type Teller } from "./whoWaits";
import "./waits.css";

/** An offer nobody touched leaves by itself; the line that says who was told stays a moment. */
const LEAVE_MS = 90_000, TOLD_MS = 6000;
/** A press this soon after one offer took the place of another was meant for the one before. */
const SWAP_MS = 400;

interface Offer { api: TellApi; taskId: string; title: string; tell: Teller[]; at: number; swapped: boolean }
type Sending = { kind: "idle"; error?: string } | { kind: "sending" } | { kind: "unsure"; error: string; body: string; since: number } | { kind: "told"; names: string };
const IDLE: Sending = { kind: "idle" };

export interface FinishedOffer {
  /** This person moved `task` here from column `from`. Says the offer in words for a screen reader, or "" when there is none. */
  moved(from: string, task: Task): string;
  offer: Offer | null; tell: Teller[]; text: string; sending: Sending;
  setText(text: string): void; remove(id: string): void; send(): Promise<void>; close(): void;
}

export function useFinishedOffer(p: {
  /** A team board this person can change. */
  on: boolean; api: TellApi; tasks: Task[]; people: Person[]; meId: string; doneColumn: string | undefined; say: (words: string) => void; onTold: () => void;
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
    setText((next && drafts.current.get(next.taskId)) ?? "");
    setSending(IDLE);
  };
  /** Only people who are still on the board can be told. */
  const here = (o: Offer | null) => o ? o.tell.filter((x) => p.people.some((person) => person.id === x.id)) : [];
  const tell = here(offer);
  const task = offer && p.tasks.find((t) => t.id === offer.taskId);
  const gone = !!offer && (!p.on || offer.api !== p.api || task?.column !== p.doneColumn || (tell.length === 0 && sending.kind !== "told"));
  useEffect(() => {
    const o = now.current.offer;
    if (!gone || !o) return;
    if (now.current.text.trim() && now.current.sending.kind === "idle") drafts.current.set(o.taskId, now.current.text);
    show(null);
  }, [gone, offer]);

  return {
    offer: gone ? null : offer, tell, text, sending, setText,
    moved(from, moved) {
      const l = latest.current, was = now.current;
      if (!l.on || !l.doneColumn || moved.column !== l.doneColumn || from === l.doneColumn) return "";
      // Half written, or on its way: the newer one does not push it out.
      if (was.offer && was.offer.taskId !== moved.id && was.sending.kind !== "told" && (was.text.trim() || was.sending.kind !== "idle")) return "";
      const people = whoToTell(moved, l.tasks, l.people, l.meId, l.doneColumn);
      if (!people.length) { if (was.offer) show(null); return ""; }
      show({ api: l.api, taskId: moved.id, title: moved.title, tell: people, at: Date.now(), swapped: !!was.offer });
      return `You can tell ${inWords(people.map((x) => x.name))} that it is finished.`;
    },
    remove(id) {
      const o = now.current.offer;
      if (!o || now.current.sending.kind !== "idle" || here(o).length < 2) return;
      const next = { ...o, tell: o.tell.filter((x) => x.id !== id) };
      now.current.offer = next;
      paintOffer(next);
    },
    async send() {
      const { offer: o, sending: was } = now.current;
      if (!o || o !== offer || gone || !tell.length || was.kind === "sending" || was.kind === "told") return;
      if (o.swapped && Date.now() - o.at < SWAP_MS) return;
      const retry = was.kind === "unsure" ? was : null;
      const body = retry?.body ?? finishedBody(tell.map((x) => x.id), now.current.text);
      const since = retry?.since ?? Date.now(), names = inWords(tell.map((x) => x.name));
      setSending({ kind: "sending" });
      const told = await tellOnce(o.api, { taskId: o.taskId, body, meId: p.meId, since, check: !!retry });
      if (told.ok) { drafts.current.delete(o.taskId); latest.current.onTold(); }
      if (now.current.offer !== o) { if (told.ok && latest.current.api === o.api) latest.current.say(`Told ${names} that ${o.title} is finished.`); return; }
      if (told.ok) { setText(""); setSending({ kind: "told", names }); latest.current.say(`Told ${names}.`); }
      else setSending(told.unsure ? { kind: "unsure", error: told.error, body, since } : { kind: "idle", error: told.error });
    },
    close() { const o = now.current.offer; if (o) drafts.current.delete(o.taskId); show(null); },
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
    <section ref={root} class="done-tell" data-undo={offer.taskId} aria-label="People told" tabIndex={-1}>
      <div class="done-tell-line">
        <span class="done-tell-words">Told {sending.names}<span class="muted"> · {offer.title}</span></span>
        <IconButton icon="x" label="Dismiss" size={12} onClick={f.close} />
      </div>
    </section>
  );
  const names = inWords(tell.map((x) => x.name));
  const locked = sending.kind !== "idle"; // on its way, or perhaps there already: the words must stay the same
  return (
    <section ref={root} class="done-tell mini-settle-sm" data-undo={offer.taskId} aria-label={`Finished. Tell ${names}?`} onFocusCapture={() => { hadFocus.current = true; }}
      onFocusOut={(e) => { if (e.relatedTarget && !root.current?.contains(e.relatedTarget as Node)) hadFocus.current = false; }}>
      <form class="done-tell-line" onSubmit={(e) => { e.preventDefault(); void f.send(); }}>
        <span class="done-tell-words">Finished. Tell</span>
        {/* The last name stays: with nobody to tell, closing is the answer. */}
        <span class="done-tell-names">{tell.map((x) => (
          <Chip key={x.id} title={x.why} disabled={locked} {...(tell.length > 1 ? { removeLabel: `Do not tell ${x.name}`, onRemove: () => {
            if (tell.length === 2) box.current?.focus({ preventScroll: true }); // the last name has nothing to press
            f.remove(x.id);
          } } : {})}>{x.name}</Chip>
        ))}</span>
        <span class="done-tell-about muted ell" title={offer.title}>about {offer.title}</span>
        <input ref={box} class="inp sm done-tell-what" aria-label="What was done, optional" placeholder="What was done (optional)" value={text} maxLength={2000} readOnly={locked}
          onInput={(e) => { if (!locked) f.setText(e.currentTarget.value); }}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.isComposing || e.keyCode === 229 || e.repeat || !e.currentTarget.value.trim())) e.preventDefault(); }} />
        <span class="done-tell-acts">
          <Button size="sm" kind="primary" type="submit" busy={sending.kind === "sending"}>{sending.kind === "sending" ? "Telling…" : sending.kind === "unsure" ? "Try again" : "Tell them"}</Button>
          <IconButton icon="x" label="Do not tell anybody" size={12} disabled={sending.kind === "sending"} onClick={f.close} />
        </span>
      </form>
      {"error" in sending && <ErrorNote error={sending.error} />}
    </section>
  );
}
