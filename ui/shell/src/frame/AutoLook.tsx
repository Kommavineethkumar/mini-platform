// Auto rules for the Look (docs/design/quick-style/DESIGN.md, "Auto rules"): the rule list, the inline rule editor and the
// "what Auto is doing now" line, shared by the Look panel's compact "Auto" section and Settings › Appearance › Auto rules
// (frame/AutoLookSettings.tsx). The model is state/autoLook.ts, the runtime state/autoLookRuntime.ts.
import { useState } from "preact/hooks";
import { Icon, TimeField } from "@mini/kit";
import "./AutoLook.css";
import {
  AUTO_RULES_MAX, DAY_SHORT, autoPref, conditionLabel, deleteRule, lookLabel, moveRule, newRuleId, putRule, ruleName, setAutoEnabled,
  type AutoRule, type Condition, type DisplayMatch, type LookRef,
} from "../state/autoLook";
import { autoStatus, resumeAuto } from "../state/autoLookRuntime";
import { allLooks } from "../state/looks";
import { LOOK_NAME_MAX } from "../state/appearance";
import { announce } from "../state/announce";
import { contexts, focused, launchable } from "../state/store";
import { autoTargets, type AutoTarget } from "../state/autoLookTargets";

type Kind = Condition["kind"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const refValue = (r: LookRef) => (typeof r === "string" ? r : `theme:${r.theme}`);
const refFrom = (v: string): LookRef => (v === "theme:dark" ? { theme: "dark" } : v === "theme:light" ? { theme: "light" } : v);
const intOrUndef = (s: string) => (s.trim() === "" ? undefined : Number(s));

/** What Auto is doing now, in one line, with Resume when the person paused it. */
export function AutoState({ idPrefix }: { idPrefix: string }) {
  const st = autoStatus.value, a = autoPref.value, looks = allLooks.value;
  let text: string;
  if (!a.enabled) text = "Auto is off.";
  else if (!a.rules.length) text = "Add a rule to start.";
  else if (st.rule && st.paused) text = `Auto: ${ruleName(st.rule, looks)} · paused by your change`;
  else if (st.rule) text = `Auto: ${ruleName(st.rule, looks)}`;
  else text = "Auto: no rule applies now.";
  return (
    <div class="al-state" id={`${idPrefix}-state`} role="status">
      <span class="al-state-t">{text}</span>
      {a.enabled && st.rule && st.paused && (
        <button type="button" class="al-btn" onClick={() => { if (resumeAuto()) announce(`Auto resumed: ${ruleName(st.rule!, looks)}.`); }}>Resume</button>
      )}
    </div>
  );
}

/** The inline editor for a new rule or an existing one. */
export function RuleEditor({ rule, idPrefix, onDone }: { rule?: AutoRule; idPrefix: string; onDone: () => void }) {
  const looks = allLooks.value;
  const w = rule?.when;
  const [name, setName] = useState(rule?.name ?? "");
  const [kind, setKind] = useState<Kind>(w?.kind ?? "schedule");
  const [from, setFrom] = useState(w?.kind === "schedule" ? w.from : "19:00");
  const [to, setTo] = useState(w?.kind === "schedule" ? w.to : "07:00");
  const [days, setDays] = useState<number[]>(w?.kind === "schedule" && w.days ? w.days : [0, 1, 2, 3, 4, 5, 6]);
  const [match, setMatch] = useState<DisplayMatch>(w?.kind === "display" ? w.match : "external");
  const [min, setMin] = useState(w?.kind === "width" && w.min !== undefined ? String(w.min) : "");
  const [max, setMax] = useState(w?.kind === "width" && w.max !== undefined ? String(w.max) : "");
  const targets = autoTargets(launchable.value.map((a) => ({ id: a.id, name: a.manifest.name })), contexts.value);
  // A new App rule starts on the app in the focused pane; a new Workspace rule on the active workspace.
  const [app, setApp] = useState(w?.kind === "app" ? w.app : targets.apps.find((t) => t.id === focused.peek()?.appId)?.id ?? targets.apps[0]?.id ?? "");
  const [ws, setWs] = useState(w?.kind === "workspace" ? w.workspace : targets.activeWorkspace ?? targets.workspaces[0]?.id ?? "");
  const [look, setLook] = useState(rule ? refValue(rule.look) : "theme:dark");
  const [err, setErr] = useState("");
  const displaysKnown = autoStatus.value.displaysKnown;
  const id = (s: string) => `${idPrefix}-${s}`;
  /** What is wrong is about when the rule applies: it is said with those fields too. */
  const why = err ? id("err") : undefined;

  const save = () => {
    let when: Condition;
    if (kind === "schedule") {
      if (!days.length) { setErr("Choose at least one day."); return; }
      when = { kind: "schedule", from, to, ...(days.length < 7 ? { days: [...days].sort((a, b) => a - b) } : {}) };
    } else if (kind === "display") when = { kind: "display", match };
    else if (kind === "app") {
      if (!app) { setErr("Choose an app."); return; }
      const label = labelOf(targets.apps, app, w?.kind === "app" ? w.label : undefined);
      when = { kind: "app", app, ...(label ? { label } : {}) };
    } else if (kind === "workspace") {
      if (!ws) { setErr("Choose a workspace."); return; }
      const label = labelOf(targets.workspaces, ws, w?.kind === "workspace" ? w.label : undefined);
      when = { kind: "workspace", workspace: ws, ...(label ? { label } : {}) };
    } else {
      const lo = intOrUndef(min), hi = intOrUndef(max);
      if (lo === undefined && hi === undefined) { setErr("Give a smallest or a largest width."); return; }
      if (lo !== undefined && hi !== undefined && lo > hi) { setErr("The smallest width is larger than the largest."); return; }
      when = { kind: "width", ...(lo !== undefined ? { min: lo } : {}), ...(hi !== undefined ? { max: hi } : {}) };
    }
    const next: AutoRule = { id: rule?.id ?? newRuleId(), ...(name.trim() ? { name: name.trim() } : {}), when, look: refFrom(look) };
    if (!putRule(next)) { setErr(rule ? "That rule could not be saved. Check the times and widths." : `You can keep ${AUTO_RULES_MAX} rules, and each needs valid times and widths.`); return; }
    // Saving the first rule turns Auto on: that is what adding a rule asks for.
    if (!rule && !autoPref.peek().enabled) setAutoEnabled(true);
    announce(rule ? "Rule saved." : "Rule added.");
    onDone();
  };
  const toggleDay = (d: number) => { setDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d])); setErr(""); };

  return (
    <form class="al-edit" aria-label={rule ? `Edit rule ${ruleName(rule, looks)}` : "New rule"}
      onSubmit={(e) => { e.preventDefault(); save(); }}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onDone(); } }}>
      <div class="al-f">
        <label for={id("when")}>When</label>
        <select id={id("when")} class="al-in" value={kind} onChange={(e) => { setKind(e.currentTarget.value as Kind); setErr(""); }}>
          <option value="schedule">Time of day</option>
          <option value="display">Displays (best effort)</option>
          <option value="width">Window width</option>
          <option value="app">Focused app</option>
          <option value="workspace">Workspace</option>
        </select>
      </div>
      {kind === "schedule" && (
        <>
          <div class="al-f al-times">
            <label for={id("from")}>From</label>
            <TimeField ariaLabel="From" step={60} required value={from} onInput={(v) => { setFrom(v); setErr(""); }} />
            <label for={id("to")}>to</label>
            <TimeField ariaLabel="To" step={60} required value={to} onInput={(v) => { setTo(v); setErr(""); }} />
          </div>
          <div class="al-days" role="group" aria-label="Days" aria-describedby={why}>
            {DAY_ORDER.map((d) => (
              <button key={d} type="button" class={`al-day${days.includes(d) ? " on" : ""}`} aria-pressed={days.includes(d)} aria-label={DAY_NAMES[d]} title={DAY_NAMES[d]} onClick={() => toggleDay(d)}>
                {DAY_SHORT[d].slice(0, 2)}
              </button>
            ))}
          </div>
          {from > to && <div class="al-note">Ends the next morning.</div>}
        </>
      )}
      {kind === "display" && (
        <>
          <div class="al-f">
            <label for={id("match")}>Display</label>
            <select id={id("match")} class="al-in" value={match} onChange={(e) => setMatch(e.currentTarget.value as DisplayMatch)}>
              <option value="external">An external display is attached</option>
              <option value="count>=2">Two or more displays</option>
              <option value="builtin">Only the built-in display</option>
            </select>
          </div>
          <div class="al-note">{displaysKnown ? "Mini can only tell one display from several, not which is built in." : "This window cannot see your displays yet, so this rule will not apply here."}</div>
        </>
      )}
      {kind === "app" && (
        <>
          <div class="al-f">
            <label for={id("app")}>App</label>
            <select id={id("app")} class="al-in" value={app} onChange={(e) => { setApp(e.currentTarget.value); setErr(""); }}>
              {withSaved(targets.apps, app, w?.kind === "app" ? w.label : undefined).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </div>
          <div class="al-note">Applies while a pane of this app is the focused one.</div>
        </>
      )}
      {kind === "workspace" && (
        <>
          <div class="al-f">
            <label for={id("ws")}>Workspace</label>
            <select id={id("ws")} class="al-in" value={ws} onChange={(e) => { setWs(e.currentTarget.value); setErr(""); }}>
              {withSaved(targets.workspaces, ws, w?.kind === "workspace" ? w.label : undefined).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </div>
          <div class="al-note">Applies while this window is in this workspace.</div>
        </>
      )}
      {kind === "width" && (
        <div class="al-f al-times">
          <label for={id("min")}>From</label>
          <input id={id("min")} class="al-in num" type="number" inputMode="numeric" min={0} step={10} placeholder="any" aria-invalid={!!err} aria-describedby={why} value={min} onInput={(e) => { setMin(e.currentTarget.value); setErr(""); }} />
          <label for={id("max")}>to</label>
          <input id={id("max")} class="al-in num" type="number" inputMode="numeric" min={0} step={10} placeholder="any" aria-invalid={!!err} aria-describedby={why} value={max} onInput={(e) => { setMax(e.currentTarget.value); setErr(""); }} />
          <span class="al-unit">px</span>
        </div>
      )}
      <div class="al-f">
        <label for={id("look")}>Look</label>
        <select id={id("look")} class="al-in" value={look} onChange={(e) => setLook(e.currentTarget.value)}>
          <optgroup label="Theme only">
            <option value="theme:dark">Dark</option>
            <option value="theme:light">Light</option>
          </optgroup>
          <optgroup label="Looks">
            {looks.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </optgroup>
        </select>
      </div>
      <div class="al-f">
        <label for={id("name")}>Name</label>
        <input id={id("name")} class="al-in" type="text" placeholder="Optional" maxLength={LOOK_NAME_MAX} value={name} onInput={(e) => setName(e.currentTarget.value)} />
      </div>
      <div class="al-actions">
        <button type="submit" class="al-btn primary">{rule ? "Save" : "Add"}</button>
        <button type="button" class="al-btn" onClick={onDone}>Cancel</button>
      </div>
      {err && <div class="al-err" id={why} role="alert">{err}</div>}
    </form>
  );
}

/** The name to keep with a rule: the target's name now, else the one saved with it. */
const labelOf = (list: readonly AutoTarget[], id: string, saved?: string) => list.find((t) => t.id === id)?.name ?? saved ?? "";
/** The choices, with the rule's own target kept when it is no longer listed (an app removed, a workspace left). */
const withSaved = (list: readonly AutoTarget[], id: string, saved?: string): AutoTarget[] =>
  !id || list.some((t) => t.id === id) ? [...list] : [...list, { id, name: `${saved || id} (not here now)` }];

/** The rules, in precedence order, each with Edit and Delete (and Move in Settings); "Add rule" at the end. */
export function RuleList({ idPrefix, reorder = false }: { idPrefix: string; reorder?: boolean }) {
  const [editing, setEditing] = useState<string | null>(null); // a rule id, "new", or null
  const rules = autoPref.value.rules, looks = allLooks.value;
  const st = autoStatus.value;
  const full = rules.length >= AUTO_RULES_MAX;
  return (
    <div class="al-list-wrap">
      {rules.length > 0 && (
        <ol class="al-list" aria-label="Auto rules, first match wins">
          {rules.map((r, i) => editing === r.id ? (
            <li key={r.id} class="al-item editing"><RuleEditor rule={r} idPrefix={`${idPrefix}-e${i}`} onDone={() => setEditing(null)} /></li>
          ) : (
            <li key={r.id} class={`al-item${st.rule?.id === r.id ? " on" : ""}`}>
              <span class="al-sum">
                <span class="al-sum-n">{r.name || lookLabel(r.look, looks)}</span>
                <span class="al-sum-c">{r.name ? `${lookLabel(r.look, looks)} · ` : ""}{conditionLabel(r.when)}</span>
              </span>
              {st.rule?.id === r.id && <span class="al-now">{st.paused ? "Paused" : "Now"}</span>}
              {reorder && <>
                <button type="button" class="al-ic" aria-label={`Move ${ruleName(r, looks)} up`} title="Move up" disabled={i === 0} onClick={() => moveRule(r.id, -1)}><Icon name="up" size={12} /></button>
                <button type="button" class="al-ic" aria-label={`Move ${ruleName(r, looks)} down`} title="Move down" disabled={i === rules.length - 1} onClick={() => moveRule(r.id, 1)}><Icon name="down" size={12} /></button>
              </>}
              <button type="button" class="al-ic" aria-label={`Edit ${ruleName(r, looks)}`} title="Edit" onClick={() => setEditing(r.id)}><Icon name="edit" size={12} /></button>
              <button type="button" class="al-ic" aria-label={`Delete ${ruleName(r, looks)}`} title="Delete" onClick={() => { deleteRule(r.id); announce("Rule deleted."); }}><Icon name="x" size={12} /></button>
            </li>
          ))}
        </ol>
      )}
      {editing === "new"
        ? <RuleEditor idPrefix={`${idPrefix}-new`} onDone={() => setEditing(null)} />
        : <button type="button" class="al-btn add" disabled={full} title={full ? `You can keep ${AUTO_RULES_MAX} rules` : "Switch the Look by time, display, window width, focused app or workspace"} onClick={() => setEditing("new")}><Icon name="plus" size={12} />Add rule</button>}
    </div>
  );
}

/** The Look panel's compact "Auto" section. */
export function AutoLookSection() {
  const on = autoPref.value.enabled;
  return (
    <section class="qs-sec al-sec" aria-labelledby="qs-h-auto">
      <div class="al-head">
        <h3 class="qs-h" id="qs-h-auto">Auto</h3>
        <button type="button" class={`qs-switch${on ? " on" : ""}`} aria-pressed={on} aria-describedby="qs-auto-state" title="Switch the Look by time, display, window width, focused app or workspace" onClick={() => setAutoEnabled(!on)}>
          <span class="qs-knob" aria-hidden="true" /><span class="qs-sw-t">Auto</span>
        </button>
      </div>
      <AutoState idPrefix="qs-auto" />
      <RuleList idPrefix="qs-auto" />
    </section>
  );
}
