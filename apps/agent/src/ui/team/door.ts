// The way into Shared chats, and all of it that is loaded with an ordinary chat: which team this is, what the person asked for,
// and a teammate's link from Mini. The page and the dialog come with ./TeamChats when one of them opens.
import type { CollabScope } from "@mini/sdk";
import { createContext } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { type Asked, type DeviceKv, deviceFor, type Mine } from "../../core/team/device";
import { type Kept, keptGuide } from "../../core/team/guide";
import type { Controller } from "../controller";
import { teamName, useTeam } from "./rooms";

export interface Door {
  scope: CollabScope;
  /** The workspace's or project's name, for a row's words. */
  team: string;
  /** Open the dialog for one of the person's own chats. It asks; it never shares by itself. */
  share: (chatId: string, /** One answer of it, to start from that alone. */ answer?: string) => void;
  /** Open the team's prompts, or the form that shares these words as one. It asks; it never shares by itself. */
  prompts: (words?: string) => void;
  /** Open the team's guidelines. */
  guide: () => void;
  /** The guidelines this person's agent follows here. From this device's own notes. */
  kept: Kept | undefined;
  /** What this device put to the team, by question. From its own notes: no room is opened to find out. */
  asks: Readonly<Record<string, Asked>>;
  /** Those notes changed. */
  noted: () => void;
  /** Open Shared chats at a chat or a question. */
  see: (id: string) => void;
}
/** Only there in a team workspace or project, so a row that needs it is not shown anywhere else. */
export const TeamDoor = createContext<Door | undefined>(undefined);

export interface DoorState {
  door: Door | undefined;
  /** The chat the dialog is open for. */
  sharing: string | undefined;
  /** The answer it starts from, when only one was asked for. */
  answer: string | undefined;
  closeSharing: () => void;
  /** The team's prompts are open: the list, or the form for `words`. */
  prompting: { words?: string } | undefined;
  closePrompts: () => void;
  /** The team's guidelines are open. */
  guiding: boolean;
  closeGuide: () => void;
  /** The shared chat to show, when a link named one. `n` counts the asks, so the same link works twice; `at` is the workspace it came in. */
  asked: { id: string; n: number; at?: string } | undefined;
  /** What this device notes about its shares changed. */
  noted: () => void;
  notes: number;
  /** Open the page at one of them. */
  see: (id: string) => void;
}

/** The shares of one team that this device made. */
export interface Shares { /** Those of the open chat. */ here: readonly string[]; /** What went of the open chat, by share. */ sent: Readonly<Record<string, Mine>>; /** The chats whose owner lets teammates see when their agent works, by share. */ tells: Readonly<Record<string, string>> }
const NO_ASKS: Door["asks"] = {};
const NONE: Shares = { here: [], sent: {}, tells: {} };
/** From this device's own notes: no room is opened to find out. */
export function useShares(c: Controller, door: DoorState, chatId: string | undefined): Shares {
  const [found, setFound] = useState<{ of: string; all: Readonly<Record<string, Mine>> }>();
  const of = door.door?.scope.key;
  useEffect(() => {
    if (of === undefined) return;
    let live = true;
    void deviceFor(c.mini.kv as unknown as DeviceKv, c.mini.context?.workspace, of).read("mine").then((all) => {
      if (live) setFound({ of, all });
    }).catch(() => {});
    return () => { live = false; };
  }, [c, of, chatId, door.sharing, door.notes]);
  return useMemo(() => {
    if (!found || found.of !== of) return NONE;
    const all = Object.entries(found.all), here = all.filter(([, m]) => m.chat === chatId);
    return { here: here.map(([id]) => id), sent: Object.fromEntries(here), tells: Object.fromEntries(all.filter(([, m]) => m.tells).map(([id, m]) => [id, m.chat])) };
  }, [found, of, chatId]);
}

/**
 * Another chat came on screen, so the page that stood there goes. Not when Mini brought that chat back itself, at the start or in
 * another workspace, after a link asked for a shared one: the link is what the person pressed, and their chat waits behind it.
 */
export function useChatShown(c: Controller, door: DoorState, chatId: string | undefined, showChat: () => void): void {
  const first = useRef(true), done = useRef(0);
  useEffect(() => {
    const back = c.broughtBack, { asked } = door;
    c.broughtBack = undefined;
    const start = first.current;
    first.current = false;
    // Nothing stood there before the page was drawn, and a link may already have been heard.
    if (start) return;
    if (back && back.id === chatId && asked && asked.n > done.current && asked.at === c.mini.context?.workspace) {
      if (chatId) done.current = asked.n;
      return;
    }
    showChat();
  }, [chatId]);
}

export function useTeamDoor(c: Controller, showPage: () => void): DoorState {
  const scope = useTeam(c.mini);
  const [sharing, setSharing] = useState<{ chat: string; of: string; answer?: string }>();
  const [prompting, setPrompting] = useState<{ words?: string; of: string }>();
  const [guiding, setGuiding] = useState<string>();
  const [asked, setAsked] = useState<DoorState["asked"]>();
  const [notes, setNotes] = useState(0), noted = useMemo(() => () => setNotes((n) => n + 1), []);
  const show = useRef(showPage);
  show.current = showPage;
  // Mini opens the Agent for a shared chat: a teammate's link, a hand-over, a mention.
  const see = useMemo(() => (id: string) => { setAsked((now) => ({ id, n: (now?.n ?? 0) + 1, at: c.mini.context?.workspace })); show.current(); }, [c]);
  useEffect(() => c.mini.shared?.onOpen?.(see), [c]);
  const key = scope?.key;
  const [asks, setAsks] = useState<{ of: string; all: Door["asks"] }>();
  useEffect(() => {
    if (key === undefined) return;
    let live = true;
    void deviceFor(c.mini.kv as unknown as DeviceKv, c.mini.context?.workspace, key).read("asks").then((all) => {
      if (live) setAsks((now) => now?.of === key && JSON.stringify(now.all) === JSON.stringify(all) ? now : { of: key, all });
    }).catch(() => {});
    return () => { live = false; };
  }, [c, key, notes]);
  const mine = asks && asks.of === key ? asks.all : NO_ASKS;
  const workspace = scope?.workspaceId, project = scope?.projectId;
  const [guide, setGuide] = useState<{ of: string; kept: Kept | undefined }>();
  useEffect(() => {
    if (key === undefined) return;
    let live = true;
    void keptGuide({ get: (k) => c.mini.kv.get(k, c.mini.context?.workspace) }, { workspace, project }).then((kept) => {
      if (live) setGuide((now) => now?.of === key && now.kept?.text === kept?.text && now.kept?.on === kept?.on ? now : { of: key, kept });
    });
    return () => { live = false; };
  }, [c, key, workspace, project, notes]);
  const kept = guide && guide.of === key ? guide.kept : undefined;
  const door = useMemo<Door | undefined>(() => scope && { scope, team: teamName(scope), share: (chat, answer) => setSharing({ chat, of: scope.key, ...(answer === undefined ? {} : { answer }) }), prompts: (words) => setPrompting({ of: scope.key, ...(words === undefined ? {} : { words }) }), guide: () => setGuiding(scope.key), kept, asks: mine, noted, see }, [scope, mine, kept]);
  // A dialog belongs to the workspace it was opened in, and goes with it.
  return { door, sharing: sharing && sharing.of === key ? sharing.chat : undefined, answer: sharing?.answer, closeSharing: () => setSharing(undefined), prompting: prompting && prompting.of === key ? prompting : undefined, closePrompts: () => setPrompting(undefined), guiding: guiding !== undefined && guiding === key, closeGuide: () => setGuiding(undefined), asked, noted, notes, see };
}
