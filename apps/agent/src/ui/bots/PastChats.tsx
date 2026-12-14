// A bot's past chats on its profile: the chats "Start fresh" filed, newest first, each one opened to read and deleted
// on its own. A filed chat is read-only: it shows what was said and never a way to send, retry or change anything.
// A read that fails says so; it is never drawn as a bot with no past chats.
import { Button, Dialog, EmptyPanel, IconButton, Spinner, useFieldId } from "@mini/kit";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { BotPastChat, BotPastChatSummary, ConvItem, Conversation, Run } from "../../core/types";
import { stampText } from "../bot";
import type { Controller, UiState } from "../controller";
import { replyText } from "../copy";
import { Markdown } from "../markdown";
import { Confirm } from "./Confirm";
import { LoadFailed } from "./LoadFailed";
import { BotTurn } from "./Thread";
import { errText } from "./actions";
import { pastChatLine, pastChatTitle } from "./pastChatWords";

/** How a turn ended when that needs saying: it failed, it was stopped, or it left no words. */
function endedLine(run: Run | undefined, name: string, replied: boolean): string {
  // A branch can name a saved reply outside the runs loaded for the main archived thread.
  if (!run) return "This reply is unavailable in this past chat.";
  if (run.status === "error") return `${name}'s run failed: ${run.error ?? "unknown error"}`;
  if (run.status === "stopped" || run.status === "interrupted") return replied ? "The run was stopped here." : "The run was stopped before it replied.";
  return replied ? "" : "The run finished without a written reply.";
}

function PastItem({ s, conv, it, first, run }: { s: UiState; conv: Conversation; it: ConvItem; first: boolean; run: Run | undefined }) {
  if (it.kind === "note") return <div class="note-line" role="note"><span>{it.text}</span></div>;
  if (it.kind === "user") {
    const files = (it.attachments ?? []).map((a) => a.label).filter(Boolean);
    return (
      <div class="msg-user">
        {it.text}
        {files.length > 0 && <div class="muted bot-past-files">Attached: {files.join(", ")}</div>}
      </div>
    );
  }
  const reply = run ? replyText(run) : "";
  const ended = endedLine(run, conv.title.trim() || "The bot", !!reply);
  return (
    <>
      {first && <BotTurn s={s} conv={conv} />}
      {reply && <div class="msg-agent"><Markdown text={reply} /></div>}
      {ended && <div class="muted bot-past-ended">{ended}</div>}
    </>
  );
}

/** One filed chat, read from where it is kept each time it is opened. */
function PastChatReader({ c, s, conv, past, onClose }: { c: Controller; s: UiState; conv: Conversation; past: BotPastChatSummary; onClose: () => void }) {
  const [read, setRead] = useState<{ chat: BotPastChat; runs: Record<string, Run> } | "missing" | undefined>();
  const [failed, setFailed] = useState("");
  const [branch, setBranch] = useState("");
  const pickId = useFieldId("bot-past-branch");
  const loading = useRef(false);
  const load = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    setFailed("");
    try {
      setRead(await c.readBotPastChat(conv.id, past.id) ?? "missing");
    } catch (e) {
      setFailed(errText(e));
    } finally {
      loading.current = false;
    }
  }, [c, conv.id, past.id]);
  useEffect(() => { void load(); }, [load]);

  const chat = read && read !== "missing" ? read : undefined;
  const branches = chat?.chat.branches ?? [];
  const items = (branch && branches.find((b) => b.id === branch)?.items) || chat?.chat.items || [];
  const title = pastChatTitle(past);
  return (
    <Dialog title={title} label={`Past chat: ${title}`} sub={`${pastChatLine(past)} · Filed ${stampText(past.filedAt)} · Read-only`} width={640} onClose={onClose}
      footer={<Button size="sm" onClick={onClose}>Close</Button>}>
      {failed ? <LoadFailed what="this chat" reason={failed} onRetry={() => void load()} />
        : read === "missing" ? <div class="muted" role="status">This chat is no longer kept.</div>
        : !chat ? <div class="muted" role="status"><Spinner size={12} /> Loading…</div>
        : (
          <>
            {branches.length > 1 && (
              <div class="bot-past-branch">
                <label class="lbl" for={pickId}>Branch</label>
                <select id={pickId} class="inp" value={branch} onChange={(e) => setBranch(e.currentTarget.value)}>
                  <option value="">As it was left</option>
                  {branches.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
                </select>
              </div>
            )}
            <div class="bot-past-thread">
              {items.map((it, i) => <PastItem key={it.id} s={s} conv={conv} it={it} first={items[i - 1]?.kind !== "run"} run={it.kind === "run" ? chat.runs[it.runId] : undefined} />)}
            </div>
          </>
        )}
    </Dialog>
  );
}

type PastChatsProps = { c: Controller; s: UiState; conv: Conversation };

export function PastChats(props: PastChatsProps) {
  return <PastChatsForBot key={props.conv.id} {...props} />;
}

function PastChatsForBot({ c, s, conv }: PastChatsProps) {
  const active = useRef(true);
  useLayoutEffect(() => () => { active.current = false; }, []);
  const [failed, setFailed] = useState("");
  const [reading, setReading] = useState<BotPastChatSummary | undefined>();
  const [asking, setAsking] = useState<BotPastChatSummary | undefined>();
  // Only the newest read counts: a slow one that fails after a later one worked must not say the list is missing.
  const reads = useRef(0);
  const load = useCallback(async () => {
    const mine = ++reads.current;
    try {
      await c.loadBotPastChats(conv.id);
      if (mine === reads.current) setFailed("");
    } catch (e) {
      if (mine === reads.current) setFailed(errText(e));
    }
  }, [c, conv.id]);
  useEffect(() => {
    void load();
    return () => { reads.current++; };
  }, [load]);

  const name = conv.title.trim() || "this bot";
  const list = s.botPast[conv.id];
  return (
    <section class="bs-card" aria-label="Past chats">
      <div class="bs-card-title">Past chats</div>
      {failed ? <LoadFailed what="its past chats" reason={failed} onRetry={() => void load()} />
        : !list ? <div class="muted bs-note" role="status">Loading…</div>
        : !list.length ? <EmptyPanel size="compact" icon={null} title="None yet." body={<>“Start fresh” in {name}’s menu files its chat here and gives it an empty one.</>} />
        : (
          <ol class="bot-past-list">
            {list.map((p) => {
              const title = pastChatTitle(p);
              return (
                <li key={p.id} class="bot-past-row">
                  <div class="bot-past-text">
                    <span class="bot-past-title">{title}</span>
                    <span class="bot-past-line">{pastChatLine(p)}</span>
                  </div>
                  <Button size="sm" label={`Read ${title}`} onClick={() => setReading(p)}>Read</Button>
                  <IconButton icon="trash" label={`Delete ${title}`} onClick={() => setAsking(p)} />
                </li>
              );
            })}
          </ol>
        )}
      {reading && <PastChatReader key={JSON.stringify([conv.id, reading.id])} c={c} s={s} conv={conv} past={reading} onClose={() => setReading(undefined)} />}
      {asking && (
        <Confirm title="Delete this past chat?" confirmLabel="Delete chat"
          body={`“${pastChatTitle(asking)}” is deleted with its runs and the file copies kept for it. This cannot be undone. ${conv.title.trim() || "The bot"} and its current chat stay as they are.`}
          onConfirm={async () => {
            if (!active.current) return;
            await c.deleteBotPastChat(conv.id, asking.id);
            if (active.current) setAsking(undefined);
          }}
          onCancel={() => setAsking(undefined)} />
      )}
    </section>
  );
}
