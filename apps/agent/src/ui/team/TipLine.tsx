// Over the message box of a chat its owner shared: the message a teammate suggested, to use or dismiss. It also tells the checklist
// there which lines teammates took on, were asked for or can't do. Loaded only with a chat
// this device shared, so a person who only chats opens no room. docs/design/agent-shared-chats.md
import { Avatar, Button, IconButton, LinkButton } from "@mini/kit";
import type { CollabScope } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { shareWords } from "../../core/team/jobs";
import { type Helper, helpersOf, leaveIt } from "../../core/team/parts";
import { cleanLine } from "../../core/team/shared";
import { type Tip, TIP_CHARS } from "../../core/team/tips";
import type { ChecklistHelp } from "../common";
import type { Controller } from "../controller";
import { useTeamChats } from "./useTeamChats";
import "./team.css";

interface TipLineProps { c: Controller; scope: CollabScope; chatId: string; shares: readonly string[]; todo: readonly { text: string; status: string }[]; /** Where those lines are. */ where: "list" | "plan" | "draft"; onHelp: (help: ChecklistHelp | undefined) => void; onSee: (share: string) => void }

export function TipLine({ c, scope, chatId, shares, todo, where, onHelp, onSee }: TipLineProps) {
  const host = useTeamChats(c, scope, false, true, false, todo.length > 0);
  const [busy, setBusy] = useState(false);
  const mine = host ? host.rows.filter((r) => shares.includes(r.id) && r.by.id === host.me?.id) : [];
  const help = host ? helpersOf(todo, mine.map((r) => r.id), (id, text) => {
    const chat = mine.find((r) => r.id === id), part = chat && host.part(chat, text), want = chat && !part ? host.want(chat, text) : undefined;
    return part ? { name: part.by.name, is: part.is } : want && { name: want.is === "asked" ? want.to.name : want.by.name, is: want.is };
  }) : new Map<string, Helper>();
  const tell = useRef(onHelp), said = JSON.stringify([where, ...help]), see = useRef(onSee);
  see.current = onSee;
  tell.current = onHelp;
  useEffect(() => { tell.current(help.size ? { on: help, tell: (text, name) => void c.useSuggestion(chatId, leaveIt(text, name, where)), see: (chat) => see.current(chat) } : undefined); }, [said]);
  useEffect(() => () => tell.current(undefined), []);
  if (!host) return null;
  const waiting = mine.flatMap((r) => host.tips(r).waiting), tip = waiting[0];
  if (!tip) return null;
  const act = async (work: (tip: Tip) => Promise<void>) => {
    setBusy(true);
    try { await work(tip); } catch (e) { try { c.mini.ui.toast(shareWords(e)); } catch { /* outside the shell */ } } finally { setBusy(false); }
  };
  const off = busy || !host.tipsLive, more = waiting.length - 1;
  return <div class="ag-strip-wrap"><section class="ag-strip tc-tipline" aria-label="Suggested message">
    <Avatar name={tip.by.name} size={20} />
    <button type="button" class="tc-tipline-text" title="Read it in full" onClick={() => onSee(tip.chat)}><span role="status"><strong>{tip.by.name}</strong> suggests: {cleanLine(tip.text, TIP_CHARS)}</span></button>
    {more > 0 && <LinkButton size="sm" onClick={() => onSee(tip.chat)}>{more} more</LinkButton>}
    <Button size="sm" disabled={off} title="Puts it in your message box. You send it." onClick={() => void act(async (t) => { await host.used(t); await c.useSuggestion(chatId, t.text); })}>Use</Button>
    <IconButton icon="x" label="Dismiss this suggestion" disabled={off} onClick={() => void act(host.drop)} />
  </section></div>;
}
