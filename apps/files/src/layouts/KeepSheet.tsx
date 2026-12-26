// Folder layouts (Labs): "Keep this layout…". What changes each time, the folder's tree with ticks, and a name for it all.
import { Fragment, type ComponentChildren } from "preact";
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Banner, Button, Checkbox, Field, Icon, Select, Sheet, Spinner } from "@mini/kit";
import { explain } from "../api";
import { formatBytes } from "../core";
import { parentPath } from "../policy";
import { blanksIn, cut, LIMITS, offerBlanks } from "./blanks";
import { findDates } from "./dates";
import { isWritten, listFolder, readStarter } from "./disk";
import { changing, firstName, fromLayout, nameWrong, usedIn, wordsFrom, type Word } from "./keep";
import { allSeen, firstPicks, layoutFrom, leftWords, lookThrough, pickedWords, togglePick, tooMuch, type Look, type Seen } from "./look";
import { filesOf, fold, MOST, type Body, type Layout, type LayoutFile } from "./model";
import { loadLayouts, saveLayout, type Stored } from "./store";
import { blankNames, Name, stepTicks, TreeRow } from "./Tree";
import "./layouts.css";

const newId = () => crypto.randomUUID();
const langs = () => ["en", ...(typeof navigator === "undefined" || !navigator.language ? [] : [navigator.language])];
/** This many files of a folder show at once; more of them wait behind one row, since most are not kept. */
const SHOWN = 3;
/** Past this many folders only the first level starts open. */
const OPEN_ALL = 60;
const NEW = "new";

export function KeepSheet({ folder, workspace, change, onKept, onClose }: {
  folder: string; workspace: string | undefined;
  /** The layout to change, by its id. */
  change?: string;
  onKept: (layout: Layout, changed: boolean) => void;
  onClose: () => void;
}) {
  const [look, setLook] = useState<Look>(), [failed, setFailed] = useState(""), [attempt, setAttempt] = useState(0);
  const [mine, setMine] = useState<Stored[]>([]);
  const [target, setTarget] = useState(NEW), troubleId = useId();
  const [name, setName] = useState(""), [named, setNamed] = useState(false);
  const [words, setWords] = useState<Word[]>([]);
  const [picks, setPicks] = useState<ReadonlySet<string>>(new Set()), [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const [plain, setPlain] = useState<ReadonlySet<string>>(new Set());
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set()), [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const [marking, setMarking] = useState<{ words: string; name: string }>();
  const [texts, setTexts] = useState<ReadonlyMap<string, string | null>>(new Map());
  const [busy, setBusy] = useState(false), [refused, setRefused] = useState("");
  const live = useRef(true), offered = useRef<Word[]>([]), add = useRef<HTMLSpanElement>(null), markBox = useRef<HTMLDivElement>(null), list = useRef<HTMLUListElement>(null);
  useEffect(() => () => { live.current = false; }, []);
  const here = () => live.current && workspace === mini.context?.workspace;

  const take = (stored: Stored | undefined, root: Seen): boolean => {
    const old = stored && fromLayout(stored.layout, root, newId);
    if (!old) return false;
    setWords(old.words); setPicks(old.picks); setFresh(old.fresh);
    return true;
  };
  useEffect(() => {
    let go = true;
    setFailed("");
    void (async () => {
      const [found, beside, kept] = await Promise.all([lookThrough(folder, listFolder, () => go), listFolder(parentPath(folder)).catch(() => []), loadLayouts(workspace).catch(() => [] as Stored[])]);
      if (!go || !found) return;
      const root = found.root, names = beside.filter((one) => one.kind === "dir" && !one.name.startsWith(".")).map((one) => one.name);
      const first = wordsFrom(offerBlanks(root.name, names, parentPath(folder).split("/").at(-1) ?? "", langs()), newId);
      offered.current = first;
      const was = kept.find((one) => one.layout.id === change) ?? (change ? undefined : kept.find((one) => one.layout.from === folder));
      setWords(first); setPicks(firstPicks(found)); setName(was?.layout.name ?? ""); setNamed(!!was); setMine(kept); setTarget(was?.layout.id ?? NEW);
      take(was, root);
      if (found.folders > OPEN_ALL) setClosed(new Set(allSeen(root).filter((one) => one.kind === "dir" && one.kids.length).map((one) => one.path)));
      setLook(found);
    })().catch((e) => { if (go) setFailed(explain(e)); });
    return () => { go = false; };
  }, [folder, workspace, change, attempt]);

  // The text of each ticked file that a person writes in, read once, to see whether the same words stand in it.
  const root = look?.root, chosen = useMemo(() => root ? allSeen(root).filter((one) => picks.has(one.path)) : [], [root, picks]);
  const asked = useRef(new Set<string>());
  useEffect(() => {
    for (const file of chosen) {
      if (file.kind !== "file" || !isWritten(file.name) || asked.current.has(file.path)) continue;
      asked.current.add(file.path);
      void readStarter(file).then((read) => read.text ?? null, () => null).then((text) => { if (here()) setTexts((was) => new Map(was).set(file.path, text)); });
    }
  }, [chosen]);

  const old = mine.find((one) => one.layout.id === target), on = changing(words), called = (id: string) => words.find((word) => word.id === id)?.name.trim() || "Blank";
  const names = useMemo(() => root ? [root.name, ...chosen.map((one) => one.name)] : [], [root, chosen]), used = useMemo(() => usedIn(names, words), [names, words]);
  /** The blanks a text has inside, and in how many places. */
  const inside = (file: Seen) => { const text = texts.get(file.path), found = text ? blanksIn(cut(text, on, true)) : []; return { places: found.length, names: [...new Set(found)].map(called) }; };
  const isMarking = !!marking;
  useEffect(() => { if (isMarking) markBox.current?.querySelector<HTMLElement>("input")?.focus(); }, [isMarking]);
  const title = named || !root ? name : firstName(words, root);
  const wrong = words.find((word) => word.on && nameWrong(word, words)), twin = mine.find((one) => one.layout.id !== target && fold(one.layout.name) === fold(title.trim()));
  const much = root ? tooMuch(root, picks) : "";
  const stop = !title.trim() ? "Give the layout a name." : title.length > MOST.name ? "Use a shorter name." : wrong ? `“${wrong.value}” needs a name.` : much || (!chosen.length ? "Tick at least one folder or file." : "");

  const set = (id: string, to: Partial<Word>) => setWords((all) => all.map((word) => word.id === id ? { ...word, ...to } : word));
  const mark = () => {
    if (!marking || !root) return;
    const value = marking.words.normalize("NFC").trim(), date = findDates(value, langs()).find((found) => found.text === value), next: Word = { id: newId(), value, name: marking.name.trim() || (date ? "Date" : ""), on: true, why: "", ...(date ? { form: date.form, ...(date.lang ? { lang: date.lang } : {}) } : {}) };
    if (markWrong(value, next)) return;
    setWords((all) => [...all, next]);
    setMarking(undefined);
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>("li:last-child input.inp")?.focus());
  };
  const everyName = useMemo(() => root ? [root.name, ...allSeen(root).map((one) => one.name)] : [], [root]);
  const markWrong = (value: string, next: Pick<Word, "id" | "name">): string => !value ? "" : words.some((word) => fold(word.value) === fold(value)) ? "These words are in the list already."
    : value.length > LIMITS.value ? "These are too many words for a blank."
    : !usedIn(everyName, [{ id: "x", value, name: "", on: true, why: "", ...(/^\d+$/.test(value) ? { form: "yyyy" } : {}) }]).get("x") && ![...texts.values()].some((text) => text && blanksIn(cut(text, [{ id: "x", value }], true)).length) ? "These words are not in a name here, nor inside a ticked text."
    : next.name.trim() ? nameWrong(next, words) : "";

  const keep = async () => {
    if (!root || stop || busy) return;
    setBusy(true); setRefused("");
    try {
      const id = old?.layout.id ?? newId(), bodies = new Map<string, Body>(), files = new Map<string, Pick<LayoutFile, "body" | "size" | "inside">>();
      let total = 0;
      for (const file of chosen) {
        if (file.kind !== "file") continue;
        const read = await readStarter(file).catch((e) => { throw new Error(`“${file.name}” could not be read, so nothing was kept. ${explain(e)}`); });
        if (!here()) return;
        total += read.bytes;
        if (total > MOST.totalBytes) throw new Error("The ticked files come to more than 2 MB, the most a layout keeps. Untick a large one.");
        const body = newId(), parts = read.text !== undefined && !plain.has(file.path) ? cut(read.text, on, true) : [], filled = [...new Set(blanksIn(parts))];
        bodies.set(body, filled.length ? { text: parts } : { base64: read.base64 });
        files.set(file.path, { body, size: read.bytes, ...(filled.length ? { inside: filled } : {}) });
      }
      const made = layoutFrom(root, picks, on, (file) => files.get(file.path) ?? { body: "", size: 0 });
      const inUse = new Set([...blanksIn(made.name), ...names.flatMap((one) => blanksIn(cut(one, on))), ...[...bodies.values()].flatMap((body) => "text" in body ? blanksIn(body.text) : [])]);
      const blanks = words.filter((word) => word.on && inUse.has(word.id)).map(({ id: blank, value, name: call, form, lang }) => ({ id: blank, name: call.trim(), example: value, ...(form ? { form } : {}), ...(lang ? { lang } : {}) }));
      const layout: Layout = { id, name: title.trim(), at: Date.now(), from: folder, blanks, root: made };
      if (filesOf(made).some((file) => !file.body)) throw new Error("The folder changed while it was read. Try again.");
      await saveLayout(layout, bodies, workspace, old);
      if (here()) onKept(layout, !!old);
    } catch (e) { if (live.current) setRefused(explain(e)); } finally { if (live.current) setBusy(false); }
  };

  const row = (one: Seen, depth: number): ComponentChildren => {
    const ticked = picks.has(one.path), dir = one.kind === "dir", open = dir && !closed.has(one.path), found = !dir && ticked ? inside(one) : undefined;
    const note = one.cannot ? one.cannot : one.was ? `Kept with this name, since “${one.was}” does not work on Windows` : fresh.has(one.path) && old && !ticked ? `Not in “${old.layout.name}” yet` : dir ? "" : one.starter ?? "";
    return <Fragment key={one.path}>
      <TreeRow depth={depth} kind={one.kind} file={one.name} on={ticked} onToggle={one.cannot ? undefined : (to) => setPicks(togglePick(root ?? one, picks, one, to))}
        fold={dir && one.kids.length ? { open, name: one.name, toggle: () => setClosed((was) => { const next = new Set(was); if (!next.delete(one.path)) next.add(one.path); return next; }) } : undefined}
        note={!dir && !one.cannot ? <>{note && <span>{note}</span>}<span class="num">{formatBytes(one.size)}</span></> : note || undefined}>
        <Name parts={cut(one.name, on)} called={called} />
      </TreeRow>
      {!!found?.places && <div class="lay-inside" style={{ "--depth": depth }}><Checkbox checked={!plain.has(one.path)} onChange={(to) => setPlain((was) => { const next = new Set(was); if (to) next.delete(one.path); else next.add(one.path); return next; })}
        label={<span class="lay-hint">{`Fill in ${blankNames(found.names)} inside it too, in ${found.places} ${found.places === 1 ? "place" : "places"}`}</span>} /></div>}
      {open && kids(one, depth + 1)}
    </Fragment>;
  };
  const kids = (at: Seen, depth: number): ComponentChildren => {
    const dirs = at.kids.filter((kid) => kid.kind === "dir"), files = at.kids.filter((kid) => kid.kind === "file"), first = files.filter((file) => file.starter || picks.has(file.path)), rest = files.filter((file) => !first.includes(file));
    const all = unfolded.has(at.path) || rest.length <= (first.length ? 1 : SHOWN);
    return <>
      {dirs.map((kid) => row(kid, depth))}{first.map((kid) => row(kid, depth))}
      {all ? rest.slice(0, 500).map((kid) => row(kid, depth)) : <div class="lay-row" style={{ "--depth": depth }}><button type="button" class="lay-rest" onClick={() => setUnfolded((was) => new Set(was).add(at.path))}>{`${rest.length.toLocaleString("en-US")} ${first.length ? "other files" : "files"}, not kept`}<Icon name="down" size={12} /></button></div>}
      {all && rest.length > 500 && <p class="lay-hint" style={{ "--depth": depth }}>And {(rest.length - 500).toLocaleString("en-US")} more, which are not kept.</p>}
    </>;
  };

  const markTrouble = marking ? markWrong(marking.words.trim(), { id: "", name: marking.name }) : "";
  return <Sheet title={old ? `Change “${old.layout.name}”` : `Keep the layout of “${folder.split("/").at(-1)}”`} sub="The folder itself stays as it is." width={680} scrim onClose={onClose} footer={<>
    <span class="lay-sum" role="status">{look ? stop || <>Keeps {root ? pickedWords(root, picks) : ""}</> : ""}</span>
    <Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={!look || !!stop || busy} onClick={() => void keep()}>{old ? "Change layout" : "Keep layout"}</Button>
  </>}>
    {refused && <Banner tone="danger" role="alert" dismissLabel="Dismiss message" onDismiss={() => setRefused("")}>{refused}</Banner>}
    {failed ? <Banner tone="danger" role="alert" action={<Button size="sm" onClick={() => setAttempt((n) => n + 1)}>Retry</Button>}>{failed}</Banner>
      : !look || !root ? <p class="lay-wait" role="status"><Spinner /> Looking through the folder…</p> : <>
      <div class="lay-top">
        <Field label="Name of the layout" value={title} onInput={(to) => { setNamed(true); setName(to); }} error={title.length > MOST.name ? `Use ${MOST.name} characters at most.` : undefined} hint={twin ? `You have another layout called “${twin.layout.name}”.` : undefined} />
        {mine.length > 0 && <Select label="Keep it as" value={target} options={[{ value: NEW, label: "A new layout" }, ...mine.map((one) => ({ value: one.layout.id, label: `A change to “${one.layout.name}”` }))]} onChange={(to) => {
          setTarget(to);
          const stored = mine.find((one) => one.layout.id === to);
          setNamed(!!stored); setName(stored?.layout.name ?? "");
          if (!take(stored, root)) { setWords(offered.current); setPicks(firstPicks(look)); setFresh(new Set()); }
        }} />}
      </div>

      <section class="lay-part" aria-label="What changes each time">
        <h3>What changes each time</h3>
        <p class="lay-hint">{words.length ? "Ticked words become blanks. You are asked for new ones when you use the layout." : "Nothing yet. Mark the words in names that are others next time."}</p>
        {words.length > 0 && <ul class="lay-words" ref={list}>{words.map((word) => {
          const trouble = word.on ? nameWrong(word, words) : "", n = used.get(word.id) ?? 0;
          return <li key={word.id} data-off={word.on ? undefined : ""}>
            <Checkbox checked={word.on} onChange={(to) => set(word.id, { on: to })} label={<><span class="sr-only">Make a blank of </span><span class="lay-said" dir="auto">{word.value}</span></>} />
            <Icon name="right" size={12} />
            <input class="inp" aria-label={`What to call “${word.value}”`} value={word.name} disabled={!word.on} aria-invalid={!!trouble} aria-describedby={trouble ? `${troubleId}-${word.id}` : undefined} maxLength={LIMITS.name} onInput={(e) => set(word.id, { name: e.currentTarget.value })} />
            <span class="lay-why">{trouble ? <span id={`${troubleId}-${word.id}`} class="lay-warn">{trouble}</span> : <>{word.why && <span>{word.why}</span>}{n > 1 && <span>In {n} names here</span>}</>}</span>
          </li>;
        })}</ul>}
        {marking ? <div class="lay-mark" ref={markBox}>
          <Field label="Words that change" value={marking.words} onInput={(to) => setMarking({ ...marking, words: to })} onEnter={mark} error={markTrouble || undefined} hint="As they stand in a name or a text below." />
          <Field label="What to call them" value={marking.name} onInput={(to) => setMarking({ ...marking, name: to })} onEnter={mark} placeholder="Client" />
          <span class="lay-mark-acts"><Button disabled={!marking.words.trim() || !marking.name.trim() || !!markTrouble} onClick={mark}>Add blank</Button><Button kind="ghost" onClick={() => { setMarking(undefined); requestAnimationFrame(() => add.current?.querySelector("button")?.focus()); }}>Cancel</Button></span>
        </div> : words.length < LIMITS.blanks && <span ref={add}><Button size="sm" icon="plus" onClick={() => setMarking({ words: "", name: "" })}>Mark other words</Button></span>}
      </section>

      <section class="lay-part" aria-label="What a new one starts with">
        <h3>What a new one starts with</h3>
        <p class="lay-hint">Folders are kept, and files that look like starters. Tick others you always need: up to 500 KB each, 2 MB together.</p>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys only move between the ticks in it */}
        <div class="lay-tree lay-box" onKeyDown={stepTicks}>
          <TreeRow depth={0} kind="dir" file={root.name} on tick={false} note={root.was ? `“${root.was}” does not work on Windows` : undefined}><Name parts={cut(root.name, on)} called={called} /></TreeRow>
          {root.kids.length ? kids(root, 1) : <p class="lay-hint" style={{ "--depth": 1 }}>This folder is empty.</p>}
        </div>
        {(leftWords(look.left) || look.more) && <p class="lay-hint">{leftWords(look.left)}{look.more ? " This folder holds more than Files looks through, so not all of it is shown." : ""}</p>}
      </section>
    </>}
  </Sheet>;
}
