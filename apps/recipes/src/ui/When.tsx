// What starts a routine, with the lab on (`labsWhen`; docs/design/recipes-when.md): a file, an event on Schedule or a download,
// beside the events that apps send, which stay as EventWhen.tsx has them. The few things each kind needs, and the whole routine
// as one sentence. The words and the rules are in ../when.ts.
import { Button, Field, Icon, IconButton, Radio, Select } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Recipe } from "../core";
import { onlyWords } from "../eventOnly";
import { eventWhen } from "../events";
import { BEFORE_CHOICES, type When, cleanWhen, kindWords, whenTail } from "../when";
import { usesOneFile } from "../whenFire";
import type { StartWhen } from "../ready/starts";
import { explain } from "./api";
import { focusFell } from "./focus";

/** `app` is an event an app sends: picked with `EventTrigger`, and kept as `triggerOnEvent`. */
export type On = When["on"] | "app";
const KINDS: { on: On; icon: string; label: string; sub: string }[] = [
  { on: "file", icon: "folder", label: "A file arrives", sub: "In a folder of this workspace" },
  { on: "meeting", icon: "cal", label: "An event starts soon", sub: "On your Schedule" },
  { on: "download", icon: "download", label: "A download finishes", sub: "In the Browser" },
  { on: "app", icon: "zap", label: "Something in an app", sub: "Like a page you bookmark" },
];
export const iconOf = (on: On) => KINDS.find((k) => k.on === on)?.icon ?? "zap";

/** `when`: what is kept, or what a ready-made one begins with (its folder is not chosen yet). `first`: the kind to begin with. */
export function useWhenFields(when: StartWhen | undefined, first: On) {
  const [on, setOn] = useState<On>(when?.on ?? first);
  const [folder, setFolder] = useState<string | undefined>(when?.on === "file" ? when.folder : undefined);
  const [before, setBefore] = useState(when?.on === "meeting" ? when.before : 10);
  // Kept for each kind: "*.pdf" says nothing about an event's title.
  const [names, setNames] = useState<Partial<Record<On, string>>>(when?.match ? { [when.on]: when.match } : {});
  const match = names[on] ?? "";
  return {
    on, setOn, folder, setFolder, before, setBefore, match,
    setMatch: (v: string) => setNames((n) => ({ ...n, [on]: v })),
    /** What to keep, or what is missing, in words. */
    when: cleanWhen({ on, folder, before, match }),
    all: [on, folder, before, names],
  };
}
export type WhenState = ReturnType<typeof useWhenFields>;

const beforeLabel = (m: number) => (m === 0 ? "When it starts" : m === 60 ? "An hour before" : `${m} minutes before`);

/** `start`: a ready-made one. What starts it is settled, so only what is left to choose shows. */
export function WhenFields({ w, onKind, start }: { w: WhenState; onKind: (on: On) => void; start?: { folder?: string } }) {
  const choices: readonly number[] = (BEFORE_CHOICES as readonly number[]).includes(w.before) ? BEFORE_CHOICES : [...BEFORE_CHOICES, w.before].sort((a, b) => a - b);
  return (
    <>
      {!start && <div class="wh-kinds" role="radiogroup" aria-label="What starts it">
        {KINDS.map((k) => (
          <div key={k.on} class="wh-kind" data-on={w.on === k.on ? "" : undefined}>
            <Radio name="wh-kind" checked={w.on === k.on} onChange={() => { w.setOn(k.on); onKind(k.on); }} label={<span class="wh-kind-l"><Icon name={k.icon} size={14} color="var(--muted)" />{k.label}</span>} sub={k.sub} />
          </div>
        ))}
      </div>}
      {w.on === "file" && <FolderField value={w.folder} onChange={w.setFolder} first={!!start} suggest={start?.folder} />}
      {w.on === "meeting" && <Select<string> label="How long before" value={String(w.before)} onChange={(v) => w.setBefore(Number(v))} options={choices.map((m) => ({ value: String(m), label: beforeLabel(m) }))} />}
    </>
  );
}

/** "Only files named", under More options: most routines take whatever comes. */
export function WhenMatch({ w }: { w: WhenState }) {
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

/** What it does not do, said before it is saved. */
export function whenNote(on: When["on"], fill: Readonly<Record<string, string>>): string {
  switch (on) {
    case "file": return `Works while Mini is open. Files that arrive while Mini is closed do not start it.${usesOneFile(fill) ? " Files that arrive together start it once for each." : ""}`;
    case "meeting": return "Works while Mini is open. Mini looks at your Schedule every 10 minutes, so an event added just before it starts can be missed.";
    case "download": return "Works while Mini is open. Never for private tabs.";
  }
}

/** After "When", while something may still be missing. `event`: the app's event that is picked. */
const wordsOf = (w: WhenState, event: string, only: unknown): string =>
  w.on === "app" ? (event ? eventWhen(event) + onlyWords(event, only) : "something happens in an app") : typeof w.when !== "string" ? whenTail(w.when) : `${kindWords(w.match)} arrives in a folder you choose`;

/** The whole routine as one sentence: what starts it, a line, what it does. Drawn once when what starts it changes. */
export function WhenDo({ w, event, only, time, recipe }: { w: WhenState; event: string; /** Its one condition. */ only?: unknown; /** Its times, in words, when it runs on a schedule. */ time?: string; recipe: Recipe }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a named group, not a form's fieldset
    <div key={time === undefined ? w.on : "time"} class="wh-pair" role="group" aria-label="What this routine does">
      <div class="wh-tile"><span class="wh-ic"><Icon name={time === undefined ? iconOf(w.on) : "clock"} size={14} /></span><span class="wh-says"><span class="wh-cap">When</span> <span class="wh-what">{time ?? wordsOf(w, event, only)}</span></span></div>
      <span class="wh-line" aria-hidden="true" />
      <div class="wh-tile"><span class="wh-ic do"><Icon name={recipe.icon || "wand"} size={14} /></span><span class="wh-says"><span class="wh-cap">Do</span> <span class="wh-what">{recipe.title}</span></span></div>
    </div>
  );
}
