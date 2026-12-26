// Choosing a card's cover (covers.ts): a small panel with the colours, the patterns and a picture from this device. What is picked is
// on the board at once; when the panel closes, one message says what was done and takes all of it back with Undo.
import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Field, FilePicker, Popover, Segmented } from "@mini/kit";
import { mini } from "@mini/sdk";
import { CoverArt } from "./CardCover";
import type { CardLook } from "./cardLook";
import { colorHue } from "./core";
import { COVER_ACCEPT, coverPicture, picturesIn } from "./coverImage";
import { COVERS_OFFLINE, COVER_COLORS, COVER_PARTS, COVER_PATTERNS, WORDS_MAX, cleanWords, coverDone, coverWords, withColor, withPattern, type Cover, type CoverPart, type PictureCover } from "./covers";
import { useCovers, type CoverStore } from "./useCovers";
import { useTakeBack } from "./useTakeBack";
import "./covers.css";

const WIDTH = 316;
interface At { task: string; title: string; x: number; y: number; /** From an open task, not from a card. */ sheet: boolean }

/** One choice of a row of them: a real radio button, so that the arrow keys and a screen reader work as they do everywhere. */
function Choices<T extends string>({ name, legend, list, value, disabled, onPick, draw }: { name: string; legend: string; list: readonly { id: T; label: string }[]; value: T | undefined; disabled: boolean; onPick: (id: T) => void; draw: (id: T) => JSX.Element }) {
  return (
    <fieldset class="cv-set" disabled={disabled}>
      <legend class="lbl">{legend}</legend>
      <div class="cv-row">
        {list.map((c, i) => (
          <label key={c.id} class="cv-pick" title={c.label}>
            <input type="radio" name={name} value={c.id} aria-label={c.label} checked={c.id === value} tabIndex={c.id === value || (!value && i === 0) ? 0 : -1} onChange={() => onPick(c.id)} />
            {draw(c.id)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function CoverPicker({ at, store, team, look, onClose }: { at: At; store: CoverStore; team: boolean; look: CardLook; onClose: (was: Cover | null, last: Promise<string | null>) => void }) {
  const now = store.by.get(at.task) ?? null, was = useRef(now), last = useRef<Promise<string | null>>(Promise.resolve(null));
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [over, setOver] = useState(false);
  const src = now?.kind === "picture" ? now.src : "", kept = now?.kind === "picture" ? now.words : "", [words, setWords] = useState(kept);
  // Another picture, or a teammate's words, take the place of what stands here.
  useEffect(() => setWords(kept), [src, kept]);
  const here = useRef(true), shown = useRef({ now, words, busy, off: store.offline }); shown.current = { now, words, busy, off: store.offline };
  useEffect(() => () => { here.current = false; }, []);

  const set = (next: Cover | null) => {
    setError("");
    const going = store.change(at.task, next);
    last.current = going;
    void going.then((why) => { if (why && here.current && last.current === going) setError(why); });
  };
  /** What was typed is kept when the field is left or the panel closes, not at each letter. */
  const keepWords = () => { const { now: c, words: w } = shown.current; if (c?.kind === "picture" && cleanWords(w) !== c.words) set({ ...c, words: cleanWords(w) }); };
  const close = () => { keepWords(); onClose(was.current, last.current); };
  const take = async (files: readonly File[]) => {
    const file = files[0];
    if (!file || shown.current.busy || shown.current.off) return;
    setBusy(true); setError("");
    const made = await coverPicture(file);
    if (!here.current) return;
    setBusy(false);
    if ("why" in made) setError(made.why); else set({ kind: "picture", src: made.src, words: "", part: "middle" });
  };
  // The keyboard starts on the colour that is on. With none, the panel starts at its first choice by itself.
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { body.current?.querySelector<HTMLElement>("input:checked")?.focus({ preventScroll: true }); }, []);
  const taking = useRef(take); taking.current = take;
  useEffect(() => {
    // A picture can be pasted wherever the keyboard is while the panel is open; pasted words are left to the field.
    const paste = (e: ClipboardEvent) => { const files = picturesIn(e.clipboardData?.files); if (!files.length) return; e.preventDefault(); e.stopPropagation(); void taking.current(files); };
    document.addEventListener("paste", paste, true);
    return () => document.removeEventListener("paste", paste, true);
  }, []);
  const holds = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
  const drag = (e: DragEvent) => { if (!holds(e)) return; e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = busy || store.offline ? "none" : "copy"; setOver(!busy && !store.offline); };
  const drop = (e: DragEvent) => { if (!holds(e)) return; e.preventDefault(); setOver(false); void take(Array.from(e.dataTransfer?.files ?? [])); };

  const paint = now?.kind === "paint" ? now : null, off = store.offline || busy;
  const hidden = look.hide.includes("cover") ? "Your cards leave covers out. Turn them on under Display." : now?.kind === "picture" && look.size === "compact" ? "Compact cards leave pictures out." : "";
  return (
    <Popover x={at.x} y={at.y} width={WIDTH} label={`Cover of ${at.title}`} role="dialog" onClose={close}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a file may be dropped anywhere on the panel; "Choose a picture" does the same for everybody. */}
      <div ref={body} class="cv-body" data-over={over ? "" : undefined} onDragOver={drag} onDragEnter={drag} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }} onDrop={drop}>
        <div class="cv-show" data-none={now ? undefined : ""}>
          {now && <CoverArt cover={now} />}
          <span class={now ? "sr-only" : "cv-say"} role="status">{busy ? "Making the picture smaller…" : over ? "Drop the picture here" : now ? coverWords(now) : "No cover yet"}</span>
          {now && (busy || over) && <span class="cv-veil" aria-hidden="true">{busy ? "Making the picture smaller…" : "Drop the picture here"}</span>}
        </div>
        <Choices name="cv-color" legend="Colour" list={COVER_COLORS} value={paint?.color} disabled={off} onPick={(c) => set(withColor(now, c))}
          draw={(id) => <span class="cv-dot" style={{ "--cv-hue": colorHue(id) } as Record<string, string>} />} />
        <Choices name="cv-pattern" legend="Pattern" list={COVER_PATTERNS} value={paint?.pattern} disabled={off} onPick={(p) => set(withPattern(now, p))}
          draw={(id) => <span class="cv-tile"><CoverArt cover={{ ...withPattern(now, id) }} /></span>} />
        <FilePicker label="Picture" accept={COVER_ACCEPT} disabled={off} buttonLabel={now?.kind === "picture" ? "Choose another" : "Choose a picture"} emptyText="or paste or drop one" onFiles={(f) => void take(f)} />
        {now?.kind === "picture" && <>
          <div onFocusOut={keepWords}><Field label="What it shows, for people who cannot see it" value={words} placeholder="The team on the roof" disabled={off} onInput={(t) => setWords(t.slice(0, WORDS_MAX))} onEnter={keepWords} /></div>
          <div class="cv-part"><span class="lbl">Part in sight</span>
            <Segmented<CoverPart> kind="choice" label="Part in sight" value={now.part} onChange={(part) => { if (!off) set({ ...(shown.current.now as PictureCover), words: cleanWords(shown.current.words), part }); }} items={COVER_PARTS.map((p) => ({ ...p }))} /></div>
        </>}
        {error ? <p class="cv-note err" role="alert">{error}</p> : store.offline ? <p class="cv-note" role="status">{COVERS_OFFLINE}</p>
          : (hidden || team) && <p class="cv-note">{hidden || "Everyone on this board sees it."}</p>}
      </div>
      <div class="cv-foot">
        {now && <Button size="sm" kind="ghost" icon="trash" disabled={off} onClick={() => { set(null); onClose(was.current, last.current); }}>Remove cover</Button>}
        <span class="grow" />
        <Button size="sm" onClick={close}>Done</Button>
      </div>
    </Popover>
  );
}

export interface CoverUi {
  by: CoverStore["by"];
  mayWrite: boolean;
  /** Opens the panel under `from`, or under the task's card. */
  open: (task: { id: string; title: string }, from?: Element) => void;
  /** A copy of a task looks like it. */
  copy: (from: string, to: string) => void;
  /** "Add cover", for an open task that has none. */
  button: (task: { id: string; title: string }) => JSX.Element | null;
  /** The cover at the top of an open task, with the way to change it. */
  band: (task: { id: string; title: string }) => JSX.Element | null;
  picker: JSX.Element | null;
}

export function useCoverUi(o: Parameters<typeof useCovers>[0] & { look: CardLook; tasks: readonly { id: string }[] }): CoverUi {
  const store = useCovers(o), [at, setAt] = useState<At | null>(null), takeBack = useTakeBack();
  const there = !!at && store.mayWrite && o.tasks.some((t) => t.id === at.task);
  // The task, the board or the right to change it went while the panel was open.
  useEffect(() => { if (at && !there) setAt(null); }, [at, there]);
  const by = useRef(store.by); by.current = store.by;
  const open: CoverUi["open"] = (task, from) => {
    const el = from ?? [...document.querySelectorAll<HTMLElement>("[data-task]")].find((n) => n.dataset.task === task.id), r = el?.getBoundingClientRect();
    setAt({ task: task.id, title: task.title, x: Math.max(8, Math.min(r?.left ?? 8, innerWidth - WIDTH - 8)), y: (r?.bottom ?? 0) + 4, sheet: !!from });
  };
  const closed = async (task: string, was: Cover | null, last: Promise<string | null>) => {
    setAt(null);
    // "Add cover" went when it was used and "Change cover" stands in its place, or the other way round: the keyboard goes there.
    if (at?.sheet) setTimeout(() => document.querySelector<HTMLElement>(".cv-open")?.focus({ preventScroll: true }), 0);
    const why = await last, now = by.current.get(task) ?? null, done = coverDone(was, now);
    if (why) mini.ui.toastError(why);
    if (done) takeBack(done, async () => { const no = await store.putBack(task, now, was); if (no) mini.ui.toastError(no); return !no; });
  };
  const button = (task: { id: string; title: string }, words: string) => (
    <Button size="sm" class="cv-open" kind={words === "Add cover" ? "ghost" : undefined} icon="image" haspopup="dialog" expanded={at?.task === task.id} title="A colour, a pattern or a picture on the card" onClick={(e) => { const from = e.currentTarget as HTMLElement; if (at) setAt(null); else open(task, from); }}>{words}</Button>
  );
  return {
    by: store.by, mayWrite: store.mayWrite, open,
    copy: (from, to) => { const c = by.current.get(from); if (c && store.mayWrite) void store.change(to, c); },
    button: (task) => (store.mayWrite && !store.by.has(task.id) ? button(task, "Add cover") : null),
    band: (task) => {
      const cover = store.by.get(task.id);
      if (!cover) return null;
      return <div class="cv-band"><CoverArt cover={cover} /><span class="sr-only">{coverWords(cover)}</span>{store.mayWrite && button(task, "Change cover")}</div>;
    },
    picker: at && there ? <CoverPicker key={at.task} at={at} store={store} team={!o.personal} look={o.look} onClose={(was, last) => void closed(at.task, was, last)} /> : null,
  };
}
