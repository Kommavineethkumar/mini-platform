// Get ready for someone who is coming (docs/design/project-starters.md): who they are, a first task to keep for them, and a few words.
// They need not have joined, or been invited yet: the address they will use finds them. Nothing is sent, and the notice takes it back.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Empty, ErrorNote, Field, Radio, Select, Skeleton, TextArea, agoInline } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { MAIL_MAX, cleanMail, cleanName, keptFor, whatWords, type Coming } from "../state/coming";
import { closeComing, comingSheet, dropComing, keepComing, keyFor, readComing, undoComing, type ComingRead, type Kept } from "../state/comingStore";
import { WORDS_MAX, cleanWords } from "../state/firstDay";
import { openHelp } from "../state/firstDayStore";
import { canInvite, openInvite } from "../state/inviteStore";
import type { Member } from "../state/newHere";
import { dayFromKey } from "../state/starterSets";
import { STARTER_APPS } from "../state/starterApps";
import { placeName, placeWord, starterAppHere } from "../state/starters";
import { toast } from "../state/store";
import { WRITE, WriteTask, taskName } from "./WriteTask";
import "./firstDay.css";
import "./coming.css";

export function ComingDialog() {
  const it = comingSheet.value;
  return it ? <Ready key={it.scope.key} scope={it.scope} mail={it.mail ?? ""} /> : null;
}

const due = (key: string | null): string => dayFromKey(key ?? "")?.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }) ?? "";
/** In the list of who was invited: somebody who is not on it. */
const OTHER = "-";
/** The notice that offers an invite waits longer: it is the next step, and it says two things. */
const ASK_MS = 12_000;

function Ready({ scope, mail: first }: { scope: CollabScope; mail: string }) {
  const place = placeName(scope), word = placeWord(scope), me = scope.self?.id ?? "", board = starterAppHere(STARTER_APPS.task.id);
  const [read, setRead] = useState<ComingRead | null>(null), [failed, setFailed] = useState(false), [turn, setTurn] = useState(0);
  const [mail, setMail] = useState(first), [typing, setTyping] = useState(false), [name, setName] = useState(""), [taskId, setTask] = useState(""), [words, setWords] = useState(""), [title, setTitle] = useState("");
  /** What is being changed; its address is not known, only its key. */
  const [edit, setEdit] = useState<Coming | null>(null), [here, setHere] = useState<Member | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | undefined>(), [wrong, setWrong] = useState<{ name?: string; mail?: string }>({});
  const live = useRef(true), top = useRef<HTMLDivElement>(null);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    setFailed(false);
    readComing(scope).then((r) => { if (!live.current) return; if (mail && !r.invited.some((i) => i.mail === mail)) setTyping(true); setRead(r); }, () => { if (live.current) setFailed(true); });
  }, [turn]);

  const kept = keptFor(read?.waiting ?? [], edit?.id), task = board ? read?.tasks.shown.find((t) => t.id === taskId) : undefined, left = cleanWords(words);
  // With none to choose from, the field for a new one is there at once.
  const writes = board && !!read && (taskId === WRITE || !read.tasks.shown.length), written = writes ? taskName(title) : "", any = !!task || !!written || !!left;
  const invited = read?.invited ?? [], list = !edit && invited.length > 0;
  const change = (c: Coming) => { setEdit(c); setName(c.name); setWords(c.words); setTask(c.task?.id ?? ""); setTitle(""); setHere(null); setWrong({}); setError(undefined); top.current?.querySelector("input")?.focus(); };
  const fresh = () => { setEdit(null); setName(""); setMail(""); setTyping(false); setWords(""); setTask(""); setTitle(""); setHere(null); };
  /** `ask`: the address of somebody who has no invite yet, so the notice offers it. */
  const undoable = (said: string, k: Kept, ask?: string | null) => toast(said, { action: "Undo", undo: true, onAction: () => { void undoComing(scope, k); }, ...(ask ? { ttl: ASK_MS, second: { label: "Invite them…", run: () => { openInvite(ask); } } } : {}) });

  const keep = async () => {
    if (busy || !read || !any) return;
    const address = edit ? null : cleanMail(mail), called = cleanName(name);
    const no = { ...(called ? {} : { name: "Say what they are called." }), ...(edit || address ? {} : { mail: "Enter the address they will join with." }) };
    setWrong(no); setError(undefined); setHere(null);
    if (no.name || no.mail) return;
    setBusy(true);
    try {
      const key = edit?.key ?? await keyFor(scope, address ?? ""), member = read.here.get(key);
      if (member) { if (live.current) { setHere(member); setBusy(false); } return; }
      const k = await keepComing(scope, { key, name: called }, { words: left, task: task ? { id: task.id, title: task.title } : null, ...(written ? { write: written } : {}) });
      if (live.current) closeComing();
      const ask = address && canInvite.peek() && !read.invited.some((i) => i.mail === address) ? address : null;
      undoable(`Ready for ${called}. They find it on Home ${ask ? "once they join" : "here"}`, k, ask);
    } catch (e) {
      const why = (e as Error).message;
      if (live.current) { setError(why); setBusy(false); setTurn(turn + 1); } else toast(why, { icon: "warn" });
    }
  };
  const drop = async (c: Coming) => {
    setBusy(true); setError(undefined);
    try { undoable(`Nothing is kept for ${c.name} any more`, await dropComing(scope, c)); if (edit?.id === c.id) fresh(); }
    catch (e) { if (live.current) setError((e as Error).message); }
    if (live.current) { setBusy(false); setTurn(turn + 1); top.current?.querySelector("input")?.focus(); }
  };

  const none = !read?.tasks.shown.length, field = <WriteTask value={title} onInput={setTitle} none={none} goes={`This one goes on ${none ? "it, and stays free until they take it" : "the board"}.`} busy={busy} />;

  return (
    <Dialog title={edit ? `Change what is ready for ${edit.name}` : `Get ready for someone who is coming to ${place}`} sub={`They see it on Home the first time they open this ${word}. Nothing is sent to them.`} width={560} onClose={busy ? undefined : closeComing} footer={<>
      <Button onClick={edit ? fresh : closeComing} disabled={busy}>Cancel</Button>
      <Button kind="primary" onClick={() => void keep()} disabled={busy || !read || !any}>{busy ? "Saving…" : edit ? "Save the change" : "Keep it ready"}</Button>
    </>}>
      {failed && !read ? (
        <Empty icon="warn" title={`Mini could not read this ${word}`} sub="Check your connection, then try again." action={<Button onClick={() => setTurn(turn + 1)}>Try again</Button>} />
      ) : !read ? (
        <div class="first-day-pick" role="status" aria-label={`Reading what is in ${place}`}><Skeleton width="60%" /><Skeleton /><Skeleton width="80%" /></div>
      ) : <>
        <div class="first-day-pick" ref={top}>
          {list && <Select label="Who is coming" value={typing ? OTHER : invited.some((i) => i.mail === mail) ? mail : ""} disabled={busy}
            onChange={(v) => { setTyping(v === OTHER); setMail(v === OTHER ? "" : v); setHere(null); setWrong({}); }}
            options={[...(typing || invited.some((i) => i.mail === mail) ? [] : [{ value: "", label: "Choose someone you invited" }]), ...invited.map((i) => ({ value: i.mail, label: i.mail })), { value: OTHER, label: "Someone else" }]} />}
          <div class="coming-who">
            <Field label="Their name" value={name} disabled={busy} error={wrong.name} onInput={(v) => { setName(v); setWrong({ ...wrong, name: undefined }); }} />
            {!edit && (!list || typing) && <Field label="The email address they will join with" type="email" value={mail} disabled={busy} error={wrong.mail} onInput={(v) => { setMail(v.slice(0, MAIL_MAX)); setHere(null); setWrong({ ...wrong, mail: undefined }); }} hint="Only to know them when they join. Your team does not see it." />}
          </div>
          {list && !typing && wrong.mail && <ErrorNote error="Choose who is coming." />}
          {here && <div role="alert"><p>{here.name} is in {place} already.</p><Button size="sm" onClick={() => { closeComing(); openHelp(here.userId, scope); }}>Get {here.name} started…</Button></div>}
        </div>
        {board && (
          <fieldset class="first-day-pick" disabled={busy}>
            <legend class="lbl">A first task</legend>
            {read.tasks.shown.length ? <>
              {read.tasks.shown.map((t) => <Radio key={t.id} name="coming-task" checked={t.id === task?.id} onChange={() => setTask(t.id)} label={t.title} sub={[t.due ? `Due ${due(t.due)}` : "No due date", kept.has(t.id) ? `kept for ${kept.get(t.id)}` : ""].filter(Boolean).join(", ")} disabled={busy} />)}
              <Radio name="coming-task" checked={writes} onChange={() => setTask(WRITE)} label="A new task" disabled={busy} />
              {writes && field}
              <Radio name="coming-task" checked={!task && !writes} onChange={() => setTask("")} label="No task" disabled={busy} />
              {read.tasks.more > 0 && <p>{read.tasks.more} more on the board {read.tasks.more === 1 ? "has" : "have"} nobody on {read.tasks.more === 1 ? "it" : "them"}.</p>}
              <p>It stays free on the board until they take it. If a teammate takes it before that, only your words are left.</p>
            </> : field}
          </fieldset>
        )}
        <TextArea label="A few words" rows={2} value={words} maxLength={WORDS_MAX} disabled={busy} onInput={setWords} placeholder="What to look at first, or who will show them around" hint={`Everyone in this ${word} can read them.`} />
        {!edit && read.waiting.length > 0 && <div class="first-day-pick">
          <div class="lbl" id="coming-list">Ready and waiting</div>
          <ul class="coming-list" aria-labelledby="coming-list">
            {read.waiting.map((c) => (
              <li key={c.id}>
                <span>{c.name}: {whatWords(c)}<small>{c.by.id === me ? "By you" : `By ${c.by.name}`}, {agoInline(c.at)}</small></span>
                {c.by.id === me && <><Button size="sm" kind="ghost" label={`Change what is ready for ${c.name}`} disabled={busy} onClick={() => change(c)}>Change</Button><Button size="sm" kind="ghost" icon="x" title={`Take out what is ready for ${c.name}`} label={`Take out what is ready for ${c.name}`} disabled={busy} onClick={() => void drop(c)} /></>}
              </li>
            ))}
          </ul>
        </div>}
      </>}
      <ErrorNote error={error} />
    </Dialog>
  );
}
