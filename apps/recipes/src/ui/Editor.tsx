// Recipe editor: title, description, icon, category, mode, typed inputs, steps (actions with templated input),
// the agent prompt, and the actions it may use (the apps follow from them).
import { Button, Checkbox, Field, Icon, IconButton, Segmented, Select, Sheet, TextArea } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useMemo, useState } from "preact/hooks";
import { type Category, type InputType, type Mode, type Recipe, type RecipeInput, type RecipeStep, AGENT_APP, MODE_INFO, allowed, appInfo, validateRecipe } from "../core";
import { type ActionInfo, api, explain } from "./api";

const ICONS = ["wand", "note", "globe", "term", "code", "reader", "bookmark", "kanban", "mail", "cal", "chart", "zap", "star", "search"];
const BLANK: Recipe = { id: "", title: "", description: "", icon: "wand", category: "other", inputs: [], prompt: "", steps: [], apps: [], actions: [], mode: "ask" };

interface StepDraft { action: string; label: string; input: string }

export function Editor({ recipe, actions, onClose, onSaved }: { recipe?: Recipe; actions: ActionInfo[]; onClose: () => void; onSaved: (r: Recipe) => void }) {
  const base = recipe ?? BLANK;
  const [title, setTitle] = useState(base.title);
  const [description, setDescription] = useState(base.description);
  const [icon, setIcon] = useState(base.icon);
  const [category, setCategory] = useState<Category>(base.category);
  const [mode, setMode] = useState<Mode>(base.mode);
  const [inputs, setInputs] = useState<(RecipeInput & { optionsText?: string })[]>(base.inputs.map((i) => ({ ...i, optionsText: (i.options ?? []).join(", ") })));
  const [steps, setSteps] = useState<StepDraft[]>(base.steps.map((s) => ({ action: s.action, label: s.label ?? "", input: JSON.stringify(s.input ?? {}, null, 2) })));
  const [prompt, setPrompt] = useState(base.prompt);
  const [picked, setPicked] = useState<string[]>(base.actions);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const own: ActionInfo = { id: "recipes.activity.v1", appId: "dev.mini.recipes", title: "Summarise a day of activity", sideEffect: "none" };
  const byApp = useMemo(() => {
    const m = new Map<string, ActionInfo[]>();
    for (const a of [...actions.filter((a) => a.appId !== "dev.mini.recipes" && a.appId !== AGENT_APP), own]) m.set(a.appId, [...(m.get(a.appId) ?? []), a]);
    return [...m.entries()];
  }, [actions]);
  const patterns = picked.filter((p) => p.endsWith(".*") || !actions.some((a) => a.id === p) && p !== own.id);

  const build = (): Recipe => {
    const apps = new Set<string>();
    for (const p of picked) {
      const a = [...actions, own].find((x) => x.id === p);
      if (a && a.appId !== "dev.mini.recipes") apps.add(a.appId);
    }
    for (const a of base.apps) if (picked.some((p) => p.startsWith(a.split(".").pop() + "."))) apps.add(a);
    const parsedSteps: RecipeStep[] = steps.map((s, i) => {
      let input: Record<string, unknown> = {};
      if (s.input.trim()) {
        try { input = JSON.parse(s.input); } catch { throw new Error(`Step ${i + 1}: the input is not valid JSON.`); }
      }
      return { action: s.action, input, ...(s.label.trim() ? { label: s.label.trim() } : {}) };
    });
    return validateRecipe({
      ...base,
      title, description, icon, category, mode, prompt,
      inputs: inputs.map(({ optionsText, ...i }) => ({ ...i, ...(i.type === "choice" ? { options: (optionsText ?? "").split(",").map((o) => o.trim()).filter(Boolean) } : { options: undefined }) })),
      steps: parsedSteps,
      actions: picked,
      apps: [...apps],
    });
  };

  const save = async () => {
    setError(null);
    let r: Recipe;
    try { r = build(); } catch (e) { setError((e as Error).message); return; }
    setBusy(true);
    try { const saved = await api.save(r); mini.ui.toast(recipe ? "Recipe saved" : "Recipe created"); onSaved(saved); } catch (e) { setError(explain(e)); } finally { setBusy(false); }
  };

  const setInput = (i: number, patch: Partial<RecipeInput & { optionsText?: string }>) => setInputs((c) => c.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const setStep = (i: number, patch: Partial<StepDraft>) => setSteps((c) => c.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const stepActions = picked.filter((p) => !p.endsWith(".*"));

  return (
    <Sheet title={recipe ? `Edit “${recipe.title}”` : "New recipe"} sub={recipe?.builtin ? "Built-in recipe: your changes apply to this workspace." : "A reusable task for your agent and apps."} width={540} onClose={onClose} label="Recipe editor"
      footer={<><span class="rc-sub" style={{ flex: 1 }}>{`{{name}}`} inserts an input; {`{{today}}`}, {`{{steps.0.output.text}}`} work too.</span><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</Button></>}>
      <Field label="Title" value={title} onInput={setTitle} placeholder="Summarise this page into a note" />
      <Field label="Description" value={description} onInput={setDescription} placeholder="One line on what it does" />
      <div class="rc-two">
        <Select<Category> label="Category" value={category} onChange={setCategory} options={[{ value: "notes", label: "Notes" }, { value: "browser", label: "Browser" }, { value: "developer", label: "Developer" }, { value: "team", label: "Team" }, { value: "other", label: "Other" }]} />
        <div>
          <div class="lbl">Icon</div>
          <div style={{ display: "flex", gap: 2, flexWrap: "wrap" }} role="radiogroup" aria-label="Icon">
            {ICONS.map((n) => <IconButton key={n} icon={n} label={`Icon ${n}`} active={icon === n} onClick={() => setIcon(n)} />)}
          </div>
        </div>
      </div>
      <div>
        <div class="lbl">Mode</div>
        <Segmented<Mode> label="Mode" value={mode} onChange={setMode} items={(["read", "ask", "full"] as Mode[]).map((m) => ({ value: m, label: MODE_INFO[m].label }))} />
        <div class="hint">{MODE_INFO[mode].sub}</div>
      </div>

      <div class="rc-group">
        <div style={{ display: "flex", alignItems: "center" }}><span class="cap" style={{ flex: 1 }}>Inputs</span><Button size="sm" icon="plus" onClick={() => setInputs((c) => [...c, { name: `input${c.length + 1}`, label: "", type: "text" }])} disabled={inputs.length >= 8}>Add input</Button></div>
        {inputs.length === 0 && <div class="rc-sub">No inputs: it runs as is.</div>}
        {inputs.map((i, n) => (
          <div key={n} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div class="rc-edit-row">
              <Field label="Name" value={i.name} onInput={(v) => setInput(n, { name: v })} mono />
              <Field label="Label" value={i.label} onInput={(v) => setInput(n, { label: v })} />
              <Select<InputType> label="Type" value={i.type} onChange={(v) => setInput(n, { type: v })} options={[{ value: "text", label: "Text" }, { value: "url", label: "Web address" }, { value: "choice", label: "Choice" }, { value: "path", label: "File path" }]} />
              <IconButton icon="trash" label={`Remove input ${i.name}`} onClick={() => setInputs((c) => c.filter((_, j) => j !== n))} />
            </div>
            {i.type === "choice" && <Field label="Options (comma separated)" value={i.optionsText ?? ""} onInput={(v) => setInput(n, { optionsText: v })} />}
            <Checkbox checked={!!i.required} onChange={(v) => setInput(n, { required: v })} label="Required" />
          </div>
        ))}
      </div>

      <div class="rc-group">
        <span class="cap">Actions it may use</span>
        <div class="rc-checks">
          {byApp.map(([app, list]) => (
            <div key={app} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <div class="rc-sub" style={{ display: "flex", gap: 6, alignItems: "center" }}><Icon name={appInfo(app).icon} size={12} />{list[0]?.appName ?? appInfo(app).name}</div>
              {list.map((a) => <Checkbox key={a.id} checked={allowed(picked, a.id)} label={a.title} sub={`${a.id} · ${a.sideEffect}`} onChange={(v) => setPicked((c) => (v ? [...new Set([...c, a.id])] : c.filter((x) => x !== a.id)))} />)}
            </div>
          ))}
          {patterns.map((p) => <Checkbox key={p} checked label={p} sub="Pattern or an app that is not installed" onChange={() => setPicked((c) => c.filter((x) => x !== p))} />)}
        </div>
      </div>

      <div class="rc-group">
        <div style={{ display: "flex", alignItems: "center" }}><span class="cap" style={{ flex: 1 }}>Steps (run first, in order)</span><Button size="sm" icon="plus" onClick={() => setSteps((c) => [...c, { action: stepActions[0] ?? "", label: "", input: "{}" }])} disabled={!stepActions.length || steps.length >= 10}>Add step</Button></div>
        {steps.length === 0 && <div class="rc-sub">{stepActions.length ? "No steps: the agent does everything." : "Pick actions above to add steps."}</div>}
        {steps.map((s, n) => (
          <div key={n} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div class="rc-step-row">
              <Select label={`Step ${n + 1}`} value={s.action} onChange={(v) => setStep(n, { action: v })} options={[...new Set([...stepActions, s.action])].filter(Boolean).map((a) => ({ value: a, label: a }))} />
              <div style={{ paddingTop: 20 }}><IconButton icon="trash" label={`Remove step ${n + 1}`} onClick={() => setSteps((c) => c.filter((_, j) => j !== n))} /></div>
            </div>
            <Field label="Label" value={s.label} onInput={(v) => setStep(n, { label: v })} placeholder="Optional" />
            <TextArea label="Input (JSON, templates allowed)" value={s.input} onInput={(v) => setStep(n, { input: v })} rows={3} mono />
          </div>
        ))}
      </div>

      <TextArea label="Prompt for the agent (optional)" value={prompt} onInput={setPrompt} rows={6} placeholder="Read {{url}} and save a short summary as a note." />
      {error && <div class="rc-err" role="alert">{error}</div>}
    </Sheet>
  );
}
