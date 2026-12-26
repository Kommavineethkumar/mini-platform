// Thanking somebody: who, a picture, a few words, and who can see it, with the card as it will stand.
import { useId, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Select, TextArea } from "@mini/kit";
import { toPortalError } from "../host";
import { toast } from "../kitx";
import { findChoices } from "../profile";
import { notReached } from "../reach";
import { useSession } from "../session";
import { LOOKS, PEOPLE_MAX, WORDS_MAX, lookOf, thankedNames, thanksProblem, type LookId, type SeenBy, type Thanked } from "../thanks";
import * as api from "../thanksApi";
import { bare, workspaceDisplayNames } from "../util";
import { PickWords } from "./EditProfile";
import { ThanksFace } from "./ThanksCard";
import "./thanks.css";

export interface ThanksStart {
  /** Whom to thank (bare ids). */ to?: readonly string[];
  /** The workspace whose thanks were being looked at. */ workspace?: string;
  /** The message it is about, and what its conversation is called. */ message?: { id: string; conversation: string; place?: string };
}

export function GiveThanks({ start = {}, onClose, onGiven }: { start?: ThanksStart; onClose: () => void; onGiven?: (t: Thanked) => void }) {
  const s = useSession(), org = bare(s.org.id), me = s.me.user.id, id = useId();
  const people = useMemo(() => s.people.filter((p) => p.status !== "removed" && bare(p.userId) !== bare(me)).map((p) => ({ id: bare(p.userId), name: p.name || p.email, email: p.email })), [s.people, me]);
  const nameOf = (x: string) => people.find((p) => p.id === x)?.name ?? "Somebody";
  // Two people of one name are told apart by their address.
  const choices = useMemo(() => people.map((p) => ({ value: p.id, label: p.name, ...(p.email && p.email !== p.name ? { sub: p.email } : {}) })), [people]);
  const names = useMemo(() => workspaceDisplayNames(s.org.workspaces ?? []), [s.org.workspaces]);
  const [to, setTo] = useState<string[]>(() => (start.to ?? []).map(bare).filter((x) => people.some((p) => p.id === x)));
  const [look, setLook] = useState<LookId>("thanks"), [words, setWords] = useState("");
  const [seen, setSeen] = useState(start.message ? "conversation" : start.workspace ? `ws:${bare(start.workspace)}` : "org");
  const [error, setError] = useState(""), [busy, setBusy] = useState(false), running = useRef(false);
  const sent = useRef({ words: "", id: "" });
  const place = start.message?.place;
  const places = [
    ...(start.message ? [{ value: "conversation", label: place ? `Only people in ${place}` : "Only the people in this conversation" }] : []),
    ...(s.org.workspaces ?? []).map((w) => ({ value: `ws:${bare(w.id)}`, label: `Everyone in the workspace ${names.get(w.id) ?? w.name}` })),
    { value: "org", label: `Everyone in ${s.org.name}` },
  ];
  const seenBy: SeenBy = seen === "conversation" && start.message ? { kind: "conversation", id: start.message.conversation } : seen.startsWith("ws:") ? { kind: "workspace", id: seen.slice(3) } : { kind: "org" };
  const wsName = seenBy.kind === "workspace" ? (s.org.workspaces ?? []).find((w) => bare(w.id) === seenBy.id)?.name : undefined;
  const missing = thanksProblem({ to, words });
  const give = async () => {
    if (running.current) return;
    if (missing) { setError(missing); return; }
    const input = { to, words: words.trim(), look, seenBy, ...(start.message ? { message: start.message.id } : {}) }, key = JSON.stringify(input);
    // The same one sent again after a lost answer is one; other words are another.
    if (sent.current.words !== key) sent.current = { words: key, id: crypto.randomUUID() };
    running.current = true; setBusy(true); setError("");
    try {
      const t = await api.giveThanks(s.account, org, input, sent.current.id);
      toast(`You thanked ${thankedNames(t, me)}`, "ok", { label: "See it", run: () => s.go("thanks", { thanks: t.id, at: String(Date.now()) }) });
      onGiven?.(t);
      onClose();
    } catch (e) { setError(notReached(e) ? "Portal could not be reached, so nothing was sent yet. Your words are still here." : toPortalError(e).message); }
    finally { running.current = false; setBusy(false); }
  };
  const arrows = (e: KeyboardEvent) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = LOOKS[(LOOKS.findIndex((l) => l.id === look) + step + LOOKS.length) % LOOKS.length]!;
    setLook(next.id);
    (e.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-pick="${next.id}"]`)?.focus();
  };
  return (
    <Dialog title="Say thanks" sub="Whoever you thank is told." width={560} typed={[words, to]} onClose={busy ? undefined : onClose}
      footer={<><span style={{ flex: 1 }} /><Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="primary" disabled={busy || !!missing} title={missing} onClick={() => void give()}>{busy ? "Sending…" : "Say thanks"}</Button></>}>
      <div class="thx-form">
        <PickWords label="Who you thank" placeholder="Type a name" values={to} max={PEOPLE_MAX} disabled={busy} show={nameOf} find={(t) => (t.trim() ? findChoices(choices, t, 6) : [])} onChange={(next) => { setTo(next); setError(""); }} />
        <div>
          <span class="lbl" id={`${id}-l`}>What for</span>
          <div class="thx-looks" role="radiogroup" aria-labelledby={`${id}-l`} onKeyDown={arrows}>
            {LOOKS.map((l) => <button key={l.id} type="button" role="radio" class="thx-look" data-look={l.id} data-pick={l.id} aria-checked={l.id === look} tabIndex={l.id === look ? 0 : -1} disabled={busy} onClick={() => setLook(l.id)}>
              <span aria-hidden="true">{l.mark}</span>{l.label}
            </button>)}
          </div>
        </div>
        <TextArea label="In your words" rows={3} value={words} maxLength={WORDS_MAX} disabled={busy} placeholder={lookOf(look).say} onInput={(v) => { setWords(v); setError(""); }} />
        <Select label="Who can see it" value={seen} options={places} disabled={busy} onChange={(v) => { setSeen(v); setError(""); }} />
        {!missing && <div>
          <span class="lbl">How it will look</span>
          <div class="thx" data-look={look}><ThanksFace t={{ from: { id: me, name: s.me.user.name }, to: to.map((x) => ({ id: x, name: nameOf(x) })), words: words.trim(), look, seenBy: { kind: seenBy.kind, ...(seenBy.kind === "conversation" ? { name: place } : { name: wsName }) } }} me={me} org={s.org.name} /></div>
        </div>}
        <ErrorNote error={error || null} />
      </div>
    </Dialog>
  );
}
