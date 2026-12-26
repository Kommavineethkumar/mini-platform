// A team's own words and what they mean (docs/design/project-starters.md, "The words you use"). It is a list to look things up in:
// type a word, read it. What is not there can be asked or added at once, and questions of teammates wait at the top. A list that the
// team has elsewhere is pasted in one go.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Button, Checkbox, Dialog, Empty, ErrorNote, Field, IconButton, Skeleton, TextArea, Waiting, ago } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { useRowMotion } from "../pages/common/hooks";
import { SaidWhenSettled } from "../pages/common/said";
import { connection, toast } from "../state/store";
import { MEANS_MAX, WORD_MAX, already, countWords, explained, findWords, readPasted, sortPasted, waiting, type TeamWord } from "../state/teamWords";
import { addWords, askWord, closeWords, keepWord, lookWords, marksWords, setMarksWords, takeOut, teamWords, undoWords, wordsFailed, wordsSheet, type Changed } from "../state/teamWordsStore";
import "./teamWords.css";

export function TeamWordsDialog() {
  const it = wordsSheet.value;
  return it?.scope.self ? <Words key={`${it.scope.key} ${it.explain ?? ""} ${it.find ?? ""}`} scope={it.scope} find={it.find ?? ""} explain={it.explain} /> : null;
}

/** What the dialog shows: the list, one word being written (`of`: which one, or what to start a new one with), or a list being pasted. */
type Mode = { at: "list" } | { at: "write"; of: TeamWord | null; word: string } | { at: "paste" };
/** The time in the middle of a line: "You, just now". */
const when = (at: number): string => ago(at).replace(/^Just now$/, "just now");
const cut = (v: string, max: number): string => [...v].slice(0, max).join("");
const undo = (scope: CollabScope, made: readonly Changed[]) => ({ action: "Undo", undo: true, onAction: () => { void undoWords(scope, made); } });

function Words({ scope, find, explain }: { scope: CollabScope; find: string; explain?: string }) {
  const all = teamWords.value, may = scope.capabilities.canWrite, place = scope.label.workspace;
  const [q, setQ] = useState(find), [mode, setMode] = useState<Mode>({ at: "list" }), sent = useRef(false);
  // Opened to explain one word: its form comes first, once the list was read. If somebody was quicker, the list shows what they wrote.
  useEffect(() => {
    if (!explain || !all || sent.current) return;
    sent.current = true;
    const w = all.find((x) => x.id === explain);
    if (w && !w.means && may) setMode({ at: "write", of: w, word: w.word }); else if (w) setQ(w.word);
  }, [all]);
  const back = (word?: string) => { if (word !== undefined) setQ(word); setMode({ at: "list" }); };
  if (mode.at === "write") return <Write key={mode.of?.id ?? "new"} scope={scope} of={mode.of} word={mode.word} onBack={back} />;
  if (mode.at === "paste") return <Paste scope={scope} all={all ?? []} onBack={back} />;
  // With no words yet the two are in the middle of the dialog, not here as well.
  const adds = may && all && (all.length > 0 || q.trim() !== "");
  return (
    <Dialog class="team-words" title={`Words we use in ${place}`} sub="Short names, abbreviations and what else a new person here could not know. Everyone finds them by typing the word in the command bar." width={620} onClose={closeWords} footer={<>
      <Button onClick={closeWords}>Close</Button>
      {adds && <Button onClick={() => setMode({ at: "paste" })}>Add a list…</Button>}
      {adds && <Button onClick={() => setMode({ at: "write", of: null, word: "" })}>Add a word</Button>}
    </>}>
      {all ? <List scope={scope} all={all} q={q} onQ={setQ} onWrite={(of, word) => setMode({ at: "write", of, word })} onPaste={() => setMode({ at: "paste" })} />
        : wordsFailed.value || connection.value !== "online" ? <Empty icon="warn" title="Mini could not read this list" sub="Check your connection, then try again." action={<Button onClick={() => { wordsFailed.value = false; void lookWords(true); }}>Try again</Button>} />
          : <Waiting class="team-words-wait" role="status" aria-label={`Reading the words of ${place}`}><Skeleton width="40%" /><Skeleton /><Skeleton width="70%" /></Waiting>}
    </Dialog>
  );
}

function List({ scope, all, q, onQ, onWrite, onPaste }: { scope: CollabScope; all: readonly TeamWord[]; q: string; onQ: (v: string) => void; onWrite: (of: TeamWord | null, word: string) => void; onPaste: () => void }) {
  const may = scope.capabilities.canWrite, me = scope.self?.id, asked = q.trim();
  const shown = useMemo(() => { const found = findWords([...waiting(all), ...explained(all)], q); return { wait: found.filter((w) => !w.means), known: found.filter((w) => w.means) }; }, [all, q]);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | undefined>(), waits = useRef<HTMLUListElement>(null), known = useRef<HTMLUListElement>(null);
  // What typing leaves out or brings back stays still; a word asked, taken back or put back by Undo does not.
  useRowMotion(waits, shown.wait.map((w) => w.id));
  useRowMotion(known, shown.known.map((w) => w.id));
  const act = async (what: () => Promise<Changed>, says: string) => {
    if (busy) return;
    setBusy(true); setError(undefined);
    try { const made = await what(); toast(says, undo(scope, [made])); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  if (!all.length && !asked) {
    return may ? <Empty icon="chat" title="No words yet" sub="Start with the three abbreviations a new person asks about first, or paste the list you keep somewhere else." action={<span class="team-words-start"><Button kind="primary" onClick={() => onWrite(null, "")}>Add a word</Button><Button onClick={onPaste}>Add a list…</Button></span>} />
      : <Empty icon="chat" title="No words yet" sub="Someone who can change this workspace can write down what its short names mean." />;
  }
  // Nothing goes by exactly this word: it can be asked or added, also while the list shows others that come near it.
  const near = shown.wait.length + shown.known.length;
  const missing = asked && !already(all, asked) && [...asked].length <= WORD_MAX;
  return <>
    <Field ariaLabel="Look up a word" placeholder="Look up a word" icon="search" value={q} onInput={(v) => { onQ(v); setError(undefined); }} autoFocus />
    {!!shown.wait.length && (
      <section class="team-words-part" aria-labelledby="team-words-wait">
        <h3 id="team-words-wait">Waiting for somebody to explain</h3>
        <ul ref={waits}>{shown.wait.map((w) => (
          <li key={w.id} data-flip-key={w.id}>
            <Entry w={w}><small>{w.asked?.id === me ? "You" : w.asked?.name} asked {when(w.at)}</small></Entry>
            {w.asked?.id === me && may && <Button size="sm" kind="ghost" disabled={busy} label={`Take back your question about ${w.word}`} onClick={() => void act(() => takeOut(scope, w), `“${w.word}” is not asked any more`)}>Take it back</Button>}
            {may && <Button size="sm" disabled={busy} label={`Explain ${w.word}`} onClick={() => onWrite(w, w.word)}>Explain it</Button>}
          </li>
        ))}</ul>
      </section>
    )}
    {!!shown.known.length && (
      <section class="team-words-part" aria-label="Words and what they mean">
        <ul ref={known}>{shown.known.map((w) => (
          <li key={w.id} data-flip-key={w.id}>
            <Entry w={w}><p>{w.means}</p><small>{w.by.id === me ? "You" : w.by.name}{w.via ? ` via ${w.via}` : ""}, {when(w.at)}</small></Entry>
            {may && <IconButton icon="edit" label={`Change what ${w.word} means`} onClick={() => onWrite(w, w.word)} />}
          </li>
        ))}</ul>
      </section>
    )}
    <SaidWhenSettled text={!asked ? "" : near ? `${near} found` : `Nothing here is about “${cut(asked, WORD_MAX)}”.`} />
    {asked && !near && <p class="team-words-none">Nothing here is about “{cut(asked, WORD_MAX)}”.</p>}
    {missing && may && (
      <div class="team-words-miss">
        <Button size="sm" kind={shown.known.length ? undefined : "primary"} disabled={busy} onClick={() => void act(() => askWord(scope, asked), "Your team is asked. You hear when somebody has explained it")}>{busy ? "Asking…" : `Ask your team what “${asked}” means`}</Button>
        <Button size="sm" disabled={busy} onClick={() => onWrite(null, asked)}>Add it yourself</Button>
      </div>
    )}
    <ErrorNote error={error} />
    {!!explained(all).length && !asked && <Checkbox checked={marksWords.value} onChange={setMarksWords} label="Mark these words where they are used" sub="In discussions and in what teammates write to you on Home, on this computer. Rest on a word to read what it means." />}
  </>;
}
const Entry = ({ w, children }: { w: TeamWord; children: ComponentChildren }) => <div class="team-words-entry"><strong>{w.word}</strong>{children}</div>;

function Write({ scope, of, word: start, onBack }: { scope: CollabScope; of: TeamWord | null; word: string; onBack: (word?: string) => void }) {
  const [word, setWord] = useState(start), [means, setMeans] = useState(of?.means ?? ""), [busy, setBusy] = useState(false), [error, setError] = useState<string | undefined>();
  // A teammate may change it while this is up. What is saved goes over what is there now, once the person has been told of it.
  const [was, setWas] = useState(of), live = useRef(true), form = useRef<HTMLDivElement>(null);
  useEffect(() => { live.current = true; if (start) form.current?.querySelector("textarea")?.focus(); return () => { live.current = false; }; }, []);
  const answers = !!of && !of.means, same = !!was?.means && was.word === word.trim() && was.means === means.trim();
  const save = async (gone = false) => {
    if (busy) return;
    if (!gone && !word.trim()) { setError("Write the word first."); return; }
    if (!gone && !means.trim()) { setError(`Write what “${word.trim()}” means.`); return; }
    setBusy(true); setError(undefined);
    try {
      const made = gone && was ? await takeOut(scope, was) : await keepWord(scope, word.trim(), means, was);
      toast(gone ? `“${was?.word}” is out of the list` : answers && of.asked && of.asked.id !== scope.self?.id ? `${of.asked.name} is told what “${word.trim()}” means` : `Everyone in ${scope.label.workspace} can look up “${word.trim()}”`, undo(scope, [made]));
      if (live.current) onBack("");
    } catch (e) {
      if (!live.current) { toast((e as Error).message, { icon: "warn" }); return; }
      const now = of && teamWords.peek()?.find((w) => w.id === of.id);
      if (now && now.seq !== was?.seq) setWas(now); else if (of && teamWords.peek() && !now) setWas(null);
      setError((e as Error).message); setBusy(false);
    }
  };
  const theirs = was && of && was.seq !== of.seq && was.means ? was : null;
  return (
    <Dialog class="team-words" title={!of ? "Add a word" : answers ? `What does “${of.word}” mean?` : `Change “${of.word}”`} sub={answers && of.asked ? `${of.asked.id === scope.self?.id ? "You" : of.asked.name} asked. Everyone in ${scope.label.workspace} can read your answer.` : `Everyone in ${scope.label.workspace} can read it.`} width={520} onClose={busy ? undefined : closeWords} footer={<>
      {was?.means && <span class="team-words-out"><Button kind="ghost" disabled={busy} onClick={() => void save(true)}>Take it out</Button></span>}
      <Button disabled={busy} onClick={() => onBack()}>Back to the list</Button>
      <Button kind="primary" disabled={busy || same} onClick={() => void save()}>{busy ? "Saving…" : !of ? "Add the word" : answers ? "Explain it" : "Save the change"}</Button>
    </>}>
      <div class="team-words-form" ref={form}>
        <Field label="The word" value={word} placeholder="NPI" disabled={busy} autoFocus={!start} onInput={(v) => { setWord(cut(v, WORD_MAX)); setError(undefined); }} />
        <TextArea label="What it means" rows={3} value={means} placeholder="New product introduction: the weekly meeting where launches are decided" maxLength={MEANS_MAX} disabled={busy} onInput={(v) => { setMeans(cut(v, MEANS_MAX)); setError(undefined); }} />
        {theirs && <p class="team-words-theirs">{theirs.by.name} has just written: “{theirs.means}”</p>}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}

const SHOWN = 6;
function Paste({ scope, all, onBack }: { scope: CollabScope; all: readonly TeamWord[]; onBack: (word?: string) => void }) {
  const [text, setText] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState<string | undefined>(), live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const got = useMemo(() => readPasted(text), [text]), plan = useMemo(() => sortPasted(got, all), [got, all]), n = plan.add.length + plan.answer.length;
  const first = [...plan.add, ...plan.answer.map((a) => ({ word: a.to.word, means: a.means }))].slice(0, SHOWN);
  const save = async () => {
    if (busy || !n) return;
    setBusy(true); setError(undefined);
    try {
      const made = await addWords(scope, plan.add, plan.answer);
      toast(made.length === n ? `${countWords(n)} added` : `${made.length} of ${countWords(n)} added. A teammate has changed the others`, undo(scope, made));
      if (live.current) onBack("");
    } catch (e) { if (live.current) { setError((e as Error).message); setBusy(false); } else toast((e as Error).message, { icon: "warn" }); }
  };
  return (
    <Dialog class="team-words" title="Add a list of words" sub="Paste a list or a table that you keep somewhere else: one word to a line, then a colon and what it means." width={620} onClose={busy ? undefined : closeWords} footer={<>
      <Button disabled={busy} onClick={() => onBack()}>Back to the list</Button>
      <Button kind="primary" disabled={busy || !n} onClick={() => void save()}>{busy ? "Adding…" : n ? `Add ${countWords(n)}` : "Add the words"}</Button>
    </>}>
      <div class="team-words-form">
        <TextArea label="Your list" rows={7} value={text} placeholder={"NPI: New product introduction\nGTM: Go to market"} disabled={busy} onInput={(v) => { setText(v); setError(undefined); }} />
        {!!first.length && <dl class="team-words-plan">{first.map((w) => <div key={w.word}><dt>{w.word}</dt><dd>{w.means}</dd></div>)}</dl>}
        <p class="team-words-none" role="status">{[
          n > SHOWN ? `And ${n - SHOWN} more.` : "",
          plan.have.length ? `${plan.have.length === 1 ? `“${plan.have[0]}” is` : `${plan.have.length} are`} in the list already and ${plan.have.length === 1 ? "stays" : "stay"} as ${plan.have.length === 1 ? "it is" : "they are"}.` : "",
          got.odd.length ? `${got.odd.length === 1 ? `This line has no meaning: “${got.odd[0]}”.` : `${got.odd.length} lines have no meaning, the first is “${got.odd[0]}”.`}` : "",
        ].filter(Boolean).join(" ")}</p>
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
