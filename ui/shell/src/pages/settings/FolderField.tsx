// A folder on the computer Mini runs on: walk to it from the home folder, or type its path. The field always says which folder is
// chosen, and pressing one in the list chooses it and shows what is inside. The host gives folders' names to the shell alone.
import "./folderField.css";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Field, Icon, tidyPath } from "@mini/kit";
import { api, type FolderList } from "../../api/client";
import { isFullPath, pathExample, typedPath } from "../../state/typedPath";
import { humanError } from "../common/errors";

/** How long typing rests before the list follows it. */
const TYPED_MS = 350;
const leaf = (path: string) => path.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) || path;

interface Props {
  label: string; value: string; onInput: (v: string) => void; error?: string; hint?: string; onEnter?: () => void; autoFocus?: boolean;
  /** The list is there from the start: the dialog is for choosing a folder. Otherwise "Browse" shows it. */
  walk?: boolean;
}

export function FolderField({ label, value, onInput, error, hint, onEnter, autoFocus, walk = false }: Props) {
  const [open, setOpen] = useState(walk);
  // A Mini that gives no list (an older one on another computer): the path is typed, as before.
  const [none, setNone] = useState(false);
  const listed = open && !none;
  return <>
    <Field label={label} value={value} onInput={(v) => onInput(typedPath(v))} mono error={error} autoFocus={autoFocus} onEnter={onEnter} hint={listed ? undefined : hint}
      placeholder={listed ? "Choose one below, or type a path" : pathExample("~/projects/mini")}
      trailing={open || none ? undefined : <Button size="sm" kind="ghost" label="Browse for a folder" onClick={() => setOpen(true)}>Browse</Button>} />
    {open && <FolderWalk value={value} onPick={onInput} onNone={() => setNone(true)} take={!walk} />}
    {listed && hint && <p class="hint">{hint}</p>}
  </>;
}

/** `take`: the list was just asked for, so the keyboard goes to it. */
function FolderWalk({ value, onPick, onNone, take }: { value: string; onPick: (path: string) => void; onNone: () => void; take: boolean }) {
  const [list, setList] = useState<FolderList>();
  const [failed, setFailed] = useState("");
  /** Windows: the list of drives, above every folder. */
  const [drives, setDrives] = useState(false);
  const box = useRef<HTMLElement>(null);
  const asked = useRef(0);
  /** What the list last followed, as the field holds it. */
  const shown = useRef<string>();
  const home = useRef("");
  const goTo = useRef(take);
  const load = async (path: string) => {
    const mine = ++asked.current;
    try {
      const got = await api.folders(path);
      if (mine !== asked.current) return;
      if (!path) home.current = got.path;
      setList(got); setFailed(""); setDrives(false);
    } catch (e) { if (mine === asked.current) { setFailed(humanError(e)); if (!path) onNone(); } }
  };
  useEffect(() => {
    const v = value.trim(), first = shown.current === undefined;
    if (v === shown.current) return;
    shown.current = v;
    if (v && !isFullPath(v)) { if (first) void load(""); return; }
    if (first) {
      // Start where the field says, or at home when that is not there any more.
      void load("").then(() => { if (v) void load(v); });
      return;
    }
    const t = setTimeout(() => void load(v), TYPED_MS);
    return () => clearTimeout(t);
  }, [value]);
  useEffect(() => () => { asked.current = -1; }, []);
  // The row pressed goes away with its list: the box holds the keyboard until the next list is there.
  useEffect(() => {
    if (!list || !goTo.current) return;
    goTo.current = false;
    box.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    if (box.current) box.current.scrollTop = 0;
  }, [list, drives]);
  const enter = (path: string, up = false) => {
    goTo.current = true;
    box.current?.focus({ preventScroll: true });
    // Up is a way to look around: it chooses only once something is chosen.
    if (!up || value.trim()) { const v = tidyPath(path); shown.current = v; onPick(v); }
    void load(path);
  };
  if (!list) return failed ? <p class="ff-none">Mini can't show the folders here. Type the path of one instead.</p> : <div class="ff" aria-busy="true" />;
  const atTop = !list.parent, many = (list.drives?.length ?? 0) > 1;
  const name = drives ? "This computer" : list.path === home.current ? "Home folder" : leaf(list.path);
  const rows = drives ? (list.drives ?? []).map((d) => ({ name: d, path: d })) : list.folders;
  return <div class="ff">
    <div class="ff-at">
      <Button size="sm" kind="ghost" icon="up" label="Up to the folder around this one" disabled={drives || (atTop && !many)}
        onClick={() => { if (list.parent) enter(list.parent, true); else { goTo.current = true; setDrives(true); } }}>Up</Button>
      <b aria-live="polite">{name}</b>
    </div>
    <section ref={box} class="ff-list" tabIndex={-1} aria-label={`Folders in ${name}`}>
      {rows.map((f) => <button key={f.path} type="button" class="ff-row" onClick={() => enter(f.path)}><Icon name="folder" size={14} /><span>{f.name}</span></button>)}
      {!rows.length && <p class="ff-none">No folders in here.</p>}
      {list.more && !drives && <p class="ff-none">There are more. Type the path to reach one that is not here.</p>}
    </section>
    {failed && <p class="ff-none" role="alert">{failed}</p>}
  </div>;
}
