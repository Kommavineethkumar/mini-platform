// One step of a command: what it does, and its details. Each detail is typed once, asked for when the command runs, or taken from
// what an earlier step gave.
import { useId, useRef, useState } from "preact/hooks";
import type { ActionInfo } from "@mini/types";
import { AppIcon, Icon, IconButton, MenuItem, MenuSep, Pill, Popover, Select } from "@mini/kit";
import { LAUNCHER_ASKS_MAX, type LauncherStep } from "@mini/types/launcherSettings";
import { api } from "../../api/client";
import type { ShellApp } from "../../api/client";
import { BY_ITSELF, IN_WORDS, namesIn, stepOf, tokens } from "../../frame/picker/ownFill";
import type { Field } from "../../state/schema";
import { RowMenu } from "../settings/SettingsUi";
import { TokenField, type TokenHandle } from "./TokenField";
import { askFor, earlier, stepFields, takesMoment, tokenName, type Draft, type DraftStep } from "./model";

export interface StepWays { change: (d: Draft) => void; set: (step: LauncherStep) => void; move: (by: number) => void; copy: () => void; remove: () => void; grip: (e: PointerEvent) => void }

const hasToken = (v: unknown): boolean => typeof v === "string" && tokens().test(v);

/** The menu beside a field: ask when it runs, an answer there is, something an earlier step gave, today. */
function Insert({ field, draft, index, actions, onAsk, onPick }: { field: Field; draft: Draft; index: number; actions: ReadonlyMap<string, ActionInfo>; onAsk: () => void; onPick: (name: string) => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const given = earlier(draft, index, actions), sentence = !takesMoment(field);
  const pick = (f: () => void) => () => { setAt(null); f(); };
  const same = draft.asks.some((a) => a.title.toLowerCase() === field.label.toLowerCase());
  const named = (key: string, moment: boolean) => (moment && sentence ? key + IN_WORDS : key);
  return (
    <>
      <IconButton icon="plus" label={`Put something in ${field.label}`} title="Ask for it, or use something from before" haspopup="menu" expanded={!!at} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt({ x: Math.max(8, r.right - 260), y: r.bottom + 4 }); }} />
      {at && (
        <Popover x={at.x} y={at.y} width={260} label={`What goes in ${field.label}`} onClose={() => setAt(null)}>
          {!same && draft.asks.length < LAUNCHER_ASKS_MAX && <MenuItem icon="edit" sub="Beside the command’s name" onClick={pick(onAsk)}>Ask me when it runs</MenuItem>}
          {draft.asks.map((a) => <MenuItem key={a.key} icon="right" onClick={pick(() => onPick(named(a.key, a.kind === "day" || a.kind === "time")))}>{a.title}</MenuItem>)}
          {given.length > 0 && <MenuSep />}
          {given.map((g) => <MenuItem key={g.token} icon="list" sub={`From step ${g.step}: ${g.of}`} onClick={pick(() => onPick(g.token))}>{g.label}</MenuItem>)}
          <MenuSep />
          {BY_ITSELF.map((b) => <MenuItem key={b.key} icon="clock" onClick={pick(() => onPick(named(b.key, true)))}>{b.title}</MenuItem>)}
        </Popover>
      )}
    </>
  );
}

function Detail({ f, value, draft, index, actions, onValue, onDraft, id, hint }: { f: Field; value: unknown; draft: Draft; index: number; actions: ReadonlyMap<string, ActionInfo>; onValue: (v: unknown) => void; onDraft: (make: (d: Draft) => Draft) => void; id: string; hint?: string }) {
  const field = useRef<TokenHandle>(null);
  const says = (n: string) => tokenName(n, draft, actions);
  const empty = f.required ? "Mini asks when it runs" : "Leave empty";
  const pickOne = (f.type === "enum" || f.type === "boolean") && !hasToken(value);
  const ask = () => {
    const q = askFor(f, draft), name = q.kind === "day" || q.kind === "time" ? (takesMoment(f) ? q.key : q.key + IN_WORDS) : q.key;
    // The field keeps what is typed around the answer; a choice becomes the answer.
    const text = typeof value === "string" && !pickOne ? value : "";
    onDraft((d) => ({ ...d, asks: [...d.asks, q] }));
    onValue(text ? `${text.trimEnd()} {${name}}` : `{${name}}`);
  };
  if (f.type === "json") return <div class="cmd-detail"><span class="lbl">{f.label}</span><p class="hint">{value === undefined ? "Mini asks for this when it runs." : "This was set for you, and stays as it is."}</p></div>;
  return (
    <div class="cmd-detail">
      <label class="lbl" for={id}>{f.label}</label>
      <div class="cmd-detail-row">
        {pickOne
          ? <Select ariaLabel={f.label} value={value === undefined ? "" : String(value)} onChange={(v) => onValue(v === "" ? undefined : f.type === "boolean" ? v === "true" : f.options?.some((o) => o.value === v) && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v)}
            options={[{ value: "", label: empty }, ...(f.type === "boolean" ? [{ value: "true", label: "Yes" }, { value: "false", label: "No" }] : f.options ?? [])]} />
          : <TokenField id={id} label={f.label} value={value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value)} says={says} handle={field} lines={f.multiline} placeholder={empty} onChange={(v) => onValue(v === "" ? undefined : v)} describedBy={hint ? `${id}-h` : undefined} />}
        <Insert field={f} draft={draft} index={index} actions={actions} onAsk={ask} onPick={(n) => { if (pickOne) onValue(`{${n}}`); else field.current?.insert(n); }} />
      </div>
      {hint && <p class="hint" id={`${id}-h`}>{hint}</p>}
    </div>
  );
}

const TEXT = (key: string, label: string, multiline = false): Field => ({ key, label, type: "string", required: true, multiline });

export function StepCard({ s, index, draft, actions, apps, wrong, ways, moving }: { s: DraftStep; index: number; draft: Draft; actions: ReadonlyMap<string, ActionInfo>; apps: readonly ShellApp[]; wrong?: string; ways: StepWays; moving?: boolean }) {
  const [more, setMore] = useState(false);
  const uid = useId(), step = s.step, n = draft.steps.length;
  const a = step.do === "run" ? actions.get(step.action) : undefined;
  const app = apps.find((x) => x.id === (step.do === "open" ? step.app : a?.appId));
  const title = step.do === "run" ? a?.title ?? "An action that is not here" : step.do === "open" ? `Open ${app?.manifest.name ?? "an app"}` : step.do === "link" ? "Open a link" : "Ask the Agent";
  const sub = step.do === "run" ? a?.appName ?? "Its app is not in Mini now" : step.do === "open" ? "Shows the app" : step.do === "link" ? "In the Browser" : "Opens a chat with your words";
  const input = step.do === "run" ? step.input ?? {} : {};
  const fields = step.do === "run" ? stepFields(a, input) : { shown: [], more: [] };
  // A new question and the field it goes in change together.
  const both = (setStep: (d: Draft, v: unknown) => LauncherStep) => {
    let next = draft;
    return { onDraft: (make: (d: Draft) => Draft) => { next = make(next); }, onValue: (v: unknown) => ways.change({ ...next, steps: next.steps.map((x) => (x.uid === s.uid ? { ...x, step: setStep(next, v) } : x)) }) };
  };
  const detail = (f: Field) => <Detail key={f.key} f={f} id={`${uid}-${f.key}`} value={input[f.key]} draft={draft} index={index} actions={actions} {...both((_d, v) => { const { [f.key]: _, ...rest } = input; return { ...step, input: v === undefined ? rest : { ...rest, [f.key]: v } } as LauncherStep; })} />;
  const opens = step.do === "open" && step.params ? [...namesIn(step)].map(stepOf).find((x) => x !== null) : undefined;
  const careful = a && (a.sideEffect === "external" || a.sideEffect === "destructive");
  return (
    <li class="cmd-step" data-flip-key={s.uid} data-moving={moving ? "" : undefined} data-wrong={wrong ? "" : undefined}>
      <span class="cmd-step-n" aria-hidden="true">{index + 1}</span>
      <div class="cmd-step-card">
        <div class="cmd-step-head">
          <span class="cmd-pick-icon">{app ? <AppIcon src={api.iconUrl(app.id)} size={24} fallback="box" /> : <Icon name={step.do === "link" ? "link" : step.do === "ask" ? "agent" : "warn"} size={16} />}</span>
          <span class="cmd-pick-text"><span>{title}</span><span class="muted">{sub}</span></span>
          {careful && <Pill kind="warn">Asks first</Pill>}
          {n > 1 && <button type="button" class="ib mini-ib cmd-grip" aria-label={`Move step ${index + 1}. Use the arrow keys, or drag it`} title="Drag to move" onPointerDown={(e) => ways.grip(e)}
            onKeyDown={(e) => { if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); ways.move(e.key === "ArrowUp" ? -1 : 1); } }}><Icon name="grip" size={14} /></button>}
          <RowMenu label={`More for step ${index + 1}`} items={[
            ...(index > 0 ? [{ text: "Move up", icon: "up", run: () => ways.move(-1) }] : []),
            ...(index < n - 1 ? [{ text: "Move down", icon: "down", run: () => ways.move(1) }] : []),
            ...(step.do !== "ask" && n < 8 ? [{ text: "Copy this step", icon: "copy", run: ways.copy }] : []),
            { text: "Take it out", icon: "trash", danger: true, run: ways.remove },
          ]} />
        </div>
        <div class="cmd-step-body">
          {step.do === "run" && (
            <>
              {fields.shown.map(detail)}
              {more && fields.more.map(detail)}
              {fields.more.length > 0 && <button type="button" class="btn ghost sm cmd-more" aria-expanded={more} onClick={() => setMore(!more)}><Icon name={more ? "up" : "down"} size={12} />{more ? "Fewer details" : `More details (${fields.more.length})`}</button>}
              {a && !fields.shown.length && <p class="hint">Nothing to fill in.</p>}
            </>
          )}
          {step.do === "open" && (
            <div class="cmd-two">
              <Select label="App" value={step.app} options={apps.map((x) => ({ value: x.id, label: x.manifest.name }))} onChange={(v) => ways.set({ do: "open", app: v })} />
              {(app?.manifest.views.filter((v) => !v.unlisted).length ?? 0) > 1 && <Select label="View" value={step.view ?? ""} options={[{ value: "", label: "The main one" }, ...app!.manifest.views.filter((v) => !v.unlisted).slice(1).map((v) => ({ value: v.id, label: v.title }))]} onChange={(v) => ways.set({ do: "open", app: step.app, ...(v ? { view: v } : {}) })} />}
            </div>
          )}
          {opens && <p class="hint">Opens at what step {opens} made.</p>}
          {step.do === "link" && <Detail f={TEXT("url", "Address")} id={`${uid}-url`} value={step.url} draft={draft} index={index} actions={actions} hint="Like example.com/search?q= and then an answer." {...both((_d, v) => ({ do: "link", url: typeof v === "string" ? v : "" }))} />}
          {step.do === "ask" && <Detail f={TEXT("prompt", "What to ask", true)} id={`${uid}-prompt`} value={step.prompt} draft={draft} index={index} actions={actions} {...both((_d, v) => ({ do: "ask", prompt: typeof v === "string" ? v : "" }))} />}
          {wrong && <p class="cmd-wrong" role="alert">{wrong}</p>}
        </div>
      </div>
    </li>
  );
}
