// Guided custom Agent setup ("harness") maker inside Builder's StartNew sheet: choose a preset, customize Canvas stages,
// live controls, inputs, watch signs, and attach a Canvas Board Kit (or color palette) with a live board preview.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Field, IconButton, Select, TextArea } from "@mini/kit";
import { CATALOG, type BoardDoc, type BoardKit, type Link, type Part } from "@mini/boardkit";
import { asImage, kitPicture } from "@mini/boardkit/still";
import { blueprintToSetupInput, type WorkBlueprint } from "@mini/sdk";
import { slug, type FillRole, type RuleId } from "@mini/types/agentSetup";
import {
  buildAgentHarnessDraft,
  exportStandaloneSetupFile,
  HARNESS_PRESETS,
  HARNESS_RULES,
  importStandaloneSetupFile,
  STAGE_ART_CHOICES,
  type HarnessControlDraft,
  type HarnessDraftInput,
  type HarnessFillDraft,
  type HarnessStageDraft,
} from "../core/agentHarnessApp";
import { COLOR_SETS } from "../core/kitMake";
import type { KitShelf } from "../core/kitShelf";
import { checkName } from "../core/kinds";
import type { Draft } from "../core/types";
import { uniqueId } from "../core/visual";
import "./AgentSetupMaker.css";

const ROLES: readonly { value: FillRole; label: string }[] = [
  { value: "focus", label: "Focus" },
  { value: "target", label: "Targets" },
  { value: "must", label: "Must hold" },
  { value: "quality", label: "Quality" },
  { value: "keep", label: "Must not change" },
  { value: "remember", label: "Remember" },
  { value: "doubt", label: "Doubts" },
  { value: "stop", label: "When to stop" },
  { value: "direction", label: "Direction" },
];

const FALLBACK_ARTS = ["book", "dial", "wrench", "chart", "check", "boxes", "map", "shield"] as const;

export interface AgentSetupMakerHandle {
  create(): Promise<void>;
}

function clonePreset(id: string): HarnessDraftInput {
  const found = HARNESS_PRESETS.find((p) => p.id === id) ?? HARNESS_PRESETS[0]!;
  return JSON.parse(JSON.stringify(found.draft)) as HarnessDraftInput;
}

function specFromBlueprint(bp: WorkBlueprint): HarnessDraftInput {
  const blank = clonePreset("blank");
  const mapped = blueprintToSetupInput(bp);
  return {
    ...blank,
    name: mapped.name,
    about: mapped.about,
    method: mapped.method,
    stages: mapped.stages.map((s) => ({ ...s })),
    controls: mapped.controls.length ? mapped.controls.map((c) => ({ ...c })) : blank.controls,
  };
}

export function AgentSetupMaker({
  draft,
  onCreate,
  onClose,
  shelf,
  theme = "light",
  onBusy,
  handleRef,
  initialBlueprint,
}: {
  draft: Draft;
  onCreate: (next: Draft, base: Draft) => Promise<boolean>;
  onClose: () => void;
  shelf?: KitShelf | null;
  theme?: "light" | "dark";
  onBusy?: (busy: boolean) => void;
  handleRef?: { current: AgentSetupMakerHandle | null };
  initialBlueprint?: WorkBlueprint | null;
}) {
  const [preset, setPreset] = useState(initialBlueprint ? "blank" : HARNESS_PRESETS[0]!.id);
  const [spec, setSpec] = useState<HarnessDraftInput>(() =>
    initialBlueprint ? specFromBlueprint(initialBlueprint) : clonePreset(HARNESS_PRESETS[0]!.id),
  );
  const [kitKey, setKitKey] = useState("palette:Harbor");
  const [savedKits, setSavedKits] = useState<BoardKit[]>([]);
  const [importedKit, setImportedKit] = useState<BoardKit | undefined>();
  const [nameError, setNameError] = useState<string | undefined>();
  const [failed, setFailed] = useState<string | undefined>();
  const [fileNotice, setFileNotice] = useState<string | undefined>();
  const filePicker = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!shelf) return;
    let alive = true;
    shelf.list().then((r) => {
      if (!alive) return;
      setSavedKits(r.kits);
      const preferred = initialBlueprint?.kitId;
      if (preferred && r.kits.some((k) => k.id === preferred)) setKitKey(`saved:${preferred}`);
      else if (r.using && r.kits.some((k) => k.id === r.using)) setKitKey(`saved:${r.using}`);
    }, () => undefined);
    return () => { alive = false; };
  }, [shelf, initialBlueprint?.kitId]);

  const activeKit = useMemo<BoardKit | undefined>(() => {
    if (kitKey === "none") return undefined;
    if (kitKey === "imported") return importedKit;
    if (kitKey.startsWith("saved:")) return savedKits.find((k) => k.id === kitKey.slice(6));
    if (kitKey.startsWith("palette:")) {
      const pName = kitKey.slice(8);
      const set = COLOR_SETS.find((c) => c.name === pName);
      if (!set || !Object.keys(set.colors).length) return undefined;
      return { v: 1, id: slug(`${spec.name || pName}-${pName}`).replace(/_/g, "-") || "kit", name: `${pName} look`, colors: { ...set.colors } };
    }
    return undefined;
  }, [kitKey, importedKit, savedKits, spec.name]);

  const artOptions = useMemo(() => {
    const custom = (activeKit?.objects ?? []).map((o) => ({ value: o.name, label: `${o.name} (kit)` }));
    return [...STAGE_ART_CHOICES, ...custom];
  }, [activeKit]);

  const previewSvg = useMemo(() => {
    const stages = spec.stages.filter((s) => s.label.trim()).slice(0, 4);
    const known = new Set<string>([...Object.keys(CATALOG), ...(activeKit?.objects ?? []).map((o) => o.name)]);
    const PREVIEW_KINDS = ["store", "part", "change", "limit"] as const;
    const parts: Part[] = (stages.length ? stages : [{ label: "Understand", art: "book" }, { label: "Work", art: "wrench" }, { label: "Check", art: "check" }]).map((s, i) => ({
      id: `s${i + 1}`,
      kind: PREVIEW_KINDS[i % PREVIEW_KINDS.length]!,
      title: s.label.trim() || `Stage ${i + 1}`,
      ...(s.about?.trim() ? { note: s.about.trim() } : {}),
      state: i === 0 ? "done" : i === 1 ? "doing" : "todo",
      object: { is: s.art && known.has(s.art) ? s.art : FALLBACK_ARTS[i % FALLBACK_ARTS.length]! },
    }));
    const links: Link[] = parts.slice(0, -1).map((p, i) => [p.id, parts[i + 1]!.id, "flow"]);
    const board: Omit<BoardDoc, "title"> = activeKit?.scenes?.[0]?.board ?? { goal: spec.about.trim() || spec.name.trim() || "Agent setup", picture: { parts, links } };
    return asImage(kitPicture(board, activeKit ?? {}, { dark: theme === "dark", goal: false }));
  }, [spec.stages, spec.about, spec.name, activeKit, theme]);

  const create = async () => {
    const checked = checkName(spec.name);
    if (checked.error) { setNameError(checked.error); return; }
    setNameError(undefined);
    setFailed(undefined);
    onBusy?.(true);
    try {
      const next = await buildAgentHarnessDraft({ ...spec, name: checked.name, ...(activeKit ? { kit: activeKit } : {}) }, draft, uniqueId());
      if (await onCreate(next, draft)) onClose();
      else setFailed("The project changed while this was open. Close it and start again.");
    } catch (e) {
      setFailed((e as Error).message || "Could not create the Agent setup.");
    } finally {
      onBusy?.(false);
    }
  };

  if (handleRef) handleRef.current = { create };

  const pickPreset = (id: string) => {
    setPreset(id);
    setSpec(clonePreset(id));
    setNameError(undefined);
    setFailed(undefined);
  };

  const updateStage = (i: number, patch: Partial<HarnessStageDraft>) =>
    setSpec((cur) => ({ ...cur, stages: cur.stages.map((s, idx) => (idx === i ? { ...s, ...patch } : s)) }));
  const addStage = () =>
    setSpec((cur) => (cur.stages.length >= 8 ? cur : { ...cur, stages: [...cur.stages, { label: `Stage ${cur.stages.length + 1}`, about: "", art: "" }] }));
  const removeStage = (i: number) =>
    setSpec((cur) => (cur.stages.length <= 2 ? cur : { ...cur, stages: cur.stages.filter((_, idx) => idx !== i) }));

  const updateControl = (i: number, next: HarnessControlDraft) =>
    setSpec((cur) => ({ ...cur, controls: cur.controls.map((c, idx) => (idx === i ? next : c)) }));
  const addControl = () =>
    setSpec((cur) => (cur.controls.length >= 8 ? cur : { ...cur, controls: [...cur.controls, { label: "Care level", shape: "steps", options: ["Quick", "Usual", "Careful"], start: "Usual" }] }));
  const removeControl = (i: number) =>
    setSpec((cur) => ({ ...cur, controls: cur.controls.filter((_, idx) => idx !== i) }));

  const updateFill = (i: number, patch: Partial<HarnessFillDraft>) =>
    setSpec((cur) => ({ ...cur, fill: cur.fill.map((f, idx) => (idx === i ? { ...f, ...patch } : f)) }));
  const addFill = () =>
    setSpec((cur) => (cur.fill.length >= 8 ? cur : { ...cur, fill: [...cur.fill, { label: "Notes", role: "remember", hint: "" }] }));
  const removeFill = (i: number) =>
    setSpec((cur) => ({ ...cur, fill: cur.fill.filter((_, idx) => idx !== i) }));

  const toggleRule = (rule: RuleId) =>
    setSpec((cur) => ({ ...cur, rules: cur.rules.includes(rule) ? cur.rules.filter((r) => r !== rule) : [...cur.rules, rule] }));

  const kitOptions = [
    { value: "none", label: "Mini's own look" },
    ...(importedKit ? [{ value: "imported", label: `${importedKit.name} (from file)` }] : []),
    ...COLOR_SETS.filter((c) => Object.keys(c.colors).length > 0).map((c) => ({ value: `palette:${c.name}`, label: `${c.name} palette` })),
    ...savedKits.map((k) => ({ value: `saved:${k.id}`, label: `${k.name} (from Canvas)` })),
  ];

  const exportFile = () => {
    setFailed(undefined);
    setFileNotice(undefined);
    try {
      const out = exportStandaloneSetupFile({ ...spec, ...(activeKit ? { kit: activeKit } : {}) });
      const url = URL.createObjectURL(new Blob([out.text], { type: "application/json;charset=utf-8" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = out.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setFileNotice(`Exported ${out.name}. Import it directly in Agent › Setups.`);
    } catch (e) {
      setFailed((e as Error).message || "Could not export the setup file.");
    }
  };

  const importFile = (file: File) => {
    setFailed(undefined);
    setFileNotice(undefined);
    void file.text().then((text) => {
      const res = importStandaloneSetupFile(text);
      if (!res.ok) { setFailed(res.message); return; }
      setPreset("blank");
      setSpec(res.draft);
      setNameError(undefined);
      if (res.kit) { setImportedKit(res.kit); setKitKey("imported"); }
      setFileNotice(`Loaded ${res.draft.name} from ${file.name}.`);
    }, () => setFailed("Could not read that file."));
  };

  return (
    <div class="asm" data-testid="agent-setup-maker">
      <div class="asm-form">
        <div class="asm-presets" role="group" aria-label="Starting setup">
          {HARNESS_PRESETS.map((p) => (
            <button key={p.id} type="button" class="asm-preset" aria-pressed={preset === p.id} onClick={() => pickPreset(p.id)}>
              <b>{p.title}</b>
              <span class="muted">{p.sub}</span>
            </button>
          ))}
        </div>

        <Field label="Name" value={spec.name} placeholder="Release check" error={nameError}
          onInput={(v) => { setSpec((c) => ({ ...c, name: v })); setNameError(undefined); }} onEnter={() => void create()} />
        <Field label="What it is for" value={spec.about} placeholder="Check a release thoroughly before it ships"
          onInput={(v) => setSpec((c) => ({ ...c, about: v }))} />
        <TextArea label="How the Agent works (one rule per line)" value={spec.method} rows={3}
          onInput={(v) => setSpec((c) => ({ ...c, method: v }))} />

        <section class="asm-section" aria-label="Canvas stages">
          <div class="asm-head">
            <h3>Canvas stages</h3>
            {spec.stages.length < 8 && <Button size="sm" kind="ghost" icon="plus" onClick={addStage}>Add stage</Button>}
          </div>
          <ul class="asm-list">
            {spec.stages.map((st, i) => (
              <li key={i} class="asm-item">
                <div class="asm-row">
                  <Field label={`Stage ${i + 1}`} value={st.label} onInput={(v) => updateStage(i, { label: v })} />
                  {spec.stages.length > 2 && <IconButton icon="x" size={12} label={`Remove stage ${i + 1}`} onClick={() => removeStage(i)} />}
                </div>
                <div class="asm-two">
                  <Field label="What happens here" value={st.about ?? ""} onInput={(v) => updateStage(i, { about: v })} />
                  <Select label="Canvas object" value={st.art ?? ""} options={artOptions} onChange={(v) => updateStage(i, { art: v })} />
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section class="asm-section" aria-label="Canvas controls">
          <div class="asm-head">
            <h3>Live controls</h3>
            {spec.controls.length < 8 && <Button size="sm" kind="ghost" icon="plus" onClick={addControl}>Add control</Button>}
          </div>
          <ul class="asm-list">
            {spec.controls.map((ctl, i) => (
              <li key={i} class="asm-item">
                <div class="asm-row">
                  <Field label={`Control ${i + 1}`} value={ctl.label} onInput={(v) => updateControl(i, { ...ctl, label: v })} />
                  <IconButton icon="x" size={12} label={`Remove control ${i + 1}`} onClick={() => removeControl(i)} />
                </div>
                <div class="asm-two">
                  <Select label="Type" value={ctl.shape} options={[
                    { value: "steps", label: "Steps" },
                    { value: "number", label: "Number" },
                    { value: "switch", label: "Switch" },
                  ]} onChange={(shape) => {
                    if (shape === "steps") updateControl(i, { label: ctl.label, shape: "steps", options: ["Quick", "Usual", "Careful"], start: "Usual" });
                    else if (shape === "number") updateControl(i, { label: ctl.label, shape: "number", min: 1, max: 10, step: 1, start: 5 });
                    else updateControl(i, { label: ctl.label, shape: "switch", start: true });
                  }} />
                  {ctl.shape === "steps" ? (
                    <Field label="Options (commas)" value={ctl.options.join(", ")} onInput={(v) => {
                      const opts = v.split(",").map((x) => x.trim()).filter(Boolean);
                      updateControl(i, { ...ctl, options: opts.length ? opts : ["Low", "High"], start: opts[0] ?? "Low" });
                    }} />
                  ) : ctl.shape === "number" ? (
                    <Field label="Max" value={String(ctl.max)} onInput={(v) => updateControl(i, { ...ctl, max: Math.max(ctl.min + 1, Number(v) || ctl.min + 1) })} />
                  ) : (
                    <Select label="Starts" value={ctl.start ? "on" : "off"} options={[{ value: "on", label: "On" }, { value: "off", label: "Off" }]}
                      onChange={(v) => updateControl(i, { ...ctl, start: v === "on" })} />
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>

        <details class="asm-section asm-fold">
          <summary>More: boxes to fill in and watch signs</summary>
          <div class="asm-form">
            <div class="asm-head">
              <h3>What to fill in</h3>
              {spec.fill.length < 8 && <Button size="sm" kind="ghost" icon="plus" onClick={addFill}>Add box</Button>}
            </div>
            <ul class="asm-list">
              {spec.fill.map((f, i) => (
                <li key={i} class="asm-item">
                  <div class="asm-row">
                    <Field label="Box label" value={f.label} onInput={(v) => updateFill(i, { label: v })} />
                    <IconButton icon="x" size={12} label={`Remove ${f.label || "box"}`} onClick={() => removeFill(i)} />
                  </div>
                  <div class="asm-two">
                    <Select label="Role" value={f.role} options={[...ROLES]} onChange={(role) => updateFill(i, { role })} />
                    <Field label="Example hint" value={f.hint ?? ""} onInput={(v) => updateFill(i, { hint: v })} />
                  </div>
                </li>
              ))}
            </ul>

            <div class="asm-head"><h3>Watch signs</h3></div>
            <div class="asm-rules" role="group" aria-label="Watch signs">
              {HARNESS_RULES.map((r) => (
                <label key={r.id} class="asm-rule">
                  <input type="checkbox" checked={spec.rules.includes(r.id)} onChange={() => toggleRule(r.id)} />
                  <span>{r.label}</span>
                </label>
              ))}
            </div>
          </div>
        </details>

        {failed && <Banner class="note" tone="warn" role="alert">{failed}</Banner>}
      </div>

      <aside class="asm-side" aria-label="Canvas preview">
        <Select label="Canvas board kit" value={kitKey} options={kitOptions} onChange={setKitKey}
          hint="Applied automatically when the Agent draws its Canvas for this setup." />
        <div class="asm-preview">
          <img src={previewSvg} alt={`Canvas preview for ${spec.name || "Agent setup"}`} />
        </div>
        <div class="asm-row" style={{ gap: "var(--sp-2)", flexWrap: "wrap" }}>
          <input ref={filePicker} type="file" accept=".mini-setup.json,.json,application/json" hidden aria-hidden="true" tabIndex={-1} onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (file) importFile(file);
          }} />
          <Button size="sm" kind="ghost" onClick={exportFile}>Export setup file</Button>
          <Button size="sm" kind="ghost" onClick={() => filePicker.current?.click()}>Import setup file</Button>
        </div>
        {fileNotice && <p class="muted small" role="status">{fileNotice}</p>}
        <p class="muted small">
          Creates a working Mini app with this setup, live Canvas controls, a Board Kit look, and quick buttons to open Agent Canvas or Mini Canvas&apos;s Agent work board. Or export a standalone setup file to share directly with Agent.
        </p>
      </aside>
    </div>
  );
}
