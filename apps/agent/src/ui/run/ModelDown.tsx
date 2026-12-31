// A model that does not answer, in the thread: the line while Mini waits for it, and the other model that could go on. A press
// is the person's word for that model, so where the chat then goes and what it costs stand beside the button
// (core/backup-model.ts, docs/design/agent-model-down.md).
import { Button, IconButton, MenuItem, Popover } from "@mini/kit";
import { useState } from "preact/hooks";
import { chatModel, moveCost, moveWords, nameOf, otherModels } from "../../core/backup-model";
import { modelKey } from "../../core/tools";
import type { ModelInfo, ModelTrouble, ModelWait, Run } from "../../core/types";
import type { Controller } from "../controller";
import { runFailure } from "../runFailure";
import { useNow } from "./RunClock";

const WAITS: Record<ModelTrouble, string> = {
  busy: "is busy", limit: "has too many requests from your account right now", down: "cannot be reached",
  spent: "has no credit left", gone: "is not available", key: "did not accept your key",
};
/** From here on the words say that Mini is still at it. */
const LONG_WAIT_MS = 45_000;

/** "Claude Opus 5.6 is busy. Trying again in 12 seconds…" */
export function waitWords(w: ModelWait, name: string, now: number): string {
  const s = Math.ceil((w.until - now) / 1000), still = now - w.since >= LONG_WAIT_MS;
  const what = w.trouble ? WAITS[w.trouble] : "did not answer";
  const again = s > 90 ? `in ${Math.round(s / 60)} minutes` : s > 1 ? `in ${s} seconds` : "now";
  return `${name} ${still ? what.replace(/^(is|has) /, "$1 still ") : what}. Trying again ${again}…`;
}

const models = (c: Controller): ModelInfo[] => (c.state as Controller["state"] | undefined)?.models ?? [];
const nameIn = (c: Controller, id: string | undefined) => nameOf(models(c).find((m) => m.id === id) ?? id);

/** The run's line while it waits. The seconds are not read aloud: `runSaid` says once that it waits. */
export function WaitWords({ wait, c }: { wait: ModelWait; c: Controller }) {
  const now = useNow(true);
  return <span>{waitWords(wait, nameIn(c, wait.model), now)}</span>;
}

/** How long a wait lasts before another model is offered: most are over by then. */
const OFFER_AFTER_TRIES = 2;
const OFFERED = 8;

/** What could go on with this run now, the best first; none for a bot (its backup is in its own settings) or another view's run. */
export function offersFor(run: Run, c: Controller): ModelInfo[] {
  const s = c.state as Controller["state"] | undefined;
  if (!s?.models?.length || typeof c.goOnWith !== "function" || run.parentRunId || s.conv?.id !== run.conversationId || s.conv.bot) return [];
  const last = run.attempts?.at(-1), trouble = run.modelWait?.trouble ?? last?.trouble;
  if (run.status === "running" ? !run.modelWait || run.modelWait.tries < OFFER_AFTER_TRIES || !c.canGoOnWith(run.id) : !trouble && (run.status !== "error" || runFailure(run)?.help !== "model")) return [];
  return otherModels({ models: s.models, from: { provider: last?.provider, model: last?.model ?? run.model }, trouble, tokens: s.conv.context?.used, first: s.fallbackModel || undefined }).slice(0, OFFERED);
}

/** "Use GPT-6 instead", with where the chat goes, and the others behind one more press. */
export function OtherModel({ run, c }: { run: Run; c: Controller }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [first, ...rest] = offersFor(run, c);
  if (!first) return null;
  const s = c.state, last = run.attempts?.at(-1), from = chatModel(s.models, { provider: last?.provider, model: last?.model ?? run.model });
  const words = (to: ModelInfo) => moveWords({
    from, to, service: s.modelProviders?.find((p) => p.id === to.provider)?.name,
    usd: s.conv?.context ? moveCost({ tokens: s.conv.context.used, to, modelPrices: c.mini.settings?.modelPrices })?.usd : undefined,
  });
  const go = (to: ModelInfo) => void c.goOnWith(run.id, modelKey(to));
  return (
    <div class="run-other-model">
      <Button size="sm" onClick={() => go(first)}>Use {nameOf(first)} instead</Button>
      {rest.length > 0 && <IconButton icon="more" size={14} label="Other models" haspopup expanded={!!at} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt({ x: r.left, y: r.bottom + 4 }); }} />}
      <span class="muted">{words(first)}</span>
      {at && (
        <Popover x={at.x} y={at.y} width={300} label="Other models" onClose={() => setAt(null)}>
          {rest.map((m) => <MenuItem key={modelKey(m)} sub={words(m)} onClick={() => { setAt(null); go(m); }}>{nameOf(m)}</MenuItem>)}
        </Popover>
      )}
    </div>
  );
}
