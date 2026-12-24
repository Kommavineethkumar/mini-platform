// "Start a recipe when something happens" (Labs, `labsWhen`; docs/design/recipes-when.md) in the routine's sheet: what starts
// it, the few things each kind needs, its inputs filled from what happened, and the whole of it as one sentence. The words and
// the rules are in ../when.ts and ../whenFire.ts.
import { Button, Field, Icon, IconButton, Radio, Segmented, Select } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { KNOWN_EVENTS, type Recipe, eventLabel } from "../core";
import { BEFORE_CHOICES, DOWNLOAD_EVENT, type When, cleanWhen, fillValue, filledBy, fillsFor, kindWords, whenWords } from "../when";
import { usesOneFile } from "../whenFire";
import type { StartWhen } from "../ready/starts";
import { explain } from "./api";
import { InputsForm } from "./Detail";
import { focusFell } from "./focus";
import { EventTrigger } from "./parts";

type On = When["on"];
const KINDS: { on: On; icon: string; label: string; sub: string }[] = [
  { on: "file", icon: "folder", label: "A file arrives", sub: "In a folder of this workspace" },
  { on: "meeting", icon: "cal", label: "An event starts soon", sub: "On your Schedule" },
  { on: "download", icon: "download", label: "A download finishes", sub: "In the Browser" },
  { on: "app", icon: "zap", label: "Something in an app", sub: "Like a task given to a bot" },
];
export const iconOf = (on: On) => KINDS.find((k) => k.on === on)?.icon ?? "zap";
/** A finished download has a card of its own. */
const APP_EVENTS = KNOWN_EVENTS.filter((e) => e !== DOWNLOAD_EVENT);

/** `when`: what is kept, or what a ready-made one begins with (its folder is not chosen yet). */
export function useWhenFields(when?: StartWhen) {
  const [byEvent, setByEvent] = useState(!!when);
  const [on, setOn] = useState<On>(when?.on ?? "file");
  const [folder, setFolder] = useState<string | undefined>(when?.on === "file" ? when.folder : undefined);
  const [before, setBefore] = useState(when?.on === "meeting" ? when.before : 10);
  const [event, setEvent] = useState(when?.on === "app" ? when.event : "");
  // Kept for each kind: "*.pdf" says nothing about an event's title.
  const [names, setNames] = useState<Partial<Record<On, string>>>(when && when.on !== "app" && when.match ? { [when.on]: when.match } : {});
  const match = names[on] ?? "";
  return {
    byEvent, setByEvent, on, setOn, folder, setFolder, before, setBefore, event, setEvent, match,
    setMatch: (v: string) => setNames((n) => ({ ...n, [on]: v })),
    /** What to keep, or what is missing, in words. */
    when: cleanWhen({ on, folder, before, event, match }),
    all: [byEvent, on, folder, before, event, names],
  };
}
export type WhenState = ReturnType<typeof useWhenFields>;

/** The sentence while something is still missing. */
const wordsOf = (w: WhenState): string =>
  typeof w.when !== "string" ? whenWords(w.when, eventLabel) : w.on === "file" ? `When ${kindWords(w.match)} arrives in a folder you choose` : "When something happens in an app";

/** The inputs that suit what starts it now: a file goes into the recipe's one file input by itself, and what no longer fits is cleared. */
export function refill(recipe: Recipe, values: Record<string, string>, on: On | undefined): Record<string, string> {
  const out = { ...values };
  for (const i of recipe.inputs) {
    const field = filledBy(out[i.name]);
    if (field && !(on && fillsFor(on, i.type).some((f) => f.field === field))) out[i.name] = i.default ?? "";
  }
  const paths = recipe.inputs.filter((i) => i.type === "path"), one = paths[0];
  if (on === "file" && one && paths.length === 1 && ["", one.default?.trim()].includes((out[one.name] ?? "").trim())) out[one.name] = fillValue("path");
  return out;
}

export function StartsChoice({ w, onStart }: { w: WhenState; /** What starts it changed: undefined for a time. */ onStart: (on: On | undefined) => void }) {
  return (
    <div>
      <div class="lbl">Starts</div>
      <Segmented<"time" | "event"> label="Starts" kind="choice" value={w.byEvent ? "event" : "time"} onChange={(v) => { w.setByEvent(v === "event"); onStart(v === "event" ? w.on : undefined); }}
        items={[{ value: "time", label: "At a time" }, { value: "event", label: "When something happens" }]} />
    </div>
  );
}

const beforeLabel = (m: number) => (m === 0 ? "When it starts" : m === 60 ? "An hour before" : `${m} minutes before`);

/** `start`: a ready-made one. What starts it is settled, so only what is left to choose shows. */
export function WhenFields({ w, onStart, start }: { w: WhenState; onStart: (on: On) => void; start?: { folder?: string } }) {
  const choices: readonly number[] = (BEFORE_CHOICES as readonly number[]).includes(w.before) ? BEFORE_CHOICES : [...BEFORE_CHOICES, w.before].sort((a, b) => a - b);
  return (
    <>
      {!start && <div class="wh-kinds" role="radiogroup" aria-label="What starts it">
        {KINDS.map((k) => (
          <div key={k.on} class="wh-kind" data-on={w.on === k.on ? "" : undefined}>
            <Radio name="wh-kind" checked={w.on === k.on} onChange={() => { w.setOn(k.on); onStart(k.on); }} label={<span class="wh-kind-l"><Icon name={k.icon} size={14} color="var(--muted)" />{k.label}</span>} sub={k.sub} />
          </div>
        ))}
      </div>}
      {w.on === "file" && <FolderField value={w.folder} onChange={w.setFolder} first={!!start} suggest={start?.folder} />}
      {w.on === "meeting" && <Select<string> label="How long before" value={String(w.before)} onChange={(v) => w.setBefore(Number(v))} options={choices.map((m) => ({ value: String(m), label: beforeLabel(m) }))} />}
      {w.on === "app" && <EventTrigger needed value={w.event} onChange={w.setEvent} events={APP_EVENTS} />}
    </>
  );
}

/** "Only files named", under More options: most routines take whatever comes. */
export function WhenMatch({ w }: { w: WhenState }) {
  if (w.on === "app") return null;
  return w.on === "meeting"
    ? <Field label="Only events named" value={w.match} onInput={w.setMatch} placeholder="Any event" hint="Part of the title, like standup. Put a comma between several." />
    : <Field label="Only files named" value={w.match} onInput={w.setMatch} placeholder="Any file" hint="Part of the name, or *.pdf for every PDF. Put a comma between several." />;
}

const FILES_APP = "dev.mini.files";
type Listed = { path: string; name: string }[];
/** Why the folders can't be shown, and whether Files is where to put it right. */
export function folderProblem(e: unknown, at: string): { text: string; files?: boolean } {
  const x = (e ?? {}) as { code?: string; message?: string; detail?: { reason?: string; detail?: { reason?: string } } };
  if ([x.detail?.reason, x.detail?.detail?.reason].includes("no_workspace_folder") || /no folder is available for this app/i.test(x.message ?? "")) return { text: "This workspace has no folder yet. Choose one in Files, then come back here.", files: true };
  if (x.code === "not_found" && !at) return { text: "Files is not installed here, so there is no folder to choose from." };
  return { text: explain(e) };
}
const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const placeName = (path: string) => (path ? leaf(path) : "the workspace folder");

/** The folder it watches, chosen by walking the workspace's folders as Files lists them. */
function FolderField({ value, onChange, first, suggest = "" }: { value: string | undefined; onChange: (folder: string) => void; /** It is what the person came to choose: the cursor starts here. */ first?: boolean; /** A name for a new folder. */ suggest?: string }) {
  const [open, setOpen] = useState(value === undefined);
  const [at, setAt] = useState(value ?? "");
  const [found, setFound] = useState<Listed | null>(null);
  const [problem, setProblem] = useState<ReturnType<typeof folderProblem> | null>(null);
  const request = useRef(0);
  useEffect(() => {
    if (!open) return;
    const mine = ++request.current;
    setFound(null); setProblem(null);
    Promise.resolve(mini.call<{ entries?: { path: string; name: string; kind: string; hidden?: boolean; blocked?: boolean }[] }>("files.list.v1", { path: at })).then((r) => {
      if (mine !== request.current) return;
      if (!Array.isArray(r?.entries)) throw new Error("Files could not read this folder.");
      setFound(r.entries.filter((e) => e.kind === "dir" && !e.hidden && !e.blocked).map((e) => ({ path: e.path, name: e.name })).sort((a, b) => a.name.localeCompare(b.name)));
    }).catch((e: unknown) => { if (mine === request.current) setProblem(folderProblem(e, at)); });
    return () => { request.current++; };
  }, [open, at]);
  // The row pressed goes with the list it was in, and the picker with the choice: focus stays in the list, or goes back to the button above.
  const box = useRef<HTMLFieldSetElement>(null);
  const list = useRef<HTMLElement>(null);
  const go = (path: string) => { list.current?.focus({ preventScroll: true }); setAt(path); };
  useEffect(() => { if (first && open) list.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => { if (found && list.current && document.activeElement === list.current) list.current.querySelector<HTMLElement>("button")?.focus({ preventScroll: true }); }, [found]);
  const was = useRef(open);
  useLayoutEffect(() => {
    if (was.current && !open && focusFell()) box.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    was.current = open;
  }, [open]);
  return (
    <fieldset ref={box} class="rc-evt">
      <legend class="lbl">Folder</legend>
      <div class="rc-evt-now">
        <span class="rc-evt-what wh-place"><Icon name="folder" size={14} color="var(--muted)" />{value === undefined ? "No folder chosen yet" : value || "The workspace folder"}</span>
        <Button size="sm" expanded={open} label={open ? "Close the folder list" : undefined} onClick={() => { if (!open) setAt(value ?? ""); setOpen(!open); }}>{open ? "Close" : value === undefined ? "Choose a folder" : "Change"}</Button>
      </div>
      {open && (
        <div class="rc-evt-pick">
          {(!problem || at) && <div class="rc-evt-now">
            {at && <IconButton icon="up" label="Up one folder" onClick={() => go(at.includes("/") ? at.slice(0, at.lastIndexOf("/")) : "")} />}
            <span class="rc-evt-what" aria-live="polite">In {placeName(at)}</span>
            {found && <Button size="sm" label={`Use ${placeName(at)}`} onClick={() => { onChange(at); setOpen(false); }}>Use this folder</Button>}
          </div>}
          <section ref={list} tabIndex={-1} class="wh-folders" aria-label={`Folders in ${placeName(at)}`}>
            {!found && !problem && <div class="rc-sub" role="status">Reading folders…</div>}
            {found?.map((f) => <button key={f.path} type="button" class="rc-evt-opt wh-folder" onClick={() => go(f.path)}><Icon name="folder" size={14} color="var(--muted)" /><span class="wh-name">{f.name}</span><Icon name="right" size={12} color="var(--muted)" /></button>)}
            {found?.length === 0 && <div class="rc-sub">No folders inside {placeName(at)}.</div>}
          </section>
          {found && <NewFolder key={at} at={at} suggest={suggest} onMade={(folder) => { onChange(folder); setOpen(false); }} />}
          {problem && <div class="rc-err" role="alert">{problem.text}</div>}
          {problem?.files && <div><Button size="sm" icon="folder" onClick={() => mini.ui.openView({ app: FILES_APP, view: "main" })}>Open Files</Button></div>}
        </div>
      )}
    </fieldset>
  );
}

/** A folder made on the spot, in the one shown, and chosen. */
function NewFolder({ at, suggest, onMade }: { at: string; suggest: string; onMade: (folder: string) => void }) {
  const [name, setName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const naming = name !== null;
  const was = useRef(naming);
  useLayoutEffect(() => {
    if (was.current === naming) return;
    was.current = naming;
    const to = box.current?.querySelector<HTMLElement>(naming ? "input" : "button");
    to?.focus({ preventScroll: true });
    if (to instanceof HTMLInputElement) to.select();
  }, [naming]);
  const make = async () => {
    const leafName = (name ?? "").trim();
    if (busy) return;
    if (!leafName) { setError("Give the folder a name."); return; }
    setBusy(true); setError(null);
    try {
      const made = await mini.call<{ path: string }>("files.folder.create.v1", { path: at ? `${at}/${leafName}` : leafName });
      onMade(made.path);
    } catch (e) { setError(explain(e)); setBusy(false); }
  };
  if (!naming) return <div ref={box}><Button size="sm" kind="ghost" icon="plus" onClick={() => setName(suggest)}>New folder…</Button></div>;
  return (
    <div ref={box} class="wh-new">
      <Field label={`New folder in ${placeName(at)}`} value={name} onInput={setName} onEnter={() => void make()} />
      <div class="wh-offer">
        <Button size="sm" onClick={() => void make()} disabled={busy}>{busy ? "Making it…" : "Make and use it"}</Button>
        <Button size="sm" kind="ghost" onClick={() => { setName(null); setError(null); }} disabled={busy}>Cancel</Button>
      </div>
      {error && <div class="rc-err" role="alert">{error}</div>}
    </div>
  );
}

const FIRST_FILLS = 2;
interface InputsProps { recipe: Recipe; values: Record<string, string>; onChange: (v: Record<string, string>) => void; onComposition?: (name: string, composing: boolean) => void }

/** The recipe's inputs, each with what it could take from the event. One that does shows in words, not as `{{event.path}}`. */
export function EventInputs({ on, ...p }: InputsProps & { on: On }) {
  return <>{p.recipe.inputs.map((i) => <EventInput key={i.name} on={on} name={i.name} {...p} />)}</>;
}

function EventInput({ on, name, recipe, values, onChange, onComposition }: InputsProps & { on: On; name: string }) {
  const [all, setAll] = useState(false);
  const input = recipe.inputs.find((i) => i.name === name);
  const field = filledBy(values[name]);
  const fills = fillsFor(on, input?.type ?? "");
  const fill = fills.find((f) => f.field === field);
  const box = useRef<HTMLDivElement>(null);
  const was = useRef(field);
  useLayoutEffect(() => {
    if (was.current !== field && focusFell()) box.current?.querySelector<HTMLElement>("input, button")?.focus({ preventScroll: true });
    was.current = field;
  }, [field]);
  if (!input) return null;
  const set = (v: string) => onChange({ ...values, [name]: v });
  if (fill) return (
    <div ref={box}>
      <div class="lbl">{input.label}{input.required ? "" : " (optional)"}</div>
      <div class="wh-filled"><Icon name={iconOf(on)} size={14} color="var(--muted)" /><span class="wh-name">{fill.label}</span><IconButton icon="x" size={12} label={`Clear ${input.label}`} onClick={() => set(input.default ?? "")} /></div>
    </div>
  );
  return (
    <div ref={box} class="wh-input">
      <InputsForm recipe={{ ...recipe, inputs: [input] }} values={values} onChange={onChange} onComposition={onComposition} />
      {fills.length > 0 && (
        <div class="wh-offer">
          {(all ? fills : fills.slice(0, FIRST_FILLS)).map((f) => <Button key={f.field} size="sm" kind="ghost" icon={iconOf(on)} label={`Use for ${input.label}: ${f.label}`} onClick={() => set(fillValue(f.field))}>Use: {f.label}</Button>)}
          {!all && fills.length > FIRST_FILLS && <Button size="sm" kind="ghost" label={`More to use for ${input.label}`} onClick={() => setAll(true)}>More…</Button>}
        </div>
      )}
    </div>
  );
}

/** What it does not do, said before it is saved. */
export function whenNote(on: On, values: Readonly<Record<string, string>>): string {
  switch (on) {
    case "file": return `Works while Mini is open. Files that arrive while Mini is closed do not start it.${usesOneFile(values) ? " Files that arrive together start it once for each." : ""}`;
    case "meeting": return "Works while Mini is open. Mini looks at your Schedule every 10 minutes, so an event added just before it starts can be missed.";
    case "download": return "Works while Mini is open. Never for private tabs.";
    case "app": return "Works while Mini is open.";
  }
}

/** The whole automation as one sentence: what starts it, a line, what it does. Drawn once when what starts it changes. */
export function WhenDo({ w, time, recipe }: { w: WhenState; /** The times, in words, when it runs at a time. */ time: string; recipe: Recipe }) {
  const words = w.byEvent ? wordsOf(w).replace(/^When /, "") : time;
  const icon = w.byEvent ? iconOf(w.on) : "clock";
  return (
    // biome-ignore lint/a11y/useSemanticElements: a named group, not a form's fieldset
    <div key={w.byEvent ? w.on : "time"} class="wh-pair" role="group" aria-label="What this routine does">
      <div class="wh-tile"><span class="wh-ic"><Icon name={icon} size={14} /></span><span class="wh-says"><span class="wh-cap">When</span> <span class="wh-what">{words}</span></span></div>
      <span class="wh-line" aria-hidden="true" />
      <div class="wh-tile"><span class="wh-ic do"><Icon name={recipe.icon || "wand"} size={14} /></span><span class="wh-says"><span class="wh-cap">Do</span> <span class="wh-what">{recipe.title}</span></span></div>
    </div>
  );
}
