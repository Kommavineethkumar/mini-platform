// Skills (the shell's bar "Browse skills", the Agent's own ⌘K): every skill "/" lists here, each with a Try button. Try
// opens a new chat and sends `/name`, with the page being viewed attached when the box is ticked (`Controller.trySkill`).
// The list is the same one "/" shows; nothing here edits a skill.
import { Button, Checkbox, Empty, ErrorNote, Field, Sheet, Spinner, textPx } from "@mini/kit";
import { useState } from "preact/hooks";
import { sourceLabel, usable } from "../core/skills";
import type { Controller, UiState } from "./controller";

/** Skills shown before "Show all"; a filter appears only when there are more than this. */
const FIRST_ROWS = 8;
const TITLE_CUT = 40;

const oneLine = (s: string, n: number) => s.replace(/\s+/g, " ").trim().slice(0, n);
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

export function SkillsSheet({ c, s }: { c: Controller; s: UiState }) {
  const sheet = s.skillsSheet;
  const [all, setAll] = useState(false);
  const [filter, setFilter] = useState("");
  const skills = usable(s.skills ?? []);
  const q = filter.trim().replace(/^\//, "").toLowerCase();
  const found = q ? skills.filter((k) => k.name.toLowerCase().includes(q) || (k.description ?? "").toLowerCase().includes(q)) : skills;
  const shown = all || q || skills.length <= FIRST_ROWS ? found : found.slice(0, FIRST_ROWS);
  const busy = !!sheet.trying;
  return (
    <Sheet title="Skills" sub="Pick one to try. It starts a new chat." width={520} onClose={() => c.closeSkills()} label="Agent skills">
      {sheet.page && (
        <Checkbox checked={sheet.usePage} onChange={(v) => c.setSkillsPage(v)} disabled={busy} label={`Use the page I'm viewing: “${cut(oneLine(sheet.page.title, 200), TITLE_CUT)}”`} />
      )}
      {sheet.error && <ErrorNote error={sheet.error} />}
      {skills.length > FIRST_ROWS && <Field label="Filter skills" value={filter} onInput={(v: string) => setFilter(v)} placeholder="Type a name or a word" />}
      {sheet.loading && !skills.length ? (
        <div style={{ display: "flex", justifyContent: "center", padding: "var(--sp-6)" }}><Spinner size={16} /></div>
      ) : !skills.length ? (
        <Empty icon="wand" title="No skills yet" sub="Put a folder with a SKILL.md in your skills folder, or ask the Agent to save one." />
      ) : !found.length ? (
        <Empty icon="wand" title="No skill matches" sub="Try another word." />
      ) : (
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
          {shown.map((k) => (
            <li key={k.id} style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>/{k.name}</div>
                {k.description && <div class="muted" style={{ fontSize: textPx(12.5) }}>{oneLine(k.description, 200)}</div>}
                <div class="muted" style={{ fontSize: textPx(11.5) }}>From {sourceLabel(k.source, k.scope)}</div>
              </div>
              <Button size="sm" label={`Try /${k.name}`} disabled={busy} onClick={() => void c.trySkill(k.name)}>{sheet.trying === k.name ? "Trying…" : "Try"}</Button>
            </li>
          ))}
        </ul>
      )}
      {!all && !q && found.length > shown.length && <Button size="sm" kind="ghost" onClick={() => setAll(true)}>Show all {found.length}</Button>}
    </Sheet>
  );
}
