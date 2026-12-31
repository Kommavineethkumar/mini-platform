// "Connect a model", over what the person is doing (state/connectModel.ts): the shortest ways to give the agent a model, in one
// sheet. What Mini finds on this computer, a key to paste, and, when nothing local answers, the free app that runs one here.
// It uses the same calls as Settings › Models and first run, and closes by itself once there is a model to think with.
import * as MINI from "@mini/types/appIds";
import "./connectModel.css";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Field, Icon, LinkButton, Pill, Segmented, Spinner } from "@mini/kit";
import { api, type DetectedView, type ModelProvider, type ProviderDiscovery } from "../api/client";
import { useAction } from "../pages/common/hooks";
import { shellNavigate, shellOpenApp, shellToast } from "../pages/common/shell";
import { Code } from "../pages/common/ui";
import { KEY_PAGES, PROVIDER_KINDS } from "../pages/settings/modelsLogic";
import { connectModelAsk } from "../state/connectModel";
import { openUrl } from "../state/openUrl";
import { watchSignIn } from "../state/signInWatch";
import { appById, modelsTick } from "../state/store";
import { OLLAMA_PULL, foundRows, modelReady, modelsFor, ollamaEmpty, ollamaHere, type FoundRow, type KeyKind } from "./connectModelLogic";

const OLLAMA_PAGE = "https://ollama.com/download";
const TERMINAL = MINI.terminal;
const kindOf = (k: KeyKind) => PROVIDER_KINDS.find((p) => p.value === k) ?? { label: k, sample: "" };

export function ConnectModelMount() {
  const ask = connectModelAsk.value;
  return ask ? <ConnectModel first={ask.first} onClose={() => { connectModelAsk.value = null; }} /> : null;
}

interface Found { have: ModelProvider[]; detected?: DetectedView; runtimes?: ProviderDiscovery }

export function ConnectModel({ first, onClose }: { first: "found" | "key"; onClose: () => void }) {
  const [found, setFound] = useState<Found | undefined>();
  const [looking, setLooking] = useState(true);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  // `again`: the host looks for tools afresh and registers the ones signed in since; otherwise it only says what it knows.
  const look = async (again: boolean) => {
    if (again) setLooking(true);
    const [have, detected, runtimes] = await Promise.all([
      api.providers().catch(() => undefined),
      (again ? api.rescanDetected() : api.detected()).catch(() => undefined),
      api.discoverProviders().catch(() => undefined),
    ]);
    if (!live.current) return;
    setFound((was) => ({ have: have ?? was?.have ?? [], detected: detected ?? was?.detected, runtimes: runtimes ?? was?.runtimes }));
    if (again) setLooking(false);
  };
  useEffect(() => { void look(true); }, []);
  // The host settled a check, or another window changed the models: say it as it is now.
  const tick = useRef(modelsTick.value);
  useEffect(() => { if (modelsTick.value !== tick.current) { tick.current = modelsTick.value; void look(false); } }, [modelsTick.value]);
  // Back from installing or signing in somewhere else: look again without being asked.
  useEffect(() => {
    const back = () => { void look(true); };
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, []);

  // One that was not there when the sheet opened: done. The name is of what the person pressed, when they did.
  const ready = !!found && modelReady(found.have, found.detected);
  const wasReady = useRef<boolean>();
  const named = useRef<string>();
  useEffect(() => {
    if (!found) return;
    if (wasReady.current === false && ready) {
      shellToast(named.current ? `${named.current} is connected. The agent can use it now.` : "The agent has a model now.");
      onClose();
    }
    wasReady.current = ready;
  }, [found, ready]);

  const act = useAction();
  const press = async (row: FoundRow) => {
    named.current = row.name;
    const ok = await act.run(async () => {
      if (row.step === "connect" && row.runtime) await api.autoConnectProvider({ kind: row.runtime });
      const a = row.agent;
      if (row.step === "use" && a?.registration) await api.setAcpTurns(a.registration.id, true);
      if (row.step === "check" && a?.registration) await api.checkAcp(a.registration.id);
      if (row.step === "signIn" && a) {
        const id = a.registration?.id ?? (await api.registerAcp({ name: a.name, command: a.command, args: a.args, profile: a.profile })).id;
        const s = await api.signInAcp(id);
        // The person asked for it to be used, so it is on for the agent as soon as it answers.
        await api.setAcpTurns(id, true).catch(() => undefined);
        shellOpenApp(TERMINAL, undefined, { sessionId: s.sessionId });
        shellToast(s.instruction ?? `Sign in to ${a.name} in the Terminal. Mini connects it when you are done.`);
        watchSignIn({ id, sessionId: s.sessionId, name: a.name, used: true });
        onClose();
      }
    });
    if (ok !== undefined && live.current) await look(false);
  };

  const [kind, setKind] = useState<KeyKind>("anthropic");
  const [key, setKey] = useState("");
  const [anyway, setAnyway] = useState(false);
  const save = useAction();
  const saveKey = async () => {
    const apiKey = key.trim();
    if (!apiKey) { save.setError("Paste an API key first."); return; }
    named.current = kindOf(kind).label;
    const done = await save.run(async () => {
      let listed: string[] = [];
      // The provider's own list says whether the key works before anything is kept.
      if (!anyway) try { listed = await api.fetchProviderCatalog({ kind, apiKey }); } catch (e) { setAnyway(true); throw e; }
      const models = modelsFor(kind, kindOf(kind).sample, listed);
      await api.addProvider({ kind, apiKey, models, default: models[0] } as Parameters<typeof api.addProvider>[0]);
    });
    if (done === undefined || !live.current) return;
    setKey("");
    await look(false);
  };

  const terminal = appById.value.get(TERMINAL)?.enabled === true;
  const rows = foundRows(found?.detected, found?.runtimes, found?.have ?? []);
  const lead = rows.find((r) => r.step === "connect" || r.step === "use");
  const busy = act.busy || save.busy;
  const LABEL = { connect: "Connect", use: "Use it", signIn: "Sign in", check: "Try again" } as const;
  const here = (
    <section class="cm-part" aria-labelledby="cm-found">
      <div class="cm-head">
        <h3 id="cm-found">On this computer</h3>
        {/* On while it looks, too: it is the sheet's first control, and one that is off sends the keyboard past this part as the sheet opens. */}
        <Button size="sm" kind="ghost" icon="refresh" disabled={busy} onClick={() => { if (!looking) void look(true); }}>Look again</Button>
      </div>
      {rows.map((r) => (
        <div class="cm-row" key={r.key} data-found={r.key}>
          <span class="cm-row-icon" aria-hidden="true"><Icon name={r.agent ? "agent" : r.runtime ? "cpu" : "key"} size={15} /></span>
          <span class="cm-row-text"><b>{r.name}</b><span class="muted">{r.step === "signIn" && !terminal ? "Not signed in yet. Sign in to it in a terminal, then look again." : r.sub}</span></span>
          {r.step === "none" ? <Pill kind={r.note === "Ready" || r.note === "Connected" ? "ok" : r.note === "Not working" ? "danger" : undefined} dot>{r.note}</Pill>
            : r.step === "signIn" && !terminal ? null
            : <Button size="sm" kind={r === lead ? "primary" : ""} label={`${LABEL[r.step]}: ${r.name}`} disabled={busy} onClick={() => void press(r)}>{LABEL[r.step]}</Button>}
        </div>
      ))}
      <p class="cm-say" role="status">
        {looking && !rows.length ? <><Spinner size={11} /> Looking for tools and models…</>
          : found?.detected?.locked ? "Mini is locked. Unlock it to use the tools it finds."
          : rows.length ? null : "Mini did not find a tool or model it can use yet."}
      </p>
      {ollamaEmpty(found?.runtimes) && (
        <div class="cm-pull">
          <p class="muted">Ollama is running and needs a model. Paste this into a terminal to download a small one, about 2 GB, then look again.</p>
          <Code copy>{OLLAMA_PULL}</Code>
        </div>
      )}
      {act.error && <ErrorNote error={act.error} />}
    </section>
  );
  const byKey = (
    <section class="cm-part" aria-labelledby="cm-key">
      <div class="cm-head"><h3 id="cm-key">With an API key</h3>
        <Segmented<KeyKind> kind="choice" label="Whose key it is" value={kind} onChange={(k) => { setKind(k); setAnyway(false); save.setError(undefined); }} items={[{ value: "anthropic", label: "Anthropic" }, { value: "openai", label: "OpenAI" }]} />
      </div>
      <div class="cm-key">
        <Field key={kind} label={`${kindOf(kind).label} API key`} type="password" mono value={key} placeholder="Paste your key" autoFocus={first === "key"}
          onInput={(v) => { setKey(v); setAnyway(false); if (save.error) save.setError(undefined); }} onEnter={() => void saveKey()} />
        <Button kind={key.trim() ? "primary" : ""} disabled={busy} onClick={() => void saveKey()}>{save.busy ? "Connecting…" : anyway ? "Connect anyway" : "Connect"}</Button>
      </div>
      {save.error && <ErrorNote error={save.error} />}
      <p class="cm-say">A code you copy from an AI service you have an account with. It stays in Mini’s vault. <LinkButton size="inline" onClick={() => { if (openUrl(KEY_PAGES[kind])) onClose(); }}>Get a key</LinkButton> · <LinkButton size="inline" onClick={() => { onClose(); shellNavigate("settings", { section: "models", row: "add-provider" }); }}>Use another AI service</LinkButton></p>
    </section>
  );
  const free = !looking && !ollamaHere(found?.runtimes) && (
    <section class="cm-part" aria-labelledby="cm-free">
      <div class="cm-head"><h3 id="cm-free">Free, on this computer</h3>
        <Button size="sm" onClick={() => { if (openUrl(OLLAMA_PAGE)) onClose(); }}>Get Ollama</Button>
      </div>
      <p class="cm-say">Ollama is a free app that runs models on your own computer, so nothing you write leaves it. Install it, then come back here.</p>
    </section>
  );
  return (
    <Dialog title="Connect a model" sub="The agent needs an AI model to answer you. One is enough, and you can change it any time." width={520} onClose={onClose} class="cm-dialog"
      footer={<Button onClick={onClose}>{ready ? "Done" : "Not now"}</Button>}>
      {first === "key" ? <>{byKey}{here}{free}</> : <>{here}{byKey}{free}</>}
    </Dialog>
  );
}
