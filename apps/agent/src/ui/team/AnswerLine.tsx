// Looks after what this device asked the team: it closes a question once the agent has its answer, says when a teammate answered,
// and keeps an answer that came too late over the message box. Loaded only while something is asked. docs/design/agent-shared-chats.md
import { Avatar, Button, Icon, IconButton } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { CLOSED_MS, type TeamAsk, replyWords } from "../../core/team/asks";
import { planDecided } from "../../core/team/planAsk";
import { shareWords } from "../../core/team/jobs";
import { namesOf } from "../../core/team/checks";
import { cleanLine } from "../../core/team/shared";
import type { Controller, UiState } from "../controller";
import { askTitle, useTeamAsks } from "./askDesk";
import type { Door } from "./door";
import { EndDialog } from "./Ended";
import "./team.css";

export function AnswerLine({ c, s, door, chatId }: { c: Controller; s: UiState; door: Door; /** The chat on screen. */ chatId: string | undefined }) {
  const desk = useTeamAsks(c, door.scope);
  const [busy, setBusy] = useState(false);
  const live = desk.state === "live";
  const say = (words: string) => { try { c.mini.ui.toast(words); } catch { /* outside the shell */ } };
  const asked = Object.entries(door.asks).flatMap(([id, from]) => {
    const ask = desk.asks.find((a) => a.id === id && a.closed === undefined);
    return ask ? [{ ask, from, step: Object.values(s.runs).flatMap((r) => r.conversationId === from.chat ? r.steps : []).find((x) => x.id === from.step) }] : [];
  });

  // A plan is decided in its own chat, so it is looked at while that is on screen.
  const conv = s.conv, plans = asked.filter((x) => conv && x.from.chat === conv.id && planDecided(x.from.step, conv, Object.values(s.runs).filter((r) => r.conversationId === conv.id)));
  // The person answered, or cancelled: no one needs to think about it any more. One that ran out of time stays open for an answer.
  const settled = [...asked.filter((x) => x.step && (x.step.status === "ok" || x.step.status === "denied")), ...plans];
  const over = settled.map((x) => x.ask.id).join(" ");
  useEffect(() => {
    if (!over || !live || desk.readOnly) return;
    void (async () => { for (const { ask } of settled) await desk.close(ask).catch(() => {}); door.noted(); })();
  }, [over, live, desk.readOnly]);

  // Answers that were there when this device looked for the first time are no news.
  const known = useRef<Set<string>>();
  const news = asked.flatMap((x) => x.ask.replies.map((r) => ({ key: `${r.id} ${r.at}`, by: r.by.name, chat: x.from.chat }))), keys = news.map((n) => n.key).join("\n");
  useEffect(() => {
    if (!live) return;
    if (!known.current) { known.current = new Set(news.map((n) => n.key)); return; }
    for (const n of news) if (!known.current.has(n.key)) {
      known.current.add(n.key);
      if (n.chat !== chatId) say(`${n.by} answered a question from “${s.convs.find((x) => x.id === n.chat)?.title ?? "your chat"}”`);
    }
  }, [live, keys]);

  // Closed with answers: those who gave them can hear how it ended, when the person says so. It is asked once, in that chat.
  const shut = Object.entries(door.asks).filter(([, a]) => a.over !== undefined).map(([id, from]) => ({ id, from, ask: desk.asks.find((a) => a.id === id) }));
  const done = live ? shut.filter((x) => !x.ask || !!x.ask.end || Date.now() - (x.from.over ?? 0) > CLOSED_MS).map((x) => x.id).join(" ") : "";
  useEffect(() => { if (done) void desk.forget(done.split(" "), true).then(door.noted, () => {}); }, [done]);
  const [ending, setEnding] = useState<TeamAsk>();
  const ended = shut.find((x) => x.from.chat === chatId && x.ask?.closed !== undefined && !x.ask.end && x.ask.replies.length > 0)?.ask;

  const late = asked.find((x) => x.from.chat === chatId && x.step && (x.step.status === "error" || x.step.status === "stopped") && x.ask.replies.length > 0);
  const reply = late?.ask.replies.at(-1);
  const dialog = ending && <EndDialog door={door} desk={desk} ask={desk.asks.find((a) => a.id === ending.id) ?? ending} onClose={() => setEnding(undefined)} />;
  if (!late || !reply) return ended && !desk.readOnly ? <><div class="ag-strip-wrap"><section class="ag-strip tc-tipline" aria-label="A question your team answered">
    <Icon name="check" size={16} />
    <button type="button" class="tc-tipline-text" title="Open the question" onClick={() => door.see(ended.id)}><span role="status"><strong>Tell {namesOf(ended.replies.map((r) => r.by.name))} how this ended?</strong> {askTitle(ended)}</span></button>
    <Button size="sm" haspopup="dialog" disabled={!live} onClick={() => setEnding(ended)}>Tell them…</Button>
    <IconButton icon="x" label="Don't say how it ended" onClick={() => void desk.forget([ended.id], true).then(door.noted, () => {})} />
  </section></div>{dialog}</> : dialog || null;
  const act = async (ask: TeamAsk, then?: () => Promise<void>) => {
    setBusy(true);
    if (then) desk.using(ask, reply.id);
    try { await desk.close(ask, !then); door.noted(); await then?.(); } catch (e) { say(shareWords(e)); } finally { setBusy(false); }
  };
  const off = busy || !live || desk.readOnly, words = replyWords(late.ask, reply);
  return <div class="ag-strip-wrap"><section class="ag-strip tc-tipline" aria-label="An answer from your team">
    <Avatar name={reply.by.name} size={20} />
    <button type="button" class="tc-tipline-text" title="Read it in full" onClick={() => door.see(late.ask.id)}><span role="status"><strong>{reply.by.name}</strong> answered: {cleanLine(words, 400)}</span></button>
    <Button size="sm" disabled={off} title="Puts it in your message box. You send it." onClick={() => void act(late.ask, () => c.useSuggestion(late.from.chat, words))}>Use</Button>
    <IconButton icon="x" label="Close this question" disabled={off} onClick={() => void act(late.ask)} />
  </section></div>;
}
