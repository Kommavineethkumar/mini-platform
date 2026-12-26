// Make a theme, or change one: twenty colours beside a terminal that shows them at once, and what is hard to read with a way to mend it.
import { useMemo, useRef, useState } from "preact/hooks";
import { Button, ColorField, Dialog, Field, Icon, Select } from "@mini/kit";
import { ANSI_KEYS, BASE_KEYS, COLOR_NAMES, NAME_MAX, cleanName, freeName, issues, mendAll, mended, nameTaken, newId, sameColors, typedColor, type ColorKey, type Colors, type Theme } from "./model";
import { type GalleryItem, galleryItems, picks } from "./registry";
import { LINES, SAMPLES, type SampleId } from "./sample";
import { ThemePreview } from "./ThemePreview";
import type { ThemesApp } from "./useThemes";

export type EditStart = { theme: Theme } | { from: GalleryItem } | null;
const COLORS = ANSI_KEYS.slice(0, 8);
const bright = (k: (typeof COLORS)[number]) => ANSI_KEYS[ANSI_KEYS.indexOf(k) + 8]!;
/** Colours that change within this long of each other are one step to undo: a drag through the colour picker is one change. */
const ONE_STEP_MS = 700;

/** One colour: a well that opens the picker, and its code to type or paste. */
function ColorRow({ k, value, label, bad, onColor }: { k: ColorKey; value: string; label: string; bad: boolean; onColor: (k: ColorKey, v: string) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const wrong = typed !== null && !typedColor(typed);
  return (
    <div class="te-color" data-color={k} data-bad={bad ? "" : undefined}>
      <ColorField ariaLabel={`${COLOR_NAMES[k]}, pick a colour`} showValue={false} value={value} onInput={(v) => { setTyped(null); onColor(k, v.toLowerCase()); }} />
      <span class="te-code">
        {label && <span class="te-name" aria-hidden="true">{label}</span>}
        <input class="inp" spellcheck={false} autocomplete="off" aria-label={`${COLOR_NAMES[k]}, colour code`} aria-invalid={wrong || undefined} maxLength={30} value={typed ?? value}
          onInput={(e) => { const v = e.currentTarget.value, c = typedColor(v); setTyped(v); if (c) onColor(k, c); }} onBlur={() => setTyped(null)} />
      </span>
      {bad && <span class="te-bad" title="Hard to read"><Icon name="warn" size={13} /></span>}
    </div>
  );
}

export function ThemeEditor({ app, start, sample: first, onDone }: { app: ThemesApp; start: EditStart; sample: SampleId; onDone: (saved?: { id: string; said: string }) => void }) {
  const known = useMemo(() => galleryItems(app.dark, app.dark), [app]);
  const editing = start && "theme" in start ? start.theme : null;
  const names = known.filter((i) => i.id !== editing?.id).map((i) => i.name);
  const [base, setBase] = useState(() => (start && "from" in start ? start.from.id : picks()[app.dark ? "dark" : "light"]));
  const opened = useRef<Theme | null>(null);
  opened.current ??= editing ?? { id: newId(), name: start && "from" in start ? freeName(`My ${start.from.name}`.slice(0, NAME_MAX), names) : freeName("My theme", names), colors: (start && "from" in start ? start.from : known.find((i) => i.id === base) ?? known[0]!).colors };
  const [name, setName] = useState(opened.current.name);
  const [steps, setSteps] = useState<{ list: Colors[]; at: number }>({ list: [opened.current.colors], at: 0 });
  const last = useRef<{ key: string; when: number }>({ key: "", when: 0 });
  const colors = steps.list[steps.at]!;
  const [sample, setSample] = useState<SampleId>(first);
  const yours = useMemo(() => app.yourLines(), [app]);
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLDivElement>(null);

  const change = (next: Colors, key: string) => {
    if (sameColors(next, colors)) return;
    const when = Date.now(), more = last.current.key === key && when - last.current.when < ONE_STEP_MS && steps.at > 0;
    last.current = { key, when };
    setSteps((s) => { const kept = s.list.slice(Math.max(0, s.at - 60), more ? s.at : s.at + 1); return { list: [...kept, next], at: kept.length }; });
  };
  const step = (by: number) => { last.current = { key: "", when: 0 }; setSteps((s) => ({ ...s, at: Math.min(s.list.length - 1, Math.max(0, s.at + by)) })); };
  const onColor = (k: ColorKey, v: string) => change({ ...colors, [k]: v }, k);
  const goTo = (k: ColorKey) => {
    const row = list.current?.querySelector<HTMLElement>(`[data-color="${k}"]`);
    row?.scrollIntoView?.({ block: "nearest" });
    row?.querySelector<HTMLElement>("input[type=color]")?.focus();
  };

  const wrong = issues(colors);
  const clean = cleanName(name), taken = nameTaken(clean, names);
  const inUse = !!editing && Object.values(picks()).includes(editing.id);
  const save = async (use: boolean) => {
    if (busy || !clean || taken) return;
    setBusy(true);
    const theme = { id: opened.current!.id, name: clean, colors };
    const ok = await app.save(theme) && (!use || await app.choose({ light: theme.id, dark: theme.id }));
    setBusy(false);
    if (ok) onDone({ id: theme.id, said: use ? `“${clean}” is saved and in use` : `Saved “${clean}”` });
  };
  const row = (k: ColorKey, label: string) => <ColorRow key={k} k={k} value={colors[k]} label={label} bad={wrong.some((i) => i.key === k)} onColor={onColor} />;

  return (
    <Dialog class="te" title={editing ? "Edit theme" : "New theme"} sub="Press a colour in the picture, or in the list, to change it." width={900} first=".te-list input" typed={[name, colors]} onClose={() => onDone()}
      footer={<>
        <Button icon="undo" disabled={steps.at === 0} onClick={() => step(-1)}>Undo</Button>
        <Button icon="redo" disabled={steps.at === steps.list.length - 1} onClick={() => step(1)}>Redo</Button>
        <span class="tg-gap" />
        <Button disabled={busy} onClick={() => onDone()}>Cancel</Button>
        {!inUse && <Button disabled={busy || !clean || taken} onClick={() => void save(false)}>Save</Button>}
        <Button kind="primary" busy={busy} disabled={busy || !clean || taken} onClick={() => void save(!inUse)}>{inUse ? "Save" : "Save and use"}</Button>
      </>}>
      <div class="te-cols">
        <div class="te-see">
          <ThemePreview big colors={colors} lines={sample === "yours" && yours ? yours : LINES[sample === "yours" ? "tests" : sample]} onPick={goTo} />
          <Select ariaLabel="What the picture shows" value={sample === "yours" && !yours ? "tests" : sample} onChange={setSample} options={[...SAMPLES, ...(yours ? [{ value: "yours" as const, label: "Your terminal" }] : [])]} />
          <section class="te-check" aria-label="Can it be read?">
            {wrong.length ? <>
              <div class="te-check-h"><b><Icon name="warn" size={14} />{wrong.length === 1 ? "1 thing is hard to read" : `${wrong.length} things are hard to read`}</b>
                {wrong.length > 1 && <Button size="sm" onClick={() => change(mendAll(colors), "all")}>Fix all</Button>}</div>
              <ul>{wrong.map((i) => (
                <li key={i.key}><span class="te-dot" style={{ background: colors[i.key] }} aria-hidden="true" /><span>{i.says} <small title="How strongly the two colours differ, and the least that reads well">{i.ratio.toFixed(1)} of {i.need < 2 ? i.need.toFixed(1) : i.need}</small></span>
                  <Button size="sm" label={`Fix ${COLOR_NAMES[i.key].toLowerCase()}`} onClick={() => change({ ...colors, [i.key]: mended(colors, i.key) }, `fix-${i.key}`)}>Fix</Button></li>
              ))}</ul>
              {app.lifts && <p>Your terminals make text like this lighter or darker as they draw it, so it can look different there.</p>}
            </> : <p class="te-good"><Icon name="check" size={14} />Every colour is easy to read.</p>}
          </section>
          <span class="sr-only" role="status">{wrong.length ? `${wrong.length} hard to read` : "Every colour is easy to read"}</span>
        </div>
        <div class="te-list" ref={list}>
          <Field label="Name" value={name} onInput={(v) => setName(v.slice(0, NAME_MAX))} error={taken ? "Another theme has this name." : !clean ? "Give it a name." : undefined} />
          {!start && <Select label="Start from" value={base} options={known.map((i) => ({ value: i.id, label: i.name }))} onChange={(id) => { setBase(id); const t = known.find((i) => i.id === id); if (t) change(t.colors, `base-${id}`); }} />}
          <h3>Main colours</h3>
          <div class="te-main">{BASE_KEYS.map((k) => row(k, COLOR_NAMES[k]))}</div>
          <h3>Colours programs use</h3>
          <div class="te-table">
            <span /><span class="te-head">Normal</span><span class="te-head">Bright</span>
            {COLORS.map((k) => <div class="te-row" key={k}><span class="te-name">{COLOR_NAMES[k]}</span>{row(k, "")}{row(bright(k), "")}</div>)}
          </div>
        </div>
      </div>
    </Dialog>
  );
}
