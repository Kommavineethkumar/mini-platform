// Guided Mini Add-on (`kind: "plugin"`) maker inside Builder's StartNew sheet: choose where it attaches (Mini's command bar,
// Editor's More menu, or any installed app declaring `extensionPoints`), start from a preset or write custom command logic,
// test it live with sample text, and create an installable add-on draft directly in Builder.
import { useEffect, useMemo, useState } from "preact/hooks";
import { Banner, Button, Field, IconButton, Select, TextArea } from "@mini/kit";
import {
  ADDON_PRESETS,
  COMMAND_BAR_TARGET,
  EDITOR_TARGET,
  addonCommandId,
  buildAddonDraft,
  testAddonCommand,
  type AddonCap,
  type AddonCommandDraft,
  type AddonDraft,
  type AddonPreset,
  type AddonTarget,
  type AddonTestResult,
} from "../core/addonApp";
import { addonCommand, checkName } from "../core/kinds";
import type { Draft } from "../core/types";
import { uniqueId } from "../core/visual";
import { CopyButton } from "./CopyButton";
import "./AddonMaker.css";

export interface AddonMakerHandle {
  create(): Promise<void>;
}

const targetKey = (t: Pick<AddonTarget, "app" | "point">) => `${t.app}:${t.point}`;

function clonePreset(p: AddonPreset) {
  return {
    name: p.name,
    description: p.description,
    icon: p.icon,
    target: { ...p.target },
    commands: p.commands.map((c) => ({ ...c })),
    capabilities: [...p.capabilities] as AddonCap[],
    sampleInput: p.sampleInput,
  };
}

export function AddonMaker({
  draft,
  onCreate,
  onClose,
  targets,
  initialTarget,
  onBusy,
  handleRef,
}: {
  draft: Draft;
  onCreate: (next: Draft, base: Draft) => Promise<boolean>;
  onClose: () => void;
  /** Available Mini host extension points (command bar, Editor, and any other installed apps declaring extensionPoints). */
  targets?: readonly AddonTarget[];
  /** Optional deep-linked host target (e.g. from an app's settings or command bar). */
  initialTarget?: { app?: string; point?: string };
  onBusy?: (busy: boolean) => void;
  handleRef?: { current: AddonMakerHandle | null };
}) {
  const allTargets = useMemo<AddonTarget[]>(() => {
    const base = targets?.length ? [...targets] : [COMMAND_BAR_TARGET, EDITOR_TARGET];
    return base;
  }, [targets]);

  const startingPreset = useMemo(() => {
    if (initialTarget?.app) {
      const hit = ADDON_PRESETS.find((p) => p.target.app === initialTarget.app && (!initialTarget.point || p.target.point === initialTarget.point));
      if (hit) return hit;
    }
    return ADDON_PRESETS[0]!;
  }, [initialTarget?.app, initialTarget?.point]);

  const [presetId, setPresetId] = useState(startingPreset.id);
  const [name, setName] = useState(startingPreset.name);
  const [description, setDescription] = useState(startingPreset.description);
  const [icon, setIcon] = useState(startingPreset.icon);
  const [selectedTargetKey, setSelectedTargetKey] = useState(() => {
    if (initialTarget?.app) {
      const matched = allTargets.find((t) => t.app === initialTarget.app && (!initialTarget.point || t.point === initialTarget.point));
      if (matched) return targetKey(matched);
    }
    return targetKey(startingPreset.target);
  });
  const [commands, setCommands] = useState<AddonCommandDraft[]>(() => startingPreset.commands.map((c) => ({ ...c })));
  const [capabilities, setCapabilities] = useState<AddonCap[]>(() => [...startingPreset.capabilities]);
  const [sampleInput, setSampleInput] = useState(startingPreset.sampleInput);
  const [testCmdIndex, setTestCmdIndex] = useState(0);
  const [testResult, setTestResult] = useState<AddonTestResult | null>(null);
  const [testing, setTesting] = useState(false);
  const [nameError, setNameError] = useState<string | undefined>();
  const [failed, setFailed] = useState<string | undefined>();

  const activeTarget = useMemo<AddonTarget>(
    () => allTargets.find((t) => targetKey(t) === selectedTargetKey) ?? allTargets[0] ?? EDITOR_TARGET,
    [allTargets, selectedTargetKey],
  );
  const isPalette = activeTarget.slot === "palette.commands";

  useEffect(() => {
    if (testCmdIndex >= commands.length) setTestCmdIndex(0);
  }, [commands.length, testCmdIndex]);

  const pickPreset = (p: AddonPreset) => {
    const next = clonePreset(p);
    setPresetId(p.id);
    setName(next.name);
    setDescription(next.description);
    setIcon(next.icon);
    setSelectedTargetKey(targetKey(next.target));
    setCommands(next.commands);
    setCapabilities(next.capabilities);
    setSampleInput(next.sampleInput);
    setTestCmdIndex(0);
    setTestResult(null);
    setNameError(undefined);
    setFailed(undefined);
  };

  const updateCmd = (i: number, patch: Partial<AddonCommandDraft>) => {
    setCommands((cur) =>
      cur.map((c, idx) => {
        if (idx !== i) return c;
        const next = { ...c, ...patch };
        if (patch.title !== undefined && (!c.id || c.id === addonCommandId(c.title, c.id))) {
          next.id = addonCommandId(patch.title, c.id || `command-${i + 1}`);
        }
        return next;
      }),
    );
    setTestResult(null);
  };

  const addCmd = () => {
    if (commands.length >= 8) return;
    const n = commands.length + 1;
    setCommands((cur) => [
      ...cur,
      {
        id: `command-${n}`,
        title: `Command ${n}`,
        description: "",
        sideEffect: "none",
        code: isPalette
          ? 'const text = String(input?.text ?? "").trim();\nreturn { result: text, message: text ? `Ran on: ${text}` : "Done." };'
          : 'const text = String(input.text ?? "");\nreturn { text, message: "Done." };',
      },
    ]);
  };

  const removeCmd = (i: number) => {
    if (commands.length <= 1) return;
    setCommands((cur) => cur.filter((_, idx) => idx !== i));
    setTestResult(null);
  };

  const toggleCap = (cap: AddonCap) => {
    setCapabilities((cur) => (cur.includes(cap) ? cur.filter((x) => x !== cap) : [...cur, cap]));
    setTestResult(null);
  };

  const runTest = async () => {
    const cmd = commands[testCmdIndex] ?? commands[0];
    if (!cmd || testing) return;
    setTesting(true);
    try {
      const addon: AddonDraft = {
        hostApp: activeTarget.app,
        hostAppName: activeTarget.appName,
        point: activeTarget.point,
        pointTitle: activeTarget.pointTitle,
        range: activeTarget.range,
        slot: activeTarget.slot,
        commands,
        capabilities: isPalette ? capabilities : [],
        sampleInput,
      };
      setTestResult(await testAddonCommand(cmd, addon, sampleInput));
    } finally {
      setTesting(false);
    }
  };

  const create = async () => {
    const checked = checkName(name);
    if (checked.error) {
      setNameError(checked.error);
      return;
    }
    setNameError(undefined);
    setFailed(undefined);
    onBusy?.(true);
    try {
      const next = buildAddonDraft(
        {
          name: checked.name,
          description,
          icon,
          target: activeTarget,
          commands,
          capabilities: isPalette ? capabilities : [],
          sampleInput,
        },
        draft,
        uniqueId(),
      );
      if (await onCreate(next, draft)) onClose();
      else setFailed("The project changed while this was open. Close it and start again.");
    } catch (e) {
      setFailed((e as Error).message || "Could not create the add-on.");
    } finally {
      onBusy?.(false);
    }
  };

  if (handleRef) handleRef.current = { create };

  const activeCmd = commands[testCmdIndex] ?? commands[0];

  return (
    <div class="aom" data-testid="start-addon">
      <div class="aom-form">
        <fieldset class="aom-presets" aria-label="Add-on starters">
          {ADDON_PRESETS.map((p) => (
            <button key={p.id} type="button" class="aom-preset" aria-pressed={presetId === p.id} onClick={() => pickPreset(p)}>
              <b>{p.title}</b>
              <span class="muted">{p.sub}</span>
            </button>
          ))}
        </fieldset>

        <Field label="Name" value={name} placeholder="Line tools" error={nameError} onInput={(v) => { setName(v); setNameError(undefined); }} onEnter={() => void create()} />
        <Field label="Description" value={description} placeholder="What this add-on adds to Mini" onInput={setDescription} />

        <Select
          label="Where it shows up"
          value={targetKey(activeTarget)}
          options={allTargets.map((t) => ({
            value: targetKey(t),
            label: `${t.appName} · ${t.pointTitle}`,
          }))}
          onChange={(v) => {
            setSelectedTargetKey(v);
            setTestResult(null);
          }}
        />

        {isPalette && (
          <fieldset class="aom-caps">
            <legend>Optional Mini abilities</legend>
            <label class="aom-check">
              <input type="checkbox" checked={capabilities.includes("storage.kv")} onChange={() => toggleCap("storage.kv")} />
              <span>Keep its own data</span>
            </label>
            <label class="aom-check">
              <input type="checkbox" checked={capabilities.includes("notify")} onChange={() => toggleCap("notify")} />
              <span>Show notifications</span>
            </label>
          </fieldset>
        )}

        <div class="aom-section">
          <div class="aom-head">
            <h3>Commands</h3>
            {commands.length < 8 && (
              <Button size="sm" onClick={addCmd}>Add command</Button>
            )}
          </div>
          <ul class="aom-list">
            {commands.map((cmd, i) => (
              <li key={i} class="aom-cmd">
                <div class="aom-row">
                  <Field label={`Command ${i + 1} title`} value={cmd.title} placeholder="Sort lines A to Z" onInput={(v) => updateCmd(i, { title: v })} />
                  {commands.length > 1 && (
                    <IconButton icon="trash" size={14} label={`Remove ${cmd.title || `command ${i + 1}`}`} onClick={() => removeCmd(i)} />
                  )}
                </div>
                <Field label="Short description" value={cmd.description ?? ""} placeholder="Shown in the menu or command bar" onInput={(v) => updateCmd(i, { description: v })} />
                {!isPalette ? (
                  <label class="aom-check">
                    <input type="checkbox" checked={cmd.needs === "selection"} onChange={(e) => updateCmd(i, { needs: (e.currentTarget as HTMLInputElement).checked ? "selection" : undefined })} />
                    <span>Show only when text is selected</span>
                  </label>
                ) : (
                  <label class="aom-check">
                    <input type="checkbox" checked={cmd.sideEffect === "local"} onChange={(e) => updateCmd(i, { sideEffect: (e.currentTarget as HTMLInputElement).checked ? "local" : "none" })} />
                    <span>Changes saved data or shows a notice</span>
                  </label>
                )}
                <TextArea
                  label="Command code (JavaScript)"
                  rows={4}
                  mono
                  value={cmd.code}
                  hint={isPalette ? "Receives input.text and ctx.cap; return { result?, message }." : "Receives input.text, input.scope, input.name; return { text?, message? }."}
                  onInput={(v) => updateCmd(i, { code: v })}
                />
              </li>
            ))}
          </ul>
        </div>

        <details class="aom-fold">
          <summary>Or start a panel add-on from the terminal</summary>
          <div class="stack">
            <p class="muted small">For a custom UI panel inside another app, scaffold a plugin folder and link it in Settings › Advanced › Developer:</p>
            <pre class="code mono ro">{addonCommand(name)}</pre>
            <div class="row-gap">
              <CopyButton text={() => addonCommand(name)} label="Copy the command" word="Copy command" />
            </div>
          </div>
        </details>

        {failed && <Banner class="note" tone="warn" role="alert">{failed}</Banner>}
      </div>

      <aside class="aom-side" aria-label="Test add-on">
        <div class="aom-sandbox">
          <div class="aom-head">
            <h3>Try it before creating</h3>
            <Button size="sm" kind="primary" disabled={testing || !activeCmd} onClick={() => void runTest()}>
              {testing ? "Running…" : "Test command"}
            </Button>
          </div>
          {commands.length > 1 && (
            <Select
              label="Command to test"
              value={String(testCmdIndex)}
              options={commands.map((c, i) => ({ value: String(i), label: c.title.trim() || `Command ${i + 1}` }))}
              onChange={(v) => { setTestCmdIndex(Number(v) || 0); setTestResult(null); }}
            />
          )}
          <TextArea
            label={isPalette ? "Sample command text" : `Sample ${activeTarget.appName} text`}
            rows={5}
            mono
            value={sampleInput}
            placeholder="Paste sample text to test this command"
            onInput={(v) => { setSampleInput(v); setTestResult(null); }}
          />
          <div aria-live="polite">
            {testResult ? (
              testResult.ok ? (
                <div class="stack">
                  {testResult.message && <p class="small"><b>Notice:</b> {testResult.message}</p>}
                  {testResult.text !== undefined && (
                    <>
                      <span class="muted small">Returned text</span>
                      <pre class="aom-result">{testResult.text}</pre>
                    </>
                  )}
                  {testResult.toasts.length > 0 && <p class="muted small">Notification: {testResult.toasts.join(" · ")}</p>}
                </div>
              ) : (
                <Banner class="note" tone="warn" role="alert">{testResult.error || "Command failed."}</Banner>
              )
            ) : (
              <p class="muted small">Press Test command to run your add-on against the sample text in memory. Press Create, then Publish to add it to Mini.</p>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
