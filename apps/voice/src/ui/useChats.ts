// The Agent chat each request in Recent went to, by row, so a row can open it or go on in it. The session gives it to Voice's own view
// alone (core/ownCalls.ts `chats`), and nothing of it is kept.
import { useEffect, useState } from "preact/hooks";
import type { VoiceSessionState } from "@mini/sdk/voice-session";
import type { OwnCall } from "../core/ownCalls";

export type Chats = Readonly<Record<string, string>>;
const NONE: Chats = {};

export function useChats(s: Pick<VoiceSessionState, "history">, call: (name: OwnCall, args?: unknown) => Promise<unknown>): Chats {
  const [chats, setChats] = useState<Chats>(NONE);
  // A row has its chat once the Agent has it, which is when its status or its answer changes.
  const rows = JSON.stringify(s.history.map((h) => [h.id, h.agent, h.reply !== ""]));
  useEffect(() => {
    if (rows === "[]") { setChats(NONE); return; }
    let live = true;
    void call("chats").then((r) => { if (live) setChats(r && typeof r === "object" ? (r as Chats) : NONE); }, () => { /* the rows stand without */ });
    return () => { live = false; };
  }, [rows]);
  return chats;
}
