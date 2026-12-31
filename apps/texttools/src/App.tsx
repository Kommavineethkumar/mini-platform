// One screen: the text, what to do with it, and the result, which follows every change at once.
import { Button, Chip, ChipGroup, Disclosure, ErrorNote, Icon, IconButton, MenuItem, MenuSep, Popover, Segmented, type StackToast, ToastStack, UNDO_WINDOW_MS, useListMotion } from "@mini/kit";
import { mini } from "@mini/sdk";
import { SEND_TO, sendTextRequest, sendTo } from "@mini/sdk/sendTo";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { call, copyText, words } from "./api";
import { CompareView } from "./later";
import { type Choosing, NOT_CHOOSING } from "./CompareView";
import { change, type Group, type Step, STEPS_MAX, stepTitle, TOOLS } from "./core";
import { charactersOf, count, counted, linesLeft, notSpaces, num, readingTime, wordsOf } from "./count";
import { stepKeys, useChanged, useSwapped } from "./motion";
import { NameDialog, SetsDialog } from "./SetDialogs";
import { nameFor, sameSteps, type StepSet, stepsLine } from "./sets";
import { StepDialog } from "./StepDialog";
import { TextBox } from "./TextBox";
import { useSets } from "./useSets";
import type { Undo } from "./worker";

const GROUPS = Object.keys(TOOLS) as Group[], KEEP_MS = 600, MENU = 300;
const EXAMPLE = "Shopping   for   Saturday\n\nmilk\nBread\n10 lemons\n2 onions\nbread\nMilk\nmilk\n\n\n\nPick up   the cake at 4.";
const LANG = typeof navigator === "undefined" ? undefined : navigator.language;
/** The words of a step that is being written, or of the one at `nth` that is being changed. */
type Asking = { kind: "replace" | "keep" | "add"; nth?: number };
type Menu = { of: Group | "more" | "saved"; x: number; y: number };
/** The name of saved steps is being asked for: of new ones, or of `set`. */
type Naming = { set?: StepSet };
/** A menu holds this many; the rest are one press further, in the list of all. */
const SETS_SHOWN = 7;
let ids = 0;
/** A text another app or the launcher gave: by "Send to…", or as it is. */
function givenText(params: unknown): string {
  const p = params as { text?: unknown; intent?: unknown; data?: { text?: unknown } | null } | undefined, t = p?.intent === "share.text" ? p.data?.text : p?.text;
  return typeof t === "string" && t.trim() ? t : "";
}

export function App() {
  const [tab, setTab] = useState<"change" | "compare">("change");
  const [text, setText] = useState(""), [steps, setSteps] = useState<Step[]>([]), [after, setAfter] = useState("");
  const [choosing, setChoosing] = useState<Choosing>(NOT_CHOOSING);
  const [keep, setKeep] = useState(false), [loaded, setLoaded] = useState(false), [error, setError] = useState("");
  const [menu, setMenu] = useState<Menu | null>(null), [asking, setAsking] = useState<Asking | null>(null), [picked, setPicked] = useState("");
  const [toasts, setToasts] = useState<StackToast[]>([]);
  const { sets, reload } = useSets(), [using, setUsing] = useState(""), [naming, setNaming] = useState<Naming | null>(null), [listed, setListed] = useState(false);
  const root = useRef<HTMLElement>(null), now = useRef({ text, steps, sets });
  now.current = { text, steps, sets };

  const drop = (id: StackToast["id"]) => setToasts((l) => l.filter((t) => t.id !== id));
  const tell = (said: string, undo?: () => void) => {
    const id = ++ids;
    setToasts((l) => [...l, { id, text: said, icon: "check", duration: UNDO_WINDOW_MS, ...(undo ? { actions: [{ label: "Undo", run: () => { drop(id); undo(); } }] } : {}) }]);
  };

  useEffect(() => {
    let given = false;
    const off = mini.onViewParams((p) => {
      const set = (p as { set?: unknown } | undefined)?.set;
      if (typeof set === "string" && set) { given = true; setTab("change"); void call("texttools.sets.list.v1", {}).then((l) => { const hit = l.sets.find((s) => s.id === set); if (hit) use(hit); else tell("Those steps are not saved any more."); }, (e) => setError(words(e))); return; }
      const t = givenText(p), was = now.current;
      if (!t) return;
      given = true; setTab("change"); setText(t); setSteps([]);
      if (was.text.trim() && was.text !== t) tell("The new text took the place of the one that was here.", () => { setText(was.text); setSteps(was.steps); });
    });
    call("texttools.kept.get.v1", {}).then((k) => { setKeep(k.keep); if (!given) { setText((t) => t || k.text); setSteps((s) => (s.length ? s : k.steps)); } else if (k.text) tell("The new text took the place of the one you kept.", () => { setText(k.text); setSteps(k.steps); }); }, (e) => setError(words(e))).finally(() => setLoaded(true));
    return off;
  }, []);
  // What was typed last and is not saved yet goes out before the window is gone.
  const unsaved = useRef<(() => void) | null>(null);
  useEffect(() => {
    const gone = () => unsaved.current?.();
    window.addEventListener("pagehide", gone);
    return () => { window.removeEventListener("pagehide", gone); gone(); };
  }, []);
  useEffect(() => {
    if (!loaded || !keep) return;
    const save = () => { unsaved.current = null; void call("texttools.kept.set.v1", { keep: true, text, steps }).then(() => setError(""), (e) => setError(words(e))); };
    unsaved.current = save;
    const wait = window.setTimeout(save, KEEP_MS);
    return () => { window.clearTimeout(wait); unsaved.current = null; };
  }, [text, steps, keep, loaded]);

  const result = useMemo(() => (steps.length ? change(text, steps, LANG) : text), [text, steps]);
  const counts = useMemo(() => count(text), [text]), same = result === text;
  const state = counts.words ? counted(counts.words, "word") : "";
  useEffect(() => { mini.ui.setTitle("Text tools", state || undefined); }, [state]);

  const [taken, setTaken] = useState(0), keys = stepKeys(steps.map(stepTitle));
  useSwapped(root, tab, ":scope > :is(.tools, .step-row, .pair, .diff)");
  useSwapped(root, taken, ":scope > .pair > :first-child");
  useListMotion(root, tab === "change" ? keys : [], { selector: ":scope > .step-row > .steps > *", still: useChanged(tab) });
  const add = (s: Step) => {
    setMenu(null); setAsking(null);
    if (steps.length >= STEPS_MAX) { tell(`${STEPS_MAX} steps is the most. Press Use as text to go on from here.`); return; }
    setSteps([...steps, s]);
  };
  const focusAt = (nth: number, which = "button:last-child") => requestAnimationFrame(() => {
    const left = root.current?.querySelectorAll<HTMLElement>(".steps > *");
    (left?.[Math.min(nth, (left?.length ?? 0) - 1)]?.querySelector<HTMLElement>(which) ?? root.current?.querySelector<HTMLElement>(".tools button"))?.focus();
  });
  const rewrite = (nth: number, s: Step) => { setAsking(null); setSteps(steps.map((was, i) => (i === nth ? s : was))); focusAt(nth, "button"); };
  const remove = (nth: number) => { setSteps(steps.filter((_, i) => i !== nth)); focusAt(nth); };
  const replaceWith = (t: string, said: string) => {
    const before = { text, steps };
    setText(t); setSteps([]); setTaken((n) => n + 1);
    tell(said, () => { setText(before.text); setSteps(before.steps); });
    requestAnimationFrame(() => root.current?.querySelector("textarea")?.focus());
  };
  /** The text and its result go beside each other, with every change marked. */
  const showChanges = () => {
    const was = after;
    setAfter(result); setTab("compare");
    if (was.trim() && was !== result) tell("The result took the place of the later text.", () => setAfter(was));
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(".head [aria-selected=true]")?.focus());
  };
  /** The text that came out of the choices goes back to Change, for the next thing to do with it. */
  const takeNew = (t: string) => {
    const before = { text, steps, after, choosing };
    setText(t); setSteps([]); setTab("change"); setAfter(""); setChoosing(NOT_CHOOSING);
    tell("The new text is your text now.", () => { setText(before.text); setSteps(before.steps); setAfter(before.after); setChoosing(before.choosing); setTab("compare"); });
    requestAnimationFrame(() => root.current?.querySelector("textarea")?.focus());
  };
  const swap = () => {
    const was = choosing;
    setText(after); setAfter(text);
    if (!was.choices.size) return;
    setChoosing({ ...NOT_CHOOSING, on: was.on });
    tell("The texts changed places, so you choose again.", () => { setText(text); setAfter(after); setChoosing(was); });
  };
  const copy = async (t = result) => { tell((await copyText(t)) ? "Copied." : "This window could not copy. Select the text and copy it yourself."); };
  const send = (from: HTMLElement, t = result) => {
    const req = sendTextRequest({ text: t, title: t.trim().split("\n")[0] ?? "" });
    if (req) void sendTo(mini, req, () => from.focus());
  };
  const toggleKeep = async () => {
    setMenu(null);
    try {
      if (keep) { setKeep(false); await call("texttools.kept.set.v1", { keep: false }); tell("Your text is no longer kept."); }
      else { await call("texttools.kept.set.v1", { keep: true, text, steps }); setKeep(true); tell("Your text stays here, on this computer."); }
      setError("");
    } catch (e) { setError(words(e)); }
  };
  const openMenu = (of: Menu["of"]) => (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu({ of, x: Math.max(8, of === "more" ? r.right - MENU : r.left), y: r.bottom + 4 });
  };
  // With the last step off, what is put together next is something else.
  useEffect(() => { if (!steps.length) setUsing(""); }, [steps.length]);
  /** Saved steps take the place of the ones that are there. */
  function use(set: StepSet): void {
    const was = now.current.steps, before = using;
    setMenu(null); setListed(false); setUsing(set.id); setSteps(set.steps);
    if (was.length && !sameSteps(was, set.steps)) tell(`Now using “${set.name}”.`, () => { setSteps(was); setUsing(before); });
  }
  const took = (said: string, undo: Undo) => tell(said, () => { void mini.call(undo.action, undo.input).then(reload, (e) => setError(words(e))); });
  const saveSet = async (input: { id?: string; name?: string; steps?: Step[] }, said: (name: string) => string) => {
    const { set, undo } = await call("texttools.sets.save.v1", input);
    await reload(); took(said(set.name), undo);
    return set;
  };
  const renameOrSave = async (name: string) => {
    if (naming?.set) await saveSet({ id: naming.set.id, name }, (n) => `Renamed to “${n}”.`);
    else setUsing((await saveSet({ name, steps }, (n) => `Saved: ${n}. Find it under Saved steps.`)).id);
    setNaming(null);
  };
  const updateSet = async (set: StepSet) => { try { await saveSet({ id: set.id, steps }, (n) => `“${n}” has these steps now.`); } catch (e) { setError(words(e)); } };
  const deleteSet = async (set: StepSet) => { try { const { name, undo } = await call("texttools.sets.delete.v1", { id: set.id }); await reload(); took(`Deleted: ${name}`, undo); } catch (e) { setError(words(e)); void reload(); } };
  const saved = steps.length ? sets.find((s) => sameSteps(s.steps, steps)) : undefined, from = saved ? undefined : sets.find((s) => s.id === using);
  const group = menu && menu.of !== "more" && menu.of !== "saved" ? menu.of : null;

  return (
    <main class="texttools mini-root" ref={root}>
      <header class="head">
        <h1 class="mini-home-figure">Text tools</h1>
        <div class="head-do">
          <Segmented label="What to do" value={tab} onChange={setTab} items={[{ value: "change", label: "Change" }, { value: "compare", label: "Compare" }]} />
          <IconButton icon="more" label="More" haspopup="menu" expanded={menu?.of === "more"} onClick={openMenu("more")} />
        </div>
      </header>
      {error && <ErrorNote error={error} />}
      {tab === "compare" ? <CompareView before={text} after={after} onBefore={setText} onAfter={setAfter} choosing={choosing} onChoosing={setChoosing} onSwap={swap} onUse={takeNew} onSend={send} onCopy={(t) => void copy(t)} /> : (
        <>
          <div class="tools">
            {GROUPS.map((g) => <Button key={g} haspopup="menu" expanded={group === g} onClick={openMenu(g)}>{g}<Icon name="down" size={12} /></Button>)}
            <Button onClick={() => setAsking({ kind: "replace" })}>Find and replace</Button>
            {sets.length > 0 && <Button haspopup="menu" expanded={menu?.of === "saved"} onClick={openMenu("saved")}>Saved steps<Icon name="down" size={12} /></Button>}
          </div>
          {steps.length > 0 && (
            <div class="step-row">
              <ChipGroup label="Steps, in order" class="steps">
                {steps.map((s, i) => <Chip key={keys[i]} {...(s.do === "replace" || s.do === "keep" || s.do === "add" ? { onClick: () => setAsking({ kind: s.do as Asking["kind"], nth: i }), haspopup: "dialog", label: `Change ${stepTitle(s)}`, title: "Change the words" } as const : {})} onRemove={() => remove(i)} removeLabel={`Take off ${stepTitle(s)}`}>{stepTitle(s)}</Chip>)}
              </ChipGroup>
              <div class="save-steps">
                {saved ? <p class="muted">Saved as “{saved.name}”</p> : <>
                  {from && <Button size="sm" onClick={() => void updateSet(from)}>Save to “{from.name}”</Button>}
                  <Button size="sm" kind="ghost" haspopup="dialog" onClick={() => setNaming({})}>{from ? "Save as new…" : "Save these steps…"}</Button>
                </>}
              </div>
            </div>
          )}
          <div class="pair">
            <TextBox label="Your text" value={text} onText={setText} onPick={setPicked} placeholder="Type or paste a text">
              {counts.characters > 0 ? (
                <div class="count">
                  <p class="muted">{picked ? `Selected: ${counted(wordsOf(picked).length, "word")}, ${counted(charactersOf(picked), "character")}` : `${counted(counts.words, "word")}, ${readingTime(counts)}`}</p>
                  <Disclosure title="Full count">
                    <dl>
                      <div><dt>Characters</dt><dd>{num(counts.characters)}</dd></div>
                      <div><dt>Without spaces</dt><dd>{num(notSpaces(text, counts.characters))}</dd></div>
                      <div><dt>Sentences</dt><dd>{num(counts.sentences)}</dd></div>
                      <div><dt>Lines</dt><dd>{num(counts.lines)}</dd></div>
                      {counts.longest.length > 0 && <div><dt>Longest words</dt><dd dir="auto">{counts.longest.join(", ")}</dd></div>}
                    </dl>
                  </Disclosure>
                </div>
              ) : loaded && <div class="count"><Button size="sm" onClick={() => { root.current?.querySelector("textarea")?.focus(); /* This button goes. */ setText(EXAMPLE); setSteps([{ do: "spaces" }]); }}>Try an example</Button></div>}
            </TextBox>
            <TextBox label="Result" value={steps.length ? result : ""} placeholder={text ? "Pick what to do above, such as Tidy. The result shows here." : "The result shows here"}
              head={steps.length > 0 && text && <>
                <Button size="sm" kind="ghost" disabled={same} onClick={() => replaceWith(result, "The result is your text now.")}>Use as text</Button>
                <Button size="sm" icon="send" disabled={!result.trim()} onClick={(e) => send(e.currentTarget as HTMLElement)}>{SEND_TO}</Button>
                <Button size="sm" kind="primary" icon="copy" onClick={() => void copy()}>Copy</Button>
              </>}>
              <div class="count">
                <p class="muted" role="status">{!text || !steps.length ? "" : same ? "This changes nothing in your text" : !result ? "Nothing is left of the text" : linesLeft(text, result)}</p>
                {steps.length > 0 && !same && result && <Button size="sm" kind="ghost" onClick={showChanges}>See what changed</Button>}
              </div>
            </TextBox>
          </div>
        </>
      )}
      {menu && (
        <Popover x={menu.x} y={menu.y} width={MENU} label={group ?? (menu.of === "saved" ? "Saved steps" : "More")} onClose={() => setMenu(null)}>
          {group && TOOLS[group].map((t) => <MenuItem key={t.do} sub={t.sub} onClick={() => add({ do: t.do })}>{t.title}</MenuItem>)}
          {group === "Lines" && <MenuItem sub="Leaves out every other line" onClick={() => { setMenu(null); setAsking({ kind: "keep" }); }}>Only lines with…</MenuItem>}
          {group === "Lines" && <MenuItem sub="In front of each line, behind it, or both" onClick={() => { setMenu(null); setAsking({ kind: "add" }); }}>Add words to each line…</MenuItem>}
          {menu.of === "saved" && <>
            {sets.slice(0, SETS_SHOWN).map((s) => <MenuItem key={s.id} check={saved?.id === s.id} sub={stepsLine(s.steps, 2)} onClick={() => use(s)}>{s.name}</MenuItem>)}
            <MenuSep />
            <MenuItem onClick={() => { setMenu(null); setListed(true); }}>{sets.length > SETS_SHOWN ? `All ${sets.length}, to rename or delete…` : "Rename or delete…"}</MenuItem>
          </>}
          {menu.of === "more" && <>
            <MenuItem check={keep} sub={keep ? "On: it stays on this computer" : "Off: your text is gone when you close this"} onClick={() => void toggleKeep()}>Keep my text here</MenuItem>
            <MenuSep />
            <MenuItem icon="x" disabled={!text && !after} onClick={() => { setMenu(null); const was = { after, choosing }; setAfter(""); setChoosing(NOT_CHOOSING); const before = { text, steps }; setText(""); setSteps([]); tell("Cleared.", () => { setText(before.text); setSteps(before.steps); setAfter(was.after); setChoosing(was.choosing); }); }}>Clear the text</MenuItem>
          </>}
        </Popover>
      )}
      {asking && <StepDialog kind={asking.kind} start={asking.nth === undefined ? undefined : steps[asking.nth]} text={asking.nth === undefined ? result : change(text, steps.slice(0, asking.nth), LANG)} onAdd={asking.nth === undefined ? add : (s) => rewrite(asking.nth as number, s)} onClose={() => setAsking(null)} />}
      {listed && <SetsDialog sets={sets} onUse={use} onRename={(set) => setNaming({ set })} onDelete={(s) => void deleteSet(s)} onClose={() => setListed(false)} />}
      {naming && <NameDialog title={naming.set ? "Rename these steps" : "Save these steps"} verb={naming.set ? "Rename" : "Save"} start={naming.set?.name ?? nameFor(steps)} steps={naming.set?.steps ?? steps} others={sets.filter((s) => s.id !== naming.set?.id)} onSave={renameOrSave} onClose={() => setNaming(null)} />}
      <ToastStack items={toasts} onDismiss={drop} pauseOnHover pauseWhenHidden />
    </main>
  );
}
