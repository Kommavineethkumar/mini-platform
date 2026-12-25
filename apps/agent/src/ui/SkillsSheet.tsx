// Skills (the shell's bar "Browse skills", the Agent's own ⌘K): every skill "/" lists here, each with a Try button. Try
// opens a new chat and sends `/name`, with the page being viewed attached when the box is ticked (`Controller.trySkill`).
// The list is the same one "/" shows, after the ones that wait to be read; a row's More holds Edit or Read, Turn off, Reset and
// Remove (SkillKeep.tsx). Edit opens a skill's description and steps in two boxes; on a starter skill Save makes the
// person's own copy and Reset to original removes it (`Controller.openSkillEdit`, `controllerSkillEdit.ts`). Add a skill (or a
// drop anywhere on the list) reads a skill file or package and shows it to review before it is saved (`controllerSkillAdd.ts`).
import { Button, Checkbox, Empty, ErrorNote, Field, Sheet, Spinner, useFieldId, useListMotion } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { offSkills, waitingSkills } from "../core/skillChoices";
import { OWN_SKILLS_SOURCE, editOrigin, sourceLabel, usable } from "../core/skills";
import { runbookWords } from "../core/skillSteps";
import type { Controller, UiState } from "./controller";
import { SKILL_ADD_WORDS } from "./controllerSkillAdd";
import { dragHasFiles, fileNotHanded } from "./images";
import { firstControl, keepFocus } from "./keyFocus";
import { OffSkills, RemoveQuestion, SkillMore, SkillReader, WaitingSkills } from "./SkillKeep";
import { SKILL_ACCEPT, takeSkillDrop } from "./skillDrop";
import type { PackedSkill } from "../core/skillPackage";
import type { SkillAddState, SkillEditState } from "./uiState";

/** Skills shown before "Show all"; a filter appears only when there are more than this. */
const FIRST_ROWS = 8;
const TITLE_CUT = 40;

/** A skill's name as words: "draft-reply" reads "Draft reply". What is typed after "/" stands beside it. */
const oneLine = (s: string, n: number) => s.replace(/\s+/g, " ").trim().slice(0, n);
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** What the text makes Mini do as it runs, read from the text as it is typed; and how to write one, for who wants it. */
function RunbookHint({ body }: { body: string }) {
  const words = runbookWords(body);
  return (
    <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>
      {words && <div role="status">{words}</div>}
      <details class="ag-fold">
        <summary>Track steps, check with me, ask for details</summary>
        <ul style={{ margin: "var(--sp-1) 0 0", paddingLeft: "var(--sp-4)" }}>
          <li>Put the steps in a list under a line that says <code>## Steps</code>. Each one is ticked off as it is done.</li>
          <li>Start a step with <code>Check with me</code>. The Agent stops there, and asks you before it sends, publishes or deletes anything.</li>
          <li>Write <code>{"{{client}}"}</code> where a detail goes. Mini asks for it before the skill starts.</li>
        </ul>
      </details>
    </div>
  );
}

/** The two boxes of one skill being changed. Uncontrolled, so typing in an input method is never cut into; Save reads what is there. */
function SkillEditor({ c, edit }: { c: Controller; edit: SkillEditState }) {
  const description = useRef<HTMLInputElement>(null);
  const steps = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const [body, setBody] = useState(edit.steps);
  useEffect(() => { setBody(edit.steps); }, [edit.steps]);
  const busy = edit.phase !== "editing";
  // Edit goes as this opens, so the keyboard comes in with it once the boxes are there; not from where the person has moved on to.
  const ready = edit.phase !== "loading";
  useEffect(() => {
    const at = document.activeElement;
    if (ready && (!at || at === document.body || at.closest("li")?.contains(description.current))) description.current?.focus();
  }, [ready]);
  const save = () => {
    if (!busy && !composing.current && description.current && steps.current) void c.saveSkillEdit(description.current.value, steps.current.value);
  };
  // Escape is Cancel for the editor, not for the sheet; while composing it only ends the composition.
  const keys = (e: KeyboardEvent) => {
    if (composing.current || e.isComposing || e.keyCode === 229) {
      if (e.key === "Escape") e.stopPropagation();
      return;
    }
    if (e.key === "Escape" && edit.phase !== "saving") { e.preventDefault(); e.stopPropagation(); c.cancelSkillEdit(); }
  };
  const compose = { onCompositionStart: () => { composing.current = true; }, onCompositionEnd: () => { composing.current = false; } };
  return (
    <fieldset aria-label={`Change /${edit.name}`} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)", margin: "var(--sp-2) 0 0", padding: 0, border: 0, minWidth: 0 }}>
      {edit.origin === "starter" && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>This is one of Mini's starter skills. Saving makes your own copy. The original stays.</div>}
      {edit.phase === "loading" ? (
        <div style={{ display: "flex", justifyContent: "center", padding: "var(--sp-3)" }}><Spinner size={16} /></div>
      ) : (
        <>
          <label class="lbl" for={`skill-edit-description-${edit.name}`}>What it does</label>
          <input ref={description} id={`skill-edit-description-${edit.name}`} class="inp" defaultValue={edit.description} disabled={busy} {...compose} onKeyDown={keys} aria-label="What it does" />
          <label class="lbl" for={`skill-edit-steps-${edit.name}`}>Steps</label>
          <textarea ref={steps} id={`skill-edit-steps-${edit.name}`} class="inp skill-steps" rows={8} defaultValue={edit.steps} disabled={busy} {...compose} onInput={(e) => setBody(e.currentTarget.value)} onKeyDown={keys} aria-label="Steps" />
          <RunbookHint body={body} />
        </>
      )}
      {edit.error && <ErrorNote error={edit.error} />}
      <div style={{ display: "flex", gap: "var(--sp-2)" }}>
        <Button size="sm" disabled={edit.phase === "saving"} onClick={() => c.cancelSkillEdit()}>Cancel</Button>
        <Button size="sm" kind="primary" disabled={busy} onClick={save}>{edit.phase === "saving" ? "Saving…" : "Save"}</Button>
      </div>
    </fieldset>
  );
}

/** Names as a sentence lists them: "a", "a and b", "a, b and c". */
const listed = (names: readonly string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** The skills of a package, to pick the one to read. One that cannot be added says why and has no button. */
function SkillChoices({ c, choices }: { c: Controller; choices: readonly PackedSkill[] }) {
  const [all, setAll] = useState(false);
  const box = useRef<HTMLFieldSetElement>(null);
  // Onto the first skill that can be read, and after Show all onto the first of the new ones (the button just pressed is gone).
  useEffect(() => {
    const rows = [...(box.current?.querySelectorAll("li") ?? [])].slice(all ? FIRST_ROWS : 0);
    rows.map((row) => row.querySelector("button")).find(Boolean)?.focus();
  }, [all]);
  const shown = all ? choices : choices.slice(0, FIRST_ROWS);
  return (
    <fieldset ref={box} aria-label="Skills in this package" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)", margin: 0, padding: "0 0 var(--sp-3)", border: 0, borderBottom: "1px solid var(--line)", minWidth: 0 }}>
      <div style={{ fontWeight: "var(--fw-semibold)" }} role="status">This package has {choices.length} skills. Pick one to read.</div>
      <ul class="skill-list">
        {shown.map(({ name, read }, i) => (
          <li key={i}>
            <div class="skill-row">
              <div style={{ flex: 1, minWidth: 0 }}>
                <div class="skill-name">/{name}</div>
                <div class="muted skill-says">{read.ok ? oneLine(read.draft.description, 200) : read.message}</div>
              </div>
              {read.ok && <Button size="sm" label={`Read /${name}`} onClick={() => c.pickSkillAdd(i)}>Read</Button>}
            </div>
          </li>
        ))}
      </ul>
      <div style={{ display: "flex", gap: "var(--sp-2)" }}>
        <Button size="sm" onClick={() => c.cancelSkillAdd()}>Cancel</Button>
        {shown.length < choices.length && <Button size="sm" kind="ghost" onClick={() => setAll(true)}>Show all {choices.length}</Button>}
      </div>
    </fieldset>
  );
}

/** A skill read from a file, to read and change before it is saved. The boxes are uncontrolled, like the editor's. */
function SkillAdd({ c, add }: { c: Controller; add: SkillAddState }) {
  const id = useFieldId("skill-add");
  const name = useRef<HTMLInputElement>(null);
  const steps = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const draft = add.draft;
  const [body, setBody] = useState(draft?.body ?? "");
  const saving = add.phase === "saving";
  useEffect(() => { if (add.phase === "preview") name.current?.focus(); }, [add.phase]);
  const save = (replace: boolean) => {
    if (!saving && !composing.current && name.current && steps.current) void c.saveSkillAdd(name.current.value, steps.current.value, replace);
  };
  const compose = { onCompositionStart: () => { composing.current = true; }, onCompositionEnd: () => { composing.current = false; } };
  if (!draft) return <div role="status" class="muted" style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}><Spinner size={14} />Reading the skill…</div>;
  return (
    <fieldset aria-label="Add this skill" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)", margin: 0, padding: "0 0 var(--sp-3)", border: 0, borderBottom: "1px solid var(--line)", minWidth: 0 }}>
      <div style={{ fontWeight: "var(--fw-semibold)" }} role="status">Add this skill?</div>
      <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{draft.description}</div>
      <label class="lbl" for={id}>Name</label>
      <input ref={name} id={id} class="inp" defaultValue={draft.name} disabled={saving} {...compose} aria-invalid={add.error ? true : undefined} />
      <label class="lbl" for={`${id}-steps`}>What it tells the Agent</label>
      <textarea ref={steps} id={`${id}-steps`} class="inp skill-steps" rows={10} defaultValue={draft.body} disabled={saving} {...compose} onInput={(e) => setBody(e.currentTarget.value)} />
      <RunbookHint body={body} />
      <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>
        Read it first. A skill guides the Agent; it never gives it more access.
        {add.others ? ` Other files in ${add.packed ? "the package" : "its folder"} are not added.` : ""}
        {add.ignored?.length ? ` Mini does not use these lines from the file: ${listed(add.ignored)}.` : ""}
      </div>
      {add.error && <ErrorNote error={add.error} />}
      {add.clash && <div role="alert" style={{ fontSize: "var(--fs-sm)" }}>You already have a skill called /{add.clash}. Replace it, or change the name above.</div>}
      <div style={{ display: "flex", gap: "var(--sp-2)", marginTop: "var(--sp-1)" }}>
        <Button size="sm" disabled={saving} onClick={() => c.cancelSkillAdd()}>{add.choices ? "Back" : "Cancel"}</Button>
        {add.clash
          ? <><Button size="sm" disabled={saving} onClick={() => save(false)}>Save with this name</Button><Button size="sm" kind="danger" disabled={saving} onClick={() => save(true)}>Replace /{add.clash}</Button></>
          : <Button size="sm" kind="primary" disabled={saving} onClick={() => save(false)}>{saving ? "Saving…" : "Save skill"}</Button>}
      </div>
    </fieldset>
  );
}

/** A skill's name as words: "draft-reply" is "Draft reply". What a person types stays in the line under it. */
export const skillWords = (name: string): string => {
  const words = name.replace(/[-_]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : name;
};

export function SkillsSheet({ c, s }: { c: Controller; s: UiState }) {
  const sheet = s.skillsSheet;
  const [all, setAll] = useState(false);
  const [filter, setFilter] = useState("");
  const listedSkills = usable(s.skills ?? []);
  // A skill just added from a file comes first, so its Try is in sight.
  const skills = sheet.added ? [...listedSkills].sort((a, b) => Number(b.name === sheet.added) - Number(a.name === sheet.added)) : listedSkills;
  const waiting = waitingSkills(s.skills ?? []), off = offSkills(s.skills ?? []);
  const picker = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  // Plain listeners on the whole sheet, as the message box has them: every engine that drags files fires these.
  useEffect(() => {
    const el = area.current?.closest<HTMLElement>(".mini-sheet") ?? area.current;
    if (!el) return;
    let depth = 0;
    const enter = (e: DragEvent) => { if (dragHasFiles(e.dataTransfer)) { e.preventDefault(); depth++; setOver(true); } };
    // While it is dragged, a file that will not be handed over looks like a link, so either may be let go here. A text box takes a drop by itself.
    const maybe = (e: DragEvent) => c.state.skillsSheet.canEdit === true && Array.from(e.dataTransfer?.types ?? []).includes("text/uri-list") && !(e.target instanceof Element && e.target.closest("input, textarea"));
    const move = (e: DragEvent) => { if (dragHasFiles(e.dataTransfer) || maybe(e)) { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; } };
    const leave = () => { depth = Math.max(0, depth - 1); if (!depth) setOver(false); };
    const drop = (e: DragEvent) => {
      depth = 0;
      setOver(false);
      if (fileNotHanded(e.dataTransfer)) { e.preventDefault(); c.set({ skillsSheet: { ...c.state.skillsSheet, error: SKILL_ADD_WORDS.notHanded } }); return; }
      if (!dragHasFiles(e.dataTransfer)) { if (maybe(e)) e.preventDefault(); return; }
      e.preventDefault();
      void c.addSkillFile(takeSkillDrop(e.dataTransfer));
    };
    const on: [string, (e: DragEvent) => void][] = [["dragenter", enter], ["dragover", move], ["dragleave", leave], ["drop", drop]];
    for (const [name, fn] of on) el.addEventListener(name, fn as EventListener);
    return () => { for (const [name, fn] of on) el.removeEventListener(name, fn as EventListener); };
  }, [c]);
  // Cancel, Save, Reset to original, Keep my changes, Show all: each takes itself away. The keyboard stays on its skill (on the
  // button that brings the same thing back, when there is one), and goes to Add a skill when the file under review is let go.
  const adding = useRef(false);
  adding.current = !!sheet.add;
  useEffect(() => {
    const el = area.current?.closest<HTMLElement>(".mini-sheet") ?? area.current?.parentElement;
    if (!el) return;
    return keepFocus(el, ({ gone, row, at }) => {
      if (adding.current) return null; // the name box takes the keyboard when the file has been read
      const said = gone.textContent?.trim() ?? "";
      const named = (l: string) => [...(row ?? el).querySelectorAll<HTMLElement>("button")].find((b) => b.getAttribute("aria-label")?.startsWith(l));
      if (row && said.startsWith("Reset to")) return firstControl([row.querySelector("fieldset"), row]);
      if (row) return named("More for /") ?? named("Read /") ?? firstControl([row]);
      const rows = [...el.querySelectorAll<HTMLElement>(".skill-list > li")];
      if (said.startsWith("Show all")) return firstControl([rows[FIRST_ROWS]]);
      const add = [...el.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === "Add a skill");
      return at < 0 && add ? add : firstControl([rows[Math.min(Math.max(0, at), rows.length - 1)], el]);
    }, { rows: ".skill-list > li" });
  }, [c]);
  const q = filter.trim().replace(/^\//, "").toLowerCase();
  const found = q ? skills.filter((k) => k.name.toLowerCase().includes(q) || (k.description ?? "").toLowerCase().includes(q)) : skills;
  const shown = all || q || skills.length <= FIRST_ROWS ? found : found.slice(0, FIRST_ROWS);
  const list = useRef<HTMLUListElement>(null);
  useListMotion(list, shown.map((k) => k.id), { view: q, layout: `${sheet.edit?.name ?? ""}|${sheet.reset?.name ?? ""}|${sheet.read?.id ?? ""}|${sheet.remove?.name ?? ""}` });
  // The kit's sheet hears Escape before anything inside it, so Escape asks this first: it backs out of an open editor or
  // reset question, and only then closes the sheet. While a save is running it does nothing.
  // It reads the live state: the kit keeps the handler it was first given.
  const close = () => {
    const now = c.state.skillsSheet;
    if (now.add) c.cancelSkillAdd();
    else if (now.edit) c.cancelSkillEdit();
    else if (now.reset) c.cancelResetSkill();
    else if (now.remove) c.skillKeep.cancelRemove();
    else if (now.read) c.skillKeep.close();
    else c.closeSkills();
  };
  // An app by its own name, where the list of actions knows it.
  const appNamed = (source: string) => (source.startsWith("app:") ? s.actions?.find((a) => a.appId === source.slice(4))?.appName : undefined);
  const busy = !!sheet.trying || sheet.edit?.phase === "saving" || sheet.reset?.phase === "working" || sheet.add?.phase === "saving" || sheet.remove?.phase === "working" || !!sheet.read?.working;
  const footer = sheet.canEdit && !sheet.add ? (
    <>
      <input ref={picker} type="file" accept={SKILL_ACCEPT} hidden aria-hidden="true" tabIndex={-1} onChange={(e) => {
        const file = e.currentTarget.files?.[0];
        e.currentTarget.value = "";
        if (file) void c.addSkillFile({ file, path: file.name });
      }} />
      <span class="muted" style={{ flex: 1, fontSize: "var(--fs-sm)" }}>Got a skill file or package? Drop it here.</span>
      <Button size="sm" icon="plus" disabled={busy} onClick={() => picker.current?.click()}>Add a skill</Button>
    </>
  ) : undefined;
  return (
    <Sheet title="Skills" sub="Pick one to try. It starts a new chat." width={520} onClose={close} label="Agent skills" footer={footer}>
      <div ref={area} hidden />
      {over && <div class="muted" role="status" style={{ fontSize: "var(--fs-sm)" }}>Drop a skill file, its folder or a package, to read it before you add it.</div>}
      {sheet.page && (
        <Checkbox checked={sheet.usePage} onChange={(v) => c.setSkillsPage(v)} disabled={busy} label={`Use the page I'm viewing: “${cut(oneLine(sheet.page.title, 200), TITLE_CUT)}”`} />
      )}
      {sheet.error && <ErrorNote error={sheet.error} />}
      {sheet.add?.phase === "choose" && sheet.add.choices && <SkillChoices c={c} choices={sheet.add.choices} />}
      {sheet.add && sheet.add.phase !== "choose" && <SkillAdd key={sheet.add.draft?.description ?? "reading"} c={c} add={sheet.add} />}
      {sheet.notice && (
        <div class="muted" role="status" style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", fontSize: "var(--fs-sm)" }}>
          {sheet.notice}{sheet.removed && <Button size="sm" kind="ghost" label={`Undo: bring back /${sheet.removed.name}`} disabled={busy} onClick={() => void c.skillKeep.undoRemove()}>Undo</Button>}
        </div>
      )}
      <WaitingSkills c={c} skills={waiting} read={sheet.read} busy={busy} />
      {waiting.length > 0 && skills.length > 0 && <div class="skill-head">Ready to use</div>}
      {skills.length > FIRST_ROWS && <Field label="Filter skills" value={filter} onInput={(v: string) => setFilter(v)} placeholder="Type a name or a word" />}
      <span class="visually-hidden" role="status">{q ? `${found.length} skill${found.length === 1 ? "" : "s"} found` : ""}</span>
      {sheet.loading && !skills.length ? (
        <div style={{ display: "flex", justifyContent: "center", padding: "var(--sp-6)" }}><Spinner size={16} /></div>
      ) : !skills.length && !waiting.length && !off.length ? (
        <Empty icon="wand" title="No skills yet" sub={sheet.canEdit ? "Finish a task in a chat, then choose Save as a skill under the answer. Or add a skill file." : "Skills are saved in your personal workspace."} />
      ) : !skills.length ? null : !found.length ? (
        <Empty icon="wand" title="No skill matches" sub="Try another word." />
      ) : (
        <ul ref={list} class="skill-list">
          {shown.map((k) => {
            const origin = sheet.canEdit ? editOrigin(s.skills ?? [], k) : undefined;
            const editing = sheet.edit?.name === k.name ? sheet.edit : undefined;
            const resetting = sheet.reset?.name === k.name ? sheet.reset : undefined;
            return (
              <li key={k.id} data-flip-key={k.id}>
                <div class="skill-row">
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div><span class="skill-name">{skillWords(k.name)}</span> <span class="muted skill-cmd">/{k.name}</span></div>
                    {k.description && <div class="muted skill-says">{oneLine(k.description, 200)}</div>}
                    {k.source !== OWN_SKILLS_SOURCE && <div class="muted skill-from">From {appNamed(k.source) ?? sourceLabel(k.source, k.scope)}</div>}
                  </div>
                  <Button size="sm" label={`Try /${k.name}`} disabled={busy} onClick={() => void c.trySkill(k.name)}>{sheet.trying === k.name ? "Trying…" : "Try"}</Button>
                  {!editing && !resetting && <SkillMore c={c} skill={k} {...(origin ? { origin } : {})} disabled={busy} />}
                </div>
                {editing && <SkillEditor c={c} edit={editing} />}
                {sheet.read?.id === k.id && <SkillReader c={c} read={sheet.read} skill={k} />}
                {sheet.remove?.name === k.name && k.source === "profile" && <RemoveQuestion c={c} remove={sheet.remove} />}
                {resetting && (
                  <fieldset aria-label={`Reset /${k.name}`} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)", margin: "var(--sp-1) 0 0", padding: 0, border: 0, minWidth: 0 }}>
                    <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Go back to Mini's version of /{k.name}? Your changes will be removed.</div>
                    <div style={{ display: "flex", gap: "var(--sp-2)" }}>
                      <Button size="sm" disabled={resetting.phase === "working"} onClick={() => c.cancelResetSkill()}>Keep my changes</Button>
                      <Button size="sm" kind="primary" disabled={resetting.phase === "working"} onClick={() => void c.confirmResetSkill()}>{resetting.phase === "working" ? "Going back…" : "Go back to Mini's version"}</Button>
                    </div>
                  </fieldset>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {!all && !q && found.length > shown.length && <Button size="sm" kind="ghost" onClick={() => setAll(true)}>Show all {found.length}</Button>}
      <OffSkills c={c} skills={off} busy={busy} />
    </Sheet>
  );
}
