// The person's own rules, at the top of "Your rules" (Hooks.tsx): a box to write one in plain words, what Mini will do about it
// before it is saved, and each rule with its switch and when it was last used. The parts Mini checks can be set by hand too,
// which is how a rule in any language gets a check (docs/dev/SIMPLE_FIRST.md: closed until somebody wants it).
import { Button, Checkbox, Chip, ErrorNote, Field, Icon, IconButton, Segmented, Select, SettingRow, TextArea, Toggle, ago, textPx, useFieldId } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { AGENT_APP_ID } from "../core/types";
import { isAddress, withoutAddress } from "../core/person-rule-people";
import { readRule, checkWords, languagesRead, moneyOf, typedClock, type AppName } from "../core/person-rule-words";
import { moneyWords } from "../core/money-words";
import { RULE_KINDS, RULE_LIMITS, type PersonRule, type RuleCheck, type RuleKind, type RuleOutcome, type RuleUse, type RuleWhen } from "../core/person-rules";
import { clock } from "./bots/lookWords";
import type { Controller, UiState } from "./controller";

const small = { fontSize: textPx(12.5) };
const STARTERS = ["Never book before 10", "Ask me before you delete anything", "Never send messages after 9 pm"];
const KIND_LABEL: Record<RuleKind, string> = { book: "Books something", send: "Sends or posts something", pay: "Pays for something", delete: "Deletes something", install: "Installs something", change: "Changes something", open: "Opens or changes something" };
const DAY_LABEL = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_NAME = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const LAST: Record<RuleOutcome, string> = { stopped: "stopped a step", asked: "asked you first", followed: "the agent kept to it" };
export const LOOSER = "A rule can only make the agent more careful. To be asked less often, change how it works beside the message box.";
const READ_ONLY = "Mini can't check this one, so nothing stops a step. The agent reads it each time and tries to keep to it.";
/** For words in a language no list of Mini's knows. */
const unread = () => `Mini can't read this language yet, so it checks nothing. The agent reads the rule each time and tries to keep to it. Mini reads ${languagesRead()}.`;

/** The apps a rule can name: the ones the agent has steps in. */
export function ruleApps(actions: UiState["actions"]): AppName[] {
  const seen = new Map<string, string>();
  for (const a of actions ?? []) if (a.appId && a.appName && a.appId !== AGENT_APP_ID && !a.id.startsWith("platform.")) seen.set(a.appId, a.appName);
  return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
}

/** "Used 3 times, last 2 h ago: stopped a step." */
export const useWords = (u: RuleUse | undefined): string => (u ? `Used ${u.times === 1 ? "once" : `${u.times} times`}, last ${ago(u.at).replace("Just", "just")}: ${LAST[u.outcome]}` : "Not used yet");


/** The parts of a check, by hand. `value` undefined: the agent only reads the rule. */
function CheckParts({ onBad, value, onChange, apps, disabled }: { /** A part cannot be read, so the rule is not saved yet. */ onBad: (bad: boolean) => void; value: RuleCheck | undefined; onChange: (c: RuleCheck | undefined) => void; apps: AppName[]; disabled: boolean }) {
  const [people, setPeople] = useState(value?.people?.join(", ") ?? "");
  const [sites, setSites] = useState(value?.sites?.join(", ") ?? "");
  const [over, setOver] = useState(value?.over === undefined ? "" : value.cur ? moneyWords(value.over, value.cur) : String(value.over));
  const set = (patch: Partial<RuleCheck>) => { if (value) onChange({ ...value, ...patch }); };
  const list = (v: string) => { const l = [...new Set(v.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean))].slice(0, RULE_LIMITS.names); return l.length ? l : undefined; };
  const w = value?.when;
  const setWhen = (patch: Partial<RuleWhen>) => {
    const next = { ...w, ...patch };
    const start = next.from ?? 0, end = next.to ?? 1440, days = next.days?.length ? next.days : undefined;
    const timed = (start > 0 || end < 1440) && start !== end;
    set({ when: timed || days ? { ...(days ? { days } : {}), ...(timed ? { from: start, to: end } : {}), ...(next.only ? { only: true as const } : {}) } : undefined });
  };
  // An edge at the start or the end of the day is no edge the person set.
  const [from, setFrom] = useState(w?.from ? clock(w.from) : "");
  const [to, setTo] = useState(w?.to === undefined || w.to === 1440 ? "" : clock(w.to));
  const bad = [from, to].some((v) => v.trim() && typedClock(v) === undefined) || (!!from.trim() && typedClock(from) === typedClock(to));
  const badMoney = value?.kind === "pay" && !!over.trim() && !moneyOf(over);
  useEffect(() => onBad(bad || badMoney), [bad, badMoney]);
  const chosen = value?.apps ?? [];
  const id = useFieldId("rule");
  const whom = value?.kind === "send" || value?.kind === "book";
  return (
    <div class="yr-parts">
      <Select<RuleKind | "none"> label="Check when the agent" value={value?.kind ?? "none"} disabled={disabled}
        options={[{ value: "none", label: "Nothing: the agent only reads it" }, ...RULE_KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))]}
        onChange={(k) => { if (k === "none") onChange(undefined); else { const { people: p, othersOnly, over: o, cur, ...rest } = value ?? { then: "stop" as const }; onChange({ ...rest, kind: k, ...(k === "send" || k === "book" ? { ...(p ? { people: p } : {}), ...(othersOnly ? { othersOnly } : {}) } : {}), ...(k === "pay" && o !== undefined ? { over: o, ...(cur ? { cur } : {}) } : {}) }); } }} />
      {value && <>
        <Segmented kind="choice" label="What Mini does" value={value.then} onChange={(then) => set({ then })} items={[{ value: "stop", label: "Stop it" }, { value: "ask", label: "Ask me first" }]} />
        <fieldset class="yr-when" disabled={disabled}>
          <legend class="lbl">Days and times (none: always)</legend>
          <div class="hk-row">
            {DAY_LABEL.map((d, i) => { const on = !!w?.days?.includes(i); return <Chip key={d} size="sm" pressed={on} label={DAY_NAME[i]} onClick={() => setWhen({ days: on ? w?.days?.filter((x) => x !== i) : [...(w?.days ?? []), i].sort() })}>{d}</Chip>; })}
          </div>
          <div class="hk-row">
            <Field label="From" width={120} value={from} placeholder="Start of day" invalid={bad} describedBy={`${id}-time`} onInput={(v) => { setFrom(v); setWhen({ from: typedClock(v) }); }} />
            <Field label="To" width={120} value={to} placeholder="End of day" invalid={bad} describedBy={`${id}-time`} onInput={(v) => { setTo(v); setWhen({ to: typedClock(v) || undefined }); }} />
          </div>
          <div id={`${id}-time`} class={bad ? "muted" : "visually-hidden"} role="status" style={small}>{bad && "Write two different times, like 9:30 am or 18:00."}</div>
          {w && <Segmented kind="choice" label="Which times these are" value={w.only ? "only" : "not"} onChange={(v) => setWhen({ only: v === "only" ? true : undefined })} items={[{ value: "not", label: "Not at these times" }, { value: "only", label: "Only at these times" }]} />}
        </fieldset>
        {whom && <>
          <Field label={value.kind === "book" ? "With these people" : "To these people"} value={people} disabled={disabled} placeholder="Sam, Priya <priya@example.com>" hint="With their address, like the second one, Mini knows which are theirs. Without it, Mini asks you about each it does not know."
            onInput={(v) => { setPeople(v); const p = list(v); set({ people: p, ...(p ? {} : { othersOnly: undefined }) }); }} />
          {value.people && <Checkbox size="sm" checked={!!value.othersOnly} onChange={(on) => set({ othersOnly: on ? true : undefined })} label="Everyone but them" />}
        </>}
        {value.kind === "pay" && <Field label="Only above this amount" invalid={badMoney} describedBy={`${id}-money`} value={over} disabled={disabled} placeholder="$50" hint="With its currency. Mini asks you when a price is in another one." onInput={(v) => { setOver(v); const m = moneyOf(v); if (m || !v.trim()) set({ over: m?.over, cur: m?.cur }); }} />}
        {value.kind === "pay" && <div id={`${id}-money`} class={badMoney ? "muted" : "visually-hidden"} role="status" style={small}>{badMoney && "Write an amount, like $50 or 50 EUR."}</div>}
        <div>
          <Select label="In this app" value="" placeholder="Any app" disabled={disabled} options={[{ value: "", label: chosen.length ? "Add another app" : "Any app" }, ...apps.filter((a) => !chosen.some((x) => x.id === a.id)).map((a) => ({ value: a.id, label: a.name }))]}
            onChange={(id) => { const a = apps.find((x) => x.id === id); if (a) set({ apps: [...chosen, a].slice(0, RULE_LIMITS.names) }); }} />
          {chosen.length > 0 && <div class="hk-row" style={{ marginTop: "var(--sp-1)" }}>{chosen.map((a) => <Chip key={a.id} size="sm" removeLabel={`Take out ${a.name}`} onRemove={() => { const rest = chosen.filter((x) => x.id !== a.id); set({ apps: rest.length ? rest : undefined }); }}>{a.name}</Chip>)}</div>}
        </div>
        {value.kind !== "book" && value.kind !== "delete" && value.kind !== "install" && <Field label="On this website" value={sites} disabled={disabled} placeholder="example.com" onInput={(v) => { setSites(v); set({ sites: list(v)?.map((x) => x.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "")) }); }} />}
      </>}
    </div>
  );
}

const clean = (c: RuleCheck | undefined): RuleCheck | undefined => (c ? JSON.parse(JSON.stringify(c)) as RuleCheck : undefined);
const same = (a: RuleCheck | undefined, b: RuleCheck | undefined) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function RuleForm({ rule, start, starters, apps, busy, onSave, onCancel }: { rule?: PersonRule; start?: string; starters?: boolean; apps: AppName[]; busy: boolean; onSave: (r: { id?: string; text: string; check?: RuleCheck }) => Promise<boolean>; onCancel?: () => void }) {
  const [text, setText] = useState(rule?.text ?? start ?? "");
  const box = useRef<HTMLDivElement>(null);
  const reading = useMemo(() => readRule(text, apps), [text, apps]);
  const read = reading.is === "check" ? reading.check : undefined;
  /** Set once the person chose the parts themselves; from then on their words do not change them. */
  const [own, setOwn] = useState<{ check?: RuleCheck; /** Only addresses were added to what was read: other words are read afresh. */ found?: true } | undefined>(() => (rule && !same(rule.check, readRule(rule.text, apps).is === "check" ? (readRule(rule.text, apps) as { check: RuleCheck }).check : undefined) ? { check: rule.check } : undefined));
  const [parts, setParts] = useState(!!own);
  const [bad, setBad] = useState(false);
  const check = own ? own.check : read;
  // The parts are drawn again when other words are read, and stay as they are once the person sets them.
  const shape = useRef("");
  if (!own) shape.current = JSON.stringify(read ?? null);
  const typed = !!text.trim();
  // A name alone does not say which address is theirs, so Mini would ask about each one it does not know.
  const lacks = check?.people && (check.kind === "send" || check.kind === "book") ? withoutAddress(check.people) : [];
  const [address, setAddress] = useState<string>();
  const atBox = useRef<HTMLDivElement>(null);
  const asks = address !== undefined;
  useEffect(() => { if (asks) atBox.current?.querySelector("input")?.focus(); }, [asks]);
  const at = (address ?? "").trim(), fits = isAddress(at);
  const addAddress = () => {
    if (!fits || !check || !lacks[0]) return;
    setOwn({ check: clean({ ...check, people: (check.people ?? []).map((p) => (p === lacks[0] ? `${p} <${at}>` : p)) }), found: true });
    setAddress(undefined);
  };
  const looser = reading.is === "looser";
  useEffect(() => { if (rule || start) box.current?.querySelector("textarea")?.focus(); }, []);
  const save = async () => {
    if (!typed || looser || busy || (bad && parts)) return;
    if (await onSave({ ...(rule ? { id: rule.id } : {}), text, ...(check ? { check: clean(check) } : {}) }) && !rule) { setText(""); setOwn(undefined); setParts(false); }
  };
  return (
    <form class="yr-form" aria-label={rule ? "Change this rule" : "Write a rule"} onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div ref={box} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing && (e.target as HTMLElement).tagName === "TEXTAREA") { e.preventDefault(); void save(); } }}>
        <TextArea label={rule ? "Your rule" : "Write a rule"} rows={2} value={text} onInput={(v) => { setText(v); setAddress(undefined); if (own?.found) setOwn(undefined); }} maxLength={RULE_LIMITS.text} disabled={busy} placeholder="Never book before 10" />
      </div>
      {!typed && !rule && starters && <div class="hk-row" role="group" aria-label="Examples">{STARTERS.map((t) => <Chip key={t} size="sm" onClick={() => { setText(t); box.current?.querySelector("textarea")?.focus(); }}>{t}</Chip>)}</div>}
      {typed && <div role="status" class="yr-reads"><Icon name={looser ? "warn" : check ? "shield" : "agent"} size={14} /><span>{looser ? LOOSER : check ? checkWords(check, clock) : reading.is === "words" && reading.unread ? unread() : READ_ONLY}</span></div>}
      {check && lacks.length > 0 && (address === undefined
        ? <div class="hk-row"><Button size="sm" kind="ghost" icon="user" disabled={busy} onClick={() => setAddress("")}>{`Add ${lacks[0]}'s address`}</Button></div>
        : <div ref={atBox} class="hk-row yr-at" onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing && (e.target as HTMLElement).tagName === "INPUT") { e.preventDefault(); addAddress(); } }}>
            <Field label={`${lacks[0]}'s email address or number`} value={address} disabled={busy} placeholder="name@example.com" onInput={setAddress} />
            <Button size="sm" disabled={busy || !fits} onClick={addAddress}>Add</Button></div>)}
      {typed && !looser && (
        <details class="ag-fold" open={parts || undefined} onToggle={(e) => setParts(e.currentTarget.open)}>
          <summary>Set what Mini checks</summary>
          {parts && <CheckParts key={shape.current} onBad={setBad} value={check} apps={apps} disabled={busy} onChange={(c) => setOwn({ check: clean(c) })} />}
        </details>
      )}
      {(typed || rule) && (
        <div class="hk-row">
          <span style={{ flex: 1 }} />
          {(rule || typed) && <Button size="sm" disabled={busy} onClick={() => { if (rule) onCancel?.(); else { setText(""); setOwn(undefined); setParts(false); } }}>Cancel</Button>}
          <Button size="sm" kind="primary" type="submit" disabled={busy || !typed || looser || (bad && parts)}>{rule ? "Save rule" : "Add rule"}</Button>
        </div>
      )}
    </form>
  );
}

export interface RuleListProps { c: Controller; s: UiState; rules: PersonRule[]; uses: Record<string, RuleUse>; onRules: (r: PersonRule[]) => void }

export function RuleList({ c, s, rules, uses, onRules }: RuleListProps) {
  const apps = useMemo(() => ruleApps(s.actions), [s.actions]);
  const [editing, setEditing] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [said, setSaid] = useState("");
  const [gone, setGone] = useState<{ rule: PersonRule; at: number }>();
  /** Words brought from a message or a note; the box takes them once. */
  const [start] = useState(s.ruleDraft);
  useEffect(() => { if (s.ruleDraft) c.set({ ruleDraft: undefined }); }, []);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  const running = !!s.session.running;
  const act = async (work: () => Promise<PersonRule[]>, words: string): Promise<boolean> => {
    if (busy) return false;
    setBusy(true); setError(undefined); setSaid(""); setGone(undefined);
    try { const next = await work(); if (live.current) { onRules(next); setSaid(running ? `${words} It counts from your next message.` : words); } return true; }
    catch (e) { if (live.current) setError(e instanceof Error && e.message ? e.message : "Could not save that. Nothing was changed."); return false; }
    finally { if (live.current) setBusy(false); }
  };
  return (
    <section aria-label="Rules you wrote" class="hk-sheet">
      <RuleForm key="new" start={start} starters={!rules.length} apps={apps} busy={busy} onSave={(r) => act(() => c.rules.save(r), r.check ? "Rule added." : "Rule added. Mini can't check it, so only the agent keeps to it.")} />
      {error && <ErrorNote error={error} />}
      <div role="status" class={said ? "muted hk-row" : "visually-hidden"} style={small}>{said}
        {gone && <Button size="sm" onClick={() => { const g = gone; void act(() => c.rules.putBack(g.rule, g.at), "Rule is back."); }}>Undo</Button>}</div>
      {rules.length > 0 && (
        <ul class="hk-list">
          {rules.map((r, i) => (
            <li key={r.id}>
              {editing === r.id
                ? <div class="yr-edit">
                    <RuleForm rule={r} apps={apps} busy={busy} onCancel={() => setEditing(undefined)} onSave={async (next) => { const ok = await act(() => c.rules.save(next), "Rule saved."); if (ok) setEditing(undefined); return ok; }} />
                    <Button size="sm" kind="ghost" icon="trash" disabled={busy} onClick={() => void act(() => c.rules.remove(r.id), "Rule removed.").then((ok) => { if (ok && live.current) { setEditing(undefined); setGone({ rule: r, at: i }); } })}>Remove this rule</Button>
                  </div>
                : <SettingRow first={i === 0} title={<span class={r.on ? undefined : "muted"}>{r.text}</span>}
                    sub={<>{r.on ? (r.check ? checkWords(r.check, clock) : "Mini can't check this one. The agent reads it and tries to keep to it.") : "Paused. The agent does not see it."}<br />{useWords(uses[r.id])}</>}
                    control={<span class="hk-row" style={{ flexWrap: "nowrap" }}>
                      <IconButton icon="edit" size={14} label={`Change the rule ${r.text}`} disabled={busy} onClick={() => setEditing(r.id)} />
                      <Toggle label={`Use the rule ${r.text}`} on={r.on} disabled={busy} onChange={(on) => void act(() => c.rules.turn(r.id, on), on ? "Rule on." : "Rule paused.")} />
                    </span>} />}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
