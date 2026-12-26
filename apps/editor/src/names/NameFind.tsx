/** biome-ignore-all lint/a11y/useFocusableInteractive: the combobox pattern with aria-activedescendant: the field keeps the focus, the rows never take it */
/** biome-ignore-all lint/a11y/useKeyWithClickEvents: every key is handled on the dialog, from the field that has the focus */
/** biome-ignore-all lint/a11y/noStaticElementInteractions: a press outside closes the list, as in Quick open; Escape is its key */
// Find a name in the project: Quick open with "@" before what is typed. Functions, types, classes, components and headings of the
// whole folder, listed as they are read; without the "@" it is Quick open again.
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { EmptyPanel, Icon, Kbd, Spinner, formatShortcut, useExit, useFocusScope } from "@mini/kit";
import { LookEverywhere, nothingWords, OfProject, WhereToLook } from "../desk/FindViews";
import { type Finding, withinOf } from "../desk/finding";
import { explain } from "../files";
import { useGiveBack } from "../keyboard";
import { basename, dirname } from "../paths";
import type { Engine } from "./engine";
import type { Progress } from "./index";
import { KIND_WORD } from "./model";
import { progressWords } from "./cards";
import { type Found, MAX_FOUND } from "./names";
import type { Names } from "./useNames";

/** While the folder is read the list is made again this often. */
const AGAIN_MS = 350;

function Hits({ text, at }: { text: string; at: number[] }) {
  const on = new Set(at), out: preact.ComponentChild[] = [];
  for (let i = 0, from = 0; i <= text.length; i++) if (i === text.length || on.has(i) !== on.has(from)) { const run = text.slice(from, i); if (run) out.push(on.has(from) ? <b key={from}>{run}</b> : run); from = i; }
  return <>{out}</>;
}

export function NameFind({ q: first, names, near, desk, held, onFiles }: { q: string; names: Names; /** The file in front: what is close to it comes first. */ near: string | null; /** The projects of the workspace (Labs, ../desk/finding.ts): where to look, and which one a file is in. */ desk?: Finding; /** The folder was taken back on Mini's map: the line that says so. */ held?: string; /** Back to Quick open, for files. */ onFiles(q: string): void }) {
  const [q, setQ] = useState(first), [found, setFound] = useState<Found[]>([]), [lines, setLines] = useState<Record<string, number>>({});
  const scope = desk?.scope, within = withinOf(scope), looked = useRef(scope); looked.current = within === undefined ? null : scope;
  /** With none in the project: how many there are elsewhere. */
  const [elsewhere, setElsewhere] = useState(0);
  // The project's files are the near ones, wherever the file in front is.
  const from = within !== undefined && !(near && scope?.holds(near)) ? `${within}/` : near ?? "", nearNow = useRef(from); nearNow.current = from;
  const [progress, setProgress] = useState<Progress | null>(null), [failed, setFailed] = useState<string | null>(null);
  const [i, setI] = useState(0), engine = useRef<Engine | null>(null), last = useRef(0), cost = useRef(0), typed = useRef(q); typed.current = q;
  const input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null), root = useRef<HTMLDivElement>(null), composing = useRef(false), done = useRef(false), id = useId();
  useFocusScope(root, { trap: true, autofocus: false, restore: false });
  useGiveBack(root);
  useExit(root);
  useLayoutEffect(() => { const el = input.current; el?.focus(); el?.setSelectionRange(el.value.length, el.value.length); }, []);

  const look = async () => {
    const e = engine.current, asked = typed.current, at = looked.current;
    if (!e) return;
    const start = performance.now(), got = await e.find(asked, nearNow.current, at?.holds), all = at && !got.length ? (await e.find(asked, nearNow.current)).length : 0;
    last.current = performance.now(); cost.current = last.current - start;
    if (typed.current === asked && engine.current === e && looked.current?.folder === at?.folder) { setFound(got); setElsewhere(all); }
  };
  useEffect(() => {
    if (held) return;
    let here = true, off = () => {};
    void names.engine().then(async (e) => {
      if (!here) return;
      engine.current = e;
      off = e.index.subscribe((p) => { setProgress(p); if (performance.now() - last.current > AGAIN_MS + cost.current * 10) void look(); });
      setProgress(e.index.now());
      void look();
      await e.begin(nearNow.current);
      if (here) { setProgress(e.index.now()); void look(); }
    }).catch((e) => { if (here) setFailed(explain(e)); });
    return () => { here = false; engine.current = null; off(); };
  }, [held, names.engine]);
  // In a very large folder one search takes a moment: it then waits for the typing to pause.
  useEffect(() => { setI(0); const timer = setTimeout(() => void look(), cost.current > 20 ? 110 : 0); return () => clearTimeout(timer); }, [q, within]);

  // A line's number is only worked out for the rows there are: the text is read for it.
  useEffect(() => {
    let here = true;
    const e = engine.current, todo = found.filter((f) => lines[`${f.path}:${f.from}`] === undefined).slice(0, 60);
    if (!e || !todo.length) return;
    void Promise.all(todo.map(async (f) => [`${f.path}:${f.from}`, (await e.placeOf(f))?.line ?? 0] as const)).then((got) => { if (here) setLines((l) => ({ ...l, ...Object.fromEntries(got) })); });
    return () => { here = false; };
  }, [found]);

  const selected = Math.min(i, found.length - 1), busy = !held && !failed && progress?.state !== "ready";
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [selected, found]);
  const pick = async (f: Found | undefined) => {
    if (!f || done.current || composing.current || input.current?.value !== `@${q}`) return;
    done.current = true;
    const place = await engine.current?.placeOf(f);
    if (place) names.goTo(place); else done.current = false;
  };
  const toField = () => input.current?.focus({ preventScroll: true });
  const type = (value: string) => { if (value.startsWith("@")) setQ(value.slice(1)); else if (!done.current) { done.current = true; onFiles(value); } };
  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented || composing.current || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault(); names.close(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setI(Math.max(0, Math.min(found.length - 1, selected + 1))); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setI(Math.max(0, selected - 1)); }
    else if (e.key === "Enter" && e.target === input.current) { e.preventDefault(); if (!e.repeat) void pick(found[selected]); }
  };
  return (
    <>
      <div class="qo-scrim" onClick={() => names.close()} />
      <div ref={root} class="qo name-find" role="dialog" aria-label="Find a name in the project" onKeyDown={key}>
        <div class="qo-in">{busy ? <Spinner size={14} color="var(--muted)" /> : <Icon name="code" size={14} />}
          <input ref={input} role="combobox" aria-expanded="true" aria-controls={id} aria-activedescendant={selected >= 0 ? `${id}-${selected}` : undefined} aria-label="Find a name in the project" value={`@${q}`} spellcheck={false} autocomplete="off"
            onCompositionStart={() => { composing.current = true; }} onCompositionEnd={(e) => { composing.current = false; type(e.currentTarget.value); }} onInput={(e) => { if (!composing.current) type(e.currentTarget.value); }} /></div>
        {scope && !held && <WhereToLook scope={scope} onLook={toField} />}
        <div ref={list} class="qo-list" id={id} role="listbox" aria-label="Names">
          {!held && found.map((f, n) => {
            const line = lines[`${f.path}:${f.from}`];
            return (
              <div key={`${f.path}:${f.from}`} class="res" role="option" id={`${id}-${n}`} aria-selected={n === selected} title={f.path} onMouseMove={() => setI(n)} onClick={() => void pick(f)}>
                <span class="n"><Hits text={f.name} at={f.positions} /></span>
                <span class="k">{f.owner ? `${KIND_WORD[f.kind]} of ${f.owner}` : KIND_WORD[f.kind]}</span>
                <span class="d"><bdi>{dirname(f.path) && `${dirname(f.path)}/`}{basename(f.path)}</bdi></span>
                <OfProject of={desk?.otherOf(f.path)} />
                <span class="ln">{line ? <><span class="sr-only">line </span>{line.toLocaleString()}</> : ""}</span>
              </div>
            );
          })}
          {held && <EmptyPanel size="compact" icon="lock" title={held} attrs={{ "data-access-taken": "names" }} />}
          {!held && failed && <EmptyPanel size="compact" kind="error" title="Could not read the folder" body={failed} />}
          {!held && !failed && !q.trim() && <EmptyPanel size="inline" icon={null} title="Type the name of a function, type, class, component or heading." />}
          {!held && !failed && q.trim() && !busy && !found.length && <EmptyPanel size="inline" icon={null} title={`No name matches ${nothingWords(q.trim(), scope)}`} announce />}
          {busy && progress && progress.total > 0 && <EmptyPanel size="inline" icon={null} title={progressWords(progress)} />}
          {!held && progress?.note && <EmptyPanel size="inline" icon={null} title={progress.note} />}
        </div>
        {scope && within !== undefined && !held && !failed && q.trim() && !busy && !found.length && <LookEverywhere scope={scope} found={elsewhere ? `${elsewhere >= MAX_FOUND ? `${MAX_FOUND} or more` : elsewhere} elsewhere` : "Nothing elsewhere either"} onLook={toField} />}
        <div class="qo-foot"><Kbd>↑↓</Kbd> move <Kbd>{formatShortcut("Enter")}</Kbd> go there <Kbd>esc</Kbd> close</div>
      </div>
    </>
  );
}
