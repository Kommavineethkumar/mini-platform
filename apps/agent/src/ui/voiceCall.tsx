// Calling the open chat or a bot by voice (docs/design/chat-modes-and-calls.md). The Voice app holds the microphone and the call;
// this only asks it to ring (`voice.session` `start {call}`), on a person's press, and shows Hang up while a call is on. Without
// Voice, or with one that cannot make calls, there is no button.
import { Button, IconButton } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import type { Controller } from "./controller";
import { toastError } from "./common";
import { callsOf, NO_CALL, type CallState } from "./voiceCalls";

function useCalls(c: Controller): CallState {
  const calls = callsOf(c.mini);
  const [state, setState] = useState<CallState>(NO_CALL);
  useEffect(() => {
    const off = calls.watch(() => setState(calls.state));
    setState(calls.state);
    return off;
  }, [calls]);
  return state;
}

export interface CallWho { id: string; title: string; kind: "bot" | "chat" }
/** Without `who` it is a new chat: Voice rings Mini and starts the chat with the first words. */
const ring = (c: Controller, who?: CallWho) => void callsOf(c.mini).call("start", { source: "agent", call: who ? { id: who.id, title: who.title.trim().slice(0, 60), kind: who.kind } : {} }).catch(() => toastError(c, "Voice did not answer. Try again."));
const hangUp = (c: Controller) => void callsOf(c.mini).call("end").catch(() => toastError(c, "Voice did not answer. Try again."));

/** In the message box while a chat is hands-free (Vibe): talk with this chat, or in a new one before it has any messages. */
export function TalkButton({ c, who }: { c: Controller; who?: CallWho }) {
  const calls = useCalls(c);
  if (!calls.ready) return null;
  return calls.on
    ? <Button size="sm" kind="ghost" icon="hangup" class="composer-talk" title={`On a call with ${calls.on.title}`} onClick={() => hangUp(c)}><span class="talk-text">Hang up</span></Button>
    : <Button size="sm" kind="ghost" icon="phone" class="composer-talk" title={`Talk ${who ? "with this chat" : "in a new chat"}, hands-free, until you hang up`} onClick={() => ring(c, who)}><span class="talk-text">Talk</span></Button>;
}

/** Beside a bot's name. */
export function CallButton({ c, who }: { c: Controller; who: CallWho }) {
  const calls = useCalls(c);
  if (!calls.ready) return null;
  return calls.on
    ? <IconButton icon="hangup" label={`Hang up the call with ${calls.on.title}`} onClick={() => hangUp(c)} />
    : <IconButton icon="phone" label={`Call ${who.title}`} onClick={() => ring(c, who)} />;
}
