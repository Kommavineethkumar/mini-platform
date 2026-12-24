// Settings › Models › Agent harness (flow AGT-57): a choice of which engine runs new chats in Agent, over the paths that
// already exist (harnessLogic.ts): an external agent is turned on in Agent as "Enable in Agent" does, with the same
// question, and one of its models becomes the Agent's default model; the built-in loop puts a model of your providers back.
import { useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Select } from "@mini/kit";
import { HostError, api, type AcpRegistration, type ModelProvider } from "../../api/client";
import { contexts, modelsTick } from "../../state";
import { useAction, useLoad, useWatch } from "../common/hooks";
import { Loading } from "../common/ui";
import type { PageProps } from "../common/shell";
import { AGENT_APP, BUILTIN, HARNESS_LINES, RUNTIME_PRESETS, builtinModel, currentHarness, harnessKind, harnessReady, modelForHarness, type RuntimePreset } from "./harnessLogic";
import { Choice, ChoiceGroup, Setting, SettingGroup } from "./SettingsUi";

/** The one "Enable {name} in Agent?" confirmation, shared by Settings › Models (Agent providers) and the assistant picker,
 *  so the trust warning reads the same wherever a runtime is turned on. */
export function EnableRuntimeDialog({ name, busy, error, confirm, note, onCancel, onConfirm }: {
  name: string;
  busy: boolean;
  error: Parameters<typeof ErrorNote>[0]["error"];
  /** The confirm button's words: "Enable", or "Enable and use" when it also becomes the assistant. */
  confirm: string;
  /** An extra line under the warning, when confirming does more than enable. */
  note?: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return <Dialog title={`Enable ${name} in Agent?`} width={500}
    onClose={() => { if (!busy) onCancel(); }}
    footer={<><Button disabled={busy} onClick={onCancel}>Cancel</Button>
      <Button kind="primary" disabled={busy} onClick={onConfirm}>{confirm}</Button></>}>
    <p>Mini will send the conversation to this runtime. Enable commands you trust. The runtime can have its own tools, permissions, and billing.</p>
    {note && <p class="muted">{note}</p>}
    <ErrorNote error={error} />
  </Dialog>;
}

export function AgentHarness({ providers, registrations, onChanged, onSetUp, onLibrary, toast }: Pick<PageProps, "toast"> & {
  providers: readonly ModelProvider[] | undefined;
  registrations: readonly AcpRegistration[] | undefined;
  /** A registration was turned on: the page reads the registrations again. */
  onChanged: () => void;
  /** Open the Add an assistant dialog with this preset filled in. */
  onSetUp: (preset: RuntimePreset) => void;
  /** Opens the Library, where Agent is installed from when it is not here. */
  onLibrary?: () => void;
}) {
  const settings = useLoad(() => api.settings(AGENT_APP), []);
  const detected = useLoad(api.detected, []);
  useWatch(() => modelsTick.value, () => { void detected.reload(); void settings.reload(); });
  const action = useAction();
  const [enabling, setEnabling] = useState<AcpRegistration>();
  const regs = registrations ?? [];
  const inOrg = !!contexts.value?.active?.org;
  const builtin = builtinModel(providers ?? [], detected.data);
  const current = typeof settings.data?.defaultModel === "string" ? settings.data.defaultModel : "";
  const chosen = settings.data ? currentHarness(current, regs, !!builtin) : undefined;

  const choose = async (choice: string, enable?: AcpRegistration) => {
    const model = modelForHarness(choice, current, regs, builtin);
    if (!model) return;
    const name = choice === BUILTIN ? "Mini's built-in loop" : regs.find((r) => r.id === choice)?.name ?? "this agent";
    const ok = await action.run(async () => {
      if (enable) await api.setAcpTurns(enable.id, true);
      await api.saveSettings(AGENT_APP, { defaultModel: model });
      return true;
    });
    if (enable) onChanged();
    if (!ok) return;
    setEnabling(undefined);
    settings.set({ ...(settings.data ?? {}), defaultModel: model });
    toast(`New chats in Agent run through ${name}.`);
  };
  const pick = (choice: string) => {
    if (action.busy || choice === chosen) return;
    action.setError(undefined);
    const reg = regs.find((r) => r.id === choice);
    if (reg && !reg.allowTurns) setEnabling(reg);
    else void choose(choice);
  };

  // Without Agent there are no chats to run, so there is nothing to pick here: say where to get it, not that something failed.
  if (!settings.data && settings.cause instanceof HostError && settings.cause.code === "not_found") {
    return <SettingGroup id="agent-harness" title="Which assistant runs your chats">
      <Setting id="agent-harness-missing" title="Agent is not installed" sub="Install it from the Library to chat and pick what runs your chats."
        control={onLibrary && <Button onClick={onLibrary}>Open Library</Button>} />
    </SettingGroup>;
  }

  return <SettingGroup id="agent-harness" title="Which assistant runs your chats" sub="What runs new chats in Agent (the agent harness). The plan card and approvals look the same whichever you pick.">
    {settings.loading && !settings.data ? <Loading rows={2} /> : (
      // A pick saves at once, and may ask first (an assistant still off in Agent): the arrows only move between the cards,
      // and Space or Return chooses, so moving through them never saves or asks along the way.
      <ChoiceGroup label="Which assistant runs your chats" selectOnMove={false} style={{ display: "grid", gap: "var(--sp-2)", padding: "var(--sp-1) 0 var(--sp-3)" }}>
        <Choice name={BUILTIN} selected={chosen === BUILTIN} disabled={action.busy || !builtin} onClick={() => pick(BUILTIN)}
          title="Mini's own assistant" sub={builtin ? HARNESS_LINES.builtin : `${HARNESS_LINES.builtin} Add a provider above first.`} />
        {regs.map((row) => {
          const ready = harnessReady(row);
          const why = inOrg ? "Runs only in personal workspaces."
            : row.checkError ? `Unreachable: ${row.checkError.reason}`
            : !ready ? "Press Refresh under Other assistants to read its models first."
            : !row.allowTurns ? "Off in Agent now: choosing it turns it on." : "";
          return <Choice key={row.id} name={row.id} selected={chosen === row.id} disabled={action.busy || inOrg || !ready} onClick={() => pick(row.id)}
            title={row.name} sub={why ? `${HARNESS_LINES[harnessKind(row, detected.data)]} ${why}` : HARNESS_LINES[harnessKind(row, detected.data)]} />;
        })}
      </ChoiceGroup>
    )}
    <Setting id="agent-harness-add" title="Set up another assistant" sub="Claude, Codex, Pi, Antigravity, OpenCode and Hermes can run your chats once registered."
      control={<Select ariaLabel="Set up another assistant" width={220} value="" onChange={(v) => {
        const preset = RUNTIME_PRESETS.find((p) => p.label === v);
        if (preset) onSetUp(preset);
      }} options={[{ value: "", label: "Choose an assistant…" }, ...RUNTIME_PRESETS.map((p) => ({ value: p.label, label: p.label }))]} />} />
    <ErrorNote error={!enabling ? action.error ?? settings.error : undefined} />
    {enabling && <EnableRuntimeDialog name={enabling.name} busy={action.busy} error={action.error} confirm="Enable and use"
      note={`New chats in Agent then run through ${enabling.name}. You can pick another model in the chat as before.`}
      onCancel={() => setEnabling(undefined)} onConfirm={() => void choose(enabling.id, enabling)} />}
  </SettingGroup>;
}
