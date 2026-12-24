// "Shared by your team": the commands people in the workspace shared, newest first, and one of them opened to read. Everything here
// was written by others and arrives cleaned (commandShare.ts `readShared`): it is shown as text, never as HTML and never in xterm,
// and nothing in it runs. "Put at the prompt" types the command into the person's own shell without Enter.
import type { CollabStatus } from "@mini/sdk";
import { Button, Dialog, EmptyPanel, ErrorNote, Icon, IconButton, ListRow, TextArea, useKeepFocus, useListMotion } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { ending } from "./cmdLog";
import { REPLY_MAX, linesLeftOut, runLine, runWord } from "./commandShare";
import { MY_REPLIES_MOST, type TeamShare } from "./shareRoom";
import { SidePanel, since } from "./SidePanel";
import "./teamShare.css";

/** One line that tells a share from the others: its command, or what the text begins with. */
export function shareTitle(s: Pick<TeamShare, "command" | "output">): string {
  const lines = (s.command || s.output.trim()).split("\n");
  return `${(lines[0] ?? "").slice(0, 200)}${lines.length > 1 && s.command ? " …" : ""}`;
}

function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 20_000); return () => clearInterval(t); }, []);
  return Math.max(now, Date.now());
}

export interface SharedPanelProps {
  shares: readonly TeamShare[];
  /** `failed`: the room could not be opened. */
  state: CollabStatus | "failed";
  /** The person may share too. */
  canShare: boolean;
  /** Came since this time: marked as new while the list stays open. */
  lookedAt: number;
  over: boolean;
  focus: boolean;
  onRead(s: TeamShare): void;
  onShareLast(): void;
  onRetry(): void;
  onClose(): void;
}

export function SharedPanel(p: SharedPanelProps) {
  const now = useNow(), list = useRef<HTMLUListElement>(null), body = useRef<HTMLDivElement>(null);
  useKeepFocus(body); // a row can go while the keyboard is on it
  const [before] = useState(p.lookedAt);
  const [at, setAt] = useState<string | null>(null);
  useListMotion(list, p.shares.map((s) => s.key));
  const tabRow = p.shares.some((s) => s.key === at) ? at : p.shares[0]?.key;
  const shut = p.state === "access-removed" || p.state === "closed";

  const row = (s: TeamShare) => {
    const end = s.run ? ending({ running: !!s.run.running, exit: s.run.exit }) : null;
    const when = s.waiting ? "not sent yet" : since(s.at, now);
    const fresh = s.replies.some((r) => !r.mine && s.mine && r.at > before) || (!s.mine && s.got > before);
    const n = s.replies.length;
    return (
      <ListRow data-prow="" tabIndex={s.key === tabRow ? 0 : -1} onFocus={() => setAt(s.key)} onClick={() => p.onRead(s)} aria-haspopup="dialog" tip={s.command || undefined}
        lead={<span data-kind={end?.kind}><Icon name={end?.icon ?? "doc"} size={14} /></span>}
        title={<code class="cmd">{shareTitle(s)}</code>} sub={[s.by, when, s.run ? runWord(s.run) : "Text"].join(" · ")}
        trail={(n > 0 || fresh) && <>
          {n > 0 && <span class="sharecount"><Icon name="chat" size={12} /><span aria-hidden="true">{n}</span><span class="sr-only">, {n} {n === 1 ? "reply" : "replies"}</span></span>}
          {fresh && <span class="sharenew"><span class="sr-only">, </span>New</span>}
        </>} />
    );
  };

  return (
    <SidePanel title="Shared by your team" over={p.over} focus={p.focus} onClose={p.onClose} note={p.shares.length ? String(p.shares.length) : undefined}
      bar={p.state === "offline" && <div class="spanel-bar sharebar" role="status"><Icon name="cloudoff" size={14} />You are offline, so the latest may be missing.</div>}
      footer={p.canShare && p.shares.length > 0 && !shut && <Button size="sm" icon="share" onClick={p.onShareLast}>Share the last command…</Button>}>
      <div ref={body}>{p.state === "failed" ? <EmptyPanel icon="cloudoff" size="compact" title="Could not reach what your team shared" body="Check your connection. Your terminal is not affected." action={{ label: "Try again", onClick: p.onRetry }} />
        : shut ? <EmptyPanel icon="lock" size="compact" title="You no longer have access" body="Ask someone who manages this workspace." />
        : p.shares.length ? <ul class="spanel-rows" ref={list}>{p.shares.map((s) => <li key={s.key} data-flip-key={s.key}>{row(s)}</li>)}</ul>
        : p.state === "loading" ? <EmptyPanel kind="loading" size="compact" title="Getting what your team shared" />
        : <EmptyPanel icon="users" size="compact" title="Nothing shared yet"
            body={p.canShare ? "Share a command and what it printed, and your team finds it here. They see only what you send." : "When someone shares a command, you find it here."}
            {...(p.canShare ? { action: { label: "Share the last command…", onClick: p.onShareLast } } : {})} />}</div>
    </SidePanel>
  );
}

export interface ReadShareProps {
  /** Undefined once it is not shared any more. */
  share: TeamShare | undefined;
  /** ... because this person may no longer see the workspace. */
  lost: boolean;
  /** The workspace or project. */
  team: string;
  canReply: boolean;
  offline: boolean;
  /** A reply begun before. */
  draft: string;
  onDraft(text: string): void;
  onCopy(text: string, said: string): void;
  /** Absent with no terminal in front. */
  onPut?: ((command: string) => void) | undefined;
  onStop(s: TeamShare): void;
  /** Reject with words for the screen. */
  onReply(s: TeamShare, text: string): Promise<void>;
  onUnreply(key: string): Promise<void>;
  onClose(): void;
}

export function ReadShare(p: ReadShareProps) {
  const now = useNow();
  const [text, setText] = useState(p.draft);
  const write = (v: string) => { setText(v); p.onDraft(v.trim() ? v : ""); };
  const [busy, setBusy] = useState(false);
  /** Two presses in one moment send one reply. */
  const doing = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLElement>(null);
  useKeepFocus(box); // Remove goes with its reply
  const s = p.share;
  if (!s) return (
    <Dialog title="Shared command" width={420} onClose={p.onClose} footer={<>
      {text.trim() && <Button kind="ghost" icon="copy" onClick={() => p.onCopy(text, "Copied your reply")}>Copy your reply</Button>}
      <Button onClick={p.onClose}>Close</Button>
    </>}>
      {p.lost ? <EmptyPanel icon="lock" size="compact" announce title="You no longer have access" body="Ask someone who manages this workspace." />
        : <EmptyPanel icon="eyeoff" size="compact" announce title="This is no longer shared" body="It was taken off the list while you had it open." />}
    </Dialog>
  );
  const act = async (f: () => Promise<void>) => {
    if (doing.current) return false;
    doing.current = true;
    setBusy(true); setError(null);
    try { await f(); return true; } catch (e) { setError((e as Error).message); return false; } finally { doing.current = false; setBusy(false); }
  };
  const send = async () => {
    const say = text.trim();
    if (say && await act(() => p.onReply(s, say))) { write(""); box.current?.querySelector("textarea")?.focus(); }
  };
  const ran = runLine(s.run), full = s.replies.filter((r) => r.mine).length >= MY_REPLIES_MOST;
  return (
    <Dialog width={720} onClose={p.onClose} title={s.mine ? "You shared this" : `Shared by ${s.by}`} sub={[s.waiting ? "Not sent yet" : since(s.at, now), ran].filter(Boolean).join(" · ").replace(/^./, (c) => c.toUpperCase())}
      footer={(s.mine || (s.command && p.onPut)) && <>
        {s.mine && <Button kind="ghost" onClick={() => p.onStop(s)}>Stop sharing</Button>}
        <span class="sharehint">{s.command && p.onPut ? "It does not run until you press Enter" : ""}</span>
        {s.command && p.onPut && <Button icon="term" onClick={() => p.onPut?.(s.command)}>Put at the prompt</Button>}
      </>}>
      {s.note && <p class="sharenote" dir="auto">{s.note}</p>}
      {s.command && <section aria-label="Command">
        <div class="sharehead"><h3>Command</h3><Button size="sm" kind="ghost" icon="copy" onClick={() => p.onCopy(s.command, "Copied the command")}>Copy command</Button></div>
        <pre class="sharepre cmd" tabIndex={s.command.length > 400 ? 0 : undefined /* long enough to scroll: the keyboard has to reach it */}>{s.command}</pre>
      </section>}
      <section aria-label={s.run ? "What it printed" : "Text"}>
        <div class="sharehead"><h3>{s.run ? "What it printed" : "Text"}</h3>{s.output && <Button size="sm" kind="ghost" icon="copy" onClick={() => p.onCopy(s.output, "Copied")}>{s.run ? "Copy output" : "Copy text"}</Button>}</div>
        {s.left > 0 && <p class="shareleft">{linesLeftOut(s.left)}</p>}
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: long output scrolls, and the keyboard has to reach it */}
        {s.output ? <pre class="sharepre" tabIndex={0}>{s.output}</pre> : <p class="shareleft">Nothing was printed, or it was left out.</p>}
      </section>
      {(s.replies.length > 0 || p.canReply) && <section aria-label="Replies" ref={box}>
        {s.replies.length > 0 && <ul class="sharereplies" aria-label="Replies">{s.replies.map((r) => (
          <li key={r.key}>
            <div class="who"><b dir="auto">{r.by}</b><span>{r.waiting ? "Not sent yet" : since(r.at, now)}</span>
              {r.mine && p.canReply && <IconButton icon="trash" size={14} label="Delete your reply" disabled={busy} onClick={() => void act(() => p.onUnreply(r.key))} />}</div>
            <p dir="auto">{r.text}</p>
          </li>
        ))}</ul>}
        {p.canReply && (full ? <p class="shareleft">You have written {MY_REPLIES_MOST} replies here, and that is the most. Delete one to write another.</p>
          // biome-ignore lint/a11y/noStaticElementInteractions: watches Ctrl/Cmd+Enter from the box and button inside, which stay the keyboard path
          : <div class="sharereply" onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); e.stopPropagation(); void send(); } }}>
            <TextArea label="Reply" value={text} rows={2} maxLength={REPLY_MAX} onInput={write} hint={p.offline ? "You are offline. It goes out when you are back online." : `Everyone in ${p.team} can read it.`} />
            {text.trim() && <Button kind="primary" busy={busy} disabled={busy} onClick={() => void send()}>Send reply</Button>}
          </div>)}
        <ErrorNote error={error} />
      </section>}
    </Dialog>
  );
}
