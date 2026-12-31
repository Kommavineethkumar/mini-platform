// "Conversations" on a project's Home: the channels and mail of this project that the person is in, the newest first, and a new
// channel for it in one press. Talk about one thing in an app stays with that thing under "What we are working from" (TeamItems.tsx).
import { useEffect, useRef, useState } from "preact/hooks";
import { Badge, Button, LinkButton, Section, Tile, ago } from "@mini/kit";
import { byRecent, conversationTitle, lastLine, unreadOf } from "@mini/sdk/conversations";
import type { Address, Conversation, Message, MiniEvent } from "@mini/types";
import { mayWriteMessages } from "../answerHere";
import { isForbidden, mini } from "../host";
import { itemRefOf } from "../itemDiscussions";
import { useResource } from "../kitx";
import { messagesFor } from "../messagesClient";
import { useOnScreen } from "../onScreen";
import { onMissed } from "../missed";
import * as api from "../portal";
import type { ProjectRow } from "../projects";
import { asRead } from "../sendTo";
import { useSession, type Session } from "../session";
import { bare } from "../util";
import { meOf } from "./answerParts";
import { NotChecked } from "./TeamItems";

/** Rows before "Show all". */
export const TALK_LIMIT = 3;
/** An arriving message settles for this long, so that a burst is one read. */
const SETTLE_MS = 400;
/** What is older than this is read again when the page is next looked at. */
const STALE_MS = 60_000;

/** The conversations of one project, newest first, without those about one thing in an app. */
export function projectTalk(list: readonly Conversation[], projectId: string): Conversation[] {
  return list.filter((c) => c.scope.kind === "project" && bare(c.scope.id) === projectId && !itemRefOf(c)).sort(byRecent);
}

export function ProjectTalk({ row }: { row: ProjectRow }) {
  const s = useSession();
  // A shell from before messages has nothing to show.
  if (row.kind !== "project" || !row.projectId || !(mini as { messages?: unknown }).messages) return null;
  return <Talk key={JSON.stringify([s.account, s.me.user.id, s.org.id, row.projectId])} row={row} projectId={bare(row.projectId)} />;
}

function Talk({ row, projectId }: { row: ProjectRow; projectId: string }) {
  const s = useSession(), org = bare(s.org.id), me = `user:${bare(s.me.user.id)}` as Address;
  const [near, seen] = useOnScreen();
  const [all, setAll] = useState(false);
  const res = useResource(async () => {
    // A Portal without messages, or one that keeps them from this person, has nothing to say here; that is no failure.
    try { const got = await api.orMissing(messagesFor(s).conversations()); return got && projectTalk(got, projectId); }
    catch (e) { if (isForbidden(e)) return null; throw e; }
  }, [], !seen, []);
  const again = useRef(res.reload), readAt = useRef(0);
  again.current = res.reload;
  readAt.current = res.loadedAt ?? 0;
  useEffect(() => {
    if (!seen) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = () => { timer ??= setTimeout(() => { timer = undefined; if (mini.visible !== false) void again.current(); }, SETTLE_MS); };
    const soon = (e: MiniEvent) => {
      const ours = (!e?.account || e.account === s.account) && typeof e?.orgId === "string" && bare(e.orgId) === org;
      // Between two people is never a project's.
      if (ours && (e.data as { kind?: string } | undefined)?.kind !== "dm") later();
    };
    const offs: ((() => void) | undefined)[] = [];
    try {
      offs.push(mini.on("portal.message.created", soon));
      offs.push(onMissed(s.account, org, later));
      offs.push(mini.on("portal.event", (e) => { if (e?.action === "conversation.renamed" || e?.action === "conversation.members") soon(e); }));
      offs.push(mini.onActive?.((on) => { if (on && readAt.current && Date.now() - readAt.current >= STALE_MS) void again.current(); }));
    } catch { /* outside the shell nothing says so */ }
    return () => { clearTimeout(timer); for (const off of offs) off?.(); };
  }, [seen]);

  const list = res.data, shown = all ? list ?? [] : (list ?? []).slice(0, TALK_LIMIT);
  const lines = useLastLines(s, shown, me);
  if (!seen) return <div class="pt-team-near" aria-hidden="true"><i ref={near} /></div>;
  const mayStart = mayWriteMessages(meOf(s), row.workspaceId, row.projectId);
  if (!list && !res.error) return null;
  if (list && !list.length && !mayStart) return null;
  const now = Date.now();
  // `at` makes it a new visit, also when the last one led to the same place.
  const start = () => s.go("messages", { channel: projectId, at: String(Date.now()) });
  return (
    <Section title="Conversations" right={mayStart && list && <Button size="sm" kind="ghost" icon="plus" onClick={start} label={`New channel in ${row.name}`}>New channel</Button>}>
      {list && list.length > 0 && <div>
        <ul class="portal-list" aria-label={`Conversations in ${row.name}`}>
          {shown.map((c) => <TalkRow key={c.id} c={c} line={lines.get(c.id)} me={me} now={now} onOpen={() => s.go("messages", { conversation: c.id, at: String(Date.now()) })} />)}
        </ul>
        {list.length > TALK_LIMIT && <div class="portal-showmore"><LinkButton tone="muted" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all (${list.length})`}</LinkButton></div>}
      </div>}
      {list && !list.length && <div class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>You are in no conversation about this project yet. A channel keeps its talk in one place.</div>}
      {res.error && <NotChecked words={list ? "New messages could not be checked." : "This could not be checked."} checking={res.loading} onRetry={() => void res.reload()} />}
    </Section>
  );
}

function TalkRow({ c, line, me, now, onOpen }: { c: Conversation; line: string | undefined; me: Address; now: number; onOpen: () => void }) {
  const title = conversationTitle(c, {}, me), unread = unreadOf(c, me), when = c.head > 0 ? ago(c.lastAt, now) : "";
  const words = c.head > 0 ? line ?? "" : "No messages yet", kind = c.kind === "mail" ? "Mail" : "Channel";
  return (
    <li class="portal-row">
      <button type="button" class="portal-rowbtn" onClick={onOpen} aria-label={[`${kind}: ${title}${unread ? `, ${unread} unread` : ""}`, words, when].filter(Boolean).join(". ")}>
        <Tile icon={c.kind === "mail" ? "mail" : "users"} size={26} />
        <span class="pt-team-main"><span class="ell" title={title}>{c.kind === "channel" ? `# ${title}` : title}</span><span class="muted ell" title={words}>{words || " "}</span></span>
        <span class="pt-team-end">{unread > 0 && <Badge kind="progress">{unread}</Badge>}{when && <span class="muted num">{when}</span>}</span>
      </button>
    </li>
  );
}

/** The last words of the rows on show, each read once until something newer is said or they are corrected. One that cannot be read leaves its line empty. */
function useLastLines(s: Session, rows: readonly Conversation[], me: Address): ReadonlyMap<string, string> {
  const [lines, setLines] = useState<ReadonlyMap<string, string>>(new Map());
  const [changed, setChanged] = useState(0);
  const had = useRef(new Map<string, { head: number }>()), live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  // The last message was corrected or taken back: its old words do not stay here.
  useEffect(() => mini.on?.("portal.event", (e) => {
    const id = String(e?.targetId ?? "");
    if (e?.action !== "message.changed" || e.account !== s.account || had.current.get(id)?.head !== (e.detail as { seq?: unknown } | undefined)?.seq) return;
    had.current.delete(id);
    setChanged((n) => n + 1);
  }), [s.account]);
  const want = rows.map((c) => `${c.id}:${c.head}`).join();
  useEffect(() => {
    const msgs = messagesFor(s);
    for (const c of rows) {
      if (c.head <= 0 || had.current.get(c.id)?.head === c.head) continue;
      const mine = { head: c.head };
      had.current.set(c.id, mine);
      void readLine(msgs, c, me).then((line) => { if (live.current && had.current.get(c.id) === mine) setLines((was) => new Map(was).set(c.id, line)); }, () => {});
    }
  }, [want, changed]);
  return lines;
}

async function readLine(msgs: ReturnType<typeof messagesFor>, c: Conversation, me: Address): Promise<string> {
  const last = async () => {
    const h = msgs.open(c.id);
    try { return (await h.history(Math.max(0, c.head - 1), 1)).find((m): m is Message => !m.pending); } finally { h.close(); }
  };
  const [conv, m] = await Promise.all([msgs.get(c.id).catch(() => undefined), last()]);
  return m ? lastLine(asRead(m), conv?.names ?? {}, me) : "";
}
