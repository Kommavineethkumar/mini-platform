import type { AnswerShareReceipt } from "../core/answer-share";
import { Button, Dialog, IconButton } from "@mini/kit";
import { useMemo, useState } from "preact/hooks";
import type { Context } from "@mini/types";
import type { Conversation, KvStore, Run } from "../core/types";
import { K, sha256Hex } from "../core/store";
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
    scope={{ ...scope, workspace: bare(scope.workspace)! }} portal={c.mini.portal} kv={kv} current={current} verify={verify} onOpen={open} />;
}
