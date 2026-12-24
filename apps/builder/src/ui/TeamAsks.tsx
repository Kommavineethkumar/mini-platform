// "Asked for in <team>" on Start (docs/design/builder-team-apps.md, "Asking for an app"): what someone needs an app for, who wants it
// too, and who is making it. Someone who makes it gets the words in the box above, to read and change first.
import { ago, Avatar, Banner, Button, TextArea } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { TeamApp } from "../core/teamApps";
import { askLine, made, makingLine, MAX_ASK, type TeamAsk, type TeamAsks as Asks } from "../core/teamAsks";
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
  /** What the team already has that is like the words of an ask being written (ui/TeamSame.tsx). `done`: that settles it, so the box closes. */
  same?: (text: string, done: () => void) => ComponentChildren;
}

/** Re-rendered by its owner whenever the team's room changes. */
export function TeamAsks({ team, asks, canWrite, onMake, onOpen, same }: TeamAsksProps) {
  const all = asks.asks();
  const [open, setOpen] = useState(false), [more, setMore] = useState(false), [error, setError] = useState<string>();
  const head = useRef<HTMLDivElement>(null), list = useRef<HTMLUListElement>(null);
  if (!all.length && !canWrite) return null;
  const run = async (work: () => Promise<void>): Promise<boolean> => {
    setError(undefined);
    try { await work(); return true; } catch (e) { setError(e instanceof Error ? e.message : "That didn't work. Try again in a moment."); return false; }
  };
  // Closed by its own button or by sending: the keyboard goes back to the button that opened it.
  const close = () => { setOpen(false); requestAnimationFrame(() => head.current?.querySelector<HTMLElement>("button")?.focus()); };
  const takeBack = (a: TeamAsk) => void run(() => asks.unask(a.id)).then((went) => { if (went) requestAnimationFrame(() => (list.current?.querySelector<HTMLElement>("button") ?? head.current?.querySelector<HTMLElement>("button"))?.focus()); });
  const shown = more ? all : all.slice(0, FIRST);
  return (
    <section class="bd-apps bd-team-asks" aria-labelledby="bd-team-asks-h">
      <div class="bd-apps-head" ref={head}>
        <h2 id="bd-team-asks-h" class="bd-apps-h">Asked for in {team}</h2>
        {canWrite && <Button size="sm" kind="ghost" expanded={open} onClick={() => (open ? close() : setOpen(true))}>Ask for an app</Button>}
      </div>
      {error && <Banner tone="warn" role="alert" title={error} onDismiss={() => setError(undefined)} />}
      {open && <AskBox team={team} onSend={(text) => run(() => asks.ask(text))} onClose={close} same={same} />}
      {!all.length && !open && <p class="muted small">Say what you need an app for. Anyone in {team} can make it.</p>}
      {all.length > 0 && (
        <ul class="bd-says" ref={list} aria-label={`Apps asked for in ${team}`}>
          {shown.map((a) => {
            const making = a.makers.some((m) => m.mine), who = [askLine(a), makingLine(a)].filter(Boolean).join(". ");
            return (
              <li key={a.id} class="bd-say">
                <Avatar name={a.by} size={24} />
                <div class="bd-say-body">
                  <p class="bd-say-head"><b>{a.by}</b> <span class="muted small num">{a.waiting ? "Waiting to send" : ago(a.at)}</span></p>
                  <p class="bd-say-text">{a.text}</p>
                  {who && <p class="muted small">{who}.</p>}
                  <div class="bd-say-acts">
                    {a.makers.map((m) => m.app && <Button key={m.app.key} size="sm" label={m.mine ? `Open ${m.app.name}` : `Try ${m.app.name} by ${m.by}`} onClick={() => { if (m.app) onOpen(m.app); }}>{m.mine ? "Open" : "Try"} {m.app.name}</Button>)}
                    {canWrite && !a.mine && <Button size="sm" kind="ghost" pressed={a.wanted} label={`I want this too: ${a.text}`} onClick={() => void run(() => asks.want(a.id, !a.wanted))}>I want this too</Button>}
                    {canWrite && !making && <Button size="sm" {...(a.makers.length ? { kind: "ghost" as const } : {})} label={`Make this: ${a.text}`} title="Puts these words in the box above, for you to change first" onClick={() => onMake(a)}>Make this</Button>}
                    {canWrite && making && !made(a) && <Button size="sm" kind="ghost" label={`I'm not making this: ${a.text}`} onClick={() => void run(() => asks.making(a.id, null))}>I'm not making this</Button>}
                    {canWrite && a.mine && <Button size="sm" kind="ghost" label={`${made(a) ? "Remove" : "Take back"}: ${a.text}`} onClick={() => takeBack(a)}>{made(a) ? "Remove" : "Take back"}</Button>}
                  </div>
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

/** Enter sends, as in the box for a comment. What was typed stays when it could not be sent. */
function AskBox({ team, onSend, onClose, same }: { team: string; onSend: (text: string) => Promise<boolean>; onClose: () => void; same?: TeamAsksProps["same"] }) {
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
      <TextArea label="What should the app do?" rows={2} maxLength={MAX_ASK} value={text} onInput={setText} placeholder="For example: a list of who has which key, that everyone can change" hint={`Everyone in ${team} can read this.`} />
      {same?.(text, onClose)}
      <div class="bd-say-acts">
        <Button size="sm" kind="primary" disabled={busy || !text.trim()} onClick={send}>Ask the team</Button>
        <Button size="sm" kind="ghost" onClick={onClose}>Cancel</Button>
      </div>
    </div>
  );
}
