// Settings › Models › Edit models: the models a provider offers, one row each. The first is the one Mini uses when nothing else is said.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, IconButton, Pill } from "@mini/kit";
import { api, type ModelProvider } from "../../api/client";
import { useAction } from "../common/hooks";
import { STOPS_FROM, useRowStops } from "../common/rowStops";
import { ROUTING_TASKS, kindLabel, parseModels } from "./modelsLogic";
import { clearRoutes, routesLost, saveModels } from "./providerUse";
import "./providerModels.css";

/** How many of a server's models are offered at once; the rest are reached by typing. */
const OFFERED = 12;

export function ProviderModelsDialog({ provider: p, providers, routing, onClose, onSaved }: {
  provider: ModelProvider; providers: readonly ModelProvider[]; routing: Readonly<Record<string, string>>; onClose: () => void; onSaved: () => void;
}) {
  const [models, setModels] = useState<readonly string[]>(p.models);
  const [typed, setTyped] = useState("");
  const [problem, setProblem] = useState<string>();
  const [there, setThere] = useState<readonly string[]>();
  const save = useAction(), look = useAction();
  const box = useRef<HTMLDivElement>(null);
  // The keyboard after a row is taken out: the next row's Remove, or the field once none is left.
  const nextRemove = useRef<number>();
  useLayoutEffect(() => {
    const i = nextRemove.current;
    nextRemove.current = undefined;
    if (i === undefined) return;
    const all = box.current?.querySelectorAll<HTMLElement>(".pm-row .ib") ?? [];
    (all[Math.min(i, all.length - 1)] ?? box.current?.querySelector<HTMLElement>("input"))?.focus();
  }, [models]);
  useRowStops(() => box.current, ".pm-row", models.length > STOPS_FROM);
  const name = kindLabel(p.kind);
  // Asking for the list needs the key, which the vault never gives back: only a provider without one can be asked from here.
  const canLook = !p.apiKeyItem && (p.kind === "ollama" || p.kind === "openai_compatible");
  const offered = (there ?? []).filter((m) => !models.includes(m) && m.toLowerCase().includes(typed.trim().toLowerCase()));
  const speechOnly = !!(p.speech?.transcribe || p.speech?.speak);
  const after = providers.map((q) => (q.id === p.id ? { ...q, models: [...models] } : q));
  const lost = routesLost(routing, providers, after);
  const lostNames = lost.map((k) => ROUTING_TASKS.find((t) => t.key === k)?.title ?? k);
  /** The models typed in the field, or why they cannot be added. */
  const withTyped = (): readonly string[] | undefined => {
    const more = parseModels(typed);
    if (more.some((m) => /\s/.test(m) || m.length > 100)) { setProblem("Model names have no spaces."); return undefined; }
    return [...new Set([...models, ...more])];
  };
  const add = () => { if (!typed.trim()) return; const next = withTyped(); if (next) { setModels(next); setTyped(""); setProblem(undefined); } };
  const remove = (i: number) => { nextRemove.current = i; setModels(models.filter((_, j) => j !== i)); };
  const lookUp = async () => { const list = await look.run(() => api.fetchProviderCatalog({ kind: p.kind, baseUrl: p.baseUrl })); if (list) setThere(list); };
  const done = async () => {
    const next = withTyped();
    if (!next) return;
    if (!next.length && !speechOnly) { setProblem("Name at least one model."); return; }
    const gone = routesLost(routing, providers, providers.map((q) => (q.id === p.id ? { ...q, models: [...next] } : q)));
    const ok = await save.run(async () => { await saveModels(p, next); await clearRoutes(gone); return true; });
    if (ok) onSaved();
  };
  return (
    <Dialog title={`Models from ${name}`} sub="Choose which ones Mini offers you. The key and address stay as they are." width={480} onClose={() => { if (!save.busy) onClose(); }}
      footer={<><Button onClick={onClose} disabled={save.busy}>Cancel</Button><Button kind="primary" onClick={() => void done()} disabled={save.busy}>{save.busy ? "Saving…" : "Save models"}</Button></>}>
      <div ref={box} class="pm">
        {models.length > 0 && <ul class="pm-list" aria-label="Models">
          {models.map((m, i) => (
            <li key={m} class="pm-row"><span class="pm-n mono">{m}</span>
              {i === 0 ? <Pill>First choice</Pill> : <Button size="sm" kind="ghost" label={`Make ${m} the first choice`} onClick={() => setModels([m, ...models.filter((x) => x !== m)])}>Make first choice</Button>}
              <IconButton icon="trash" label={`Remove ${m}`} onClick={() => remove(i)} />
            </li>
          ))}
        </ul>}
        <div class="pm-add">
          <Field ariaLabel="Add a model" value={typed} mono onInput={(v) => { setTyped(v); setProblem(undefined); }} onEnter={add} placeholder="Add a model by its name" error={problem} />
          <Button onClick={add} disabled={!typed.trim()}>Add</Button>
        </div>
        {canLook && !there && <div><Button size="sm" disabled={look.busy} onClick={() => void lookUp()}>{look.busy ? "Looking…" : "See what it has"}</Button></div>}
        {there && (offered.length ? <fieldset class="pm-there" aria-label={`Models ${name} has`}>
          {offered.slice(0, OFFERED).map((m) => <Button key={m} size="sm" icon="plus" label={`Add ${m}`} onClick={() => setModels([...models, m])}>{m}</Button>)}
          {offered.length > OFFERED && <span class="muted">and {offered.length - OFFERED} more. Type to find one.</span>}
        </fieldset> : <div class="muted pm-note">{typed.trim() ? "No other model has that in its name." : `Every model ${name} has is in the list.`}</div>)}
        {lostNames.length > 0 && <div class="pm-note" role="status">{lostNames.join(", ")} {lostNames.length === 1 ? "uses" : "use"} a model you took out. {lostNames.length === 1 ? "It goes" : "They go"} back to the provider default.</div>}
        <ErrorNote error={save.error ?? look.error} />
      </div>
    </Dialog>
  );
}
