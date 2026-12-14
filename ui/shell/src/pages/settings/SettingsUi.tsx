import { createContext, type ComponentChildren } from "preact";
import { useContext, useEffect, useState } from "preact/hooks";
import type { ContextsTree } from "@mini/types";
import { Icon, IconButton, MenuItem, Popover, textPx } from "@mini/kit";
import "./settingsUi.css";

/**
 * True inside the Settings page's layout, which draws the page title itself (the side-list item's name) with the item's
 * tabs under it. A section's own `SectionHead` then leaves its title out, so a page never shows two titles; its one line
 * of help and its actions stay. Outside the layout (a section shown on its own) the head is whole.
 */
export const TitledByLayout = createContext(false);

/** Page head used by every settings section: title, one line of help, optional actions. */
export function SectionHead({ title, sub, right }: { title: string; sub?: string; right?: ComponentChildren }) {
  const titled = useContext(TitledByLayout);
  if (titled && !sub && !right) return null;
  return (
    <div class={titled ? "set-lead" : undefined} style={{ display: "flex", alignItems: "flex-start", gap: "var(--sp-3)" }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        {!titled && <h1 class="t-head" style={{ margin: 0 }}>{title}</h1>}
        {sub && <div class="muted" style={{ fontSize: textPx(12.5), marginTop: titled ? 0 : "var(--sp-05)" }}>{sub}</div>}
      </div>
      {right}
    </div>
  );
}

/**
 * A titled part of a section below its page title (General › Background, Privacy › Widgets): the title, its line under it,
 * then the cards, as the vision draws it (41). Settings' own stand-in for kit `Section`, whose one-line heading looked like
 * a second, smaller page title.
 */
export function SettingsSubsection({ title, sub, right, children }: { title: string; sub?: ComponentChildren; right?: ComponentChildren; children?: ComponentChildren }) {
  return (
    <section class="set-sub">
      <div class="set-sub-head">
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2 class="t">{title}</h2>
          {sub && <div class="s">{sub}</div>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

type RowMenuItem = { text: string; icon?: string; danger?: boolean; run: () => void };
/** "..." menu for a table row. `items` may be a function, worked out only while the menu is open (round two hundred and eighty-three: a
 *  list of hundreds of rows need not build every row's menu on every draw). */
export function RowMenu({ label, items }: { label: string; items: RowMenuItem[] | (() => RowMenuItem[]) }) {
  const [at, setAt] = useState<{ x: number; y: number } | undefined>();
  return (
    <>
      <IconButton icon="more" label={label} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt({ x: Math.max(8, r.right - 180), y: r.bottom + 4 }); }} />
      {at && (
        <Popover x={at.x} y={at.y} width={180} label={label} onClose={() => setAt(undefined)}>
          {(typeof items === "function" ? items() : items).map((i) => <MenuItem icon={i.icon} danger={i.danger} onClick={() => { setAt(undefined); i.run(); }}>{i.text}</MenuItem>)}
        </Popover>
      )}
    </>
  );
}

/** Card with a lead icon used by selectable options (agent mode, onboarding choices). */
export function Choice({ selected, onClick, title, sub, lead, name, disabled }: { selected: boolean; onClick: () => void; title: ComponentChildren; sub?: ComponentChildren; lead?: ComponentChildren; name?: string; disabled?: boolean }) {
  return (
    <button type="button" role="radio" aria-checked={selected} onClick={onClick} data-name={name} disabled={disabled}
      style={{ opacity: disabled ? "var(--op-disabled)" : undefined, display: "flex", gap: "var(--sp-25)", alignItems: "flex-start", textAlign: "left", padding: "var(--sp-3) var(--sp-35)", border: 0, borderRadius: "var(--r-xl)", background: "var(--raised)", boxShadow: selected ? "0 0 0 1.5px var(--sys-accent), var(--card-shadow)" : "var(--card-shadow)", width: "100%", transition: "box-shadow var(--dur-fast) var(--ease)" }}>
      {lead}
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: "block", fontSize: textPx(13.5), fontWeight: "var(--fw-semibold)" }}>{title}</span>
        {sub && <span class="muted" style={{ display: "block", fontSize: "var(--fs-sm)", marginTop: "var(--sp-05)" }}>{sub}</span>}
      </span>
      <span aria-hidden="true" style={{ width: 16, height: 16, flex: "none", borderRadius: "var(--r-round)", marginTop: "var(--sp-05)", boxShadow: `inset 0 0 0 ${selected ? "5px var(--accent)" : "1.5px var(--hair3)"}`, transition: "box-shadow var(--dur-base) var(--ease)" }} />
    </button>
  );
}

// ---------------------------------------------------------------- groups and rows (the settings revamp)

/** A card of related settings, with an optional title and one line under it. Replaces the inline card styles each section repeated. */
export function SettingGroup({ title, sub, id, flush, children, ...rest }: { title?: ComponentChildren; sub?: ComponentChildren; id?: string; flush?: boolean; children?: ComponentChildren; "data-testid"?: string }) {
  return (
    <div class="set-group" data-setting={id} data-flush={flush ? "" : undefined} data-testid={rest["data-testid"]}>
      {(title || sub) && <div class="set-group-head">{title && <div class="t">{title}</div>}{sub && <div class="s">{sub}</div>}</div>}
      {children}
    </div>
  );
}

/**
 * One setting: a title, ONE line of explanation, the control. Anything longer (a caveat, how it works) goes in `help`, which opens
 * from a "?" next to the title. `id` is what search jumps to (`focusSetting`).
 */
export function Setting({ id, title, sub, help, control, lock }: { id?: string; title: ComponentChildren; sub?: ComponentChildren; help?: ComponentChildren; control?: ComponentChildren; lock?: OrgLockInfo }) {
  const [open, setOpen] = useState(false);
  const label = typeof title === "string" ? title : "this setting";
  return (
    <>
      <div class="set-row" data-setting={id} data-locked={lock ? "" : undefined}>
        <div class="tx">
          <div class="ti">{title}{help && <button type="button" class="set-help-btn" aria-label={`About ${label}`} aria-expanded={open} title="More about this" onClick={() => setOpen((v) => !v)}>?</button>}</div>
          {sub && <div class="su">{sub}</div>}
          {lock && <div class="su"><OrgLock {...lock} /></div>}
        </div>
        {/* A locked setting keeps its control in view, showing the value the organisation chose, but nothing in it can be pressed. */}
        {lock && control !== undefined ? <fieldset class="set-lock-ctl" disabled aria-label={`${label}, set by your organisation`}>{control}</fieldset> : control}
      </div>
      {help && open && <div class="set-help" role="note">{help}</div>}
    </>
  );
}

/**
 * Simple first (docs/dev/SIMPLE_FIRST.md): the rows most people never change, under one disclosure. It is the page's own
 * `<details class="set-disc">`, so the rows stay in the page and `focusSetting` opens it around a row search jumps to.
 * `open` says that something inside already differs from its default or needs attention: the disclosure then opens by
 * itself, and it never closes by itself (a person changing a value back is still looking at it).
 * `groups` is for whole cards inside (they get the page's spacing); without it the rows sit inside the card they belong to.
 */
export function MoreOptions({ summary = "More options", open: want = false, groups, name, children }: { summary?: ComponentChildren; open?: boolean; groups?: boolean; name?: string; children?: ComponentChildren }) {
  const [open, setOpen] = useState(want);
  useEffect(() => { if (want) setOpen(true); }, [want]);
  return (
    <details class="set-disc" data-more={name} open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>{summary}</summary>
      {groups ? <div class="set-disc-groups">{children}</div> : children}
    </details>
  );
}

// ---------------------------------------------------------------- settings your organisation sets (flow SET-35)

/**
 * Who set a locked setting and when, as far as the policy says. Mini's policy (`GET /api/v1/policy`) names the organisation
 * whose rules are in force and nothing finer, so `who` is that organisation's name; `when` is left out until the policy
 * carries the time a rule was set (the time Mini last fetched the policy is not that).
 */
export interface OrgLockInfo { who?: string; when?: number }

/** The organisation whose policy is in force here: the active context's organisation, by name. Undefined outside one. */
export function activeOrgName(tree: ContextsTree | null | undefined): string | undefined {
  const id = tree?.active?.org;
  if (!tree || !id) return undefined;
  for (const a of tree.accounts ?? []) for (const o of a.orgs) if (o.id === id) return o.name.trim() || undefined;
  return undefined;
}

/** "Set by your organisation · Acme IT · Nov 14": what a locked row says, with who and when only when they are known. */
export function orgLockText({ who, when }: OrgLockInfo, locale?: string): string {
  const parts = ["Set by your organisation"];
  if (who) parts.push(who);
  if (typeof when === "number" && Number.isFinite(when) && when > 0) parts.push(new Date(when).toLocaleDateString(locale, { month: "short", day: "numeric" }));
  return parts.join(" · ");
}

/** The lock line every locked setting shows (Setting's `lock`): a lock and `orgLockText`. */
export function OrgLock(props: OrgLockInfo) {
  return <span class="set-lock" data-testid="org-lock"><Icon name="lock" size={12} />{orgLockText(props)}</span>;
}

/** The element of a setting (or group) by its id, inside `root`. */
export function settingEl(id: string, root: ParentNode = document): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[data-setting="${id.replace(/["\\]/g, "")}"]`);
}

/** Scroll a setting into view and flash it, so the eye finds it. Returns false when this section has no such row. */
export function focusSetting(id: string, root: ParentNode = document, ms = 1800): boolean {
  const el = settingEl(id, root);
  if (!el) return false;
  // Simple first: a row may sit inside a closed "More options" disclosure. Open every one around it, so a search hit or a
  // link always lands on something the person can see.
  for (let d = el.closest("details"); d; d = d.parentElement?.closest("details") ?? null) d.open = true;
  el.scrollIntoView?.({ block: "center", behavior: "smooth" });
  el.classList.remove("set-flash");
  void el.offsetWidth; // restart the animation when the same row is found twice
  el.classList.add("set-flash");
  setTimeout(() => el.classList.remove("set-flash"), ms);
  return true;
}

/** `focusSetting` for a row that is not on the page yet (the section is still loading): look again every `every` ms, up to `tries` times. Returns the cancel. */
export function focusSettingSoon(id: string, root: ParentNode = document, tries = 30, every = 100): () => void {
  let n = 0;
  let t: ReturnType<typeof setTimeout> | undefined;
  const look = () => { if (focusSetting(id, root) || ++n >= tries) return; t = setTimeout(look, every); };
  t = setTimeout(look, 0);
  return () => clearTimeout(t);
}
