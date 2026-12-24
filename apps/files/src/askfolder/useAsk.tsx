// Ask this folder (Labs, `labsAskFolder`): one row in the folder's More menu and the panel it opens in place of the file list. With the
// switch off nothing is read, nothing is asked and neither exists.
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { api, explain } from "../api";
import { useLabSwitch } from "../labSwitch";
import type { MoreRow } from "../MoreMenu";
import { pathSafety, WORKSPACE } from "../policy";
import { AskPanel } from "./AskPanel";
import type { Passage } from "./find";
import { AGENT_ASK } from "./request";
import { reveal, unlight } from "./reveal";
import { createSession, type AskWays, type Session, type Turn } from "./session";

export const ASK_KEY = "labsAskFolder";

export interface AskNeeds {
  folder: string;
  workspace: string | undefined;
  /** The open file, and what it shows once it is read. */
  selection: string | null;
  preview: unknown;
  body: RefObject<HTMLElement>;
  /** Narrow, and the file covers the list. */
  covered: boolean;
  /** Show the list's side again. */
  uncover: () => void;
  open: (path: string) => void;
  copy: (text: string) => Promise<boolean>;
}

const textOf = (base64: string): string | undefined => {
  const bin = atob(base64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  try { const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); return text.includes("\0") ? undefined : text; } catch { return undefined; }
};

const waysIn = (workspace: string | undefined): AskWays => {
  const here = () => { if (workspace !== mini.context?.workspace) throw new Error("The workspace changed. Open this again from the folder you want."); };
  return {
    explain,
    io: {
      list: async (folder) => { here(); return api.list(folder); },
      read: async (path) => { here(); return pathSafety(path).blocked ? undefined : textOf(await mini.fs.read(`${WORKSPACE}/${path}`, { encoding: "base64" })); },
      breathe: () => new Promise((done) => setTimeout(done, 0)),
    },
    // The only thing this app asks of another one (manifest: `actions.invoke`, this action alone).
    ask: async (input, how) => {
      here();
      const reply = await mini.invokeOrWait(AGENT_ASK, input, how);
      if (reply.status === "ok") return reply.output;
      throw Object.assign(new Error(reply.status === "denied" ? reply.error.message : "Nobody decided in time."), { code: reply.status === "denied" ? reply.error.code : "request_expired" });
    },
  };
};

/** The folders asked about lately keep their questions while Files is open. */
const KEEP = 4;
interface Held { key: string; session: Session; text: string; open?: { turn: number; id: string } }

export interface Asking { rows: MoreRow[]; panel: ComponentChildren; /** Give the list its place back. True when the panel was open. */ leave: () => boolean }

export function useAsk(needs: AskNeeds): Asking {
  const on = useLabSwitch(ASK_KEY);
  const { folder, workspace, selection, preview } = needs;
  const here = JSON.stringify([workspace, folder]);
  const [shown, setShown] = useState<string>();
  const held = useRef<Held[]>([]);
  const now = useRef(needs);
  now.current = needs;
  const mine = on && shown === here ? held.current.find((h) => h.key === here) : undefined;

  // Going to another folder, or switching this off, gives the list its place back.
  useEffect(() => { if (shown && shown !== here) setShown(undefined); }, [here, shown]);
  useEffect(() => {
    if (on) return;
    setShown(undefined);
    for (const h of held.current) h.session.dispose();
    held.current = [];
  }, [on]);
  useEffect(() => () => { for (const h of held.current) h.session.dispose(); unlight(); }, []);

  const [want, setWant] = useState<Passage>();
  useEffect(() => { if (!mine) setWant(undefined); }, [!mine]);
  // Once the file is on screen, the passage is lit in it. Some views draw a moment after the file is read.
  useEffect(() => {
    if (!want) { unlight(); return; }
    if (selection !== want.path) { unlight(); return; }
    if (!preview) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wait = [0, 60, 200, 500, 1200];
    const go = () => { const box = now.current.body.current; if (!(box && reveal(box, want)) && wait.length) timer = setTimeout(go, wait.shift()); };
    go();
    return () => clearTimeout(timer);
  }, [want, selection, preview]);

  // Back from a file in a narrow pane: to the source that opened it.
  const wasCovered = useRef(needs.covered);
  useLayoutEffect(() => {
    if (mine && wasCovered.current && !needs.covered) (document.querySelector<HTMLElement>(".ask .ask-open[aria-current]") ?? document.querySelector<HTMLElement>(".ask textarea"))?.focus({ preventScroll: true });
    wasCovered.current = needs.covered;
  }, [needs.covered]);

  // Asked from handlers that outlive a render, so it looks at what is open now.
  const isOpen = useRef(false);
  isOpen.current = !!mine;
  const [leave] = useState(() => () => {
    if (isOpen.current) setShown(undefined);
    return isOpen.current;
  });
  if (!on) return { rows: [], panel: null, leave };
  const start = () => {
    let h = held.current.find((x) => x.key === here);
    if (!h) {
      const session = createSession(folder, waysIn(workspace));
      h = { key: here, session, text: "" };
      for (const old of held.current.splice(KEEP - 1)) old.session.dispose();
      void session.prepare();
    }
    held.current = [h, ...held.current.filter((x) => x !== h)];
    needs.uncover();
    setShown(here);
  };
  const close = () => {
    setShown(undefined);
    // The panel goes away with its focus: back to the button it came from.
    setTimeout(() => document.querySelector<HTMLElement>('.files [aria-haspopup="menu"][aria-label="More"]')?.focus({ preventScroll: true }), 0);
  };
  return {
    leave,
    rows: [{ key: "ask", label: "Ask this folder…", icon: "agent", onSelect: start }],
    panel: mine && <AskPanel key={here} host={{
      session: mine.session, text: mine.text, open: mine.open, covered: needs.covered, copy: needs.copy, close,
      keepText: (text) => { mine.text = text; },
      show: (turn: Turn, passage: Passage) => {
        mine.open = { turn: turn.id, id: passage.id };
        setWant({ ...passage });
        needs.open(passage.path);
      },
    }} />,
  };
}
