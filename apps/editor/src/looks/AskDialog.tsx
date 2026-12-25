// Asking teammates to look at the change that Diff shows (Labs, `labsComments`): what they will see, which changed parts, what to look
// at and who. Nothing leaves this device before Share.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Field, LinkButton, TextArea } from "@mini/kit";
import type { Desk } from "../comments/desk";
import { count, drawn } from "../comments/model";
import type { Member } from "../comments/task";
import type { DiffRow } from "../diff";
import { basename } from "../paths";
import { useLooksSnap } from "./ChangePane";
import type { Looks } from "./desk";
import "./looks.css";
import { aboutPart, BASE_WORDS, type Base, type Choice, choiceFor, hashOf, LIMITS, nextChoice, partsOf, sharedWords, standsOn, tooMuch } from "./model";

const MANY = 8, FEW_PARTS = 8, NONE: ReadonlySet<number> = new Set();

export function AskDialog({ looks, people: desk, path, rows, ready, none, from, unsaved, saved, onClose, onShared }: {
  looks: Looks; /** Who is here is asked through the comments' desk. */ people: Pick<Desk, "loadPeople" | "snap">; path: string;
  /** What Diff shows, as it shows it. */ rows: DiffRow[]; /** Diff has made its comparison. */ ready: boolean; /** There is no checkpoint to compare with. */ none?: boolean; from: Base; /** The file has edits that this comparison leaves out. */ unsaved: boolean; /** The file as it is saved. */ saved(): string; onClose(): void; onShared(): void;
}) {
  const snap = useLooksSnap(looks), parts = useMemo(() => partsOf(rows), [rows]), about = useMemo(() => parts.map(aboutPart), [parts]);
  // The version this follows, as it was when this opened: another one that came since is refused when it is sent.
  const [was] = useState(() => looks.mineOf(path)), [words, setWords] = useState(was?.words ?? ""), [all, setAll] = useState(false);
  const [members, setMembers] = useState<Member[] | "asking" | "failed">("asking"), [picked, setPicked] = useState<ReadonlyMap<string, string>>(() => new Map(was?.to.map((p) => [p.id, p.name]))), [find, setFind] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), live = useRef(true);
  const load = () => { setMembers("asking"); desk.loadPeople().then((l) => { if (live.current) setMembers(l); }, () => { if (live.current) setMembers("failed"); }); };
  useEffect(() => { live.current = true; load(); return () => { live.current = false; }; }, []);
  // The file may be read again while this is open. What was left out stays out, and what nobody has seen here is never shared by
  // itself. Worked out as it is drawn, not after, so that Share never has the lines of now with the choice of before.
  const choice = useRef<Choice | null>(null), [, draw] = useState(0);
  if (parts.length && choice.current?.parts !== parts) choice.current = choice.current ? choiceFor(parts, choice.current) : nextChoice(parts, was, was && looks.leftOutOf(was)) ?? choiceFor(parts, null);
  const out: ReadonlySet<number> = (parts.length && choice.current?.out) || NONE, other = parts.length > 0 && !!choice.current?.other;
  const setOut = (next: ReadonlySet<number>) => { if (choice.current) choice.current = { ...choice.current, out: next }; draw((n) => n + 1); };
  // Edits that were saved since the last version are on neither side of "the saved file and your edits".
  const missed = useMemo(() => !!was && from === "saved" && !standsOn(was.parts, saved()), [parts, from]);

  const team = snap.team ?? "this workspace", name = drawn(basename(path)), chosen = parts.filter((_, i) => !out.has(i)), many = parts.length > 1;
  const people = useMemo(() => {
    const m = new Map<string, { id: string; name: string; email?: string }>((Array.isArray(members) ? members : []).map((p) => [p.id, p]));
    for (const p of [...desk.snap.people, ...[...picked].map(([id, n]) => ({ id, name: n }))]) if (!m.has(p.id)) m.set(p.id, { id: p.id, name: drawn(p.name) });
    m.delete(snap.me);
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
  }, [members, snap.me]);
  const q = find.trim().toLowerCase(), shown = q ? people.filter((p) => p.name.toLowerCase().includes(q)) : people, twice = (n: string) => people.filter((p) => p.name === n).length > 1;
  const ask = { path, parts: chosen, left: parts.length - chosen.length, out: parts.flatMap((p, i) => (out.has(i) ? [p.text] : [])), words, to: [...picked].map(([id, n]) => ({ id, name: n })), from };
  const too = useMemo(() => (chosen.length ? tooMuch(looks.valueOf(ask, was), many) : null), [parts, out, words, picked]);
  const same = useMemo(() => !!was && !was.closed && hashOf(chosen) === was.of, [parts, out]), secret = about.filter((x, i) => x.secret && !out.has(i));
  const stop = busy || !chosen.length || !!too || !snap.canWrite;
  const share = async () => {
    if (stop) return;
    setBusy(true); setError(null);
    const failed = await looks.share(ask, was);
    if (!live.current) return;
    setBusy(false);
    if (failed) setError(failed); else onShared();
  };
  const toggle = (i: number, on: boolean) => { const n = new Set(out); if (on) n.delete(i); else n.add(i); setOut(n); };
  return (
    <Dialog title={was ? `Share version ${was.n + 1}` : "Ask teammates to look"} width={460} onClose={onClose} footer={<>
      <Button onClick={onClose}>Cancel</Button>
      <Button kind="primary" busy={busy} disabled={stop} onClick={() => void share()}>Share</Button>
    </>}>
      <div class="ed-lk-ask">
        {parts.length === 0 ? <p class="ed-cm-formnote" role="status">{none ? `There is no earlier version of ${name} to compare with yet. You can share edits before you save them, or what changed since the last commit in a folder with Git.` : ready ? `There is nothing to share. Diff shows no change between ${name} and ${BASE_WORDS[from]}.` : "There is nothing to share until Diff shows the change."}</p>
          : <p class="ed-lk-first" data-tells>Everyone in {team} will be able to see this file's path (<bdi>{drawn(path)}</bdi>) and {chosen.length ? sharedWords(chosen) : "the parts you choose"}. Nobody can change your file from there.</p>}
        {unsaved && parts.length > 0 && <p class="ed-cm-formnote">Your unsaved edits are not in it.</p>}
        {was && missed && parts.length > 0 && <p class="ed-cm-formnote">{was.from === "saved" ? `Edits you saved since version ${was.n} are not in it.` : "Edits you have already saved are not in it."}</p>}
        {was && parts.length > 0 && <p class="ed-cm-formnote">It takes the place of version {was.n}. Answers to that one stay, marked as for version {was.n}.{same ? ` The lines are the same as in version ${was.n}.` : ""}</p>}
        {(many || other) && <fieldset class="ed-lk-set">
          <legend class="lbl">Changed parts</legend>
          {other && <p class="ed-cm-formwarn" role="alert">The change is different now. What is new in it is not chosen, so look at it again before you share it.</p>}
          {about.slice(0, all ? undefined : FEW_PARTS).map((x, i) => <Checkbox key={i} checked={!out.has(i)} disabled={busy} onChange={(on) => toggle(i, on)} label={`${x.where} (+${x.added} −${x.removed})`} sub={<span class="ed-lk-peek">{x.first}</span>} />)}
          <div class="ed-lk-links">
            {parts.length > FEW_PARTS && <LinkButton size="inline" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${parts.length}`}</LinkButton>}
            <LinkButton size="inline" onClick={() => setOut(out.size ? new Set() : new Set(parts.map((_, i) => i)))}>{out.size ? "Choose all" : "Choose none"}</LinkButton>
          </div>
          {out.size > 0 && chosen.length > 0 && <p class="ed-cm-formnote">Teammates see that {count(out.size, "other changed part")} {out.size === 1 ? "is" : "are"} not shared.</p>}
        </fieldset>}
        {secret.length > 0 && <p class="ed-cm-formwarn" role="alert">A line you are about to share looks like it holds a password or a key{many ? ` (${secret.slice(0, 3).map((x) => x.where.toLowerCase()).join(", ")}${secret.length > 3 ? ` and ${secret.length - 3} more` : ""})` : ""}. Teammates would see it.</p>}
        {too && <p class="ed-cm-formwarn" role="alert">{too}</p>}
        <TextArea label="What to look at (optional)" rows={2} value={words} maxLength={LIMITS.words} disabled={busy} onInput={setWords} />
        <fieldset class="ed-lk-set">
          <legend class="lbl">Who should look</legend>
          {people.length > MANY && <Field ariaLabel="Find a person" placeholder="Find a person" value={find} onInput={setFind} />}
          {shown.map((p) => <Checkbox key={p.id} checked={picked.has(p.id)} disabled={busy || (!picked.has(p.id) && picked.size >= LIMITS.people)} label={p.name} sub={twice(p.name) ? p.email : undefined} onChange={(on) => setPicked((s) => { const n = new Map(s); if (on) n.set(p.id, p.name); else n.delete(p.id); return n; })} />)}
          {q && !shown.length && <p class="ed-cm-formnote" role="status">Nobody here has that name.</p>}
          {members === "asking" && <p class="ed-cm-formnote" role="status">Finding the people here…</p>}
          {members === "failed" && <p class="ed-cm-formnote" role="status">The list of people comes from the Board, which can't be read right now. You can still ask everyone. <LinkButton size="inline" onClick={load}>Try again</LinkButton></p>}
          {members !== "asking" && (people.length > 0 || picked.size === 0) && <p class="ed-cm-formnote">{people.length ? "Choose nobody to ask everyone." : "Everyone is asked."}</p>}
        </fieldset>
        <p class="ed-cm-formnote">Nobody gets a message. It shows under Comments in the Editor, for teammates with Comments on a line turned on in Settings › Advanced › Labs.</p>
        {!snap.canWrite && <p class="ed-cm-formnote" role="status">{snap.onlyLooks ? "You can only look at changes here, so you can't share one." : snap.state === "loading" ? "Getting ready…" : "You are offline. You can share this when you are back online."}</p>}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
