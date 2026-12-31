// "Your own templates" (labs): its two side sheets. MakeSheet turns the open note into a template; ManageSheet lists the ones
// there are, to edit, rename, delete or share, and under them those of the team (TeamList.tsx).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { AskLeave, Button, ErrorNote, Field, IconButton, Segmented, Sheet, Spinner, useUnsaved } from "@mini/kit";
import { titleOf } from "../core";
import { BlankText } from "./BlankText";
import { MAX_NAME, blanksIn, blanksOf, freeName, isToday, nameTaken, type Template } from "./model";
import { Paper } from "./Paper";
import { nameOf, propose, templateText, type Source } from "./propose";
import { TeamList } from "./TeamList";
import { OFFLINE, type TeamTemplate } from "./team";
import type { TeamTemplates } from "./useTeamTemplates";

const TAKEN = "You have a template with this name. Choose another.", TEAM_TAKEN = "Your team has a template with this name. Choose another.";
export type Outcome = string | null;
/** The one being renamed, and its name as it is typed. */
export interface Naming { id: string; was: string; name: string }
/** What was just done to the team's list. */
export interface Did { words: string; /** The row the keyboard goes back to. */ at: string; undo?: () => Promise<Outcome> }

/** The first button of a row in a list. */
const rowOf = (id: string) => `[data-id="${CSS.escape(id)}"] button`;
const count = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export function MakeSheet({ note, others, templates, team, onSave, onClose }: {
  note: Source; others: readonly Source[]; templates: readonly Template[];
  /** The team it can be shared with; null where there is none, or this person may not. */
  team: TeamTemplates | null;
  /** Why it could not be saved, or null when it was. */
  onSave: (name: string, text: string, forTeam: boolean) => Promise<Outcome>; onClose: () => void;
}) {
  const [forTeam, setForTeam] = useState(false);
  const [plan, setPlan] = useState(() => propose(note, others));
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  // Until the person names it, the name follows the title as that is marked.
  const sharing = forTeam && !!team, there = sharing ? team.list : templates;
  const shown = name ?? freeName(nameOf(plan), there), text = templateText(plan);
  const taken = !busy && nameTaken(shown, there), names = blanksOf(text), today = blanksIn(text).some((b) => isToday(b.name));
  const save = async () => {
    if (busy || taken || !shown.trim() || (sharing && !team.live)) return;
    setBusy(true); setError(null);
    const why = await onSave(shown.trim(), text, sharing);
    if (why) { setError(why); setBusy(false); }
  };
  return (
    <Sheet title="Make a template" sub={`From “${titleOf(note.text)}”, which stays as it is`} width={520} scrim onClose={onClose} footer={
      <>
        <span class="tpl-foot">{names.length ? `${count(names.length, "blank")} to fill in` : "No blanks yet"}{today ? ". Today's date is filled in for you." : ""}</span>
        <Button onClick={onClose}>Cancel</Button>
        <Button kind="primary" busy={busy} disabled={busy || taken || !shown.trim() || (sharing && !team.live)} onClick={() => void save()}>{sharing ? "Share template" : "Save template"}</Button>
      </>}>
      <div class="sr-only" role="status">{said}</div>
      {error && <ErrorNote error={error} />}
      <Field label="Name" value={shown} onInput={(v) => setName(v.slice(0, MAX_NAME))} error={taken ? (sharing ? TEAM_TAKEN : TAKEN) : undefined} onEnter={() => void save()} />
      {team && <div class="tpl-for">
        <Segmented kind="choice" label="Who can use it" items={[{ value: "me", label: "Only you" }, { value: "team", label: "Your team" }]} value={sharing ? "team" : "me"} onChange={(v) => setForTeam(v === "team")} />
        {sharing && <p class="tpl-say">{team.live ? `Everyone in ${team.where} can use it and see its words.` : OFFLINE}</p>}
      </div>}
      <div>
        <p class="tpl-say">
          {plan.compared > 0 && <b>Compared with {count(plan.compared, "note")} like this one. </b>}
          {plan.compared > 0 ? "What they share stays, and what differs is a blank." : names.length || today ? "The marked words change each time." : "Nothing here plainly changes each time."}
          {" "}{names.length || today ? "Press a marked one to keep it as it is, or press other words to make them a blank." : "Press words to make them a blank."}
        </p>
        <Paper plan={plan} onChange={setPlan} announce={setSaid} />
      </div>
    </Sheet>
  );
}

export function ManageSheet({ templates, team, onCopy, loading, error, retry, onSave, onDelete, onUndo, onClose }: {
  templates: readonly Template[]; /** What the team shares here; null where there is no team. */ team: TeamTemplates | null;
  /** Make a template of the person's own out of one of the team's: it, or why there is none. */
  onCopy: (t: TeamTemplate) => Promise<Template | string>; loading: boolean; error: string | null; retry: () => void;
  onSave: (was: Template, name: string, text: string) => Promise<Outcome>;
  onDelete: (t: Template) => Promise<Outcome>; onUndo: (t: Template) => Promise<Outcome>; onClose: () => void;
}) {
  const [open, setOpen] = useState<Template | null>(null);
  const [gone, setGone] = useState<Template | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [did, setDid] = useState<Did | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const byName = useMemo(() => [...templates].sort((a, b) => a.name.localeCompare(b.name)), [templates]);
  /** Where the keyboard goes on to. A row may come a moment after what was pressed, so it is looked for at each drawing; one that never comes gives way to the first button. */
  const [to, setTo] = useState<{ selector: string } | null>(null), focus = (selector: string) => setTo({ selector });
  const go = (selector: string) => { const el = list.current?.querySelector<HTMLElement>(selector); if (el) { el.focus(); setTo(null); } };
  useLayoutEffect(() => { if (to) go(to.selector); });
  useEffect(() => { if (!to) return; const t = setTimeout(() => go("button"), 250); return () => clearTimeout(t); }, [to]);
  /** The team template being renamed. Escape and Close put its new name away first, and the sheet after that. */
  const [naming, setNaming] = useState<Naming | null>(null), stop = () => { if (naming) focus(rowOf(naming.id)); setNaming(null); };
  // What was done in one place cannot be undone in another.
  useEffect(() => { setDid(null); setNaming(null); }, [team?.key]);
  const leave = naming && team?.list.some((t) => t.id === naming.id) ? stop : onClose;
  if (open) return <EditSheet key={open.id} was={open} templates={templates} onSave={onSave} onBack={() => { const { id } = open; setOpen(null); focus(rowOf(id)); }} />;
  const run = async (work: () => Promise<Outcome>, then: () => void) => {
    if (busy) return;
    setBusy(true); setFailed(null);
    const why = await work();
    setBusy(false);
    if (why) setFailed(why); else then();
  };
  /** Something of the team's list was done: it is said over that list, with Undo where there is one. */
  const say = (d: Did) => { setDid(d); focus(d.undo ? ".tpl-did button" : rowOf(d.at)); };
  const share = (t: Template) => {
    if (!team) return;
    let made: TeamTemplate | null = null;
    void run(async () => { const got = await team.share(t.name, t.text); if (typeof got === "string") return got; made = got; return null; },
      () => { const { id = "", name = "" } = made ?? {}; say({ words: `Everyone in ${team.where} can use “${name}” now.`, at: t.id, undo: () => team.remove(id, name) }); });
  };
  const rows = [...byName.map((t) => ({ t, deleted: false })), ...(gone && !byName.some((t) => t.id === gone.id) ? [{ t: gone, deleted: true }] : [])].sort((a, b) => a.t.name.localeCompare(b.t.name));
  const mine = error ? <div class="tpl-none-yet"><ErrorNote error={error} /><Button size="sm" onClick={retry}>Try again</Button></div>
    : loading ? <div class="tpl-none-yet"><Spinner /> Reading your templates…</div>
    : !rows.length ? <p class="tpl-say">No templates yet. Open a note you write again and again, then choose Make a template… under More.</p>
    : (
      <ul class="tpl-list">
        {rows.map(({ t, deleted }) => (
          <li key={t.id} data-id={t.id}>
            {deleted ? (
              <><span class="tpl-gone" role="status">Deleted “{t.name}”</span>
                <Button size="sm" class="tpl-undo" disabled={busy} onClick={() => void run(() => onUndo(t), () => { setGone(null); focus(rowOf(t.id)); })}>Undo</Button></>
            ) : (
              <><span class="tpl-name"><b title={t.name}>{t.name}</b><span title={blanksOf(t.text).join(", ")}>{blanksOf(t.text).length ? `To fill in: ${blanksOf(t.text).join(", ")}` : "No blanks"}</span></span>
                <Button size="sm" label={`Edit ${t.name}`} onClick={() => { setFailed(null); setOpen(t); }}>Edit</Button>
                {team?.canWrite && <Button size="sm" label={`Share ${t.name} with everyone in ${team.where}`} title={team.live ? `Share with everyone in ${team.where}` : OFFLINE} disabled={busy || !team.live} onClick={() => share(t)}>Share</Button>}
                <IconButton icon="trash" label={`Delete ${t.name}`} disabled={busy} onClick={() => void run(() => onDelete(t), () => { setGone(t); focus(".tpl-undo"); })} /></>
            )}
          </li>
        ))}
      </ul>
    );
  return (
    <Sheet title="Your templates" sub={team ? "Yours stay on this device until you share one" : "Kept on this device, apart from your notes"} width={440} scrim onClose={leave} footer={<Button onClick={onClose}>Close</Button>}>
      {failed && <ErrorNote error={failed} />}
      <div ref={list} class="tpl-lists">
        {team ? <>
          <section aria-label="Yours"><h3 class="tpl-h">Yours</h3>{mine}</section>
          <TeamList key={team.key} team={team} busy={busy} did={did} run={run} say={say} naming={naming} setNaming={setNaming} stop={stop} focus={focus} onCopy={onCopy} />
        </> : mine}
      </div>
    </Sheet>
  );
}

function EditSheet({ was, templates, onSave, onBack }: { was: Template; templates: readonly Template[]; onSave: (was: Template, name: string, text: string) => Promise<Outcome>; onBack: () => void }) {
  const [name, setName] = useState(was.name);
  const [text, setText] = useState(was.text);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const taken = !busy && nameTaken(name, templates, was.id), changed = name.trim() !== was.name || text !== was.text;
  useUnsaved(changed);
  // A first Escape or Close with changes asks; it never throws them away, however often it is pressed.
  const leave = () => { if (busy) return; if (changed) setLeaving(true); else onBack(); };
  const save = async () => {
    if (busy || taken || !name.trim() || !text.trim()) return;
    if (!changed) { onBack(); return; }
    setBusy(true); setError(null);
    const why = await onSave(was, name.trim(), text);
    if (why) { setError(why); setBusy(false); setLeaving(false); } else onBack();
  };
  return (
    <Sheet title="Edit template" sub={was.name} width={520} scrim onClose={leave} footer={
      leaving ? <AskLeave class="tpl-foot" question="Your changes are not saved." stay="Keep editing" leave="Discard changes" onStay={() => setLeaving(false)} onLeave={onBack} /> : <>
        <span class="tpl-foot" />
        <Button onClick={leave}>Cancel</Button>
        <Button kind="primary" busy={busy} disabled={busy || taken || !name.trim() || !text.trim()} onClick={() => void save()}>Save changes</Button>
      </>}>
      {error && <ErrorNote error={error} />}
      <Field label="Name" value={name} onInput={(v) => { setName(v.slice(0, MAX_NAME)); setLeaving(false); }} error={taken ? TAKEN : name.trim() ? undefined : "Give it a name."} />
      <BlankText value={text} onInput={(v) => { setText(v); setLeaving(false); }} error={text.trim() ? undefined : "A template needs some text."} />
    </Sheet>
  );
}
