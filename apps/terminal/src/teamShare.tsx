// Sharing a command with the workspace, the app's part: App.tsx calls `useTeamShare` once and places what it returns. In a personal
// workspace all of it is absent and no room is opened. The dialogs and the list are loaded when one is first opened.
import { mini, type CollabScope } from "@mini/sdk";
import { IconButton } from "@mini/kit";
import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { CmdEntry } from "./cmdLog";
import { draftOfCommand, draftOfText, plainName, type Draft } from "./commandShare";
import { putAtPrompt } from "./commandLabs";
import { copyToClipboard, type LiveSession } from "./live";
import { LIST_MOST, openShareRoom, type ShareRoom, type TeamShare } from "./shareRoom";

type Views = Pick<typeof import("./ShareDialog"), "ShareDialog"> & Pick<typeof import("./SharedPanel"), "SharedPanel" | "ReadShare">;
let views: Views | null = null;
const loadViews = async (): Promise<void> => {
  const [a, b] = await Promise.all([import("./ShareDialog"), import("./SharedPanel")]);
  views = { ShareDialog: a.ShareDialog, SharedPanel: b.SharedPanel, ReadShare: b.ReadShare };
};

/** When this person last looked, by workspace: the time the newest thing they saw reached it, by the workspace's own clock. */
const LOOKED_KEY = "shared-looked/v1";
type Looked = Record<string, number>;
const readLooked = (v: unknown): Looked => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter((e): e is [string, number] => typeof e[1] === "number")) : {});

/** The team Terminal is open in, or null: a personal workspace, or a Mini that has no rooms. */
function teamScope(): CollabScope | null {
  try { const s = (mini as Partial<typeof mini>).collab?.scope(); return s && s.kind !== "personal" && s.self?.id ? s : null; } catch { return null; }
}

/** Newest first: what came from a teammate since then, a reply under one of mine included. */
const newSince = (shares: readonly TeamShare[], t: number): number =>
  shares.reduce((n, s) => n + (s.mine ? s.replies.filter((r) => !r.mine && r.at > t).length : s.got > t ? 1 : 0), 0);
const newest = (shares: readonly TeamShare[]): number =>
  shares.reduce((t, s) => Math.max(t, s.mine ? 0 : s.got, ...(s.mine ? s.replies.filter((r) => !r.mine).map((r) => r.at) : [])), 0);

export interface TeamShareDeps {
  session(): LiveSession | undefined;
  activeId: string | null;
  over: boolean;
  shellIntegration(): boolean;
  broadcasting(): boolean;
  showTerminal(id: string): void;
  /** The list opens, so another one at the right goes. */
  opening(): void;
}

export interface TeamShareApp {
  /** Terminal is open in a team workspace where this person may share. */
  canShare: boolean;
  /** The list is open beside or over the terminal. */
  open: boolean;
  hide(): void;
  shareLast(): void;
  shareEntry(e: CmdEntry): void;
  shareText(text: string): void;
  /** "Shared by your team", for the tab bar: how the list is reached, and where it says that something is new. */
  button: JSX.Element | null;
  panel: JSX.Element | null;
  dialog: JSX.Element | null;
}

export function useTeamShare(d: TeamShareDeps): TeamShareApp {
  const [scope, setScope] = useState(teamScope);
  const [room, setRoom] = useState<ShareRoom | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const [turn, setTurn] = useState(0);
  const [looked, setLooked] = useState<Looked | null>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const undo = useRef<(() => Promise<void>) | null>(null);
  /** The room while it opens, for a share that is pressed before it has. */
  const opening = useRef<Promise<ShareRoom | null>>(Promise.resolve(null));
  /** Replies begun and not sent, by share: closing one to look something up in the terminal does not lose the words. */
  const drafts = useRef(new Map<string, string>());
  const now = useRef(d);
  now.current = d;
  const key = scope?.key ?? null, name = plainName(scope?.label.project || scope?.label.workspace) || "your team";

  useEffect(() => {
    const again = () => setScope(teamScope());
    again();
    try { return (mini as Partial<typeof mini>).collab?.onScope(again); } catch { return undefined; }
  }, []);
  useEffect(() => { if (key) void mini.kv.get(LOOKED_KEY).then((v) => setLooked(readLooked(v)), () => setLooked({})); }, [key]);

  // One room for each workspace Terminal is open in. Another workspace: what was open belonged to the one before.
  useEffect(() => {
    if (!key) return;
    let live = true, mine: ShareRoom | null = null, offs: (() => void)[] = [];
    setFailed(false);
    const wait = openShareRoom(mini.collab).then((r) => {
      // The workspace can change while a room opens.
      if (!r || !live || r.scope !== key) { r?.close(); return null; }
      mine = r;
      offs = [r.onChange(() => setTurn((n) => n + 1)), r.onRefused((why) => mini.ui.toastError(why))];
      setRoom(r);
      return r;
    });
    opening.current = wait.catch(() => { if (live) setFailed(true); return null; });
    return () => { live = false; for (const off of offs) off(); mine?.close(); setRoom(null); };
  }, [key, tries]);
  useEffect(() => () => { setOpen(false); setDraft(null); setReading(null); undo.current = null; drafts.current.clear(); }, [key]);

  const shares = useMemo(() => room?.list() ?? [], [room, turn]);
  const last = key && looked ? looked[key] ?? 0 : Number.POSITIVE_INFINITY;
  const seen = newest(shares);
  // While the list is open, what comes is seen.
  useEffect(() => {
    if (!open || !key || !looked || seen <= (looked[key] ?? 0)) return;
    const next = Object.fromEntries([...Object.entries(looked).filter(([k]) => k !== key), [key, seen]].slice(-50)) as Looked;
    setLooked(next);
    void mini.kv.set(LOOKED_KEY, next).catch(() => { /* the count comes back next time */ });
  }, [open, key, looked, seen]);

  const takeFocus = useRef(false);
  const show = () => {
    takeFocus.current = true;
    void loadViews().then(() => { now.current.opening(); setOpen(true); }, () => mini.ui.toastError("Could not open the list. Try again."));
  };
  const close = useCallback(() => { setOpen(false); now.current.session()?.focus(); }, []);

  // The buttons of the toasts: Show after sharing, Undo after Stop sharing.
  const toasts = useRef<Record<string, () => void>>({});
  toasts.current = {
    Show: () => { if (key) show(); },
    Undo: () => { const back = undo.current; undo.current = null; back?.().catch((e: Error) => mini.ui.toastError(e.message)); },
  };
  useEffect(() => key ? mini.on("command", (c: { name?: string; args?: unknown }) => {
    const a = (c.args as { action?: unknown } | undefined)?.action;
    if (c.name === "toast.action" && (a === "Show" || a === "Undo")) toasts.current[a]?.();
  }) : undefined, [key]);

  const compose = (next: Draft) => { void loadViews().then(() => setDraft(next), () => mini.ui.toastError("Could not open this. Try again.")); };
  const shareEntry = (e: CmdEntry) => compose(draftOfCommand(e, d.session()?.log?.output(e) ?? null, Date.now()));
  const shareLast = () => {
    const last = d.session()?.last, e = last?.entry;
    if (last && e) compose(draftOfCommand(e, last.output(e), Date.now()));
    else mini.ui.toast(d.shellIntegration() ? "There is no command to share yet. Run one first" : "Terminal can't see your commands. Turn on Shell integration in its settings, then open a new session");
  };
  const canShare = !!scope?.capabilities.canWrite && (room ? room.canWrite() : true);
  const V = views;

  const read = reading ? shares.find((s) => s.key === reading) : undefined;
  const send = async (what: Parameters<ShareRoom["share"]>[0]) => {
    const sending = draft, to = room ?? await opening.current;
    if (!to) { setTries((n) => n + 1); throw new Error("Your team's list could not be reached. Check your connection and try again."); }
    const waits = await to.share(what);
    setDraft((d) => (d === sending ? null : d));
    mini.ui.toast(waits ? `You are offline. It goes out to ${name} when you are back online` : `Shared with ${name}`, "Show");
  };
  const stop = async (s: TeamShare) => {
    try {
      undo.current = await room?.stop(s.key) ?? null;
      setReading(null);
      mini.ui.toast("Stopped sharing", "Undo");
    } catch (e) { mini.ui.toastError((e as Error).message); }
  };
  const unseen = open ? 0 : Math.min(newSince(shares, last), LIST_MOST);
  const put = async (command: string) => {
    const pane = d.session();
    // A tab in a line would ask the shell to complete it.
    if (!pane || !(await putAtPrompt(pane, command.includes("\n") ? command : command.replaceAll("\t", " "), d.broadcasting(), () => { setReading(null); if (d.activeId) d.showTerminal(d.activeId); }))) return;
    if (d.over) setOpen(false);
    // After the dialog has given the keyboard back to the row it came from.
    setTimeout(() => { if (now.current.session() === pane) pane.focus(); }, 0);
  };

  return {
    canShare: !!key && canShare, open: open && !!key && !!V, hide: () => setOpen(false),
    shareLast, shareEntry, shareText: (text) => compose(draftOfText(text)),
    // Someone who may only look has no use for it before there is something to see.
    button: key && (canShare || open || shares.length > 0) ? (
      <span class="teambtn" data-new={unseen ? "" : undefined}>
        <IconButton icon="users" label={unseen ? `Shared by your team, ${unseen} new` : "Shared by your team"} expanded={open} onClick={() => { if (open) close(); else show(); }} />
      </span>
    ) : null,
    panel: open && key && V && looked ? <V.SharedPanel key={key} shares={shares} state={failed ? "failed" : room?.status ?? "loading"} canShare={canShare} lookedAt={last} over={d.over} focus={takeFocus.current}
      onRead={(s) => setReading(s.key)} onShareLast={shareLast} onRetry={() => setTries((n) => n + 1)} onClose={close} /> : null,
    dialog: !key || !V ? null
      : draft ? <V.ShareDialog draft={draft} team={name} offline={room?.status === "offline"} makesWay={room?.makesWay ?? none} onShare={send} onClose={() => setDraft(null)} />
      : reading ? <V.ReadShare key={reading} share={read} lost={room?.status === "access-removed"} team={name} canReply={canShare} offline={room?.status === "offline"}
          draft={drafts.current.get(reading) ?? ""} onDraft={(text) => { if (text) drafts.current.set(reading, text); else drafts.current.delete(reading); }} onStop={(s) => void stop(s)} onClose={() => setReading(null)}
          onCopy={(text, said) => { void copyToClipboard(text).then((ok) => (ok ? mini.ui.toast(said) : mini.ui.toastError("Could not copy"))); }}
          onPut={d.activeId ? (command) => void put(command) : undefined}
          onReply={async (s, text) => { await room?.reply(s.id, text); }}
          onUnreply={async (k) => { undo.current = await room?.unreply(k) ?? null; mini.ui.toast("Reply deleted", "Undo"); }} />
      : null,
  };
}
const none = () => [];
