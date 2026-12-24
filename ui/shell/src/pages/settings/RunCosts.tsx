// Settings › Agent › Models › What runs cost: a spending limit for one run, and the cheaper model for easy steps. Both are the
// Agent's own settings, kept with the app and read by it as each run starts; they show here because this is where people look
// for them. Everything saves when changed.
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { ErrorNote, Toggle } from "@mini/kit";
import { api } from "../../api/client";
import { AGENT_APP } from "../../state/labs";
import { appById, eventTaps } from "../../state/store";
import { humanError } from "../common/errors";
import { useLoad } from "../common/hooks";
import { Setting, SettingGroup } from "./SettingsUi";
import { limitLine, readAmount, runCosts, type RunCostKey } from "./runCostsModel";

type Saved = Record<string, unknown>;

export function RunCostsGroup() {
  const installed = appById.value.has(AGENT_APP);
  const load = useLoad(() => (installed ? api.settings(AGENT_APP) : Promise.resolve(undefined)), [installed]);
  const [saved, setSaved] = useState<Saved | undefined>();
  const [failure, setFailure] = useState<string | undefined>();
  // What is in the field while it is being typed; undefined shows what is saved.
  const [typed, setTyped] = useState<string | undefined>();
  const [wrong, setWrong] = useState(false);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const errorId = useId();

  useEffect(() => { if (load.data) setSaved(load.data); }, [load.data]);
  // Another window, or the Agent, changed its settings: follow it.
  useEffect(() => {
    const tap = (ev: { type?: string; appId?: string; settings?: unknown }) => {
      if (ev.type === "app.settings" && ev.appId === AGENT_APP && ev.settings && typeof ev.settings === "object" && !Array.isArray(ev.settings)) setSaved(ev.settings as Saved);
    };
    eventTaps.add(tap);
    return () => { eventTaps.delete(tap); };
  }, []);

  if (!installed || (!saved && !load.error)) return null;
  const v = runCosts(saved);
  // One change at a time, in the order they were made. The host merges the one key, so the Agent's other settings stay as they are.
  const save = (key: RunCostKey, value: string | boolean) => {
    const before = saved?.[key];
    setFailure(undefined);
    setSaved((s) => ({ ...(s ?? {}), [key]: value }));
    queue.current = queue.current.then(async () => {
      try { await api.saveSettings(AGENT_APP, { [key]: value }); } catch (e) {
        setSaved((s) => (s?.[key] === value ? { ...s, [key]: before } : s));
        setFailure(humanError(e));
      }
    });
  };
  const keepLimit = () => {
    if (typed === undefined) return;
    const amount = readAmount(typed);
    setWrong(amount === undefined);
    if (amount === undefined) return;
    setTyped(undefined);
    if (amount !== v.costBudgetUsd) save("costBudgetUsd", amount);
  };

  return (
    <SettingGroup id="run-costs" title="What a run costs" sub="A run is one task you give the agent.">
      {!saved ? <ErrorNote error={load.error ?? "Mini cannot read these settings."} /> : <>
        <Setting id="run-spending-limit" title="Spending limit per run" sub={limitLine(v.costBudgetUsd)}
          control={<span class="set-row-acts"><span aria-hidden="true">$</span>
            <input class="inp" size={9} inputMode="decimal" autocomplete="off" spellcheck={false} placeholder="No limit"
              aria-label="Spending limit per run, in US dollars" aria-invalid={wrong} aria-describedby={wrong ? errorId : undefined}
              value={typed ?? v.costBudgetUsd} onInput={(e) => { setTyped(e.currentTarget.value); setWrong(false); }} onBlur={keepLimit}
              onKeyDown={(e) => { if (e.key === "Enter") keepLimit(); else if (e.key === "Escape" && typed !== undefined) { e.stopPropagation(); setTyped(undefined); setWrong(false); } }} />
          </span>} />
        {wrong && <div id={errorId}><ErrorNote error="Type an amount, such as 2.50, or clear it for no limit." /></div>}
        <Setting id="run-easy-steps" title="Use a cheaper model for easy steps" sub="For summaries and quick look-ups. Your chat's own model still writes every reply."
          control={<Toggle on={v.easySteps} label="Use a cheaper model for easy steps" onChange={(x) => save("easySteps", x)} />} />
      </>}
      {failure && <ErrorNote error={`${failure} Your change was not saved.`} />}
    </SettingGroup>
  );
}
