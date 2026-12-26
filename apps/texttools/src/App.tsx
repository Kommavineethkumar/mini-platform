// One screen: the text, what to do with it, and the result, which follows every change at once.
import { Button, Chip, ChipGroup, Disclosure, ErrorNote, Icon, IconButton, MenuItem, MenuSep, Popover, Segmented, type StackToast, ToastStack, UNDO_WINDOW_MS, useListMotion } from "@mini/kit";
import { mini } from "@mini/sdk";
import { SEND_TO, sendTextRequest, sendTo } from "@mini/sdk/sendTo";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { call, copyText, words } from "./api";
import { type Choosing, CompareView, NOT_CHOOSING } from "./CompareView";
import { change, type Group, type Step, STEPS_MAX, stepTitle, TOOLS } from "./core";
import { charactersOf, count, counted, linesLeft, num, readingTime, wordsOf } from "./count";
import { stepKeys, useChanged, useSwapped } from "./motion";
import { StepDialog } from "./StepDialog";
import { TextBox } from "./TextBox";

const GROUPS = Object.keys(TOOLS) as Group[], KEEP_MS = 600, MENU = 300;
const EXAMPLE = "Shopping   for   Saturday\n\nmilk\nBread\n10 lemons\n2 onions\nbread\nMilk\nmilk\n\n\n\nPick up   the cake at 4.";
const LANG = typeof navigator === "undefined" ? undefined : navigator.language;
/** The words of a step that is being written, or of the one at `nth` that is being changed. */
type Asking = { kind: "replace" | "keep"; nth?: number };
type Menu = { of: Group | "more"; x: number; y: number };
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
  const root = useRef<HTMLElement>(null), now = useRef({ text, steps });
  now.current = { text, steps };

  const drop = (id: StackToast["id"]) => setToasts((l) => l.filter((t) => t.id !== id));
  const tell = (said: string, undo?: () => void) => {
    const id = ++ids;
    setToasts((l) => [...l, { id, text: said, icon: "check", duration: UNDO_WINDOW_MS, ...(undo ? { actions: [{ label: "Undo", run: () => { drop(id); undo(); } }] } : {}) }]);
  };

  useEffect(() => {
    let given = false;
    const off = mini.onViewParams((p) => {
      const t = givenText(p), was = now.current;
      if (!t) return;
      given = true; setTab("change"); setText(t); setSteps([]);
      if (was.text.trim() && was.text !== t) tell("The new text took the place of the one that was here.", () => { setText(was.text); setSteps(was.steps); });
    });
    call("texttools.kept.get.v1", {}).then((k) => { setKeep(k.keep); if (!given) { setText((t) => t || k.text); setSteps((s) => (s.length ? s : k.steps)); } else if (k.text) tell("The new text took the place of the one you kept.", () => { setText(k.text); setSteps(k.steps); }); }, (e) => setError(words(e))).finally(() => setLoaded(true));
    return off;
  }, []);
  useEffect(() => {
    if (!loaded || !keep) return;
    const wait = window.setTimeout(() => call("texttools.kept.set.v1", { keep: true, text, steps }).then(() => setError(""), (e) => setError(words(e))), KEEP_MS);
    return () => window.clearTimeout(wait);
  }, [text, steps, keep, loaded]);

  const result = useMemo(() => (steps.length ? change(text, steps, LANG) : text), [text, steps]);
  const counts = useMemo(() => count(text), [text]), same = result === text;
  const state = counts.words ? counted(counts.words, "word") : "";
  useEffect(() => { mini.ui.setTitle("Text tools", state || undefined); }, [state]);

  const [taken, setTaken] = useState(0), keys = stepKeys(steps.map(stepTitle));
  useSwapped(root, tab, ":scope > :is(.tools, .steps, .pair, .diff)");
  useSwapped(root, taken, ":scope > .pair > :first-child");
  useListMotion(root, tab === "change" ? keys : [], { selector: ":scope > .steps > *", still: useChanged(tab) });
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
  const group = menu && menu.of !== "more" ? menu.of : null;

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
          </div>
          {steps.length > 0 && (
            <ChipGroup label="Steps, in order" class="steps">
              {steps.map((s, i) => <Chip key={keys[i]} {...(s.do === "replace" || s.do === "keep" ? { onClick: () => setAsking({ kind: s.do as Asking["kind"], nth: i }), haspopup: "dialog", label: `Change ${stepTitle(s)}`, title: "Change the words" } as const : {})} onRemove={() => remove(i)} removeLabel={`Take off ${stepTitle(s)}`}>{stepTitle(s)}</Chip>)}
            </ChipGroup>
          )}
          <div class="pair">
            <TextBox label="Your text" value={text} onText={setText} onPick={setPicked} placeholder="Type or paste a text">
              {counts.characters > 0 ? (
                <div class="count">
                  <p class="muted">{picked ? `Selected: ${counted(wordsOf(picked).length, "word")}, ${counted(charactersOf(picked), "character")}` : `${counted(counts.words, "word")}, ${readingTime(counts)}`}</p>
                  <Disclosure title="Full count">
                    <dl>
                      <div><dt>Characters</dt><dd>{num(counts.characters)}</dd></div>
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
        <Popover x={menu.x} y={menu.y} width={MENU} label={group ?? "More"} onClose={() => setMenu(null)}>
          {group && TOOLS[group].map((t) => <MenuItem key={t.do} sub={t.sub} onClick={() => add({ do: t.do })}>{t.title}</MenuItem>)}
          {group === "Lines" && <MenuItem sub="Leaves out every other line" onClick={() => { setMenu(null); setAsking({ kind: "keep" }); }}>Only lines with…</MenuItem>}
          {!group && <>
            <MenuItem check={keep} sub={keep ? "On: it stays on this computer" : "Off: your text is gone when you close this"} onClick={() => void toggleKeep()}>Keep my text here</MenuItem>
            <MenuSep />
            <MenuItem icon="x" disabled={!text && !after} onClick={() => { setMenu(null); const was = { after, choosing }; setAfter(""); setChoosing(NOT_CHOOSING); const before = { text, steps }; setText(""); setSteps([]); tell("Cleared.", () => { setText(before.text); setSteps(before.steps); setAfter(was.after); setChoosing(was.choosing); }); }}>Clear the text</MenuItem>
          </>}
        </Popover>
      )}
      {asking && <StepDialog kind={asking.kind} start={asking.nth === undefined ? undefined : steps[asking.nth]} text={asking.nth === undefined ? result : change(text, steps.slice(0, asking.nth), LANG)} onAdd={asking.nth === undefined ? add : (s) => rewrite(asking.nth as number, s)} onClose={() => setAsking(null)} />}
      <ToastStack items={toasts} onDismiss={drop} pauseOnHover pauseWhenHidden />
    </main>
  );
}
