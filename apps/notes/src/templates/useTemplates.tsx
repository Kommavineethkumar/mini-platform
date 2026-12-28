// "Your own templates" (labs, `labsTemplates`): the pieces the note editor places. The menu of templates, "Make a template…" for
// More, the line of choices in an empty new note, the blanks still to fill in, one quiet offer under a note that is one of a
// series, and the two side sheets. With the switch off, or where the notes are view only, it draws nothing and reads nothing.
//
// Templates are the person's own and stay on this device, also in a shared room, until the person shares one: then their team has a
// template of its own (team.ts). Starting from either writes an ordinary note, the way typing does.
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Icon, IconButton, Portal } from "@mini/kit";
import { explain } from "../api";
import { kindOf, newId, titleOf, type NoteView } from "../core";
import { useLabSwitch } from "../labSwitch";
import { StartFromMenu, focusMore } from "../ui/EditorMenus";
import type { NotesRefs, Sel } from "../ui/types";
import { FillBlanks, type Filler } from "./FillBlanks";
import { DECLINED_KEY, MOST_TEMPLATES, STARTERS, TEMPLATE_PREFIX, freeName, inUseOrder, leftIn, namesIn, startText, type Template } from "./model";
import { alike, notesLike, seriesKey, type Source } from "./propose";
import { MakeSheet, ManageSheet } from "../later";
import type { Outcome } from "./Sheets";
import { sharer } from "./team";
import { useTeamTemplates } from "./useTeamTemplates";
import { decline, readDeclined, readTemplates, removeTemplate, writeTemplate } from "./store";
import "./templates.css";

export const TEMPLATES_LAB = "labsTemplates";
/** A longer note is a document, not a layout. It also keeps every template together small enough to read at once. */
const MOST_TEXT = 40_000;
/** The layouts Notes itself writes: a series of these was not laid out by hand. */
const OURS = ["# Meeting notes\n\n## Agenda\n\n## Action items\n", "# Meeting\n\n## Notes\n\n## Decisions\n\n## To-dos\n", ...STARTERS.map((s) => s.text)];

/** What the menu of templates shows (ui/EditorMenus.tsx). */
export interface TemplateMenu { own: readonly { id: string; name: string }[]; starters: typeof STARTERS; /** The ones the team shares, and what they are called there. */ team?: { title: string; list: readonly { id: string; name: string; by: string }[] }; start: (id: string) => void; manage: () => void }
export interface Templates { menu?: TemplateMenu; make?: () => void; line: ComponentChildren; blanks: ComponentChildren; offer: ComponentChildren; sheets: ComponentChildren }
/** In the menu, before the id of a template of the team's. */
const TEAM = "team:";
const NOTHING: Templates = { line: null, blanks: null, offer: null, sheets: null };

export function useTemplates({ refs: { taRef, workspace, selRef }, sel, current, draft, text, notes, personal, readOnly, blocked, writing, visit, startFrom, onInput, menu }: {
  refs: Pick<NotesRefs, "taRef" | "workspace" | "selRef">; sel: Sel; current: NoteView | undefined; draft: string;
  /** The text a moment after typing stops. */
  text: string;
  notes: NoteView[] | null;
  /** This device's own notes are shown, not a team room. */
  personal: boolean; readOnly: boolean;
  /** The text is not the person's to change now. */
  blocked: boolean;
  /** The text box is shown. */
  writing: boolean;
  visit: number;
  startFrom: (text: string) => Promise<boolean>; onInput: (text: string) => void;
  /** The rest of what the empty editor's menu offers. */
  menu: Omit<Parameters<typeof StartFromMenu>[0], "templates" | "startFrom" | "quiet">;
}): Templates {
  const on = useLabSwitch(TEMPLATES_LAB) && !readOnly;
  const ws = workspace.current;
  const [kept, setKept] = useState<{ ws: string | undefined; list: Template[]; declined: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [making, setMaking] = useState<{ visit: number; note: Source; others: Source[] } | null>(null);
  const [managing, setManaging] = useState(false);
  const filler = useRef<Filler | null>(null);

  const here = (at: string | undefined) => at === workspace.current && at === mini.context?.workspace;
  const load = useCallback(async () => {
    const at = workspace.current;
    try {
      const [list, declined] = await Promise.all([readTemplates(at), readDeclined(at)]);
      if (here(at)) { setKept({ ws: at, list, declined }); setError(null); }
    } catch (e) { if (here(at)) setError(explain(e)); }
  }, []);
  useEffect(() => {
    // What was open belongs to the workspace it was opened in.
    setMaking(null); setManaging(false);
    if (!on) { setKept(null); setError(null); return; }
    void load();
    // Made, changed or deleted in another Notes window.
    let timer = 0;
    const off = mini.on("storage.changed", (e) => {
      const { key } = (e ?? {}) as { key?: string };
      if (typeof key !== "string" || (!key.startsWith(TEMPLATE_PREFIX) && key !== DECLINED_KEY)) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void load(), 200);
    });
    return () => { off(); window.clearTimeout(timer); };
  }, [on, ws, load]);

  const mine = kept?.ws === ws ? kept : null;
  const own = useMemo(() => inUseOrder(mine?.list ?? []), [mine]);
  const team = useTeamTemplates(on && notes !== null), shared = team?.list;
  const known = useMemo(() => namesIn([...own, ...(shared ?? []), ...STARTERS].map((t) => t.text)), [own, shared]);
  const put = (t: Template | null, id: string) => setKept((k) => (k ? { ...k, list: [...k.list.filter((x) => x.id !== id), ...(t ? [t] : [])] } : k));

  // ---- starting a note from one
  const begin = async (template: { text: string }, used?: Template) => {
    const at = workspace.current, first = startText(template.text);
    if (!await startFrom(first)) return;
    // Its first blank is chosen once the text box holds the words.
    const select = (tries: number) => {
      const ta = taRef.current;
      if (!ta || ta.value !== first) { if (tries) setTimeout(() => select(tries - 1), 16); return; }
      const blank = leftIn(first, namesIn([template.text]))[0];
      if (blank) filler.current?.select(blank);
    };
    setTimeout(() => select(20), 0);
    if (!used) return;
    // Only the order of the menu hangs on this: a write that fails is not worth a word.
    const next = { ...used, used: [...used.used, Date.now()].slice(-10) };
    await writeTemplate(next, used, at).then(() => { if (here(at)) put(next, next.id); }, () => {});
  };
  const start = (id: string) => {
    const t = own.find((x) => x.id === id), s = STARTERS.find((x) => x.name === id);
    const ours = id.startsWith(TEAM) ? shared?.find((x) => x.id === id.slice(TEAM.length)) : undefined;
    if (ours) void begin(ours); else if (t) void begin(t, t); else if (s) void begin(s);
  };

  // ---- making and keeping them
  const make = () => {
    const id = sel.kind === "note" ? sel.id : null, now = Date.now();
    const like = notesLike({ id, text: draft }, notes ?? []);
    setMaking({ visit, note: { text: draft, createdAt: current?.createdAt ?? now }, others: like });
  };
  /** A new template of the person's own, or why there is none. */
  const add = async (name: string, body: string): Promise<Template | string> => {
    const at = workspace.current;
    if (body.length > MOST_TEXT) return "This note is too long for a template. Take some of it out first.";
    try {
      // Read again: another window may have made one of that name since.
      const list = await readTemplates(at);
      if (list.length >= MOST_TEMPLATES) return `You have ${MOST_TEMPLATES} templates, which is the most there can be. Delete one first.`;
      if (!here(at)) return "The workspace changed, so the template was not saved.";
      const now = Date.now(), t: Template = { id: newId(now), name: freeName(name, list), text: body, createdAt: now, updatedAt: now, used: [] };
      await writeTemplate(t, null, at);
      if (here(at)) put(t, t.id);
      return t;
    } catch (e) { return explain(e); }
  };
  const save = async (name: string, body: string, forTeam: boolean): Promise<Outcome> => {
    const made = forTeam && team ? await team.share(name, body) : await add(name, body);
    if (typeof made === "string") return made;
    setMaking(null);
    void mini.ui.toast(forTeam && team ? `Everyone in ${team.where} can use “${made.name}” now` : `Saved the template “${made.name}”`);
    setTimeout(focusMore, 0);
    return null;
  };
  const change = async (was: Template, name: string, body: string): Promise<Outcome> => {
    const at = workspace.current;
    if (body.length > MOST_TEXT) return "This is too long for a template. Take some of it out first.";
    try {
      const next = { ...was, name, text: body, updatedAt: Math.max(Date.now(), was.updatedAt + 1) };
      await writeTemplate(next, was, at);
      if (here(at)) put(next, next.id);
      return null;
    } catch (e) { return explain(e); }
  };
  const remove = async (t: Template): Promise<Outcome> => {
    const at = workspace.current;
    try { await removeTemplate(t.id, at); if (here(at)) put(null, t.id); return null; } catch (e) { return explain(e); }
  };
  const giveBack = async (t: Template): Promise<Outcome> => {
    const at = workspace.current;
    // Its name may have been taken meanwhile.
    const back = { ...t, name: freeName(t.name, own) };
    try { await writeTemplate(back, null, at); if (here(at)) put(back, back.id); return null; } catch (e) { return explain(e); }
  };

  // ---- one quiet offer: this note is one of three or more the person laid out the same way by hand
  const [series, setSeries] = useState<{ id: string; key: string; count: number } | null>(null);
  const offering = on && personal && !blocked && !!mine && !!current && kindOf(current) === "note";
  const openId = sel.kind === "note" ? sel.id : null;
  useEffect(() => {
    if (!offering || !current || !mine) { setSeries(null); return; }
    // Not while the note opens: the offer can wait, the words cannot.
    const timer = setTimeout(() => {
      const byHand = (n: NoteView) => !n.madeBy && !n.source && !n.forkedFrom && n.editedBy !== "agent";
      const s = byHand(current) ? seriesKey(current, (notes ?? []).filter((n) => n.id !== current.id && kindOf(n) === "note" && byHand(n))) : null;
      const have = !!s && (mine.declined.includes(s.key) || [...OURS, ...mine.list.map((t) => t.text)].some((t) => alike(current.text, t)));
      setSeries(s && !have ? { id: current.id, ...s } : null);
    }, 900);
    return () => clearTimeout(timer);
    // Looked for as a note opens and as notes come and go, not at every save of the one being typed in.
  }, [offering, openId, notes?.length, mine]);
  const turnDown = () => {
    if (!series) return;
    const { key } = series, at = workspace.current;
    setKept((k) => (k ? { ...k, declined: [...k.declined, key] } : k));
    setSeries(null);
    void decline(key, at).catch(() => { /* asked again another day */ });
    taRef.current?.focus({ preventScroll: true });
  };

  // A new note that was only opened to start from a template goes as the first letter is typed.
  const empty = sel.kind === "new" && !draft && writing;
  if (!on) return NOTHING;
  const names: TemplateMenu = { own, starters: STARTERS, start, manage: () => setManaging(true), ...(team && shared?.length ? { team: { title: "Your team's", list: shared.map((t) => ({ id: TEAM + t.id, name: t.name, by: `by\u00a0${sharer(t, team.me)}` })) } } : {}) };
  const quick = [...own.map((t) => ({ id: t.id, name: t.name })), ...(names.team?.list ?? []), ...STARTERS.map((s) => ({ id: s.name, name: s.name }))].slice(0, 2);
  const canMake = (sel.kind === "note" || sel.kind === "new") && (!current || kindOf(current) === "note") && !blocked;
  return {
    menu: names,
    make: canMake ? make : undefined,
    line: empty && (mine || error) && (
      <div class="tpl-line" data-mini-region="editor/start-from" data-mini-region-label="Start from">
        <span>Start from</span>
        {quick.map((q) => <button key={q.id} type="button" class="tpl-start" title={q.name} onClick={() => start(q.id)}>{q.name}</button>)}
        <StartFromMenu {...menu} startFrom={startFrom} templates={names} quiet />
      </div>
    ),
    blanks: sel.kind !== "none" && sel.kind !== "trash" && <FillBlanks taRef={taRef} filler={filler} text={text} known={known} visit={visit} shown={writing} blocked={blocked} onInput={(t) => { if (selRef.current.kind !== "none") onInput(t); }} />,
    offer: series && series.id === openId && !making && (
      <section class="tpl-offer" aria-label="Make a template" data-mini-region="editor/template-offer" data-mini-region-label="Make a template">
        <Icon name="doc" size={11} /><span class="tpl-offer-words">You have {series.count} notes laid out like this one.</span>
        <Button size="sm" onClick={make}>Make a template</Button>
        <IconButton icon="x" label="Do not offer this again" onClick={turnDown} />
      </section>
    ),
    sheets: <>
      {making && making.visit === visit && <Portal><MakeSheet key={titleOf(making.note.text)} note={making.note} others={making.others} templates={own} team={team?.canWrite ? team : null} onSave={save} onClose={() => { setMaking(null); setTimeout(focusMore, 0); }} /></Portal>}
      {managing && <Portal><ManageSheet team={team} onCopy={(t) => add(t.name, t.text)} templates={own} loading={!mine && !error} error={mine ? null : error} retry={() => void load()} onSave={change} onDelete={remove} onUndo={giveBack}
        onClose={() => { setManaging(false); setTimeout(() => (document.querySelector<HTMLElement>('.notes .editor [data-templates-menu] button') ?? taRef.current)?.focus({ preventScroll: true }), 0); }} /></Portal>}
    </>,
  };
}
