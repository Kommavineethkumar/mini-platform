// What draws the labels (labels.ts): the line under the header with a chip for each one on screen, which is the key to the colours and
// shows only the ones that are pressed; the button on an event that puts one on; the small form that makes one; and the window where
// they are renamed, recoloured and deleted. Everything here is this person's own, and says so once where a label is chosen.
import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Chip, Dialog, Empty, ErrorNote, Field, Icon, IconButton, MenuItem, MenuSep, Popover, RadioGroup, Spinner } from "@mini/kit";
import { COLOR_IDS, FULL, LABELS_MAX, LABEL_COLORS, UNLABELLED, addLabel, changeLabel, countLabels, labelById, nameProblem, nextColor, onlySaid, paint, putBack, removeLabel, toggled, type Kept, type Label, type LabelColor, type Only } from "./labels";
import type { Labels } from "./useLabels";

const explain = (e: unknown): string => (e instanceof Error ? e.message : String(e));
export const ONLY_YOU = "Only you see your labels, also on events you share.";

export const LabelDot = ({ label }: { label: Label | undefined }) => <span class={`label-dot${label ? "" : " none"}`} style={paint(label)} aria-hidden="true" />;
/** The label as a word with its colour, where there is room for it. */
export const LabelTag = ({ label }: { label: Label | undefined }) => (label ? <span class="label-tag" style={paint(label)}><LabelDot label={label} /><span class="sr-only">Label: </span><span class="t">{label.name}</span></span> : null);

// ------------------------------------------------------------------ making one, and changing one

function ColorPick({ value, onChange }: { value: LabelColor; onChange: (c: LabelColor) => void }) {
  return (
    <RadioGroup label="Colour" class="label-colors">
      {COLOR_IDS.map((c) => (
        // biome-ignore lint/a11y/useSemanticElements: a swatch with a check in it, and the group moves the focus
        <button key={c} type="button" role="radio" aria-checked={c === value} aria-label={LABEL_COLORS[c].name} title={LABEL_COLORS[c].name} class="label-color" style={paint({ color: c })} onClick={() => onChange(c)}>
          {c === value && <Icon name="check" size={14} />}
        </button>
      ))}
    </RadioGroup>
  );
}

/** A name and a colour. Enter in the name saves, as the button does. */
function LabelForm({ kept, label, does, onSave, onCancel }: { kept: Kept; /** The one that is changed; left out for a new one. */ label?: Label | undefined; does: string; onSave: (name: string, color: LabelColor) => Promise<unknown>; onCancel: () => void }) {
  const [name, setName] = useState(label?.name ?? "");
  const [color, setColor] = useState<LabelColor>(label?.color ?? nextColor(kept));
  const [tried, setTried] = useState(false), [failure, setFailure] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const problem = nameProblem(kept, name, label?.id);
  const shown: Label = { id: "", name: name.trim() || "Your label", color };
  // The name first, wherever the form came up.
  useLayoutEffect(() => { const at = box.current?.querySelector("input"); at?.focus({ preventScroll: true }); at?.select(); }, []);
  const save = async () => {
    if (busy) return;
    setTried(true); setFailure(null);
    if (problem) { box.current?.querySelector("input")?.focus(); return; }
    setBusy(true);
    try { await onSave(name, color); } catch (e) { setFailure(explain(e)); setBusy(false); }
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: hears Escape from the fields in it, as a dialog does
    <div ref={box} class="label-form" onKeyDown={(e) => { if (e.key === "Escape" && label) { e.preventDefault(); e.stopPropagation(); onCancel(); } }}>
      <Field label="Name" value={name} placeholder="Work, Family, Health" onInput={(v) => { setName(v); setFailure(null); }} onEnter={() => void save()} error={tried || (name.trim() && problem) ? problem ?? undefined : undefined} />
      <div><span class="lbl" aria-hidden="true">Colour</span><ColorPick value={color} onChange={setColor} /></div>
      {failure && <ErrorNote error={failure} />}
      <div class="label-form-foot">
        <LabelTag label={shown} /><span class="grow" />
        <Button size="sm" onClick={onCancel}>Cancel</Button>
        <Button size="sm" kind="primary" disabled={busy} onClick={() => void save()}>{does}</Button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ putting one on an event

/** Labels a list shows before "More labels…": with the rows under them a menu stays short. */
const FEW = 7;
export interface LabelRowsProps { labels: Labels; now: string | undefined; onPick: (label: string | null) => void; onNew: () => void; onManage?: (() => void) | undefined }
/** The rows of a menu: each label, none, and a new one. */
export function LabelRows({ labels: { kept }, now, onPick, onNew, onManage }: LabelRowsProps) {
  const [all, setAll] = useState(false);
  const list = all || kept.labels.length <= FEW + 1 ? kept.labels : kept.labels.filter((l, i) => i < FEW || l.id === now), rest = kept.labels.length - list.length;
  return <>
    {list.map((l) => <MenuItem key={l.id} check={l.id === now} onClick={() => onPick(l.id)}><span class="label-item"><LabelDot label={l} />{l.name}</span></MenuItem>)}
    {rest > 0 && <MenuItem icon="down" onClick={() => setAll(true)}>{`${rest} more labels`}</MenuItem>}
    {kept.labels.length > 0 && <MenuItem check={now === undefined} onClick={() => onPick(null)}><span class="label-item"><LabelDot label={undefined} />No label</span></MenuItem>}
    <MenuSep />
    <MenuItem icon="plus" disabled={kept.labels.length >= LABELS_MAX} sub={kept.labels.length >= LABELS_MAX ? `${LABELS_MAX} is the most` : undefined} onClick={onNew}>New label…</MenuItem>
    {onManage && kept.labels.length > 0 && <MenuItem icon="edit" onClick={onManage}>Edit labels…</MenuItem>}
  </>;
}
const FORM_WIDTH = 340;
/** The form for a new label where the menu stood. `onMade` hears its id once it is kept. */
export function NewLabel({ at, labels, does = "Add label", onMade, onClose }: { at: { x: number; y: number }; labels: Labels; does?: string; onMade: (id: string) => unknown; onClose: () => void }) {
  return (
    <Popover x={at.x} y={at.y} width={FORM_WIDTH} role="dialog" label="New label" onClose={onClose}>
      <LabelForm kept={labels.kept} does={does} onCancel={onClose} onSave={async (name, color) => {
        const id = crypto.randomUUID();
        await labels.change((k) => addLabel(k, { id, name, color }));
        await onMade(id);
        onClose();
      }} />
      <p class="label-note">{ONLY_YOU}</p>
    </Popover>
  );
}

/** The line of the event form. What is pressed is kept at once: a label is not a part of the event, so it never waits for Save. */
export function LabelField({ labels, now, onPick }: { labels: Labels; now: Label | undefined; onPick: (label: string | null) => unknown }) {
  const [at, setAt] = useState<{ x: number; y: number; form?: true } | null>(null), [failure, setFailure] = useState<string | null>(null);
  const button = useRef<HTMLSpanElement>(null), name = useId();
  const close = () => { setAt(null); button.current?.querySelector("button")?.focus({ preventScroll: true }); };
  const pick = (id: string | null) => { setFailure(null); return Promise.resolve(onPick(id)).catch((e) => setFailure(explain(e))); };
  if (labels.state === "failed") return <div class="kind-row"><span class="lbl">Label</span><span class="label-line"><span class="muted">Your labels could not be read.</span> <Button size="sm" kind="ghost" onClick={labels.retry}>Try again</Button></span></div>;
  return (
    <div class="kind-row label-row">
      <span class="lbl" id={name}>Label</span>
      <span class="label-line" ref={button}>
        <button type="button" class={`btn sm label-button${now ? " labelled" : ""}`} style={paint(now)} disabled={labels.state === "loading"} aria-haspopup="menu" aria-expanded={!!at && !at.form} aria-label={`Label: ${now?.name ?? "none"}`}
          onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(at ? null : { x: r.left, y: r.bottom + 4, ...(labels.kept.labels.length ? {} : { form: true as const }) }); }}>
          <LabelDot label={now} /><span class="t">{now?.name ?? (labels.kept.labels.length ? "No label" : "Add a label")}</span><Icon name="down" size={12} />
        </button>
        <span class="label-hint">Only you see it.</span>
      </span>
      {failure && <ErrorNote error={failure} />}
      {at && !at.form && <Popover x={at.x} y={at.y} width={240} label="Label" onClose={close}>
        <LabelRows labels={labels} now={now?.id} onPick={(id) => { close(); void pick(id); }} onNew={() => setAt({ ...at, form: true })} />
      </Popover>}
      {at?.form && <NewLabel at={at} labels={labels} does="Add and use" onMade={(id) => onPick(id)} onClose={close} />}
    </div>
  );
}

// ------------------------------------------------------------------ the line under the header

const CHIPS = 8;
export interface LabelLineProps {
  labels: Labels;
  /** The events on screen, one id for each time. */
  events: readonly string[];
  only: Only;
  onOnly: (only: Only) => void;
  onManage: () => void;
}
/** A chip for each label on screen. Pressing some shows only those. Not there while nothing on screen has a label. */
export function LabelLine({ labels: { kept }, events, only, onOnly, onManage }: LabelLineProps) {
  const [all, setAll] = useState(false);
  const counts = countLabels(kept, events), some = only.size > 0;
  // The events without a label are a choice once there is something to choose between.
  const listed = counts.filter((c) => only.has(c.id) || (c.count > 0 && (c.label || some)));
  const said = some ? `Showing only ${onlySaid(kept, only)}.` : "";
  const status = <p class="sr-only" role="status">{said}</p>;
  if (!listed.some((c) => c.label) && !some) return status;
  const shown = all || listed.length <= CHIPS + 1 ? listed : listed.filter((c, i) => i < CHIPS || only.has(c.id)), rest = listed.length - shown.length;
  return (
    <section class={`label-bar${some ? " some" : ""}`} aria-label="Your labels">
      {status}
      {shown.map(({ id, label, count }) => {
        const on = only.has(id), name = label?.name ?? "No label";
        return <Chip key={id || "none"} class={`label-chip${on ? " labelled" : ""}`} style={paint(label)} pressed={on} lead={<LabelDot label={label} />} count={count} label={`${name}, ${count} ${count === 1 ? "event" : "events"}`}
          title={on ? (only.size === 1 ? "Show every event again" : `Leave out ${id === UNLABELLED ? "events without a label" : name}`) : some ? `Show ${id === UNLABELLED ? "events without a label" : name} too` : `Show only ${name}`} onClick={() => onOnly(toggled(only, id))}>{name}</Chip>;
      })}
      {rest > 0 && <Chip expanded={false} onClick={() => setAll(true)}>{rest} more</Chip>}
      {some && <Button size="sm" kind="ghost" onClick={() => onOnly(new Set())}>Show all</Button>}
      <span class="grow" />
      <IconButton icon="tag" size={14} label="Edit labels" onClick={onManage} />
    </section>
  );
}

// ------------------------------------------------------------------ the window with all of them

export interface LabelsDialogProps {
  labels: Labels;
  /** On how many events here each label is, by its id; a series counts once. */
  used: ReadonlyMap<string, number>;
  /** Keeps the way back for the keys once the window is closed. */
  onUndo: (run: () => Promise<void>) => void;
  onClose: () => void;
}
export function LabelsDialog({ labels, used, onUndo, onClose }: LabelsDialogProps) {
  const { kept, state } = labels;
  const [editing, setEditing] = useState<string | null>(null);
  const [back, setBack] = useState<{ said: string; run: (() => Promise<void>) | null } | null>(null), [failure, setFailure] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null), goTo = useRef<string | null>(null), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // The keyboard goes back to the row that was changed, or to Undo after a delete.
  useLayoutEffect(() => {
    const to = goTo.current;
    if (!to) return;
    const at = list.current?.querySelector<HTMLElement>(to);
    if (at) { goTo.current = null; at.focus({ preventScroll: true }); at.scrollIntoView?.({ block: "nearest" }); }
  });
  const done = (said: string, undo: (k: Kept) => Kept, saidBack: string, focus: string) => {
    let once = false;
    const run = async () => {
      if (once) return;
      once = true;
      try { await labels.change(undo); if (alive.current) { goTo.current = focus; setFailure(null); setBack({ said: saidBack, run: null }); } }
      catch (e) { once = false; if (alive.current) setFailure(explain(e)); else throw e; }
    };
    setBack({ said, run });
    onUndo(run);
  };
  const row = (id: string) => `[data-label="${id}"] button`;
  const save = (was: Label) => async (name: string, color: LabelColor) => {
    await labels.change((k) => changeLabel(k, was.id, { name, color }));
    setFailure(null); setEditing(null); goTo.current = row(was.id);
    const renamed = name.trim() !== was.name, recoloured = color !== was.color;
    if (renamed || recoloured) done(renamed ? `Renamed ${was.name} to ${name.trim()}.` : `${was.name} is ${LABEL_COLORS[color].name.toLowerCase()} now.`,
      (k) => changeLabel(k, was.id, { name: was.name, color: was.color }), `${was.name} is as it was.`, row(was.id));
  };
  const remove = async (l: Label) => {
    const at = kept.labels.findIndex((x) => x.id === l.id), n = used.get(l.id) ?? 0;
    setFailure(null);
    try {
      await labels.change((k) => removeLabel(k, l.id));
      goTo.current = "[data-undo]";
      done(`Deleted ${l.name}.${n ? ` ${n === 1 ? "The event it was on stays" : `The ${n} events it was on stay`}, without a label.` : ""}`, (k) => putBack(k, l, at), `${l.name} is back${n ? ", on the events it was on" : ""}.`, row(l.id));
    } catch (e) { setFailure(explain(e)); }
  };
  const full = kept.labels.length >= LABELS_MAX;
  const body = (): ComponentChildren => {
    if (state === "loading") return <p class="muted" role="status"><Spinner /> Reading your labels…</p>;
    if (state === "failed") return <Empty icon="tag" title="Your labels could not be read" sub="They are still on this device." action={<Button onClick={labels.retry}>Try again</Button>} />;
    return <>
      {kept.labels.length === 0 && editing !== "" && <Empty icon="tag" title="No labels yet" sub="Give the parts of your week a name and a colour, then put them on events." action={<Button icon="plus" onClick={() => setEditing("")}>New label</Button>} />}
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
      {kept.labels.length > 0 && <ul role="list" class="label-list" aria-label="Your labels">
        {kept.labels.map((l) => (
          <li key={l.id} data-label={l.id}>
            {editing === l.id ? <LabelForm kept={kept} label={l} does="Save" onSave={save(l)} onCancel={() => { setEditing(null); goTo.current = row(l.id); }} /> : <>
              <LabelDot label={l} />
              <span class="label-name">{l.name}</span>
              <span class="label-used">{(used.get(l.id) ?? 0) === 0 ? "Not on an event here" : used.get(l.id) === 1 ? "1 event" : `${used.get(l.id)} events`}</span>
              <IconButton icon="edit" size={14} label={`Rename or recolour ${l.name}`} onClick={() => { setFailure(null); setEditing(l.id); }} />
              <IconButton icon="trash" size={14} label={`Delete ${l.name}`} onClick={() => void remove(l)} />
            </>}
          </li>
        ))}
      </ul>}
      {editing === "" ? <LabelForm key="new" kept={kept} does="Add label" onCancel={() => { setEditing(null); goTo.current = "[data-new] button"; }} onSave={async (name, color) => {
        const id = crypto.randomUUID();
        await labels.change((k) => addLabel(k, { id, name, color }));
        setFailure(null); setEditing(null); setBack({ said: `Added ${name.trim()}.`, run: null }); goTo.current = "[data-new] button";
      }} /> : kept.labels.length > 0 && <div data-new><Button icon="plus" disabled={full} onClick={() => { setFailure(null); setEditing(""); }}>New label</Button>{full && <p class="muted">{FULL}</p>}</div>}
    </>;
  };
  return (
    <Dialog title="Labels" sub={ONLY_YOU} width={460} onClose={onClose} footer={<><span class="grow" /><Button kind="primary" onClick={onClose}>Done</Button></>}>
      <div ref={list} class="labels-dialog">
        {body()}
        {failure && <ErrorNote error={failure} />}
        <div class={back ? "label-back" : "sr-only"} role="status">{back && <><span>{back.said}</span>{back.run && <button type="button" data-undo class="btn sm" onClick={() => void back.run?.()}>Undo</button>}</>}</div>
      </div>
    </Dialog>
  );
}
/** Whether a label is still there, for a choice made before it was deleted. */
export const known = (labels: Labels, id: string | undefined): Label | undefined => labelById(labels.kept, id);
