// Labs, Board kits: where a person makes a kit for the boards their agents draw, for any kind of work. Colors, their own words, objects
// of their own and scenes to start from, with a board beside them that shows each change at once. A kit is only data: it is checked
// before it is kept, and it is kept by Canvas, which draws the boards. The draft stays while Builder is open.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Field, IconButton, Segmented, Select } from "@mini/kit";
import { CATALOG, checkKit, FACES, KINDS, KIT, MADE, MAX, wrongColor, type BoardKit, type Face, type MadeObject, type Part, type KitScene as Scene } from "@mini/boardkit";
import type { HostModel } from "../core/app/model";
import { addCard, COLOR_SETS, copyOf, describeObject, describeScene, firstScene, hidden, kitFile, linkCards, type Made, nameFor, newKit, openKitFile, plainObject, removeCard, sameColors, setCard, titleCard, unfinished, unlinkCards, usedBy, withColors, withObject, withoutObject, withScene, withWord } from "../core/kitMake";
import { asImage, kitPicture, objectPicture, objectsBoard, SAMPLE } from "../core/kitPicture";
import type { BrokenKit, KitShelf } from "../core/kitShelf";
import type { KitTeam, TeamKit } from "../core/kitTeam";
import "./KitMaker.css";

type Mode = "light" | "dark";
type Tab = "look" | "objects" | "scenes";
const TABS: { value: Tab; label: string }[] = [{ value: "look", label: "Look" }, { value: "objects", label: "Objects" }, { value: "scenes", label: "Scenes" }];
const COLORS: readonly Face[] = ["blue", "sun", "leaf", "rose", "sky", "tom", "grape"];
/** The kinds a person has words for; the others are said by Mini while it works. */
const WORDS = Object.keys(KINDS).filter((k) => k !== "out" && k !== "pick");
const cap = (s: string): string => s && s[0].toUpperCase() + s.slice(1);
/** What was being made, so that closing the sheet loses nothing, and how it was when it was last kept (or not yet touched). */
let draft: BoardKit | null = null, asKept = "";
export const forgetDraft = (): void => { draft = null; asKept = ""; };
const unsaved = (): boolean => !!draft && JSON.stringify(draft) !== asKept;
/** Something to settle before going on. "Cancel" is always there beside the answers. */
interface Question { text: string; answers: { label: string; run: () => void }[] }

export function KitMaker({ model, shelf, team: openTeam, theme = "light", onTheme }: {
  model?: HostModel | null;
  /** Canvas's kits. Absent outside Mini: a kit can still be saved as a file. */
  shelf?: KitShelf | null;
  /** Opens the kits that the team shares; null in a person's own copy. */
  team?: () => Promise<KitTeam | null>;
  theme?: Mode;
  onTheme?: (f: (t: Mode) => void) => void;
}) {
  const [kit, setKit] = useState<BoardKit | null>(draft);
  const [kits, setKits] = useState<BoardKit[] | null>(null);
  const [using, setUsing] = useState<string | undefined>();
  const [mode, setMode] = useState<Mode>(theme);
  const [tab, setTab] = useState<Tab>("look");
  const [at, setAt] = useState(0);
  const [error, setError] = useState<string | undefined>();
  const [said, setSaid] = useState<string | undefined>();
  const [asking, setAsking] = useState<string | undefined>();
  const [doubt, setDoubt] = useState<string | undefined>();
  const [question, setQuestion] = useState<Question | undefined>();
  const [words, setWords] = useState({ object: "", scene: "" });
  const [broken, setBroken] = useState<BrokenKit[]>([]);
  const [team, setTeam] = useState<KitTeam | null>(null);
  const [shared, setShared] = useState<TeamKit[]>([]);
  const live = useRef(true), stop = useRef<AbortController | null>(null), file = useRef<HTMLInputElement>(null);

  const change = (next: BoardKit | null): void => { draft = next; setKit(next); setSaid(undefined); setError(undefined); setQuestion(undefined); };
  /** Another kit in the form, or the list. `kept`: it is on the shelf as it is, or nobody has put anything in it. */
  const open = (next: BoardKit | null, kept = true): void => { asKept = kept ? JSON.stringify(next) : ""; setDoubt(undefined); change(next); setAt(0); setTab("look"); };
  /** What is not kept yet is never replaced without asking. */
  const leave = (next: () => void): void => {
    if (!unsaved()) { next(); return; }
    const name = draft?.name || "This kit";
    setQuestion({ text: `"${name}" has changes that are not kept.`, answers: [...(shelf ? [{ label: "Keep them", run: () => { void keep(false).then((ok) => { if (ok && live.current) next(); }); } }] : []), { label: "Leave them out", run: next }] });
  };
  /** A kit from somewhere else. When another one here has its id, the person says which stays. */
  const bring = (k: BoardKit, then: (k: BoardKit) => void): void => {
    const mine = kits?.find((x) => x.id === k.id);
    if (!mine || JSON.stringify(mine) === JSON.stringify(k)) { then(k); return; }
    setQuestion({ text: `You have "${mine.name}" already, and this one is different.`, answers: [{ label: "Replace mine", run: () => then(k) }, { label: "Keep both", run: () => then(copyOf(k, kits ?? [])) }] });
  };
  const load = async (): Promise<void> => {
    if (!shelf) { setKits([]); if (!draft) open(newKit()); return; }
    try {
      const r = await shelf.list();
      if (!live.current) return;
      setKits(r.kits); setUsing(r.using); setBroken(r.broken ?? []);
      const t = openTeam ? await opening.current : null;
      if (live.current && !r.kits.length && !r.broken?.length && !t?.list().length && !draft) open(newKit());
    } catch { if (live.current) { setKits([]); if (!draft) open(newKit()); setError("Your kits could not be opened. Install Canvas and allow Builder to use it, or save the kit as a file."); } }
  };
  const opening = useRef<Promise<KitTeam | null>>(Promise.resolve(null));
  useEffect(() => {
    live.current = true;
    let off = (): void => {};
    // Without the team's shelf (no connection, no access) a person's own kits work as before.
    opening.current = Promise.resolve(openTeam?.() ?? null).catch(() => null);
    void opening.current.then((t) => {
      if (!t) return;
      if (!live.current) { t.close(); return; }
      const show = (): void => { if (live.current) setShared(t.list()); };
      const stop = t.onChange(show);
      off = () => { stop(); t.close(); };
      setTeam(t); show();
    });
    void load();
    onTheme?.((t) => { if (live.current) setMode(t); });
    return () => { live.current = false; stop.current?.abort(); off(); };
  }, []);

  /** Asks the model, one thing at a time, and lets the person stop it. */
  const ask = async <T,>(what: string, make: (signal: AbortSignal, model: HostModel) => Promise<Made<T>>, then: (v: T) => void): Promise<boolean> => {
    if (asking) return false;
    if (!model) { setError("This needs Mini's AI model. Open Builder inside Mini."); return false; }
    const c = stop.current = new AbortController();
    setAsking(what); setError(undefined); setSaid(undefined);
    try {
      const r = await make(c.signal, model);
      if (!live.current || c.signal.aborted) return false;
      if (r.ok) then(r.value); else setError(r.error);
      return r.ok;
    } finally { if (live.current) setAsking(undefined); }
  };
  /** Says how it went; answers whether it worked. */
  const attempt = async (work: () => Promise<void>, done: string | (() => string)): Promise<boolean> => {
    setError(undefined); setSaid(undefined); setQuestion(undefined);
    try { await work(); if (live.current) setSaid(typeof done === "string" ? done : done()); return true; }
    catch (e) { if (live.current) setError((e as Error)?.message || "That did not work. Try again."); return false; }
  };
  const shelfDo = async (work: (s: KitShelf) => Promise<void>, done: string): Promise<boolean> => (shelf ? attempt(async () => { await work(shelf); await load(); }, done) : false);
  /** The kit in the form as it can be kept, or nothing, and then the person is told what is missing. */
  const ready = (): BoardKit | undefined => {
    if (!draft) return undefined;
    const need = unfinished(draft), c = need.length ? { wrong: need } : checkKit(draft);
    if ("wrong" in c) { setQuestion(undefined); setSaid(undefined); setError(c.wrong.slice(0, 3).join(" ")); return undefined; }
    change(c.kit);
    return c.kit;
  };
  const keep = async (use: boolean): Promise<boolean> => {
    const k = ready();
    if (!k || !await shelfDo((s) => s.save(k, use), use ? "New boards use this kit now." : "Kept with your kits.")) return false;
    asKept = JSON.stringify(k);
    return true;
  };
  const share = (): void => { const k = team && ready(); if (k) void attempt(() => team.share(k), () => (team.list().some((t) => t.mine && t.kit.id === k.id && t.waiting) ? `It goes to ${team.name} when there is a connection.` : `Shared with ${team.name}. Everyone there who has Board kits on can use it. Share it again after you change it.`)); };
  const saveFile = (): void => {
    if (!kit) return;
    if (!shelf) asKept = JSON.stringify(kit); // the file is the only place it can be kept
    const f = kitFile(kit), url = URL.createObjectURL(new Blob([f.text], { type: "application/json" })), a = document.createElement("a");
    a.href = url; a.download = f.name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const openFile = async (f: File | undefined): Promise<void> => {
    if (!f) return;
    const r = openKitFile(await f.text());
    if (!live.current) return;
    if (!r.ok) { setQuestion(undefined); setError(r.error); return; }
    leave(() => bring(r.value, (k) => open(k, false)));
  };

  const opener = <>
    <input ref={file} type="file" accept=".json,application/json" hidden aria-label="Board kit file" onChange={(e) => { const el = e.currentTarget; void openFile(el.files?.[0]); el.value = ""; }} />
    <Button onClick={() => file.current?.click()}>Open a file</Button>
  </>;
  const notes = <>
    {question && (
      <Banner class="note" tone="warn" role="alert">
        <div class="stack"><span>{question.text}</span><div class="row-gap">{question.answers.map((a) => <Button key={a.label} size="sm" onClick={() => { setQuestion(undefined); a.run(); }}>{a.label}</Button>)}<Button size="sm" onClick={() => setQuestion(undefined)}>Cancel</Button></div></div>
      </Banner>
    )}
    {error && <Banner class="note" tone="warn" role="alert">{error}</Banner>}
    {said && <p class="muted small" role="status">{said}</p>}
  </>;

  if (!kit) return (
    <div class="stack" data-testid="kit-list">
      {!kits && <p class="muted small" role="status">Opening your kits…</p>}
      {!!kits?.length && (
        <ul class="km-kits" aria-label="Your kits">
          {kits.map((k) => (
            <li key={k.id} class="km-kit">
              <Dots colors={k.colors} />
              <span class="bp-text"><b>{k.name}</b><span class="muted small">{[using === k.id ? "In use on new boards" : "", count(k.objects?.length, "object"), count(k.scenes?.length, "scene")].filter(Boolean).join(" · ") || "Colours and words"}</span></span>
              <span class="grow" />
              {using === k.id
                ? <Button size="sm" onClick={() => void shelfDo((s) => s.use(null), "New boards use Mini's own kit again.")} label={`Stop using ${k.name}`}>Stop using</Button>
                : <Button size="sm" onClick={() => void shelfDo((s) => s.use(k.id), "New boards use this kit now.")} label={`Use ${k.name}`}>Use</Button>}
              <Button size="sm" onClick={() => open(k)} label={`Edit ${k.name}`}>Edit</Button>
              <Remove name={k.name} word="Delete" sure={doubt === k.id} ask={(on) => setDoubt(on ? k.id : undefined)} go={() => void shelfDo((s) => s.remove(k.id), `${k.name} was deleted. Boards drawn with it stay as they are.`)} />
            </li>
          ))}
        </ul>
      )}
      {broken.length > 0 && (
        <ul class="km-kits" aria-label="Kits that can't be read">
          {broken.map(({ id, name = "A kit without a name" }) => (
            <li key={id} class="km-kit">
              <span class="bp-text"><b>{name}</b><span class="muted small">This version of Mini can't read it. It still takes one of your places.</span></span>
              <span class="grow" />
              <Remove name={name} word="Delete" sure={doubt === id} ask={(on) => setDoubt(on ? id : undefined)} go={() => void shelfDo((s) => s.remove(id), `${name} was deleted.`)} />
            </li>
          ))}
        </ul>
      )}
      {team && shared.length > 0 && (
        <section class="stack" aria-label="From your team">
          <b>{`From your team in ${team.name}`}</b>
          <ul class="km-kits">
            {shared.map((t) => {
              const about = t.mine ? `${t.kit.name}, shared by you` : `${t.kit.name} from ${t.by}`;
              return (
                <li key={t.key} class="km-kit">
                  <Dots colors={t.kit.colors} />
                  <span class="bp-text"><b>{t.kit.name}</b><span class="muted small">{[t.waiting ? "Waiting for a connection" : t.mine ? "Shared by you" : `Shared by ${t.by}`, count(t.kit.objects?.length, "object"), count(t.kit.scenes?.length, "scene")].filter(Boolean).join(" · ")}</span></span>
                  <span class="grow" />
                  <Button size="sm" onClick={() => bring(t.kit, (k) => void shelfDo((s) => s.save(k, true), "New boards use this kit now. It is with your kits too."))} label={`Use ${about}`}>Use</Button>
                  <Button size="sm" onClick={() => open(copyOf(t.kit, kits ?? []), false)} label={`Copy ${about}`}>Copy to edit</Button>
                  {team.canWrite() && <Remove name={about} word="Take back" sure={doubt === t.key} ask={(on) => setDoubt(on ? t.key : undefined)} go={() => void attempt(() => team.takeBack(t.key), `${t.kit.name} is no longer shared. Whoever uses it keeps it.`)} />}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <div class="row-gap"><Button kind="primary" onClick={() => open(newKit())}>New kit</Button>{opener}</div>
      {notes}
    </div>
  );

  const scenes = kit.scenes ?? [], scene = scenes[Math.min(at, scenes.length - 1)], where = Math.min(at, scenes.length - 1);
  const objects = kit.objects ?? [];
  /** The kit as it is when the model answers: the person may have changed it meanwhile, or opened another. */
  const now = (work: (k: BoardKit) => void): void => { if (draft?.id === kit.id) work(draft); };
  return (
    <div class="km" data-testid="kit-maker">
      <div class="km-form stack">
        <Field label="Kit name" value={kit.name} onInput={(name) => change({ ...kit, name: name.slice(0, KIT.name) })} />
        <Segmented label="Part of the kit" items={TABS} value={tab} onChange={setTab} />
        {tab === "look" && <Look kit={kit} change={change} />}
        {tab === "objects" && (
          <div class="stack">
            {objects.length >= MADE.kit ? <p class="muted small">{`A kit holds ${MADE.kit} objects of its own. Take one out to make another.`}</p> : <Asker key="object" words={words.object} setWords={(object) => setWords((w) => ({ ...w, object }))} label="Describe an object" placeholder="A greenhouse that fills up as plants grow" go="Draw it" busy={asking === "object"} doing="Drawing it. This can take a minute." stop={() => stop.current?.abort()}
              ask={(words) => ask("object", (signal, m) => describeObject({ model: m, signal }, words, kit), (o: MadeObject) => now((k) => change(withObject(k, o))))} />}
            {objects.length > 0 && (
              <ul class="km-objects" aria-label="Your objects">
                {objects.map((o) => (
                  <li key={o.name} class="km-object">
                    <img src={asImage(objectPicture({ is: o.name }, kit))} alt="" width={66} height={69} />
                    <span class="bp-text"><b>{cap(o.name)}</b><span class="muted small">{o.for}</span></span>
                    <span class="grow" />
                    <IconButton icon="trash" label={`Remove ${o.name}`} onClick={() => change(withoutObject(kit, o.name))} />
                  </li>
                ))}
              </ul>
            )}
            <details class="km-more"><summary>{Object.keys(CATALOG).length} ready objects come with every kit</summary>
              <ul class="km-ready" aria-label="Ready objects">
                {Object.entries(CATALOG).map(([is, o]) => <li key={is} title={o.for}><img src={asImage(objectPicture(plainObject(is), kit))} alt="" width={44} height={46} /><span class="small">{is}</span></li>)}
              </ul>
            </details>
          </div>
        )}
        {tab === "scenes" && (
          <div class="stack">
            <p class="muted small">A scene is a board to start from. The agent picks one when the work fits, and fills it in.</p>
            {scenes.length < KIT.scenes && <Asker key="scene" words={words.scene} setWords={(scene) => setWords((w) => ({ ...w, scene }))} label="Describe a scene" placeholder="Planning a wedding with a fixed budget" go="Lay it out" busy={asking === "scene"} doing="Laying it out. This can take a minute." stop={() => stop.current?.abort()}
              ask={(words) => ask("scene", (signal, m) => describeScene({ model: m, signal }, words, kit), (s: Scene) => now((k) => { const n = k.scenes?.length ?? 0; change(withScene(k, n, { ...s, name: nameFor(k, s.name) })); setAt(n); }))} />}
            <div class="row-gap" role="group" aria-label="Your scenes">
              {scenes.map((s, i) => <Button key={i} size="sm" pressed={i === where} onClick={() => setAt(i)}>{s.name || "No name"}</Button>)}
              {scenes.length < KIT.scenes && <Button size="sm" icon="plus" onClick={() => { change(withScene(kit, scenes.length, firstScene(nameFor(kit, "New scene")))); setAt(scenes.length); }}>Empty scene</Button>}
            </div>
            {scene && <SceneForm key={where} scene={scene} kit={kit} change={(s) => change(withScene(kit, where, s))} remove={() => { change(withScene(kit, where, null)); setAt(0); }} />}
          </div>
        )}
      </div>
      <div class="km-side stack">
        <Preview kit={kit} mode={mode} setMode={setMode} tab={tab} scene={scene} />
        {notes}
        <div class="row-gap">
          {shelf && <Button kind="primary" disabled={!!asking} onClick={() => void keep(true)}>Use on my boards</Button>}
          {shelf && <Button disabled={!!asking} onClick={() => void keep(false)}>Keep</Button>}
          <Button onClick={saveFile}>Save as file</Button>
          {team?.canWrite() && <Button disabled={!!asking} onClick={share}>{`Share with ${team.name}`}</Button>}
          <span class="grow" />
          {shelf && <Button onClick={() => leave(() => open(null))}>All my kits</Button>}
          {!shelf && opener}
        </div>
        {!shelf && <p class="muted small">Open Builder inside Mini to use the kit on your boards.</p>}
      </div>
    </div>
  );
}
const count = (n: number | undefined, one: string): string => (n ? `${n} ${one}${n > 1 ? "s" : ""}` : "");

const Dots = ({ colors }: { colors: BoardKit["colors"] }) => <span class="km-dots" aria-hidden="true">{COLORS.slice(0, 5).map((c) => <i key={c} style={{ background: colors?.[c] ?? FACES[c] }} />)}</span>;
/** Takes something away after a second press, on another button: "Cancel" stands where the first press was, so a double press does nothing. */
function Remove({ name, word, sure, ask, go }: { name: string; word: string; sure: boolean; ask: (on: boolean) => void; go: () => void }) {
  const row = useRef<HTMLSpanElement>(null);
  useEffect(() => { if (sure) row.current?.querySelector<HTMLElement>("button:last-of-type")?.focus(); }, [sure]);
  return (
    <span class="row-gap" ref={row}>
      {sure && <Button key="sure" size="sm" kind="danger" onClick={() => { ask(false); go(); }} label={`${word} ${name} for good`}>{word === "Delete" ? "Delete for good" : "Take back for everyone"}</Button>}
      {sure ? <Button key="cancel" size="sm" onClick={() => ask(false)}>Cancel</Button> : <Button key="ask" size="sm" onClick={() => ask(true)} label={`${word} ${name}`}>{word}</Button>}
    </span>
  );
}

/** A sentence for the model, with one button, and a way to stop. */
function Asker({ words, setWords, label, placeholder, go, busy, doing, ask, stop }: { words: string; setWords: (w: string) => void; label: string; placeholder: string; go: string; busy: boolean; doing: string; ask: (words: string) => Promise<boolean>; stop: () => void }) {
  const send = async (): Promise<void> => { if (words.trim() && !busy && await ask(words)) setWords(""); };
  return (
    <div class="stack km-ask">
      <div class="row-gap">
        <Field label={label} width="100%" value={words} placeholder={placeholder} disabled={busy} onInput={setWords} onEnter={() => void send()} />
        {busy ? <Button onClick={stop}>Stop</Button> : <Button disabled={!words.trim()} onClick={() => void send()}>{go}</Button>}
      </div>
      {busy && <p class="muted small" role="status">{doing}</p>}
    </div>
  );
}

function Look({ kit, change }: { kit: BoardKit; change: (k: BoardKit) => void }) {
  const wrong = COLORS.flatMap((c) => { const hex = kit.colors?.[c]; const no = hex && wrongColor(c, hex); return no ? [c] : []; });
  const faint = COLORS.flatMap((c) => { const lost = wrong.includes(c) ? [] : hidden(c, kit); return lost.length ? [`${lost.join(" and ")} shapes would hardly show on your colour for ${usedBy(c, kit)[0]}`] : []; });
  return (
    <div class="stack">
      <div class="km-sets" role="group" aria-label="Colour sets">
        {COLOR_SETS.map((s) => (
          <button key={s.name} type="button" class="km-set" aria-pressed={sameColors(kit.colors, s.colors)} onClick={() => change(withColors(kit, s.colors))}>
            <Dots colors={s.colors} />{s.name}
          </button>
        ))}
      </div>
      <ul class="km-colors" aria-label="Colours">
        {COLORS.map((c) => {
          const words = usedBy(c, kit).join(", ");
          return <li key={c}><input type="color" class="mini-color" aria-label={`Colour for ${words}`} value={kit.colors?.[c] ?? FACES[c]} onInput={(e) => change(withColors(kit, { ...kit.colors, [c]: e.currentTarget.value.toLowerCase() }))} /><span class="small">{words}</span></li>;
        })}
      </ul>
      {wrong.length > 0 && <Banner class="note" tone="warn" role="alert">{`The colour for ${wrong.map((c) => usedBy(c, kit)[0]).join(" and ")} is too dark for the black lines of an object. Pick a lighter one.`}</Banner>}
      {faint.length > 0 && <Banner class="note" tone="info" role="status">{`${cap(faint.join(", and "))}. You can still use it.`}</Banner>}
      <div class="km-words" role="group" aria-label="Your words">
        <p class="muted small">What you call things. Leave one empty to keep Mini's word. The agent learns them.</p>
        {WORDS.map((k) => <Field key={k} label={cap(KINDS[k].about.split(/[;,]/)[0])} value={kit.words?.[k] ?? ""} placeholder={KINDS[k].tag} onInput={(w) => change(withWord(kit, k, w.slice(0, MAX.tag)))} />)}
      </div>
    </div>
  );
}

function SceneForm({ scene, kit, change, remove }: { scene: Scene; kit: BoardKit; change: (s: Scene) => void; remove: () => void }) {
  const parts = scene.board.picture.parts, links = scene.board.picture.links ?? [], title = (id: string): string => { const i = parts.findIndex((p) => p.id === id); return parts[i]?.title || `card ${i + 1}`; };
  const kinds = Object.entries(KINDS).filter(([k]) => k !== "out").map(([value, k]) => ({ value, label: kit.words?.[value] || k.tag }));
  const things = [...(kit.objects ?? []).map((o) => o.name), ...(scene.board.objects ?? []).map((o) => o.name).filter((n) => !kit.objects?.some((o) => o.name === n)), ...Object.keys(CATALOG).filter((n) => n !== "split")].map((value) => ({ value, label: cap(value) }));
  const own = new Set((kit.objects ?? []).map((o) => o.name));
  return (
    <div class="stack" data-testid="scene-form">
      <Field label="Scene name" value={scene.name} onInput={(v) => change({ ...scene, name: v.slice(0, KIT.name) })} />
      <Field label="Use for" value={scene.use} placeholder="Planning an event with a fixed budget" onInput={(v) => change({ ...scene, use: v.slice(0, KIT.use) })} />
      <Field label="Goal" value={scene.board.goal} placeholder="What the person wants to end up with" onInput={(v) => change({ ...scene, board: { ...scene.board, goal: v.slice(0, MAX.goal) } })} />
      <ol class="km-cards" aria-label="Cards">
        {parts.map((p: Part) => {
          const name = title(p.id), to = links.filter((l) => l[0] === p.id), free = parts.filter((x) => x.id !== p.id && !to.some((l) => l[1] === x.id));
          return (
            <li key={p.id} class="km-card">
              <div class="row-gap">
                <Field ariaLabel={`Title of ${name}`} width="100%" value={p.title} placeholder="Card title" onInput={(v) => change(titleCard(scene, p.id, v.slice(0, MAX.title)))} />
                <IconButton icon="trash" label={`Remove ${name}`} disabled={parts.length < 2} onClick={() => change(removeCard(scene, p.id))} />
              </div>
              <div class="km-two">
                <Select ariaLabel={`Kind of ${name}`} value={p.kind} options={kinds} onChange={(kind) => change(setCard(scene, p.id, { kind }))} />
                <Select ariaLabel={`Object on ${name}`} value={String(p.object?.is ?? "sign")} options={p.object?.is === "split" ? [{ value: "split", label: "Split" }, ...things] : things} onChange={(is) => change(setCard(scene, p.id, { object: own.has(is) ? { is } : plainObject(is, p.title) }))} />
              </div>
              <div class="row-gap">
                {to.map((l) => <Button key={l[1]} size="sm" icon="x" label={`Remove the link from ${name} to ${title(l[1])}`} onClick={() => change(unlinkCards(scene, p.id, l[1]))}>{`to ${title(l[1])}`}</Button>)}
                {free.length > 0 && links.length < MAX.links && <Select ariaLabel={`Link ${name} to`} value="" options={[{ value: "", label: "Link to…" }, ...free.map((x) => ({ value: x.id, label: title(x.id) }))]} onChange={(id) => { if (id) change(linkCards(scene, p.id, id)); }} />}
              </div>
            </li>
          );
        })}
      </ol>
      <div class="row-gap">
        {parts.length < MAX.parts && <Button icon="plus" onClick={() => change(addCard(scene))}>Add a card</Button>}
        <span class="grow" />
        <Button onClick={remove}>Remove scene</Button>
      </div>
    </div>
  );
}

/** With a word where the person has written none yet, so that the board shows where each goes. */
const named = (b: Scene["board"]): Scene["board"] => ({ ...b, goal: b.goal || "The goal", picture: { ...b.picture, parts: b.picture.parts.map((p, i) => (p.title ? p : { ...p, title: `Card ${i + 1}` })) } });
/** The board beside the form. A half-typed kit still draws: what can't be drawn yet leaves the last picture standing. */
function Preview({ kit, mode, setMode, tab, scene }: { kit: BoardKit; mode: Mode; setMode: (m: Mode) => void; tab: Tab; scene: Scene | undefined }) {
  const board = tab === "scenes" && scene ? named(scene.board) : tab === "objects" && kit.objects?.length ? objectsBoard(kit.objects) : SAMPLE, last = useRef("");
  const src = useMemo(() => { try { last.current = asImage(kitPicture(board, kit, { dark: mode === "dark" })); } catch { /* the last one stays */ } return last.current; }, [board, kit, mode]);
  return (
    <div class="stack">
      <div class="row-gap"><b>{tab === "scenes" && scene ? scene.name : "How it looks"}</b><span class="grow" /><Segmented kind="choice" label="Preview" items={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} value={mode} onChange={setMode} /></div>
      <div class={`km-preview ${mode}`} data-testid="kit-preview"><img src={src} alt={tab === "scenes" && scene ? `The scene ${scene.name}: ${scene.board.picture.parts.map((p) => p.title).join(", ")}` : "A sample board drawn with this kit"} /></div>
    </div>
  );
}
