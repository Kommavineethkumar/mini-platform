// Asking the model the person set up (askModel.ts), the parts apps share: which model answers now, the one question before something
// is sent for the first time, what stands there when none can answer, and one question at a time. The app hands in its own SDK calls.
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { type Agreed, askFailed, chooseModel, type Choice, type Chunk, modelKey, readAgreed, type Request, type TextModel, wholeText } from "./askModel";
import { Button, Select } from "./components";
import "./askModel.css";

/** What a question needs of the app and its SDK. */
export interface ModelHost {
  /** The app, by the name in the Library. */
  app: string;
  catalog(): Promise<{ models?: readonly Record<string, unknown>[]; textOnlyOnce?: boolean }>;
  complete(req: { provider: string; model: string; tools: []; textOnly: true; maxTokens: number; system: string; messages: { role: "user"; content: string }[] }, opts: { signal: AbortSignal }): AsyncIterable<Chunk>;
  /** What was said yes to, in the app's own storage. */
  load(): Promise<unknown>;
  save(value: unknown): Promise<unknown>;
  openModels(): void;
}

export type ModelNow = Choice | { kind: "loading" } | { kind: "error"; why: string };

export interface Model<K extends string = string> {
  now: ModelNow;
  agreed: Agreed<K>;
  /** Remember what was said yes to. */
  agree(what: K, model?: TextModel): void;
  pick(model: TextModel): void;
  again(): void;
}

export function useModel<K extends string>(host: ModelHost, kinds: readonly K[]): Model<K> {
  const [now, setNow] = useState<ModelNow>({ kind: "loading" });
  const [agreed, setAgreed] = useState<Agreed<K>>(() => readAgreed(null, kinds));
  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    void Promise.all([host.catalog(), host.load().catch(() => undefined)]).then(
      ([catalog, kept]) => { if (!live) return; const a = readAgreed(kept, kinds); setAgreed(a); setNow(chooseModel(catalog, a.model)); },
      (e: unknown) => { if (live) setNow({ kind: "error", why: askFailed(e, "Your model", host.app) }); },
    );
    return () => { live = false; };
  }, [round]);
  return {
    now, agreed,
    agree: (what, model) => {
      const next: Agreed<K> = { ...agreed, [what]: true, ...(model ? { model: modelKey(model) } : {}) };
      setAgreed(next);
      if (model) setNow({ kind: "ready", model, others: [] });
      // Not kept (no storage): it is asked again the next time.
      void host.save(next).catch(() => {});
    },
    pick: (model) => setNow((n) => (n.kind === "ready" ? { ...n, model } : n)),
    again: () => { setNow({ kind: "loading" }); setRound((n) => n + 1); },
  };
}

/** What stands in the model's place when none can answer, or null when one can. `rest`: what works all the same. */
/** `onAgain`: the button goes while it looks, so the keyboard has to be put somewhere else in the panel first. */
export function NoModel({ model, host, does, rest, onAgain }: { model: Pick<Model, "now" | "again">; host: ModelHost; does: string; rest: string; onAgain?(button: HTMLElement): void }) {
  const { now } = model;
  if (now.kind === "ready" || now.kind === "loading") return null;
  const words = now.kind === "none" ? `Choose a model in Settings › Models, and it can ${does}.`
    : now.kind === "agents" ? `Your models are coding agents, which can run commands by themselves, so ${host.app} does not ask them. Add another one in Settings › Models, and it can ${does}.`
    : now.kind === "old" ? `Asking a model from here needs a newer Mini. ${rest}` : now.why;
  return (
    <div class="say-none">
      <p>{words}</p>
      {now.kind === "error" ? <Button size="sm" onClick={(e: MouseEvent) => { onAgain?.(e.currentTarget as HTMLElement); model.again(); }}>Try again</Button> : now.kind !== "old" && <Button size="sm" onClick={host.openModels}>Open Settings › Models</Button>}
    </div>
  );
}

/** The one question before something is sent for the first time: what goes, to whom, and what does not. */
export function Consent(p: { model: Pick<Model, "pick">; ready: Extract<Choice, { kind: "ready" }>; children: ComponentChildren; onYes(): void; onNo(): void }) {
  const { model, others } = p.ready;
  const yes = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { yes.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true }); }, []);
  return (
    <div class="say-ask" role="group" aria-label="Before the first time">
      <h3>Before the first time</h3>
      {p.children}
      {others.length > 1 && <Select ariaLabel="Model" value={modelKey(model)} options={others.map((m) => ({ value: modelKey(m), label: m.name }))} onChange={(k) => { const m = others.find((x) => modelKey(x) === k); if (m) p.model.pick(m); }} />}
      <div class="say-row" ref={yes}>
        <Button size="sm" kind="primary" onClick={p.onYes}>{`Send to ${model.name}`}</Button>
        <Button size="sm" onClick={p.onNo}>Not now</Button>
      </div>
    </div>
  );
}

/** One question at a time to the model. Cancel, a new question and closing the panel drop the request, and the host stops the answer. */
export function useAsk(host: ModelHost): { ask(model: TextModel, r: Request, maxTokens: number): Promise<string | null>; cancel(): void } {
  const now = useRef<AbortController | null>(null);
  const cancel = useCallback(() => { now.current?.abort(); now.current = null; }, []);
  useEffect(() => cancel, [cancel]);
  const ask = useCallback(async (model: TextModel, r: Request, maxTokens: number) => {
    cancel();
    const mine = new AbortController();
    now.current = mine;
    try {
      const text = await wholeText(host.complete({ provider: model.provider, model: model.id, tools: [], textOnly: true, maxTokens, system: r.system, messages: [{ role: "user", content: r.content }] }, { signal: mine.signal }));
      return now.current === mine ? text : null;
    } catch (e) {
      if (now.current !== mine) return null; // cancelled, or the panel is gone
      throw e;
    } finally { if (now.current === mine) now.current = null; }
  }, [cancel]);
  return { ask, cancel };
}
