// Crop and resize a picture (Labs): the editor. The picture and its crop, what is chosen beside it, and at the foot what the copy
// will weigh before it is saved. It only ever makes a copy: the picture itself is never written to.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Banner, BusyButton, Button, Dialog, EmptyPanel, formatShortcut, IconButton, SvgIcon } from "@mini/kit";
import { formatBytes } from "../core";
import { PictureProblem } from "../previews/bytes";
import { formats, fitted, makeCopy, shinesThrough, weigh, type Weight } from "./draw";
import { loadPicture, type Loaded } from "./load";
import { beginSteps, changeWords, count, dimsWords, editedName, firstFormat, flipEdit, FORMAT_WORDS, freeName, isWhole, MOST_SAVED, outSize, redoStep, roughly, startEdit, step, tooLong, turnEdit, undoStep, viewOf, type Edit, type Format, type Steps } from "./model";
import { Panel } from "./Panel";
import { Stage } from "./Stage";
import "./edit.css";

const drawn = (inner: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
// The kit's round arrows mean Undo and Redo here, so a turn shows the picture that turns.
const TURN_RIGHT = drawn('<rect x="9" y="11" width="12" height="10" rx="1.5"/><path d="M3 15V9.5A4.5 4.5 0 0 1 7.5 5H13"/><path d="m10.5 2 3 3-3 3"/>');
const TURN_LEFT = drawn('<rect x="3" y="11" width="12" height="10" rx="1.5"/><path d="M21 15V9.5A4.5 4.5 0 0 0 16.5 5H11"/><path d="m13.5 2-3 3 3 3"/>');
const FLIP = drawn('<path d="M12 3v18" stroke-dasharray="2 3.5"/><path d="M8.5 7 3 17h5.5z"/><path d="M15.5 7 21 17h-5.5z"/>');

/** Weighing waits until the picture has been left alone for this long. */
const SETTLE_MS = 220;
const nextFrame = () => new Promise<void>((ok) => { requestAnimationFrame(() => setTimeout(ok)); });
const sizeWords = ({ bytes = 0, copy }: Partial<Weight>) => copy ? formatBytes(bytes) : `about ${formatBytes(roughly(bytes)).replace(".0 KB", " KB")}`;
const wordsOf = (e: unknown) => (e as Error)?.message || "It could not be made.";

interface Ready { picture: Loaded; small: HTMLCanvasElement; can: Format[]; first: Edit }
interface Weighed extends Partial<Weight> { of: string; failed?: string }

export function Editor({ path, names, onSave, onClose }: {
  path: string;
  /** The names beside the picture, to say what the copy will be called. */
  names: () => Promise<string[]>;
  /** Writes the copy. Answers with a reason in words when it was not saved. */
  onSave: (copy: Blob, name: string) => Promise<string | undefined>;
  onClose: () => void;
}) {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const [attempt, setAttempt] = useState(0);
  const [progress, setProgress] = useState(0);
  const [ready, setReady] = useState<Ready>();
  const [failed, setFailed] = useState<{ words: string; again: boolean }>();
  const [taken, setTaken] = useState<string[]>([]);
  const [steps, setSteps] = useState<Steps>();
  const [turns, setTurns] = useState(0);
  const [weight, setWeight] = useState<Weighed>();
  const [clear, setClear] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const [leaving, setLeaving] = useState(false);
  const [said, setSaid] = useState("");
  const onScreen = useRef<HTMLCanvasElement>(), mounted = useRef(true), body = useRef<HTMLDivElement>(null);
  useEffect(() => () => { mounted.current = false; }, []);

  useEffect(() => {
    let live = true, picture: Loaded | undefined;
    setFailed(undefined); setReady(undefined); setProgress(0);
    void names().then((all) => { if (live) setTaken(all); }, () => {});
    (async () => {
      picture = await loadPicture(path, () => live, (part) => { if (live) setProgress(part); });
      if (!picture) return;
      const can = await formats(), small = fitted(picture.image, picture.dims);
      if (!live) { picture.letGo(); return; }
      const seeThrough = picture.type !== "image/jpeg" && shinesThrough(small, { x: 0, y: 0, ...picture.dims }, picture.dims);
      const first = startEdit(picture.dims, firstFormat(picture.type, seeThrough, can));
      setClear(seeThrough); setSteps(beginSteps(first)); setReady({ picture, small, can, first });
    })().catch((e) => { if (live) setFailed({ words: wordsOf(e), again: e instanceof PictureProblem && e.retry }); });
    return () => { live = false; picture?.letGo(); };
  }, [path, attempt]);
  // The crop is where the keys are wanted, once there is one.
  useLayoutEffect(() => { if (ready) body.current?.querySelector<HTMLElement>(".pe-crop")?.focus({ preventScroll: true }); }, [ready]);

  const edit = steps?.now, source = ready?.picture.dims;
  const made = edit && JSON.stringify([edit.turn, edit.flip, edit.crop, edit.size, edit.format, edit.format === "png" ? "" : edit.quality]);
  const out = edit && outSize(edit.crop, edit.size), long = out && tooLong(out);
  useEffect(() => {
    if (!ready || !edit || !made || saving || weight?.of === made) return;
    if (long) { setWeight({ of: made }); return; }
    let live = true;
    const wait = setTimeout(() => {
      weigh(ready.picture.image, ready.picture.dims, edit).then((got) => {
        if (!live) return;
        const size = outSize(edit.crop, edit.size);
        setWeight({ of: made, ...got });
        setSaid(`${isWhole(edit, ready.picture.dims) ? "" : `Crop ${count(edit.crop.w)} by ${count(edit.crop.h)}, ${count(edit.crop.x)} from the left, ${count(edit.crop.y)} from the top. `}The copy will be ${count(size.w)} by ${count(size.h)}, ${sizeWords(got)}.`);
      }, (e) => { if (live) setWeight({ of: made, failed: wordsOf(e) }); });
    }, SETTLE_MS);
    return () => { live = false; clearTimeout(wait); };
  }, [ready, made, saving, long]);

  const change = (next: Edit, tag?: string) => { if (!saving) { setProblem(""); setSteps((s) => s && step(s, next, tag)); } };
  const travel = (by: typeof undoStep) => { if (!saving) { setProblem(""); setTurns((n) => n + 1); setSteps((s) => s && by(s)); } };
  const press = (next: Edit) => { setTurns((n) => n + 1); change(next); };
  const changed = !!edit && !!ready && JSON.stringify(edit) !== JSON.stringify(ready.first);
  const leave = () => { if (saving) return; if (leaving) setLeaving(false); else if (changed) setLeaving(true); else onClose(); };
  // The dialog keeps the first answer to Escape it was given, so that one asks for the newest.
  const leaveNow = useRef(leave);
  leaveNow.current = leave;
  const [close] = useState(() => () => leaveNow.current());

  const latest = useRef(travel);
  latest.current = travel;
  useEffect(() => {
    // Ahead of Files' own Undo and Rewind, which share these keys.
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.isComposing) return;
      const k = e.key.toLowerCase(), by = k === "z" ? e.shiftKey ? redoStep : undoStep : k === "y" && !e.shiftKey ? redoStep : undefined;
      if (!by) return;
      e.preventDefault(); e.stopPropagation();
      latest.current(by);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);

  const save = async () => {
    if (!ready || !edit || saving || long) return;
    setSaving(true); setProblem(""); setLeaving(false);
    let why: string | undefined;
    try {
      await nextFrame();
      const copy = weight?.of === made && weight?.copy ? weight.copy : await makeCopy(ready.picture.image, ready.picture.dims, edit);
      if (!mounted.current) return;
      if (copy.size > MOST_SAVED) {
        setWeight({ of: made ?? "", bytes: copy.size, copy });
        why = `Nothing was saved. The copy would be ${formatBytes(copy.size)}, and Files can save up to 10 MB at a time. Choose a smaller size${edit.format === "png" ? " or JPEG" : edit.quality === "small" ? "" : " or a smaller file"}.`;
      } else why = await onSave(copy, editedName(name, edit.format));
    } catch (e) { why = `Nothing was saved. ${wordsOf(e)}`; }
    if (!mounted.current) return;
    setSaving(false);
    if (why) setProblem(why);
  };

  const white = !!edit && edit.format === "jpeg" && clear;
  const cutClear = white && !!edit && !!source && !!onScreen.current && shinesThrough(onScreen.current, edit.crop, viewOf(source, edit.turn));
  const fresh = weight?.of === made ? weight : undefined;
  // While a new weight is on its way the last one stays, dimmed, so the line does not jump.
  const shown = fresh ?? weight;
  const notes: { key: string; words: string }[] = !edit || !ready ? [] : [
    ...(ready.picture.place ? [{ key: "place", words: "The copy leaves out where it was taken." }] : []),
    ...(ready.picture.moves ? [{ key: "moves", words: "This picture moves. The copy keeps only its first picture." }] : []),
    ...(cutClear ? [{ key: "clear", words: "See-through parts turn white, because JPEG can't keep them." }] : []),
    ...(fresh?.bytes && fresh.bytes > MOST_SAVED ? [{ key: "large", words: "Files can save up to 10 MB at a time. Make it smaller first." }]
      : fresh?.bytes && fresh.bytes > ready.picture.bytes * 1.01 ? [{ key: "grew", words: edit.format === "png" && !clear ? "The copy is larger than the original. JPEG would make it smaller." : "The copy is larger than the original. A smaller size would help." }] : []),
  ];

  let main: ComponentChildren, foot: ComponentChildren;
  if (failed) main = <EmptyPanel fill announce focusAction icon="image" title="This picture can't be edited" body={failed.words} action={failed.again ? { label: "Try again", icon: "refresh", onClick: () => setAttempt((n) => n + 1) } : undefined} />;
  else if (!ready || !edit || !source || !out || !steps) main = <EmptyPanel fill kind="loading" title={`Opening ${name}`} body={progress > 0 && progress < 1 ? `${Math.round(progress * 100)}%` : undefined} />;
  else {
    main = <div class="pe" ref={body}>
      <div class="pe-work">
        <Stage small={ready.small} source={source} edit={edit} white={white} name={name} still={saving} drawn={(canvas) => { onScreen.current = canvas; }}
          onCrop={(crop, tag) => { setTurns((n) => n + 1); change({ ...edit, crop }, tag); }} />
        <div class="pe-bar">
          <Button size="sm" kind="ghost" label="Turn left" disabled={saving} onClick={() => press(turnEdit(edit, source, -1))}><SvgIcon svg={TURN_LEFT} size={14} /><span class="pe-long">Turn left</span><span class="pe-short">Left</span></Button>
          <Button size="sm" kind="ghost" label="Turn right" disabled={saving} onClick={() => press(turnEdit(edit, source, 1))}><SvgIcon svg={TURN_RIGHT} size={14} /><span class="pe-long">Turn right</span><span class="pe-short">Right</span></Button>
          <Button size="sm" kind="ghost" disabled={saving} onClick={() => press(flipEdit(edit, source))}><SvgIcon svg={FLIP} size={14} />Flip</Button>
          <span class="pe-gap" />
          {changed && <Button size="sm" kind="ghost" disabled={saving} onClick={() => press(ready.first)}>Start over</Button>}
          <IconButton icon="rotate-left" label="Undo" shortcut={formatShortcut("Mod+Z")} disabled={saving || !steps.past.length} onClick={() => travel(undoStep)} />
          <IconButton icon="rotate-right" label="Redo" shortcut={formatShortcut("Mod+Shift+Z")} disabled={saving || !steps.next.length} onClick={() => travel(redoStep)} />
        </div>
      </div>
      <Panel source={source} edit={edit} can={ready.can} clear={clear} turn={turns} change={change} notes={notes} />
    </div>;
    const saveAs = freeName(name, edit.format, taken);
    foot = <div class="pe-foot">
      {(problem || long) && <Banner tone="danger" role="alert">{problem || long}</Banner>}
      <div class="pe-end">
        {leaving ? <><p class="pe-ask" role="alert">Leave without saving a copy? The picture itself stays as it is.</p>
          <span class="pe-buttons"><Button onClick={() => setLeaving(false)}>Keep editing</Button><Button kind="danger" onClick={onClose}>Leave without saving</Button></span></>
          : <><div class="pe-result" data-waiting={fresh ? undefined : ""}>
            <p class="pe-weight">{shown?.failed ?? (shown?.bytes ? <><span class="pe-was">{formatBytes(ready.picture.bytes)} to </span><strong>{sizeWords(shown)}</strong><span class={shown.bytes > MOST_SAVED ? "pe-less over" : "pe-less"}>{shown.bytes > MOST_SAVED ? "over the 10 MB limit" : changeWords(shown.bytes, ready.picture.bytes)}</span></> : long ? formatBytes(ready.picture.bytes) : "Working out the size…")}</p>
            <p class="pe-facts" title={saveAs}>{dimsWords(out)} · {FORMAT_WORDS[edit.format]} · <bdi>{saveAs}</bdi></p>
          </div>
          <span class="pe-buttons"><Button disabled={saving} onClick={onClose}>Cancel</Button>
            <BusyButton kind="primary" busy={saving} busyLabel="Saving a copy…" disabled={!!long} onClick={() => void save()}>Save a copy</BusyButton></span></>}
      </div>
    </div>;
  }

  return <Dialog class="pe-dialog" title="Edit picture" sub={ready ? <span class="pe-title"><bdi class="pe-name">{name}</bdi><span>{dimsWords(ready.picture.dims)}</span></span> : name} width={1160} onClose={close} footer={foot ?? <Button onClick={onClose}>{failed ? "Close" : "Cancel"}</Button>}>
    {main}
    <div class="sr-only" role="status">{said}</div>
  </Dialog>;
}
