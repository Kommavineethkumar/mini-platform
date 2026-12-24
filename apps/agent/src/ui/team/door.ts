// The way into Shared chats, and all of it that is loaded with an ordinary chat: which team this is, what the person asked for,
// and a teammate's link from Mini. The page and the dialog come with ./TeamChats when one of them opens.
import type { CollabScope } from "@mini/sdk";
import { createContext } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Controller } from "../controller";
import { teamName, useTeam } from "./rooms";

export interface Door {
  scope: CollabScope;
  /** The workspace's or project's name, for a row's words. */
  team: string;
  /** Open the dialog for one of the person's own chats. It asks; it never shares by itself. */
  share: (chatId: string) => void;
}
/** Only there in a team workspace or project, so a row that needs it is not shown anywhere else. */
export const TeamDoor = createContext<Door | undefined>(undefined);

export interface DoorState {
  door: Door | undefined;
  /** The chat the dialog is open for. */
  sharing: string | undefined;
  closeSharing: () => void;
  /** The shared chat to show, when a link named one. `n` counts the asks, so the same link works twice. */
  asked: { id: string; n: number } | undefined;
}

export function useTeamDoor(c: Controller, showPage: () => void): DoorState {
  const scope = useTeam(c.mini);
  const [sharing, setSharing] = useState<{ chat: string; of: string }>();
  const [asked, setAsked] = useState<DoorState["asked"]>();
  const show = useRef(showPage);
  show.current = showPage;
  // Mini opens the Agent for a shared chat: a teammate's link, a hand-over, a mention.
  useEffect(() => c.mini.shared?.onOpen?.((id) => { setAsked((now) => ({ id, n: (now?.n ?? 0) + 1 })); show.current(); }), [c]);
  const key = scope?.key;
  const door = useMemo<Door | undefined>(() => scope && { scope, team: teamName(scope), share: (chat) => setSharing({ chat, of: scope.key }) }, [scope]);
  // A dialog belongs to the workspace it was opened in, and goes with it.
  return { door, sharing: sharing && sharing.of === key ? sharing.chat : undefined, closeSharing: () => setSharing(undefined), asked };
}
