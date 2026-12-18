// Skills (the shell's bar "Browse skills", the Agent's own ⌘K): every skill "/" lists here, each with a Try button. Try
// opens a new chat and sends `/name`, with the page being viewed attached when the box is ticked (`Controller.trySkill`).
// The list is the same one "/" shows. Edit opens a skill's description and steps in two boxes; on a starter skill Save makes the
// person's own copy and Reset to original removes it (`Controller.openSkillEdit`, `controllerSkillEdit.ts`).
import { Button, Checkbox, Empty, ErrorNote, Field, Sheet, Spinner, textPx } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import { editOrigin, sourceLabel, usable } from "../core/skills";
import type { Controller, UiState } from "./controller";
import type { SkillEditState } from "./uiState";

/** Skills shown before "Show all"; a filter appears only when there are more than this. */
const FIRST_ROWS = 8;
const TITLE_CUT = 40;

const oneLine = (s: string, n: number) => s.replace(/\s+/g, " ").trim().slice(0, n);
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** The two boxes of one skill being changed. Uncontrolled, so typing in an input method is never cut into; Save reads what is there. */
function SkillEditor({ c, edit }: { c: Controller; edit: SkillEditState }) {
  const description = useRef<HTMLInputElement>(null);
  const steps = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const busy = edit.phase !== "editing";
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
      {edit.origin === "starter" && <div class="muted" style={{ fontSize: textPx(11.5) }}>This is one of Mini's starter skills. Saving makes your own copy. The original stays.</div>}
      {edit.phase === "loading" ? (
        <div style={{ display: "flex", justifyContent: "center", padding: "var(--sp-3)" }}><Spinner size={16} /></div>
      ) : (
        <>
          <label class="lbl" for={`skill-edit-description-${edit.name}`}>What it does</label>
          <input ref={description} id={`skill-edit-description-${edit.name}`} class="inp" defaultValue={edit.description} disabled={busy} {...compose} onKeyDown={keys} aria-label="What it does" />
          <label class="lbl" for={`skill-edit-steps-${edit.name}`}>Steps</label>
          <textarea ref={steps} id={`skill-edit-steps-${edit.name}`} class="inp skill-steps" rows={8} defaultValue={edit.steps} disabled={busy} {...compose} onKeyDown={keys} aria-label="Steps" />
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

export function SkillsSheet({ c, s }: { c: Controller; s: UiState }) {
  const sheet = s.skillsSheet;
  const [all, setAll] = useState(false);
  const [filter, setFilter] = useState("");
  const skills = usable(s.skills ?? []);
  const q = filter.trim().replace(/^\//, "").toLowerCase();
  const found = q ? skills.filter((k) => k.name.toLowerCase().includes(q) || (k.description ?? "").toLowerCase().includes(q)) : skills;
  const shown = all || q || skills.length <= FIRST_ROWS ? found : found.slice(0, FIRST_ROWS);
  // The kit's sheet hears Escape before anything inside it, so Escape asks this first: it backs out of an open editor or
  // reset question, and only then closes the sheet. While a save is running it does nothing.
  // It reads the live state: the kit keeps the handler it was first given.
  const close = () => {
    const now = c.state.skillsSheet;
    if (now.edit) c.cancelSkillEdit();
    else if (now.reset) c.cancelResetSkill();
    else c.closeSkills();
  };
  const busy = !!sheet.trying || sheet.edit?.phase === "saving" || sheet.reset?.phase === "working";
  return (
    <Sheet title="Skills" sub="Pick one to try. It starts a new chat." width={520} onClose={close} label="Agent skills">
      {sheet.page && (
        <Checkbox checked={sheet.usePage} onChange={(v) => c.setSkillsPage(v)} disabled={busy} label={`Use the page I'm viewing: “${cut(oneLine(sheet.page.title, 200), TITLE_CUT)}”`} />
      )}
      {sheet.error && <ErrorNote error={sheet.error} />}
      {sheet.notice && <div class="muted" role="status" style={{ fontSize: textPx(12.5) }}>{sheet.notice}</div>}
      {skills.length > FIRST_ROWS && <Field label="Filter skills" value={filter} onInput={(v: string) => setFilter(v)} placeholder="Type a name or a word" />}
      {sheet.loading && !skills.length ? (
        <div style={{ display: "flex", justifyContent: "center", padding: "var(--sp-6)" }}><Spinner size={16} /></div>
      ) : !skills.length ? (
        <Empty icon="wand" title="No skills yet" sub="Put a folder with a SKILL.md in your skills folder, or ask the Agent to save one." />
      ) : !found.length ? (
        <Empty icon="wand" title="No skill matches" sub="Try another word." />
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
          {shown.map((k) => {
            const origin = sheet.canEdit ? editOrigin(s.skills ?? [], k) : undefined;
            const editing = sheet.edit?.name === k.name ? sheet.edit : undefined;
            const resetting = sheet.reset?.name === k.name ? sheet.reset : undefined;
            return (
              <li key={k.id} style={{ display: "flex", flexDirection: "column" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }}>/{k.name}</div>
                    {k.description && <div class="muted" style={{ fontSize: textPx(12.5) }}>{oneLine(k.description, 200)}</div>}
                    <div class="muted" style={{ fontSize: textPx(11.5) }}>From {sourceLabel(k.source, k.scope)}</div>
                  </div>
                  {origin && !editing && (
                    <Button size="sm" kind="ghost" label={`Edit /${k.name}`} disabled={busy} onClick={() => void c.openSkillEdit(k.name)}>Edit</Button>
                  )}
                  <Button size="sm" label={`Try /${k.name}`} disabled={busy} onClick={() => void c.trySkill(k.name)}>{sheet.trying === k.name ? "Trying…" : "Try"}</Button>
                </div>
                {editing && <SkillEditor c={c} edit={editing} />}
                {origin === "copy" && !editing && !resetting && (
                  <div><Button size="sm" kind="ghost" label={`Reset /${k.name} to original`} disabled={busy} onClick={() => c.askResetSkill(k.name)}>Reset to original</Button></div>
                )}
                {resetting && (
                  <fieldset aria-label={`Reset /${k.name}`} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)", margin: "var(--sp-1) 0 0", padding: 0, border: 0, minWidth: 0 }}>
                    <div class="muted" style={{ fontSize: textPx(12.5) }}>Go back to Mini's version of /{k.name}? Your changes will be removed.</div>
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
    </Sheet>
  );
}
