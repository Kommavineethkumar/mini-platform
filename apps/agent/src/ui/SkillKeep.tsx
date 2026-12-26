// The parts of the Skills sheet where the person decides about a skill: one row's menu, reading what a skill says before
// allowing it, the skills that wait to be read, and the ones that are off. What each press does is controllerSkillKeep.ts.
import { Button, IconButton, MenuItem, Popover, Spinner } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { sourceLabel, type EditOrigin } from "../core/skills";
import type { SkillInfo } from "../core/types";
import type { Controller } from "./controller";
import type { SkillsSheetState } from "./uiState";

const MENU_WIDTH = 200;
const oneLine = (s: string, n: number) => s.replace(/\s+/g, " ").trim().slice(0, n);

/** A skill's name as words: "draft-reply" is "Draft reply". What a person types stays beside it. */
export const skillWords = (name: string): string => {
  const words = name.replace(/[-_]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : name;
};

/** What else can be done with a skill in use, behind one button: Try is what most people came for. */
export function SkillMore({ c, skill, origin, disabled }: { c: Controller; skill: SkillInfo; origin?: EditOrigin; disabled: boolean }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const button = useRef<HTMLSpanElement>(null);
  const close = () => { setAt(null); button.current?.querySelector("button")?.focus({ preventScroll: true }); };
  const pick = (fn: () => void) => () => { close(); fn(); };
  return (
    <span ref={button}>
      <IconButton icon="more" size={14} label={`More for /${skill.name}`} title="More" haspopup="menu" expanded={!!at} disabled={disabled}
        onClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setAt(at ? null : { x: r.right - MENU_WIDTH, y: r.bottom + 4 });
        }} />
      {at && (
        <Popover x={at.x} y={at.y} width={MENU_WIDTH} label={`More for /${skill.name}`} onClose={close}>
          {origin ? <MenuItem icon="edit" onClick={pick(() => void c.openSkillEdit(skill.name))}>Edit</MenuItem>
            : <MenuItem icon="book" onClick={pick(() => void c.skillKeep.open(skill.id))}>Read</MenuItem>}
          {skill.source.startsWith("team:") && c.skillKeep?.canCopyToPersonal?.() && (
            <MenuItem icon="copy" onClick={pick(() => void c.skillKeep.copyToPersonal(skill))}>Copy to Personal…</MenuItem>
          )}
          <MenuItem icon="minus" onClick={pick(() => void c.skillKeep.setOff(skill.id, true))}>Turn off</MenuItem>
          {origin === "copy" && <MenuItem icon="history" onClick={pick(() => c.askResetSkill(skill.name))}>Reset to original</MenuItem>}
          {origin === "own" && <MenuItem icon="trash" danger onClick={pick(() => c.skillKeep.askRemove(skill.name))}>Remove…</MenuItem>}
        </Popover>
      )}
    </span>
  );
}

/** A skill's own words, to read. For one that waits, "Use this skill" is the yes, and it is to these words. */
export function SkillReader({ c, read, skill }: { c: Controller; read: NonNullable<SkillsSheetState["read"]>; skill: SkillInfo }) {
  const box = useRef<HTMLFieldSetElement>(null);
  const waits = skill.state === "new" || skill.state === "changed";
  const shown = read.skill;
  useEffect(() => { if (shown) box.current?.querySelector<HTMLElement>("textarea")?.focus({ preventScroll: true }); }, [!!shown]);
  return (
    <fieldset ref={box} aria-label={`What /${read.name} says`} class="skill-read"
      onKeyDown={(e) => { if (e.key === "Escape" && !read.working) { e.preventDefault(); e.stopPropagation(); c.skillKeep.close(); } }}>
      {!shown ? <div role="status" class="muted" style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}><Spinner size={14} />Opening it…</div> : <>
        {skill.state === "changed" && <div role="status">Its words have changed since you read it.</div>}
        {read.orders && <div role="alert">Some of this reads like orders to an AI, for example to ignore what you asked. Use it only if you trust who wrote it.</div>}
        <textarea class="inp skill-steps" readOnly rows={10} aria-label={`What /${read.name} tells the Agent`} value={shown.body} />
        <div class="muted" style={{ fontSize: "var(--fs-meta)" }}>A skill guides the Agent. It never gives it more access than the chat has.</div>
      </>}
      <div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap" }}>
        <Button size="sm" disabled={read.working} onClick={() => c.skillKeep.close()}>{waits ? "Not now" : "Close"}</Button>
        {skill.source.startsWith("team:") && shown && c.skillKeep?.canCopyToPersonal?.() && (
          <Button size="sm" kind="ghost" disabled={read.working} onClick={() => void c.skillKeep.copyToPersonal(skill, shown)}>Copy to Personal…</Button>
        )}
        {waits && shown && <Button size="sm" disabled={read.working} onClick={() => void c.skillKeep.setOff(skill.id, true)}>Keep it off</Button>}
        {waits && shown && <Button size="sm" kind="primary" disabled={read.working} onClick={() => void c.skillKeep.allow()}>{read.working ? "Turning on…" : "Use this skill"}</Button>}
      </div>
    </fieldset>
  );
}

/** Someone else's skills, not read yet. Shown first: nothing uses them until the person has said yes. */
export function WaitingSkills({ c, skills, read, busy }: { c: Controller; skills: readonly SkillInfo[]; read: SkillsSheetState["read"]; busy: boolean }) {
  if (!skills.length) return null;
  return (
    <section aria-label="Waiting for you to read">
      <div class="skill-head">Waiting for you to read</div>
      <ul class="skill-list">
        {skills.map((k) => (
          <li key={k.id}>
            <div class="skill-row">
              <div style={{ flex: 1, minWidth: 0 }}>
                <div><span class="skill-name">{skillWords(k.name)}</span> <span class="muted skill-cmd">/{k.name}</span></div>
                {k.description && <div class="muted skill-says">{oneLine(k.description, 200)}</div>}
                <div class="muted skill-from">From {sourceLabel(k.source, k.scope)}. {k.state === "changed" ? "It has changed since you read it." : "The Agent can't use it yet."}</div>
              </div>
              {read?.id !== k.id && <Button size="sm" label={`Read /${k.name}`} disabled={busy} onClick={() => void c.skillKeep.open(k.id)}>Read</Button>}
            </div>
            {read?.id === k.id && <SkillReader c={c} read={read} skill={k} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Off, folded away: still there, with the way back in one press. */
export function OffSkills({ c, skills, busy }: { c: Controller; skills: readonly SkillInfo[]; busy: boolean }) {
  if (!skills.length) return null;
  return (
    <details class="ag-fold">
      <summary>Turned off ({skills.length})</summary>
      <ul class="skill-list" style={{ marginTop: "var(--sp-2)" }}>
        {skills.map((k) => (
          <li key={k.id}>
            <div class="skill-row">
              <div style={{ flex: 1, minWidth: 0 }}>
                <div><span class="skill-name">{skillWords(k.name)}</span> <span class="muted skill-cmd">/{k.name}</span></div>
                <div class="muted skill-from">From {sourceLabel(k.source, k.scope)}</div>
              </div>
              <Button size="sm" label={`Turn on /${k.name}`} disabled={busy} onClick={() => void c.skillKeep.setOff(k.id, false)}>Turn on</Button>
            </div>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Remove, asked first: what goes, and that it can come back. */
export function RemoveQuestion({ c, remove }: { c: Controller; remove: NonNullable<SkillsSheetState["remove"]> }) {
  const busy = remove.phase === "working";
  return (
    <fieldset aria-label={`Remove /${remove.name}`} class="skill-read">
      <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Remove /{remove.name}? You can undo it right after.</div>
      <div style={{ display: "flex", gap: "var(--sp-2)" }}>
        <Button size="sm" disabled={busy} onClick={() => c.skillKeep.cancelRemove()}>Keep it</Button>
        <Button size="sm" kind="danger" disabled={busy} onClick={() => void c.skillKeep.confirmRemove()}>{busy ? "Removing…" : "Remove"}</Button>
      </div>
    </fieldset>
  );
}
