// A command on the page: how it looks in the command bar, what it asks for, its steps, and how it is reached.
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ActionInfo } from "@mini/types";
import { AppIcon, AskLeave, Banner, Button, Icon, IconButton, Kbd, Popover, Select, Toggle, formatShortcut } from "@mini/kit";
import { LAUNCHER_ALIAS_MAX, LAUNCHER_ASKS_MAX, LAUNCHER_STEPS_MAX, type LauncherOwnAsk, type LauncherMadeBy } from "@mini/types/launcherSettings";
import type { ShellApp } from "../../api/client";
import { plain } from "../../frame/picker/rows";
import { useRowMotion } from "../common/hooks";
import { KeyPick, type WantedKey } from "./KeyPick";
import { StepCard } from "./StepCard";
import { StepPicker, type Picked } from "./StepPicker";
import { ICONS, addAction, askKey, copyStep, moveStep, newUid, removeAsk, removeStep, setStep, unusedAsks, type Draft, type Problem } from "./model";

export interface Reach { word: string; key: string | null; from?: WantedKey["from"]; pinned: boolean }
export interface EditorProps {
  draft: Draft; reach: Reach; actions: ReadonlyMap<string, ActionInfo>; list: readonly ActionInfo[]; first: ReadonlySet<string>; apps: readonly ShellApp[]; agent: boolean;
  madeBy?: LauncherMadeBy; dirty: boolean; busy: boolean; problem: Problem | null; wordProblem: string | null;
  /** Something else was chosen while this is not saved. */
  leaving: boolean; onStay: () => void; onLeave: () => void;
  change: (d: Draft) => void; changeReach: (r: Reach) => void; onSave: (then?: "try") => void; onTry: () => void; onDelete?: () => void; onCopy?: () => void; onClose: () => void;
}

const EXAMPLE: Record<string, string> = { day: "friday", time: "1pm", number: "25" };
const example = (a: LauncherOwnAsk, i: number): string => a.options?.[0]?.toLowerCase() ?? EXAMPLE[a.kind ?? ""] ?? (i ? "a few words" : "lunch with Sam");

/** The command as the command bar shows it, drawn from what is typed on the page. */
function BarPicture({ draft, word }: { draft: Draft; word: string }) {
  const name = draft.title.trim() || "Your command";
  return (
    <figure class="cmd-stage dotbg">
      <div class="cmd-bar" aria-hidden="true">
        <span class="cmd-bar-name"><Icon name={draft.icon} size={14} />{name}</span>
        {draft.asks.map((a) => <span key={a.key} class="cmd-bar-ask">{a.title || "Question"}{a.options && <Icon name="down" size={10} />}</span>)}
        {!draft.asks.length && <span class="cmd-bar-rest">Runs as soon as you press {formatShortcut("Enter")}</span>}
        <Kbd silent>{formatShortcut("Enter")}</Kbd>
      </div>
      <figcaption>
        {draft.asks.length ? <>Open the command bar and type it all in one go: <b>{word || name} {draft.asks.map(example).join(", ")}</b></>
          : <>Open the command bar, type <b>{word || name}</b> and press {formatShortcut("Enter")}.</>}
      </figcaption>
    </figure>
  );
}

function IconPick({ value, onPick }: { value: string; onPick: (n: string) => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <button type="button" class="cmd-icon" aria-label="Change the icon" aria-haspopup="dialog" aria-expanded={!!at} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt({ x: r.left, y: r.bottom + 6 }); }}><Icon name={value} size={20} /></button>
      {at && (
        <Popover x={at.x} y={at.y} width={296} label="Icon" role="dialog" onClose={() => setAt(null)}>
          <div class="cmd-icons" role="group" aria-label="Icon">
            {ICONS.map((n) => <button type="button" key={n} class="cmd-icon-one" aria-label={n} aria-pressed={n === value} onClick={() => { setAt(null); onPick(n); }}><Icon name={n} size={17} /></button>)}
          </div>
        </Popover>
      )}
    </>
  );
}

const KINDS = [{ value: "text", label: "Words" }, { value: "day", label: "A day" }, { value: "time", label: "A time" }, { value: "number", label: "A number" }, { value: "choice", label: "One of a few" }] as const;
type Kind = (typeof KINDS)[number]["value"];
const kindOf = (a: LauncherOwnAsk): Kind => (a.options ? "choice" : a.kind ?? "text");

function AskRow({ a, unused, onChange, onRemove }: { a: LauncherOwnAsk; unused: boolean; onChange: (a: LauncherOwnAsk) => void; onRemove: () => void }) {
  const id = useId();
  const [choices, setChoices] = useState(a.options?.join(", ") ?? "");
  const setKind = (k: Kind) => { const { kind: _k, options: _o, ...rest } = a; if (k === "choice") { setChoices("Yes, No"); onChange({ ...rest, options: ["Yes", "No"] }); } else onChange({ ...rest, ...(k === "text" ? {} : { kind: k }) }); };
  return (
    <li class="cmd-ask" data-flip-key={a.key}>
      <div class="cmd-ask-row">
        <input class="inp" aria-label="What it asks for" value={a.title} maxLength={40} placeholder="What it asks for" autocomplete="off" onInput={(e) => onChange({ ...a, title: e.currentTarget.value })} />
        <Select ariaLabel={`What kind of answer ${a.title} is`} width={132} value={kindOf(a)} options={[...KINDS]} onChange={setKind} />
        <span class="cmd-ask-need"><Toggle label={`${a.title} has to be filled in`} on={!a.optional} onChange={(on) => { const { optional: _, ...rest } = a; onChange(on ? rest : { ...rest, optional: true }); }} /><span aria-hidden="true">Needed</span></span>
        <IconButton icon="x" label={`Take ${a.title} away`} onClick={onRemove} />
      </div>
      {a.options && (
        <div class="cmd-ask-choices">
          <label class="hint" for={id}>The choices, with commas between them</label>
          <input id={id} class="inp" value={choices} autocomplete="off" onInput={(e) => { const t = e.currentTarget.value; setChoices(t); const options = [...new Set(t.split(",").map((x) => x.trim().slice(0, 60)).filter(Boolean))].slice(0, 20); onChange({ ...a, options }); }} />
        </div>
      )}
      {unused && <p class="hint cmd-warn">No step uses this yet. Put it in a step with the + beside a detail.</p>}
    </li>
  );
}

export function Editor(p: EditorProps) {
  const { draft, reach, change, changeReach } = p;
  const [adding, setAdding] = useState(false);
  const [lifted, setLifted] = useState<number | null>(null);
  const steps = useRef<HTMLOListElement>(null), asks = useRef<HTMLUListElement>(null), top = useRef<HTMLElement>(null);
  const now = useRef(draft);
  now.current = draft;
  useRowMotion(steps, draft.steps.map((s) => String(s.uid)));
  useRowMotion(asks, draft.asks.map((a) => a.key));
  // Another command, or a new one, starts at its top with the name ready to type.
  useLayoutEffect(() => { setAdding(!draft.steps.length && !!draft.title); if (!draft.id && !draft.title) top.current?.querySelector<HTMLInputElement>(".cmd-name")?.focus(); }, [draft.id]);
  useEffect(() => { if (p.problem?.where === "title") top.current?.querySelector<HTMLInputElement>(".cmd-name")?.focus(); else if (typeof p.problem?.where === "number") steps.current?.children[p.problem.where]?.scrollIntoView?.({ block: "center" }); }, [p.problem]);

  const last = draft.steps.at(-1)?.step.do === "ask";
  const pick = (got: Picked) => {
    setAdding(false);
    if ("action" in got) {
      // The Agent stays last: a step added after it goes before it.
      const next = addAction(draft, got.action, p.actions);
      change(last ? moveStep(next, next.steps.length - 1, next.steps.length - 2) : next);
      return;
    }
    if (got.step.do === "ask" && last) return;
    const next = { ...draft, title: draft.title || (draft.steps.length ? "" : got.step.do === "ask" ? "Ask the Agent" : got.step.do === "link" ? "Open a link" : ""), steps: [...draft.steps, { uid: newUid(), step: got.step }] };
    change(last ? moveStep(next, next.steps.length - 1, next.steps.length - 2) : next);
  };
  const grip = (uid: number) => (e: PointerEvent) => {
    if (e.button) return;
    const el = e.currentTarget as HTMLElement;
    try { el.setPointerCapture(e.pointerId); } catch { /* a press that already ended */ }
    setLifted(uid);
    const move = (ev: PointerEvent) => {
      const rows = [...(steps.current?.children ?? [])] as HTMLElement[], from = now.current.steps.findIndex((s) => s.uid === uid);
      // Where the pointer is among the middles of the others.
      const to = rows.filter((r, i) => { const b = r.getBoundingClientRect(); return i !== from && ev.clientY > b.top + b.height / 2; }).length;
      if (from >= 0 && to !== from) change(moveStep(now.current, from, to));
    };
    const end = () => { setLifted(null); el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", end); el.removeEventListener("pointercancel", end); el.removeEventListener("lostpointercapture", end); };
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end); el.addEventListener("lostpointercapture", end);
  };
  const unused = new Set(unusedAsks(draft).map((a) => a.key));
  const wrongAt = (i: number) => (p.problem?.where === i ? p.problem.text : undefined);
  const row = draft.id ? `row:own:${draft.id}` : "";
  return (
    <section class="cmd-editor" aria-label={draft.title.trim() || "New command"} ref={top}>
      <div class="cmd-scroll" data-page-scroll="">
        <div class="cmd-top">
          <span class="cmd-back"><IconButton icon="left" label="Back to the list" onClick={p.onClose} /></span>
          <IconPick value={draft.icon} onPick={(icon) => change({ ...draft, icon })} />
          <div class="cmd-names">
            <input class="cmd-name" value={draft.title} maxLength={60} placeholder="Name your command" aria-label="Name" aria-invalid={p.problem?.where === "title" || undefined} autocomplete="off" onInput={(e) => change({ ...draft, title: e.currentTarget.value })} />
            <input class="cmd-about" value={draft.subtitle} maxLength={120} placeholder="Say what it is for (optional)" aria-label="What it is for" autocomplete="off" onInput={(e) => change({ ...draft, subtitle: e.currentTarget.value })} />
          </div>
          {p.onCopy && <IconButton icon="copy" label="Make a copy" onClick={p.onCopy} />}
          {p.onDelete && <IconButton icon="trash" label="Delete this command" onClick={p.onDelete} />}
        </div>
        {p.madeBy && <Banner tone="info">{`${p.madeBy.kind === "agent" ? "An agent" : "An app"} named “${plain(p.madeBy.name)}” made this. Look at its steps. Once you save it, it is yours and Mini stops asking first.`}</Banner>}
        <BarPicture draft={draft} word={reach.word.trim()} />

        <div class="cmd-part">
          <div class="cmd-part-head"><h2 class="t-title">What it asks for</h2><p class="muted">Boxes beside its name in the command bar. You fill them in without opening an app.</p></div>
          {draft.asks.length > 0 && <ul class="cmd-asks" ref={asks}>{draft.asks.map((a) => <AskRow key={a.key} a={a} unused={unused.has(a.key) && draft.steps.length > 0} onChange={(n) => change({ ...draft, asks: draft.asks.map((x) => (x.key === a.key ? n : x)) })} onRemove={() => change(removeAsk(draft, a.key))} />)}</ul>}
          {draft.asks.length < LAUNCHER_ASKS_MAX && <Button size="sm" icon="plus" onClick={() => { const title = draft.asks.length ? "Details" : "What"; change({ ...draft, asks: [...draft.asks, { key: askKey(title, draft.asks.map((a) => a.key)), title }] }); }}>{draft.asks.length ? "Ask for something else" : "Ask for something"}</Button>}
        </div>

        <div class="cmd-part">
          <div class="cmd-part-head"><h2 class="t-title">What it does</h2><p class="muted">{draft.steps.length > 1 ? "One after another. If a step cannot be done, Mini stops there and tells you." : "One step, or a few in a row."}</p></div>
          <ol class="cmd-steps" ref={steps}>
            {draft.steps.map((s, i) => (
              <StepCard key={s.uid} s={s} index={i} draft={draft} actions={p.actions} apps={p.apps} wrong={wrongAt(i)} moving={lifted === s.uid}
                ways={{ change, set: (step) => change(setStep(draft, s.uid, step)), move: (by) => change(moveStep(draft, i, i + by)), copy: () => change(copyStep(draft, s.uid)), remove: () => change(removeStep(draft, s.uid)), grip: grip(s.uid) }} />
            ))}
          </ol>
          {adding ? <StepPicker actions={p.list} first={p.first} apps={p.apps} agent={p.agent && !last} onPick={pick} onClose={() => setAdding(false)} />
            : draft.steps.length < LAUNCHER_STEPS_MAX && <button type="button" class="cmd-add" onClick={() => setAdding(true)}><Icon name="plus" size={14} />{draft.steps.length ? "Add another step" : "Add the first step"}</button>}
          {p.problem?.where === "steps" && <p class="cmd-wrong" role="alert">{p.problem.text}</p>}
        </div>

        <div class="cmd-part">
          <div class="cmd-part-head"><h2 class="t-title">How you reach it</h2><p class="muted">It is always in the command bar. These get you there faster.</p></div>
          <div class="cmd-reach">
            <div class="cmd-reach-row">
              <div><label class="lbl" for="cmd-word">Your own word</label><p class="hint">Type it and the command comes first.</p></div>
              <div>
                <input id="cmd-word" class="inp cmd-word" value={reach.word} maxLength={LAUNCHER_ALIAS_MAX} placeholder="Like ev" autocomplete="off" spellcheck={false} aria-invalid={!!p.wordProblem || undefined} aria-describedby={p.wordProblem ? "cmd-word-no" : undefined} onInput={(e) => changeReach({ ...reach, word: e.currentTarget.value.toLowerCase() })} />
                {p.wordProblem && <p class="hint cmd-warn" id="cmd-word-no" role="alert">{p.wordProblem}</p>}
              </div>
            </div>
            <div class="cmd-reach-row">
              <div><span class="lbl">Keyboard shortcut</span><p class="hint">Works anywhere in Mini.</p></div>
              <KeyPick cmd={row} chord={reach.key} moves={reach.from} onPick={(k) => { const { from: _, ...rest } = reach; changeReach({ ...rest, key: k.chord, ...(k.from ? { from: k.from } : {}) }); }} />
            </div>
            <div class="cmd-reach-row">
              <div><span class="lbl">Keep it on top</span><p class="hint">Shows before you type anything.</p></div>
              <Toggle label="Keep it on top" on={reach.pinned} onChange={(pinned) => changeReach({ ...reach, pinned })} />
            </div>
          </div>
        </div>
      </div>
      <footer class="cmd-foot">
        {p.leaving ? <AskLeave question="Discard your changes?" stay="Keep editing" leave="Discard" onStay={p.onStay} onLeave={p.onLeave} /> : (
          <>
            <span class="grow muted" role="status">{draft.id ? (p.dirty ? "Not saved yet" : "Saved. Find it in the command bar.") : ""}</span>
            {p.dirty || !draft.id ? <Button disabled={!p.dirty || p.busy} onClick={() => p.onSave("try")}>Save and try it</Button> : <Button icon="play" onClick={p.onTry}>Try it</Button>}
            <Button kind="primary" disabled={!p.dirty || p.busy} onClick={() => p.onSave()}>Save</Button>
          </>
        )}
      </footer>
    </section>
  );
}
