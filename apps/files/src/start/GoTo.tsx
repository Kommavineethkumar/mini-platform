// The start page (Labs): "Go to folder". A few letters of any part of the path find the folder; the arrows choose and Enter goes there.
// It looks in the folders the last count saw, and a path that is typed whole is tried even when the count does not know it.
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { Dialog, Icon, Kbd, Spinner } from "@mini/kit";
import { api, explain } from "../api";
import { normalizePath } from "../policy";
import type { Count } from "./count";
import { findFolders, placeWords, plural, withTop, type Found } from "./model";

/** What was typed, underlined where it stands in the path. */
function Marked({ found, from, to }: { found: Found; from: number; to: number }) {
  const out = [];
  let at = from;
  for (const [a, b] of found.marks) {
    if (b <= from || a >= to) continue;
    const start = Math.max(a, at), end = Math.min(b, to);
    if (start > at) out.push(found.path.slice(at, start));
    if (end > start) out.push(<mark key={start}>{found.path.slice(start, end)}</mark>);
    at = Math.max(at, end);
  }
  out.push(found.path.slice(at, to));
  return <>{out}</>;
}

export function GoTo({ count, lately, onGo, onClose }: { count: Count; lately: readonly string[]; onGo: (folder: string) => void; onClose: () => void }) {
  const [typed, setTyped] = useState(""), [at, setAt] = useState(0), [, again] = useState(0), [wrong, setWrong] = useState(""), [trying, setTrying] = useState(false);
  const id = useId(), list = useRef<HTMLDivElement>(null);
  useEffect(() => { const off = count.on(() => again((n) => n + 1)); void count.look(); return off; }, [count]);
  const { counted, counting, seen } = count.state, folders = counted?.folders;
  const found = useMemo(() => withTop(findFolders(folders ?? [], typed, lately, typed.trim() ? 9 : 7), typed), [folders, typed, lately]);
  const chosen = found[Math.min(at, found.length - 1)];
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [at, found]);
  const tryPath = async () => {
    let path = "";
    try { path = normalizePath(typed.trim().replace(/^\/+/, "")); } catch (e) { setWrong(explain(e)); return; }
    if (!path) return;
    setTrying(true);
    try { await api.list(path); onGo(path); } catch { setTrying(false); setWrong(`There is no folder “${path}” here.`); }
  };
  const key = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (found.length) setAt((n) => (Math.min(n, found.length - 1) + (e.key === "ArrowDown" ? 1 : -1) + found.length) % found.length); }
    else if (e.key === "Tab" && !e.shiftKey && chosen?.path && typed.trim() && `${chosen.path}/` !== typed) { e.preventDefault(); setTyped(`${chosen.path}/`); setAt(0); setWrong(""); }
    else if (e.key === "Enter") { e.preventDefault(); if (chosen) onGo(chosen.path); else if (typed.trim()) void tryPath(); }
  };
  return <Dialog title="Go to folder" width={520} onClose={onClose} first="input">
    <label class="start-goto-field"><Icon name="folder" size={15} />
      <input value={typed} onInput={(e) => { setTyped(e.currentTarget.value); setAt(0); setWrong(""); }} onKeyDown={key} placeholder="Part of a folder’s name or path" aria-label="Part of a folder’s name or path" spellcheck={false} autocomplete="off"
        role="combobox" aria-expanded={found.length > 0} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={chosen ? `${id}-${found.indexOf(chosen)}` : undefined} />{(counting && !folders) || trying ? <Spinner size={13} label="" /> : null}</label>
    <div class="start-goto">
      {!typed.trim() && found.length > 1 && <p class="start-goto-head">Visited lately and bookmarked</p>}
      <div ref={list} class="start-goto-list" id={`${id}-list`} role="listbox" aria-label="Folders">{found.map((f, i) => {
        const cut = f.path.lastIndexOf("/") + 1;
        return <div key={f.path} tabIndex={-1} id={`${id}-${i}`} role="option" aria-selected={f === chosen} onPointerMove={() => { if (at !== i) setAt(i); }} onClick={() => onGo(f.path)}>
          <Icon name="folder" size={15} /><bdi class="start-goto-name">{f.path ? <Marked found={f} from={cut} to={f.path.length} /> : "Workspace"}</bdi>
          <bdi class="start-goto-where">{cut ? <Marked found={f} from={0} to={cut - 1} /> : f.path ? placeWords(f.path) : "The top of your files"}</bdi>
        </div>;
      })}</div>
      {(!found.length || (!typed.trim() && found.length === 1)) && <p class="start-goto-none" role="status">{wrong || (typed.trim() ? folders ? <>No folder fits “{typed.trim()}”. Press Enter to try it as a whole path.</> : "Looking through your folders…" : "Type a few letters of any part of the path, such as “stu con” for Studio/Contracts.")}</p>}
    </div>
    <p class="start-goto-foot"><span>{counting && !folders ? `Looking, ${plural(seen, "file")} so far` : folders ? plural(folders.length, "folder") : ""}</span><span class="start-goto-keys" aria-hidden="true"><Kbd>↑</Kbd><Kbd>↓</Kbd> choose <Kbd>Tab</Kbd> complete <Kbd>↵</Kbd> go</span></p>
  </Dialog>;
}
