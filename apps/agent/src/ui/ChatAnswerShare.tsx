import type { AnswerShareReceipt } from "../core/answer-share";
import { Button, Dialog, IconButton } from "@mini/kit";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { Context } from "@mini/types";
import type { Conversation, KvStore, Run } from "../core/types";
import { K, sha256Hex } from "../core/store";
import { attachmentKey, attachmentRevision, contextItemId } from "../core/context-review";
import { parseLaunch } from "../core/launch";
import { redactSecrets } from "../core/memory/safety";
import { AnswerShare } from "./AnswerShare";
import type { Controller } from "./controller";
import { activeHandoffScope } from "./handoffScope";

const bare = (id: string | undefined) => id?.split("/").at(-1);

/** Share only a finished visible answer bubble, never earlier narration, prompt, reasoning, or tool outputs. */
export function finalAnswer(run: Pick<Run, "status" | "segments">) {
  if (run.status !== "done") return undefined;
  for (let i = run.segments.length - 1; i >= 0; i--) {
    const segment = run.segments[i];
    if (segment.type === "step" || segment.type === "steer") return undefined;
    if (segment.type === "text" && segment.text.trim()) return segment.text.trim();
  }
}

function isOrdinaryChatRun(chat: Conversation | undefined, run: Run) {
  return !!chat && !chat.bot && !chat.mailOf && run.origin === "ui" && !run.parentRunId && !run.work && !run.mail &&
    chat.id === run.conversationId && chat.items.some(x => x.kind === "run" && x.runId === run.id);
}

export function answerChatScope(context: Context | undefined, chat: Conversation | undefined, run: Run) {
  const scope = activeHandoffScope(context);
  if (!scope || !isOrdinaryChatRun(chat, run) ||
    run.skillsContext?.workspace !== scope.workspace || bare(run.skillsContext?.project) !== scope.project ||
    (chat?.projectId && bare(chat.projectId) !== scope.project) ||
    (chat?.projectWorkspace && chat.projectWorkspace !== scope.workspace)) return undefined;
  return scope;
}

/** Only a reviewed page excerpt from this exact question. The chat keeps excerpts, not full pages:
 * if the excerpt cannot reproduce the attachment the run received, leave it out. */
function pageForReview(c: Controller, run: Run) {
  const ctx = c.mini.context, chat = c.state.conv, consumed = run.consumedContext;
  const original = run.context as Partial<Context> | undefined;
  if (!chat || !ctx?.account || !ctx.org || !ctx.project || !answerChatScope(ctx, chat, run) ||
    !Number.isFinite(run.startedAt) || !Number.isFinite(run.endedAt) ||
    c.state.runs[run.id] !== run || run.resultsHeld || run.triggerSource || chat.workOf ||
    ctx.workspace !== `${ctx.account}/${bare(ctx.workspace)}` || original?.workspace !== ctx.workspace ||
    original.org !== ctx.org || original.project !== ctx.project || run.skillsContext?.project !== ctx.project ||
    (chat.projectId && chat.projectId !== ctx.project)) return;
  if (!consumed || consumed.blocked || !Array.isArray(consumed.sent) ||
    consumed.scope?.workspace !== ctx.workspace || consumed.scope.project !== ctx.project) return;
  const index = chat.items.findIndex(item => item.kind === "run" && item.runId === run.id);
  const question = chat.items[index - 1];
  if (question?.kind !== "user" || question.at !== run.startedAt || chat.items[index]?.at !== run.startedAt ||
    question.text !== run.prompt || question.attachments?.length !== 1) return;
  const page = question.attachments[0];
  if (page?.kind !== "page" || !page.url || !page.excerpt) return;
  const sent = consumed.sent.filter(item => item?.kind === "attachment");
  const id = contextItemId("attachment", consumed.scope, attachmentKey(page, 0));
  if (sent.length !== 1 || sent[0].redactions !== 0 || sent[0].id !== id ||
    !Array.isArray(consumed.leftOut) || consumed.leftOut.some(x => !x?.id || x.id === id)) return;
  try {
    const url = new URL(page.url);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return;
    const [attachment] = parseLaunch({ attachments: [{ kind: "page", label: page.label, url: page.url, text: page.excerpt }] }).attachments;
    if (attachment?.excerpt === page.excerpt) return { attachment, revision: sent[0].revision, host: url.host };
  } catch { /* Not a saved web excerpt. */ }
}

function PrivatePage({ c, run }: { c: Controller; run: Run }) {
  const candidate = pageForReview(c, run);
  const item = candidate?.attachment;
  // A refresh can replace an excerpt without replacing the recorded digest. Never show it on a previous match.
  const page = useMemo(() => candidate, [candidate?.revision, item?.label, item?.url, item?.excerpt]);
  const [verified, setVerified] = useState<typeof page>();
  const [shown, show] = useState<typeof page>();
  useEffect(() => {
    if (!page) return;
    let live = true;
    void attachmentRevision(page.attachment).then(digest => {
      if (live && digest === page.revision) setVerified(page);
    }).catch(() => { /* Without a match the answer stands alone. */ });
    return () => { live = false; };
  }, [page]);
  if (!page || verified !== page) return null;
  const expanded = shown === page;
  return <div>
    <Button kind="ghost" size="sm" expanded={expanded} onClick={() => show(expanded ? undefined : page)}>
      {expanded ? "Hide attached page" : "Compare with attached page"}
    </Button>
    {expanded && <section aria-label="Private comparison" style={{ marginTop: "var(--sp-2)", overflowWrap: "anywhere" }}>
      <div class="muted">Private excerpt from <strong>{redactSecrets(page.host).text}</strong></div>
      <blockquote style={{ margin: "var(--sp-1) 0 0", paddingInlineStart: "var(--sp-2)", borderInlineStart: "2px solid var(--line)",
        whiteSpace: "pre-wrap", maxHeight: "10rem", overflow: "auto" }}>{redactSecrets(page.attachment.excerpt ?? "").text}</blockquote>
    </section>}
  </div>;
}

function PrivateAnswerHelp() {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return <>
    <IconButton icon="info" size={14} label="Why can't I share this answer?" onClick={() => setOpen(true)} />
    {open && <Dialog title="This answer stays private" width={420} onClose={close} footer={<Button onClick={close}>Close</Button>}>
      <p>Mini cannot verify that this answer was generated in a project. Choose a project in the chat menu before sending a new question if you want to share its answer.</p>
    </Dialog>}
  </>;
}

/** The view's copy and the durable run must still be the same original project reply at the send boundary. */
export function ChatAnswerShare({ c, run }: { c: Controller; run: Run }) {
  const scope = answerChatScope(c.mini.context, c.state.conv, run);
  const content = finalAnswer(run);
  const digest = useMemo(() => content && sha256Hex(content), [content]);
  if (!content) return null;
  if (!scope) return !run.skillsContext?.project && activeHandoffScope(c.mini.context) && isOrdinaryChatRun(c.state.conv, run) ? <PrivateAnswerHelp /> : null;
  if (!c.mini.kv.compareExchange) return null;
  const runId = run.id, conversationId = run.conversationId, endedAt = run.endedAt;
  const contextKey = JSON.stringify(scope);
  const matches = (candidate: Run | undefined) => !!candidate && candidate.id === runId && candidate.conversationId === conversationId &&
    candidate.endedAt === endedAt && finalAnswer(candidate) === content &&
    JSON.stringify(answerChatScope(c.mini.context, c.state.conv, candidate)) === contextKey;
  const current = () => matches(c.state.runs[runId]);
  const verify = async () =>
    current() && matches(await c.mini.kv.get<Run>(K.run(runId), scope.workspace)) && current();
  const sdk = c.mini.kv;
  const kv: KvStore = {
    get: (key) => sdk.get(key, scope.workspace),
    set: async () => { throw new Error("Answer shares require atomic storage."); },
    async compareExchange(key, expected, next) {
      const result = await sdk.compareExchange?.(key, expected, next, scope.workspace);
      if (result === undefined) throw new Error("This Mini cannot save the share safely. Nothing was sent.");
      return result;
    },
  };
  const open = (receipt: AnswerShareReceipt) => {
    const project = c.mini.context?.project;
    if (!current() || !project || receipt.state !== "shared" || receipt.projectId !== scope.project ||
      !/^snap_[0-9a-f]{64}$/.test(receipt.snapshotId)) return false;
    c.mini.ui.openView({ app: "dev.mini.portal", view: "main", slot: "pane", newInstance: true,
      params: { section: "shared", account: scope.account, org: scope.org, workspace: scope.workspace,
        project, answerSnapshot: receipt.snapshotId } });
    return true;
  };
  return <AnswerShare key={JSON.stringify([contextKey, conversationId, runId, endedAt, digest])} answer={{ runId, title: "Agent answer", content }}
    scope={{ ...scope, workspace: bare(scope.workspace)! }} portal={c.mini.portal} kv={kv} current={current} verify={verify} onOpen={open}>
    <PrivatePage c={c} run={run} />
  </AnswerShare>;
}
