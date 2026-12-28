// "Asked for in <team>" on Start (docs/design/builder-team-apps.md, "Asking for an app"): what someone needs an app for, who wants it
// too, and who is making it. Someone who makes it gets the words in the box above, to read and change first. What someone suggests to
// change in an app that the team uses stands there too: whoever keeps that app gets the words in that app's own box.
import { ago, Avatar, Banner, Button, TextArea } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { TeamApp } from "../core/teamApps";
import { type AboutApp, askLine, made, makingLine, MAX_ASK, MAX_WHY, type TeamAsk, type TeamAsks as Asks } from "../core/teamAsks";
import { TeamGone } from "./TeamGone";
import { useEnterSend } from "./useEnterSend";
import "./TeamApps.css";

/** How many asks show before the rest are asked for. */
const FIRST = 4;

export interface TeamAsksProps {
  team: string;
  asks: Asks;
  canWrite: boolean;
  /** Puts the words in Start's box, as the start of an app for this ask. */
  onMake: (a: TeamAsk) => void;
  onOpen: (app: TeamApp) => void;
  /** The person keeps this app (its id in Mini) in their Builder, so a change to it is theirs to make. */
  keeps?: (app: string) => boolean;
  /** Opens that app with the words in its box. */
  onChange?: (a: TeamAsk) => void;
  /** Says to whoever asked that it is in the app, or with a reason that it will not be for now. */
  onAnswer?: (a: TeamAsk, no?: string) => Promise<void>;
  /** An app that the person wants to suggest a change to: the box is open for it. */
  about?: AboutApp | null;
  onAboutEnd?: () => void;
  /** What the team already has that is like the words of an ask being written (ui/TeamSame.tsx). `done`: that settles it, so the box closes. */
  same?: (text: string, done: () => void) => ComponentChildren;
}

/** Re-rendered by its owner whenever the team's room changes. */
export function TeamAsks({ team, asks, canWrite, onMake, onOpen, keeps, onChange, onAnswer, about = null, onAboutEnd, same }: TeamAsksProps) {
  const all = asks.asks();
  const [open, setOpen] = useState(false), [more, setMore] = useState(false), [error, setError] = useState<string>();
  const [gone, setGone] = useState<{ id: string; text: string; said: boolean; back: () => Promise<void> }>();
  /** The ask that a "not now" is being written for. */
  const [no, setNo] = useState<string | null>(null);
  const head = useRef<HTMLDivElement>(null);
  if (!all.length && !canWrite) return null;
  const run = async (work: () => Promise<void>): Promise<boolean> => {
    setError(undefined);
    try { await work(); return true; } catch (e) { setError(e instanceof Error ? e.message : "That didn't work. Try again in a moment."); return false; }
  };
  // Closed by its own button or by sending: the keyboard goes back to the button that opened it.
  const close = () => { setOpen(false); onAboutEnd?.(); requestAnimationFrame(() => head.current?.querySelector<HTMLElement>("button")?.focus()); };
  const takeBack = (a: TeamAsk) => void run(async () => { const back = await asks.unask(a.id); setGone(back && { id: a.id, text: a.text, said: a.wants.length + a.makers.length > 0, back }); });
  const putBack = () => { if (gone) void run(gone.back).then((went) => { if (!went) return; setGone(undefined); requestAnimationFrame(() => head.current?.querySelector<HTMLElement>("button")?.focus()); }); };
  const shown = more ? all : all.slice(0, FIRST);
  return (
    <section class="bd-apps bd-team-asks" aria-labelledby="bd-team-asks-h">
      <div class="bd-apps-head" ref={head}>
        <h2 id="bd-team-asks-h" class="bd-apps-h">Asked for in {team}</h2>
        {canWrite && <Button size="sm" kind="ghost" expanded={open && !about} onClick={() => { if (open && !about) return close(); onAboutEnd?.(); setOpen(true); }}>Ask for an app</Button>}
      </div>
      {error && <Banner tone="warn" role="alert" title={error} onDismiss={() => setError(undefined)} />}
      {(open || about) && <AskBox key={about?.app ?? ""} team={team} about={about} onSend={(text) => run(() => (about ? asks.ask(text, about) : asks.ask(text)))} onClose={close} same={about ? undefined : same} />}
      {gone && <TeamGone key={gone.id} text={gone.text} {...(gone.said ? { more: "What others said to it does not come back." } : {})} onBack={putBack} />}
      {!all.length && !open && !about && <p class="muted small">Say what you need an app for. Anyone in {team} can make it.</p>}
      {all.length > 0 && (
        <ul class="bd-says" aria-label={`Apps asked for in ${team}`}>
          {shown.map((a) => {
            const making = a.makers.some((m) => m.mine), who = [a.about ? `${a.problem ? "A problem in" : "A change to"} ${a.about.name}` : "", askLine(a), makingLine(a)].filter(Boolean).join(". "), ours = Boolean(a.about && canWrite && keeps?.(a.about.app));
            return (
              <li key={a.id} class="bd-say">
                <Avatar name={a.face ?? a.by} size={24} />
                <div class="bd-say-body">
                  <p class="bd-say-head"><b>{a.by}</b> <span class="muted small num">{a.waiting ? "Waiting to send" : ago(a.at)}</span></p>
                  <p class="bd-say-text">{a.text}</p>
                  {who && <p class="muted small">{who}.</p>}
                  <div class="bd-say-acts">
                    {ours && !made(a) && <Button size="sm" label={`Change this: ${a.text}`} title={`Opens ${a.about?.name}, with these words in its box`} onClick={() => onChange?.(a)}>Change this</Button>}
                    {ours && !made(a) && <Button size="sm" kind="ghost" label={`It's in the app: ${a.text}`} onClick={() => void run(async () => onAnswer?.(a))}>It's in the app</Button>}
                    {ours && !made(a) && <Button size="sm" kind="ghost" expanded={no === a.id} label={`Not now: ${a.text}`} onClick={() => setNo(no === a.id ? null : a.id)}>Not now…</Button>}
                    {!a.about && a.makers.map((m) => m.app && <Button key={m.app.key} size="sm" label={m.mine ? `Open ${m.app.name}` : `Try ${m.app.name} by ${m.by}`} onClick={() => { if (m.app) onOpen(m.app); }}>{m.mine ? "Open" : "Try"} {m.app.name}</Button>)}
                    {canWrite && !a.mine && !ours && !(a.about && made(a)) && <Button size="sm" kind="ghost" pressed={a.wanted} label={`I want this too: ${a.text}`} onClick={() => void run(() => asks.want(a.id, !a.wanted))}>I want this too</Button>}
                    {canWrite && !a.about && !making && <Button size="sm" {...(a.makers.length ? { kind: "ghost" as const } : {})} label={`Make this: ${a.text}`} title="Puts these words in the box above, for you to change first" onClick={() => onMake(a)}>Make this</Button>}
                    {canWrite && !a.about && making && !made(a) && <Button size="sm" kind="ghost" label={`I'm not making this: ${a.text}`} onClick={() => void run(() => asks.making(a.id, null))}>I'm not making this</Button>}
                    {canWrite && a.mine && <Button size="sm" kind="ghost" label={`${made(a) ? "Remove" : "Take back"}: ${a.text}`} onClick={() => takeBack(a)}>{made(a) ? "Remove" : "Take back"}</Button>}
                  </div>
                  {no === a.id && ours && !made(a) && <NotNow to={a.by} onSend={(why) => run(async () => onAnswer?.(a, why))} onClose={() => setNo(null)} />}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {all.length > FIRST && <div><Button size="sm" kind="ghost" expanded={more} onClick={() => setMore(!more)}>{more ? "Show fewer" : `Show all ${all.length}`}</Button></div>}
    </section>
  );
}

/** Why not, for whoever asked. */
function NotNow({ to, onSend, onClose }: { to: string; onSend: (why: string) => Promise<boolean>; onClose: () => void }) {
  const [why, setWhy] = useState(""), [busy, setBusy] = useState(false);
  const send = () => {
    if (!why.trim() || busy) return;
    setBusy(true);
    void onSend(why).then((went) => { if (went) onClose(); else setBusy(false); });
  };
  const box = useEnterSend(send);
  useEffect(() => { box.current?.querySelector("textarea")?.focus(); }, [box]);
  return (
    <div class="bd-say-reply" ref={box}>
      <TextArea label="Why not now?" rows={2} maxLength={MAX_WHY} value={why} onInput={setWhy} placeholder="For example: after the stock count in May" hint={`${to} gets this as a message, and everyone in the team can read it.`} />
      <div class="bd-say-acts">
        <Button size="sm" kind="primary" disabled={busy || !why.trim()} onClick={send}>Tell {to}</Button>
        <Button size="sm" kind="ghost" onClick={onClose}>Cancel</Button>
      </div>
    </div>
  );
}

/** Enter sends, as in the box for a comment. What was typed stays when it could not be sent. */
function AskBox({ team, about, onSend, onClose, same }: { team: string; about: AboutApp | null; onSend: (text: string) => Promise<boolean>; onClose: () => void; same?: TeamAsksProps["same"] }) {
  const [text, setText] = useState(""), [busy, setBusy] = useState(false);
  const send = () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    void onSend(text).then((went) => { if (went) onClose(); else setBusy(false); });
  };
  const box = useEnterSend(send);
  // Last on the page: the whole box comes into view, not only the line being typed in.
  useEffect(() => { box.current?.querySelector("textarea")?.focus({ preventScroll: true }); box.current?.scrollIntoView?.({ block: "nearest" }); }, [box]);
  return (
    <div class="bd-say-reply" ref={box}>
      <TextArea label={about ? `What should change in ${about.name}?` : "What should the app do?"} rows={2} maxLength={MAX_ASK} value={text} onInput={setText}
        placeholder={about ? "For example: a due date on every deal" : "For example: a list of who has which key, that everyone can change"} hint={about ? `Everyone in ${team} can read this. Whoever makes the app sees it there too.` : `Everyone in ${team} can read this.`} />
      {same?.(text, onClose)}
      <div class="bd-say-acts">
        <Button size="sm" kind="primary" disabled={busy || !text.trim()} onClick={send}>{about ? "Suggest it" : "Ask the team"}</Button>
        <Button size="sm" kind="ghost" onClick={onClose}>Cancel</Button>
      </div>
    </div>
  );
}
