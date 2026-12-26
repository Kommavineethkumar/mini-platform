// Making or changing one button: what it does (one step or several, from any app), and how it looks. A new one starts with choosing what
// it does, and takes its name, picture and colour from that, so most people only press Save.
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Badge, Button, Checkbox, Dialog, Field, Icon, IconButton, LinkButton, MenuItem, MenuSep, Popover, Select } from "@mini/kit";
import { FieldInput } from "../ui/ActionSheet";
import { AppGlyph } from "../ui/bits";
import type { RemoteCtl } from "../ui/state";
import { categorizeActions, coerceForm, controllableApps, initialValues, schemaFields, type FormField, type FormValues } from "../model";
import type { RemoteActionSchema } from "../protocol";
import { Tile } from "./ButtonGrid";
import { Looks } from "./looks";
import {
  MAX_STEPS, NAME_MAX, actionStep, addButton, buttonOf, editButton, openStep, stepAsks, stepConfirm, stepInput, stepNow, stepSays, stepTitle, type ButtonPage, type PageButton, type Step,
} from "./model";
import type { Pages } from "./usePages";

/** Shown of a step's fields before "More details": the required ones, or with none the first few a person could fill in. */
const FIELDS_SHOWN = 3;
/** An id or a key, which is for programs to fill in. */
const FOR_IDS = /^(id|key)s?$|(Id|Ids|Key|Hash|Version)$/;
const FOUND_MAX = 30;

/** A step while it is being changed: what is typed is kept as typed until Save. */
interface Draft { key: number; step: Step; values: FormValues; errors: Record<string, string> }
let keys = 0;

const optional = (f: FormField): FormField => (f.type === "boolean" ? f : { ...f, required: false });
function draftOf(ctl: RemoteCtl, step: Step): Draft {
  const now = stepNow(step, ctl.snapshot.apps);
  const values = step.kind === "action" && now.ok && now.action ? initialValues(schemaFields(now.action.input), stepInput(step, now.action)) : {};
  return { key: ++keys, step, values, errors: {} };
}

/** The step with what was typed in it, or what is wrong with that. A field left empty is asked for when the button is pressed. */
function readDraft(ctl: RemoteCtl, d: Draft): { step: Step; errors: Record<string, string> } {
  const { step } = d, now = stepNow(step, ctl.snapshot.apps);
  if (step.kind === "open" || !now.ok || !now.action) return { step, errors: {} };
  const fields = schemaFields(now.action.input).filter((f) => !step.ask?.includes(f.key)).map(optional);
  const r = coerceForm(fields, d.values);
  if (!r.ok) return { step, errors: r.errors };
  const { input: _was, ...rest } = step;
  return { step: { ...rest, ...(Object.keys(r.input).length ? { input: r.input } : {}) }, errors: {} };
}

export function ButtonEditor({ ctl, pages, page, button, onClose, onDelete }: { ctl: RemoteCtl; pages: Pages; page: ButtonPage; button: PageButton | null; onClose: () => void; onDelete: (b: PageButton) => void }) {
  const [look, setLook] = useState<Omit<PageButton, "steps"> | null>(button);
  const [drafts, setDrafts] = useState<Draft[]>(() => (button?.steps ?? []).map((s) => draftOf(ctl, s)));
  const [picking, setPicking] = useState<{ at: number; swap: boolean } | null>(button ? null : { at: 0, swap: false });
  const [open, setOpen] = useState<number | null>(() => {
    // The one step of a button is what it is about; of several, the first that needs something.
    const broken = drafts.find((d) => !stepNow(d.step, ctl.snapshot.apps).ok);
    return broken?.key ?? (drafts.length === 1 ? drafts[0].key : null);
  });
  const [menu, setMenu] = useState<{ x: number; y: number; key: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [said, setSaid] = useState("");
  // A Save that found something wrong goes to the first field that needs a change.
  const wrongAt = useRef(false), form = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const bad = wrongAt.current && form.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    wrongAt.current = false;
    if (bad) bad.focus();
  }, [drafts, open]);
  // What was opened, so leaving asks only when something was changed.
  const typed = [look?.label, look?.icon, look?.tone, drafts.map((d) => [d.step, d.values])];

  const chosen = (step: Step) => {
    const d = draftOf(ctl, step), at = picking!;
    setDrafts((l) => (at.swap ? l.map((x, i) => (i === at.at ? d : x)) : [...l.slice(0, at.at), d, ...l.slice(at.at)]));
    if (!look) { const { steps: _s, ...rest } = buttonOf([step]); setLook(rest); }
    const now = stepNow(step, ctl.snapshot.apps);
    setOpen(step.kind === "action" && now.ok && schemaFields(now.action?.input).length ? d.key : null);
    if (look) setSaid(at.swap ? `Step ${at.at + 1} is now ${stepTitle(step)}.` : `${stepTitle(step)} is step ${at.at + 1} of ${drafts.length + 1}.`);
    setPicking(null);
  };
  const setDraft = (key: number, fn: (d: Draft) => Draft) => setDrafts((l) => l.map((d) => (d.key === key ? fn(d) : d)));
  const move = (i: number, to: number) => { setSaid(`${stepTitle(drafts[i].step)} is now step ${to + 1} of ${drafts.length}.`); setDrafts((l) => { const n = [...l], [d] = n.splice(i, 1); n.splice(to, 0, d); return n; }); };

  const save = async () => {
    if (!look || !drafts.length || saving) return;
    const read = drafts.map((d) => readDraft(ctl, d)), wrong = read.findIndex((r) => Object.keys(r.errors).length > 0);
    if (wrong >= 0) { wrongAt.current = true; setDrafts((l) => l.map((d, i) => ({ ...d, errors: read[i].errors }))); setOpen(drafts[wrong].key); return; }
    const next: PageButton = { ...look, label: look.label.replace(/\s+/g, " ").trim() || stepTitle(drafts[0].step).slice(0, NAME_MAX), steps: read.map((r) => r.step) };
    setSaving(true);
    pages.runs.close(next.id);
    const ok = await pages.change(button ? editButton(page.id, next) : addButton(page.id, next));
    setSaving(false);
    if (ok) onClose();
  };

  // Over the button it is for, whose fields stay as they are.
  const back = drafts.length ? () => setPicking(null) : undefined;
  const picker = picking && (
      <Dialog title={picking.swap ? "Choose another action" : drafts.length ? "Add a step" : "What should the button do?"} width={560} onClose={back ?? onClose} class="pg-dialog" first='input[type="search"]'
        footer={<Button kind="ghost" onClick={back ?? onClose}>{back ? "Back" : "Cancel"}</Button>}>
        <StepPicker ctl={ctl} onPick={chosen} />
      </Dialog>
  );
  if (!look) return picker;
  const shown: PageButton = { ...look, label: look.label || "Name", steps: drafts.map((d) => readDraft(ctl, d).step) };
  const at = menu ? drafts.findIndex((d) => d.key === menu.key) : -1;
  return (
    <>
    <Dialog title={button ? "Change button" : "New button"} width={680} onClose={onClose} typed={typed} class="pg-dialog" first=".pg-name input"
      footer={<>
        {button && <span class="pg-foot-start"><Button kind="ghost" icon="trash" onClick={() => { onClose(); onDelete(button); }}>Delete</Button></span>}
        <Button kind="ghost" onClick={onClose}>Cancel</Button>
        <Button kind="primary" disabled={saving} onClick={() => void save()}>{button ? "Save" : "Add button"}</Button>
      </>}>
      <div class="pg-edit" ref={form}>
        <div class="pg-edit-look">
          <div class="pg-preview pg-hue" data-tone={look.tone} aria-hidden="true"><Tile b={shown} ctl={ctl} /></div>
          <div class="pg-name"><Field label="Name" value={look.label} onInput={(v) => setLook({ ...look, label: [...v].slice(0, NAME_MAX).join("") })} onEnter={() => void save()} /></div>
        </div>
        <div class="pg-edit-looks">
          <Looks icon={look.icon} tone={look.tone} onIcon={(icon) => setLook({ ...look, icon })} onTone={(tone) => setLook({ ...look, tone })} />
        </div>
        <div class="pg-edit-does">
          <span class="field-label" id="pg-does">{drafts.length > 1 ? "What it does, in this order" : "What it does"}</span>
          <ol class="pg-steps-edit" aria-labelledby="pg-does">
            {drafts.map((d, i) => (
              <StepRow key={d.key} ctl={ctl} d={d} n={drafts.length > 1 ? i + 1 : 0} open={open === d.key} onOpen={() => setOpen(open === d.key ? null : d.key)}
                onDraft={(fn) => setDraft(d.key, fn)} onSwap={() => setPicking({ at: i, swap: true })}
                onMenu={(el) => { const r = el.getBoundingClientRect(); setMenu({ key: d.key, x: Math.max(8, r.right - 200), y: r.bottom + 4 }); }} />
            ))}
          </ol>
          {drafts.length < MAX_STEPS
            ? <Button size="sm" icon="plus" onClick={() => setPicking({ at: drafts.length, swap: false })}>Add a step</Button>
            : <p class="pg-lead">A button holds {MAX_STEPS} steps.</p>}
          {drafts.length > 1 && <p class="pg-lead">If a step does not work, the ones after it are not run.</p>}
          <p class="sr-only" role="status">{said}</p>
        </div>
      </div>
      {menu && at >= 0 && (
        <Popover role="menu" width={200} x={menu.x} y={menu.y} onClose={() => setMenu(null)} label={`More for ${stepTitle(drafts[at].step)}`}>
          {at > 0 && <MenuItem icon="up" onClick={() => { setMenu(null); move(at, at - 1); }}>Move up</MenuItem>}
          {at < drafts.length - 1 && <MenuItem icon="down" onClick={() => { setMenu(null); move(at, at + 1); }}>Move down</MenuItem>}
          <MenuItem icon="sync" onClick={() => { setMenu(null); setPicking({ at, swap: true }); }}>Choose another action…</MenuItem>
          {drafts.length > 1 && <><MenuSep /><MenuItem icon="trash" danger onClick={() => { const n = drafts.length - 1; setMenu(null); setSaid(`${stepTitle(drafts[at].step)} was taken out. ${n === 1 ? "1 step is" : `${n} steps are`} left.`); setDrafts((l) => l.filter((_, i) => i !== at)); }}>Take out</MenuItem></>}
        </Popover>
      )}
    </Dialog>
    {picker}
    </>
  );
}

function StepRow({ ctl, d, n, open, onOpen, onDraft, onSwap, onMenu }: { ctl: RemoteCtl; d: Draft; n: number; open: boolean; onOpen: () => void; onDraft: (fn: (d: Draft) => Draft) => void; onSwap: () => void; onMenu: (el: HTMLElement) => void }) {
  const apps = ctl.snapshot.apps, { step } = d, now = stepNow(step, apps);
  const app = apps.find((a) => a.id === step.appId), action = now.ok ? now.action : undefined;
  const fields = useMemo(() => schemaFields(action?.input), [action]);
  const id = `pg-step-${d.key}`, can = fields.length > 0 || !now.ok;
  const read = readDraft(ctl, d).step;
  const text = (
    <>
      <AppGlyph app={app} size={18} via={ctl.via} />
      <span class="act-text"><strong>{stepTitle(step)}</strong><span class="muted">{now.ok ? stepSays(read, apps) : "Needs a change"}</span></span>
      {can && <Icon name={open ? "up" : "down"} size={14} />}
    </>
  );
  return (
    <li class="pg-step" data-open={open && can ? "" : undefined} data-broken={now.ok ? undefined : ""}>
      <div class="pg-step-row">
        {n > 0 && <span class="pg-step-n num" aria-hidden="true">{n}</span>}
        {can ? <button type="button" class="pg-step-head" aria-expanded={open} aria-controls={id} onClick={onOpen}>{text}</button> : <div class="pg-step-head">{text}</div>}
        <IconButton icon="more" size={14} label={`More for ${stepTitle(step)}`} haspopup="menu" onClick={(e) => onMenu(e.currentTarget as HTMLElement)} />
      </div>
      {open && can && (
        <div id={id} class="pg-step-body">
          {!now.ok ? (
            <p class="pg-broken">{now.why}{" "}
              {now.next && step.kind === "action" ? <LinkButton size="inline" onClick={() => onDraft(() => draftOf(ctl, { ...step, actionId: now.next!.id, title: now.next!.title }))}>Use “{now.next.title}”</LinkButton>
                : <LinkButton size="inline" onClick={onSwap}>Choose another action</LinkButton>}
            </p>
          ) : <StepFields fields={fields} d={d} onDraft={onDraft} asks={read.kind === "action" && action ? stepAsks(read, action) : []} />}
        </div>
      )}
      {now.ok && action && stepConfirm(now.app, action) && <p class="pg-note"><Icon name="info" size={12} />{action.sideEffect === "destructive" ? "Asks you first, because it can't be undone." : action.sideEffect === "external" ? "Asks you first, because it reaches outside Mini." : "Asks you first."}</p>}
    </li>
  );
}

function StepFields({ fields, d, onDraft, asks }: { fields: FormField[]; d: Draft; onDraft: (fn: (d: Draft) => Draft) => void; asks: string[] }) {
  if (d.step.kind !== "action") return null;
  const ask = d.step.ask ?? [];
  const filled = (f: FormField) => { const v = d.values[f.key]; return ask.includes(f.key) || (f.type === "boolean" ? v === true && f.default !== true : !!v && v !== String(f.default ?? "")); };
  const need = fields.filter((f) => f.required), first = need.length ? need : fields.filter((f) => !FOR_IDS.test(f.key)).slice(0, FIELDS_SHOWN);
  const rest = fields.filter((f) => !first.includes(f));
  const row = (f: FormField) => {
    const asked = ask.includes(f.key);
    return (
      <div key={f.key} class="pg-in">
        {asked ? <><span class="field-label">{f.title}</span><p class="pg-asked muted">You fill this in when you press the button.</p></>
          : <FieldInput f={f} value={d.values[f.key]} error={d.errors[f.key]} onChange={(v) => onDraft((x) => { const { [f.key]: _e, ...errors } = x.errors; return { ...x, errors, values: { ...x.values, [f.key]: v } }; })} />}
        <Checkbox size="sm" checked={asked} label={<>Ask each time<span class="sr-only"> for {f.title}</span></>} onChange={(on) => onDraft((x) => (x.step.kind === "action" ? { ...x, step: { ...x.step, ask: on ? [...ask, f.key] : ask.filter((k) => k !== f.key) } } : x))} />
        {!asked && f.required && asks.includes(f.key) && <p class="pg-asked muted">Left empty, it is asked for each time.</p>}
      </div>
    );
  };
  return (
    <>
      {first.map(row)}
      {rest.length > 0 && <details class="set-disc" open={rest.some(filled) || rest.some((f) => d.errors[f.key]) || undefined}><summary>More details</summary><div class="pg-step-body">{rest.map(row)}</div></details>}
    </>
  );
}

// ---------------------------------------------------------------- choosing an action

type Found = { key: string; step: Step; title: string; says?: string; effect: RemoteActionSchema["sideEffect"]; app: ReturnType<typeof controllableApps>[number] };

function StepPicker({ ctl, onPick }: { ctl: RemoteCtl; onPick: (s: Step) => void }) {
  const apps = useMemo(() => [...controllableApps(ctl.snapshot)].filter((a) => a.views.length || a.actions.length).sort((a, b) => a.name.localeCompare(b.name)), [ctl.snapshot.apps]);
  const [appId, setAppId] = useState(() => ctl.target.app?.id ?? apps[0]?.id ?? "");
  const [query, setQuery] = useState("");
  const [every, setEvery] = useState(false);
  const all = useMemo(() => new Map(apps.map((app) => [app.id, [
    ...(app.views.length ? [{ key: `open:${app.id}`, step: openStep(app), title: `Open ${app.name}`, says: "Brings the app to the front.", effect: "local" as const, app }] : []),
    ...categorizeActions(app, {}).all.map((a) => ({ key: a.id, step: actionStep(app, a), title: a.title, says: a.description, effect: a.sideEffect, app })),
  ] satisfies Found[]])), [apps]);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const rank = (f: Found) => { const t = f.title.toLowerCase(); return words.every((w) => t.includes(w)) ? (t.startsWith(words[0]) ? 0 : 1) : 2; };
  const found: Found[] = words.length
    ? [...all.values()].flat().filter((f) => { const text = `${f.title} ${f.app.name} ${f.says ?? ""}`.toLowerCase(); return words.every((w) => text.includes(w)); }).sort((a, b) => rank(a) - rank(b))
    : all.get(appId) ?? [];
  const listed = every ? found : found.slice(0, FOUND_MAX);
  return (
    <div class="pg-pick">
      <div class="pg-pick-top">
        <Field icon="search" ariaLabel="Search every app" placeholder="Search every app" value={query} onInput={(v) => { setQuery(v); setEvery(false); }} />
        {!words.length && <Select ariaLabel="App" value={appId} options={apps.map((a) => ({ value: a.id, label: a.name }))} onChange={(v) => { setAppId(v); setEvery(false); }} />}
      </div>
      <p class={found.length ? "sr-only" : "act-none"} role="status">{words.length || !found.length ? (found.length ? `${found.length} found` : "Nothing found. Try another word.") : ""}</p>
      <ul class="pg-found">
        {listed.map((f) => (
          <li key={f.key}>
            <button type="button" onClick={() => onPick(f.step)}>
              <AppGlyph app={f.app} size={18} via={ctl.via} />
              <span class="act-text"><strong>{f.title}</strong><span class="muted">{words.length ? `${f.app.name}${f.says ? ` · ${f.says}` : ""}` : f.says}</span></span>
              {f.effect === "destructive" ? <Badge kind="danger">Can't be undone</Badge> : f.effect === "external" ? <Badge>Reaches outside Mini</Badge> : null}
            </button>
          </li>
        ))}
      </ul>
      {listed.length < found.length && <Button size="sm" onClick={() => setEvery(true)}>Show all {found.length}</Button>}
    </div>
  );
}
