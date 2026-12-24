// Clear out copies (Labs): every set of copies with the one that stays marked, and one button that moves the rest to Trash.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { mini } from "@mini/sdk";
import { Banner, Button, Checkbox, EmptyPanel, Icon, ProgressLine, Sheet, Waiting } from "@mini/kit";
import { api, explain } from "../api";
import { fileIcon, formatBytes } from "../core";
import { parentPath, WORKSPACE } from "../policy";
import { pictureMime } from "../previews/pictures";
import { endedWords } from "../space/tally";
import { alikePictures, PICTURE_LIMITS, type PicturesFound } from "./alike";
import { drawPicture } from "./draw";
import { PictureTile } from "./PictureTile";
import { choiceOf, clearSets, clearWords, freedBy, freedWords, goingOf, keepInstead, linkedBy, planAlike, planSame, plural, saidOf, seenAs, setGoes, skipSet, tickSet, type Choice, type ClearSet, type CopySet } from "./plan";
import { SAME_LIMITS } from "./same";
import { scan, type Scanned } from "./scan";
import { nameOf, type CopyFile } from "./which";
import "./copies.css";

const placeName = (path: string) => (path ? nameOf(path) : "Workspace");
/** SVG drawings are left out: they are drawn from text, at any size. */
const comparable = (file: CopyFile) => { const mime = pictureMime(file.path); return !!mime && mime !== "image/svg+xml" && file.size > 0; };

type Step = { at: "walk" | "same" | "links"; done: number; total?: number };
function stepWords(folder: string, step: Step | undefined): string {
  if (step?.at === "same") return "Comparing files of the same size…";
  if (step?.at === "links") return "Checking which files your notes link to…";
  return `Looking through ${placeName(folder)}…${step?.done ? ` ${plural(step.done, "item")} so far` : ""}`;
}

export function CopiesSheet({ folder, onClear, onClose }: {
  folder: string;
  /** Start the job. Answers why it could not start, in words, or nothing. */
  onClear: (sets: ClearSet[]) => string | undefined;
  onClose: () => void;
}) {
  const [scanned, setScanned] = useState<Scanned>();
  const [step, setStep] = useState<Step>();
  const [pictures, setPictures] = useState<PicturesFound<CopyFile>>();
  const [drawn, setDrawn] = useState<{ done: number; total: number }>();
  const [choices, setChoices] = useState<ReadonlyMap<string, Choice>>(new Map());
  const [failed, setFailed] = useState("");
  const [refused, setRefused] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [stopping, setStopping] = useState(false);
  const stop = useRef(false);

  useEffect(() => {
    let live = true;
    stop.current = false;
    setScanned(undefined); setStep(undefined); setPictures(undefined); setDrawn(undefined); setChoices(new Map()); setFailed(""); setStopping(false);
    const stopped = () => !live || stop.current;
    (async () => {
      const all = await scan(folder, {
        list: (path) => api.list(path, true),
        text: (path) => mini.fs.read(`${WORKSPACE}/${path}`),
        piece: async (path, offset, length) => { const got = await mini.fs.read(`${WORKSPACE}/${path}`, { encoding: "base64", offset, length }); return { data: got.data, size: got.size }; },
        stopped, step: (at, done, total) => { if (live) setStep({ at, done, total }); },
      });
      if (!live) return;
      setScanned(all);
      // Exact copies of a picture are one picture here. The ones that go first are left out, so what is drawn is what stays.
      const first = planSame(all.sets, all.links, folder), spare = new Set(all.sets.flatMap((set) => set.files.filter((file) => file.path !== first.get(set.id)?.keep).map((file) => file.path)));
      const look = all.files.filter((file) => comparable(file) && !spare.has(file.path));
      if (look.length < 2 || stopped()) { setPictures({ sets: [], looked: 0, left: look.length < 2 ? 0 : look.length, stopped: stopped() }); return; }
      const found = await alikePictures(look, { draw: (path, w, h) => drawPicture(path, w, h), stopped, progress: (done, total) => { if (live) setDrawn({ done, total }); } });
      if (live) { setDrawn(undefined); setStopping(false); setPictures(found); }
    })().catch((e) => { if (live) setFailed(explain(e)); });
    return () => { live = false; };
  }, [folder, attempt]);

  const same = useMemo(() => scanned?.sets ?? [], [scanned]);
  const alike = useMemo(() => (pictures?.sets ?? []).map((files): CopySet => ({ id: `alike ${files[0]?.path}`, kind: "alike", files })), [pictures]);
  const links = scanned?.links ?? new Map<string, readonly string[]>();
  const first = useMemo(() => {
    const all = scanned ? planSame(scanned.sets, scanned.links, folder, !scanned.careful && !scanned.blind) : new Map<string, Choice>();
    for (const set of alike) all.set(set.id, planAlike(set, links, folder));
    return all;
  }, [scanned, alike, folder]);
  const now = useMemo(() => new Map([...first, ...choices]), [first, choices]);
  const going = useMemo(() => goingOf([...same, ...alike], now), [same, alike, now]);
  const clear = useMemo(() => clearSets(same, alike, now), [same, alike, now]);
  const freed = freedBy(clear), seenAlike = goingOf(alike, now).size;
  // Sets with nothing in them for the person to do come last.
  const order = useMemo(() => [...same].sort((a, b) => Number(!first.get(a.id)?.go.size) - Number(!first.get(b.id)?.go.size)), [same, first]);
  // Two pictures that both have copies of their own can only be looked at once those are gone.
  const open = alike.filter((set) => seenAs(set, same, now).some((one) => !one.held)), later = alike.length - open.length;

  const choose = (set: CopySet, next: Choice) => setChoices((before) => new Map(before).set(set.id, next));
  const about = (set: CopySet, file: CopyFile, choice: Choice) => saidOf(set, file, choice, first.get(set.id), links, going, folder);
  /** The folder of a file, named from the folder that was looked through. */
  const where = (path: string) => { const dir = parentPath(path); return dir === folder ? placeName(folder) : folder ? dir.slice(folder.length + 1) : dir; };
  const keepButton = (set: CopySet, choice: Choice, key: string, name: string) => <button type="button" class="copies-keep" aria-pressed={choice.keep === key} aria-label={`Keep ${name}`}
    onClick={() => choose(set, keepInstead(set, choice, key))}>{choice.keep === key ? <><Icon name="check" size={11} />Keep</> : "Keep this"}</button>;
  const stop1 = () => { stop.current = true; setStopping(true); };

  const sameSet = (set: CopySet) => {
    const choice = choiceOf(set, now), stays = first.get(set.id)?.keep;
    const row = (file: CopyFile) => {
      const kept = file.path === choice.keep, name = nameOf(file.path), said = about(set, file, choice);
      const facts = <><span class="copies-name" title={file.path}>{name}</span>
        <span class="copies-where">{where(file.path)}{kept && <><i> · </i>{formatBytes(file.size)}</>}{said && !said.warn && <><i> · </i><b>{said.text}</b></>}</span>
        {said?.warn && <span class="copies-warn"><Icon name="warn" size={12} />{said.text}</span>}</>;
      return <li key={file.path} class={kept ? "kept" : undefined}>
        <span class="copies-file">{kept ? <><span class="copies-pin"><Icon name={fileIcon({ kind: "file", name })} size={14} /></span><span>{facts}</span></>
          : <Checkbox checked={choice.go.has(file.path)} onChange={(goes) => choose(set, setGoes(set, choice, file.path, goes))} label={facts} />}</span>
        {keepButton(set, choice, file.path, file.path)}
      </li>;
    };
    return <section key={set.id} class="copies-set" aria-label={`Copies of ${nameOf(choice.keep)}`}>
      {/* The order stays while the person chooses: another choice only moves the mark. */}
      <ul>{[...set.files].sort((a, b) => Number(b.path === stays) - Number(a.path === stays)).map(row)}</ul>
      {set.files.length > 2 && <button type="button" class="copies-skip" onClick={() => choose(set, choice.go.size ? skipSet(choice) : tickSet(set, choice, (path) => linkedBy(path, links, going).length > 0))}>
        {choice.go.size ? "Leave this set as it is" : "Tick the others again"}</button>}
    </section>;
  };

  const alikeSet = (set: CopySet) => {
    const choice = choiceOf(set, now), shown = seenAs(set, same, now), lead = shown.find((one) => one.key === choice.keep)?.file ?? shown[0]?.file;
    return <section key={set.id} class="copies-set" aria-label={`Pictures like ${nameOf(lead?.path ?? "")}`}>
      <ul class="copies-pics">{shown.map(({ file, key, held }) => {
        const kept = key === choice.keep, name = nameOf(file.path), said = kept || !held ? about(set, { ...file, path: key }, choice) : undefined, goes = !held && choice.go.has(key);
        const facts = <><span class="copies-name" title={file.path}>{name}</span><span class="copies-where num">{(file.w ?? 0).toLocaleString("en-US")} × {(file.h ?? 0).toLocaleString("en-US")} · {formatBytes(file.size)}</span><span class="copies-where">{where(file.path)}</span></>;
        return <li key={key} class={kept ? "kept" : goes ? "goes" : undefined}>
          <PictureTile file={file} />
          {kept || held ? <span class="copies-file">{facts}</span> : <span class="copies-file"><Checkbox checked={goes} onChange={(next) => choose(set, setGoes(set, choice, key, next))} label={facts} /></span>}
          <span class="copies-foot">{keepButton(set, choice, key, file.path)}{said ? <span class={said.warn ? "copies-warn" : "copies-where"}>{said.text}</span> : held && !kept && <span class="copies-where">Stays, as chosen above</span>}</span>
        </li>;
      })}</ul>
    </section>;
  };

  const notes = scanned ? notesOf(scanned, pictures, later) : [];
  const ended = scanned ? endedWords(scanned.walked) : "";
  const nothing = !!scanned && !same.length && !!pictures && !alike.length;
  // The pictures come later and under a list that may be long, so the foot says they are on their way, and that they are there.
  const below = !pictures ? "Still comparing pictures…" : open.length ? `${plural(open.length, "set")} of look-alike pictures below.` : "";
  const footer: ComponentChildren = scanned && (same.length > 0 || open.length > 0) && <>
    <span class="copies-freed">{freedWords(freed.bytes)}{same.length > 0 && below && <em role="status">{below}</em>}</span>
    <Button kind="primary" disabled={!freed.count} onClick={() => setRefused(onClear(clear) ?? "")}>{clearWords(freed.count, seenAlike)}</Button>
  </>;
  return <Sheet title={`Copies in ${placeName(folder)}`} sub={footer ? "One file of every set always stays. The ticked ones go to Trash, and one Undo puts them back." : undefined} width={600} scrim onClose={onClose} footer={footer}>
    <span class="sr-only" role="status">{failed ? "" : !scanned ? stepWords(folder, step && { ...step, done: 0 }) : nothing ? "No copies in this folder" : same.length ? `${plural(same.length, "set")} of files that are exactly the same` : ""}</span>
    {failed && <Banner tone="danger" role="alert" action={<Button size="sm" onClick={() => setAttempt((n) => n + 1)}>Retry</Button>}>{failed}</Banner>}
    {refused && <Banner tone="danger" role="alert" dismissLabel="Dismiss message" onDismiss={() => setRefused("")}>{refused}</Banner>}
    {!scanned && !failed && <Waiting class="copies-wait">
      <p>{stepWords(folder, step)}</p>
      <ProgressLine value={step?.total ? step.done / step.total : undefined} label="Looking for copies" color="var(--ink2)" />
      <Button size="sm" disabled={stopping} onClick={stop1}>{stopping ? "Stopping…" : "Stop and show what was found"}</Button>
    </Waiting>}
    {scanned && <>
      {ended && <p class="copies-note warn"><Icon name="warn" size={13} /> {ended}</p>}
      {scanned.careful && same.length > 0 && <Banner tone="warn">This looks like the folder of a program or a project. It can need the same file in more than one place, so nothing is ticked.</Banner>}
      {!scanned.careful && scanned.blind && same.length > 0 && <Banner tone="warn">Files did not finish checking which of these your notes link to, so nothing is ticked.</Banner>}
      {same.length > 0 && <section class="copies-kind" aria-label="Exactly the same">
        <h3>Exactly the same<span>{plural(same.length, "set")}</span></h3>
        {order.map(sameSet)}
      </section>}
      {open.length > 0 && <section class="copies-kind" aria-label="Pictures that look alike">
        <h3>Pictures that look alike<span>{plural(open.length, "set")}</span></h3>
        <p>The same picture, saved smaller or with less detail. Nothing here is ticked until you choose.</p>
        {open.map(alikeSet)}
      </section>}
      {!pictures && !failed && <div class="copies-wait row">
        <p role="status">Comparing pictures…</p><span class="muted num">{drawn ? `${Math.min(drawn.done + 1, drawn.total)} of ${drawn.total}` : ""}</span>
        <Button size="sm" disabled={stopping} onClick={stop1}>{stopping ? "Stopping…" : "Stop"}</Button>
        <ProgressLine value={drawn ? drawn.done / drawn.total : undefined} label="Comparing pictures" color="var(--ink2)" />
      </div>}
      {nothing && <EmptyPanel size="compact" icon="copy" title="No copies in this folder" body={`Files looked at ${plural(scanned.files.length, "file")} here and in the folders inside.`} />}
      {notes.length > 0 && (pictures || same.length > 0) && <details class="copies-notes" open={nothing && notes.length < 3}>
        <summary>What was left out</summary>
        <ul>{notes.map((note) => <li key={note}>{note}</li>)}</ul>
      </details>}
    </>}
  </Sheet>;
}

/** What was not looked at, one plain line each. */
export function notesOf({ walked, whole, found, notRead, sets }: Scanned, pictures: PicturesFound<CopyFile> | undefined, later: number): string[] {
  const was = (n: number) => (n === 1 ? "was" : "were");
  const quiet = [walked.hidden && plural(walked.hidden, "hidden item"), walked.blocked && plural(walked.blocked, "blocked item"), walked.links && plural(walked.links, "link")].filter((part): part is string => !!part);
  return [
    found.big && `${plural(found.big, "file")} over ${formatBytes(SAME_LIMITS.file)} with another of the same size: too big to compare.`,
    found.left && `${plural(found.left, "file")} of equal size ${was(found.left)} not compared, because this stopped first.`,
    found.unread && `${plural(found.unread, "file")} could not be read.`,
    found.more && `${plural(found.more, "more set", "more sets")} of copies. Clear these first, then look again.`,
    pictures?.left && `${plural(pictures.left, "picture")} ${was(pictures.left)} not compared by look${pictures.stopped ? ", because you stopped" : `. Files compares up to ${PICTURE_LIMITS.count} at once, each up to 10 MB`}.`,
    later && `${plural(later, "group")} of pictures that look alike, because each has exact copies above. Clear those first, then look again.`,
    whole && `${plural(whole, "folder")} of a program, a project or a photo library, because ${whole === 1 ? "its files belong" : "their files belong"} together.`,
    notRead && sets.length && `${plural(notRead, "text file")} ${was(notRead)} not checked for links to these files.`,
    quiet.length && `${quiet.length > 1 ? `${quiet.slice(0, -1).join(", ")} and ${quiet.at(-1)}` : quiet[0]}.`,
  ].filter((line): line is string => !!line);
}
