import { createContext, type ComponentChildren, type JSX, type Ref } from "preact";
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ContextsTree } from "@mini/types";
import { Button, Icon, IconButton, MenuItem, MenuSep, Popover, reducedMotion, useLeaving, useMakesRoom } from "@mini/kit";
import { useNewWords } from "../common/hooks";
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
        {sub && <div class="muted" style={{ fontSize: "var(--fs-sm)", marginTop: titled ? 0 : "var(--sp-05)" }}>{sub}</div>}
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
/** A menu's rows in the order SIMPLE_FIRST asks for: the everyday rows first, then the destructive ones last after a separator. */
export function rowMenuOrder(items: readonly RowMenuItem[]): (RowMenuItem | "sep")[] {
  const safe = items.filter((i) => !i.danger);
  const danger = items.filter((i) => i.danger);
  return safe.length && danger.length ? [...safe, "sep", ...danger] : [...safe, ...danger];
}
/** "..." menu for a table row. `items` may be a function, worked out only while the menu is open (round two hundred and eighty-three: a
 *  list of hundreds of rows need not build every row's menu on every draw). Destructive rows are drawn last (`rowMenuOrder`).
 *  `disabled` is for while one of its actions runs. */
export function RowMenu({ label, items, disabled }: { label: string; items: RowMenuItem[] | (() => RowMenuItem[]); disabled?: boolean }) {
  const [at, setAt] = useState<{ x: number; y: number } | undefined>();
  return (
    <>
      <IconButton icon="more" label={label} haspopup="menu" expanded={!!at} disabled={disabled} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt({ x: Math.max(8, r.right - 180), y: r.bottom + 4 }); }} />
      {at && (
        <Popover x={at.x} y={at.y} width={180} label={label} onClose={() => setAt(undefined)}>
          {rowMenuOrder(typeof items === "function" ? items() : items).map((i) => i === "sep" ? <MenuSep key="sep" /> : <MenuItem key={i.text} icon={i.icon} danger={i.danger} onClick={() => { setAt(undefined); i.run(); }}>{i.text}</MenuItem>)}
        </Popover>
      )}
    </>
  );
}

/**
 * Card with a lead icon used by selectable options (agent mode, onboarding choices): a `role="radio"` button whose look
 * (ring, dot, forced-colours outline) is `.set-choice` in settingsUi.css. Put the cards of one question in a `ChoiceGroup`,
 * which makes them one Tab stop with arrow keys between them. `tabIndex` is only for a Choice used on its own; without
 * it a lone card is its own Tab stop, as any button.
 */
export function Choice({ selected, onClick, title, sub, lead, name, disabled, tabIndex }: { selected: boolean; onClick: () => void; title: ComponentChildren; sub?: ComponentChildren; lead?: ComponentChildren; name?: string; disabled?: boolean; tabIndex?: number }) {
  return (
    <button type="button" role="radio" class="set-choice" aria-checked={selected} data-selected={selected ? "" : undefined} onClick={onClick} data-name={name} disabled={disabled} tabIndex={tabIndex}>
      {lead}
      <span class="set-choice-tx">
        <span class="set-choice-t">{title}</span>
        {sub && <span class="set-choice-s muted">{sub}</span>}
      </span>
      <span class="set-choice-dot" aria-hidden="true" />
    </button>
  );
}

const RADIO = '[role="radio"]';
/** The radios of `group` itself, in order, leaving out those of a radio group nested inside it. */
const radiosOf = (group: HTMLElement) => [...group.querySelectorAll<HTMLElement>(RADIO)].filter((r) => r.closest('[role="radiogroup"]') === group);
/** A radio that can be pressed now: not disabled by itself or by a disabled fieldset around it (a locked setting). */
const pressable = (r: HTMLElement) => !r.matches(":disabled") && r.getAttribute("aria-disabled") !== "true";
const checked = (r: HTMLElement) => r.getAttribute("aria-checked") === "true";

/** Where a key moves in a radio group: the next or previous card, the first, the last, or nowhere (any other key). */
export function choiceStep(key: string): 1 | -1 | "first" | "last" | 0 {
  if (key === "ArrowDown" || key === "ArrowRight") return 1;
  if (key === "ArrowUp" || key === "ArrowLeft") return -1;
  return key === "Home" ? "first" : key === "End" ? "last" : 0;
}

/**
 * The radio group around a question's `Choice` cards (ARIA radio group pattern). The cards are ONE Tab stop: the chosen
 * card, else the first that can be pressed. ArrowDown / ArrowRight and ArrowUp / ArrowLeft move to the next and previous
 * card (wrapping), Home and End to the first and last, skipping disabled cards. By default the move also chooses the card,
 * by pressing it, so its own `onClick` (and any side effect in it) runs exactly as for a click. `selectOnMove={false}` is
 * for choices that apply at once with a cost (a save, a question): the arrows then only move focus, and Space or Return
 * chooses, as in the kit's SubNav.
 */
export function ChoiceGroup({ label, labelledBy, class: cls, selectOnMove = true, style, children }: { label?: string; /** The id of a visible label, in place of `label`. */ labelledBy?: string; class?: string; selectOnMove?: boolean; style?: JSX.CSSProperties; children?: ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null);
  // The roving Tab stop follows the cards after every draw: which card is chosen, and which can be pressed, are the
  // cards' own props, so the group reads them from the cards rather than keeping a second copy.
  useLayoutEffect(() => {
    const group = ref.current;
    if (!group) return;
    const radios = radiosOf(group);
    const live = radios.filter(pressable);
    const stop = live.find(checked) ?? live[0];
    for (const r of radios) r.tabIndex = r === stop ? 0 : -1;
  });
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
    const step = choiceStep(e.key);
    const group = e.currentTarget as HTMLElement;
    const target = e.target instanceof HTMLElement ? e.target : null;
    const on = target?.closest<HTMLElement>(RADIO);
    // Keys from anything else inside the group (a field a card reveals) are that thing's own.
    if (!step || (target !== group && (!on || on.closest('[role="radiogroup"]') !== group))) return;
    const live = radiosOf(group).filter(pressable);
    if (!live.length) return;
    // From the focused card, else the chosen one (a key on the group itself); with neither, ArrowDown starts at the top.
    const from = on && live.includes(on) ? on : live.find(checked);
    const at = from ? live.indexOf(from) : -1;
    const next = step === "first" ? live[0] : step === "last" ? live[live.length - 1]
      : at < 0 ? live[step === 1 ? 0 : live.length - 1] : live[(at + step + live.length) % live.length];
    if (!next) return;
    e.preventDefault();
    if (selectOnMove && !checked(next)) next.click();
    next.focus();
  };
  return <div ref={ref} role="radiogroup" class={cls} aria-label={label} aria-labelledby={labelledBy} style={style} onKeyDown={onKeyDown}>{children}</div>;
}

// ---------------------------------------------------------------- groups and rows (the settings revamp)

/**
 * The place of a part that a press shows, takes away or replaces (a form behind a button, the steps for another client). It draws no
 * box of its own and stays on the page while it is empty. `shows` names what it holds, "" for nothing (kit `useMakesRoom`).
 */
export function Room({ shows, children }: { shows: string; children?: ComponentChildren }) {
  const box = useRef<HTMLDivElement>(null);
  useMakesRoom(box, shows);
  return <div ref={box} class="set-room">{children}</div>;
}

/** A table cell's heading, said beside its value where a narrow card stacks the cells and hides the headings (settingsPages.css). */
export const CellName = ({ children }: { children: string }) => <span class="set-cell-name" aria-hidden="true">{children} </span>;

/** A card of related settings, with an optional title and one line under it. Replaces the inline card styles each section repeated. */
export function SettingGroup({ title, sub, id, flush, boxRef, children, ...rest }: { title?: ComponentChildren; sub?: ComponentChildren; id?: string; flush?: boolean; /** The card itself, for a list whose rows move (`useRowMotion`). */ boxRef?: Ref<HTMLDivElement>; children?: ComponentChildren; "data-testid"?: string }) {
  const uid = useId();
  const titleId = `set-group-t-${uid}`, subId = `set-group-s-${uid}`;
  // A titled card is a named group whose title is a heading (under the page's h1 and a part's h2), so a screen reader can
  // jump between cards and hears which card a row belongs to. An untitled card is only a box: no group, no extra noise.
  const named = title ? { role: "group" as const, "aria-labelledby": titleId, "aria-describedby": sub ? subId : undefined } : {};
  return (
    <div class="set-group" ref={boxRef} data-setting={id} data-flush={flush ? "" : undefined} data-testid={rest["data-testid"]} {...named}>
      {(title || sub) && <div class="set-group-head">{title && <h3 class="t" id={titleId}>{title}</h3>}{sub && <div class="s" id={subId}>{sub}</div>}</div>}
      {children}
    </div>
  );
}

/** A row whose setting is not how Mini came: what it was, and the way back. `busy` while it is being put back. */
export interface RowChange { dflt: string; busy: boolean; back: () => void; /** Changed while the page was open, not before: its dot pops in. */ now?: boolean }
/** Which rows of the section on show are changed, by row id (RowChanges.tsx fills it in). Empty outside the Settings page. */
export const ChangedRows = createContext<ReadonlyMap<string, RowChange>>(new Map());

/**
 * The "?" beside a setting's title and the tip it opens: a bubble over the page, not a block that pushes the rows down.
 * Pointing at it or reaching it by keyboard shows it; a press keeps it open (for reading a long one, or on touch) until a
 * second press, Escape, or a press anywhere else. It stays in the row's markup, so search and screen readers find it there.
 */
function HelpTip({ label, change, children }: { label: string; change?: RowChange; children?: ComponentChildren }) {
  const [pinned, setPinned] = useState(false);
  const [near, setNear] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  const tipId = useId();
  const leaving = useLeaving<HTMLSpanElement>();
  const shown = pinned || near;
  // Put back was pressed and it is back: the bubble that said so goes, and does not stay open as the plain tip.
  const had = useRef(!!change);
  useLayoutEffect(() => { if (had.current && !change) { setPinned(false); setNear(false); } had.current = !!change; }, [!change]);
  useEffect(() => {
    if (!shown) return;
    const close = () => { setPinned(false); setNear(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    const onDown = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) close(); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown, true);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("pointerdown", onDown, true); };
  }, [shown]);
  /** The keyboard left the "?" or the bubble: it closes, unless it only moved from one to the other. */
  const leave = (e: FocusEvent) => { if (!wrap.current?.contains(e.relatedTarget as Node | null)) setNear(false); };
  return (
    <span ref={wrap} class="set-tip-wrap" onPointerEnter={() => setNear(true)} onPointerLeave={() => setNear(false)}>
      <button type="button" class="set-help-btn" aria-label={`About ${label}`} aria-expanded={shown} aria-describedby={shown ? tipId : undefined}
        onFocus={(e) => { if (focusVisible(e.currentTarget)) setNear(true); }} onBlur={leave}
        onClick={() => { if (pinned) { setPinned(false); setNear(false); } else setPinned(true); }}>?</button>
      {/* With Put back in it the bubble is not a tooltip, which may hold no button: Tab goes from the "?" into it. */}
      {shown && !change && <span key="tip" id={tipId} class="set-tip" role="tooltip">{children}</span>}
      {shown && change && (
        <span key="back" ref={leaving} class="set-tip" data-change="" onFocusOut={leave}>
          <span id={tipId}>{children && <span class="set-tip-help">{children}</span>}Changed from default. It was {change.dflt}.</span>
          <Button size="sm" class="set-tip-back" label={`Put back ${label}`} disabled={change.busy} onClick={change.back}>Put back</Button>
        </span>
      )}
    </span>
  );
}
const focusVisible = (el: Element): boolean => { try { return el.matches(":focus-visible"); } catch { return false; } };

/** What a row's own controls are: a group of choices counts once, as the group, not once per choice. */
const ROW_CONTROL = '[role="tablist"], [role="radiogroup"], select, textarea, input:not([type="hidden"]), button, a[href]';
const words = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Ties a row's controls to its words for a screen reader, which hears a control on its own: a field nobody named takes the
 * row's title as its name, a control named something else ("Change", "Test") is described by the title, and the first
 * control is also described by the line of explanation. A name or description a control already has is left alone.
 */
function useRowWords(
  titleId: string,
  whatId: string,
  subId: string,
  titleRef: { current: HTMLSpanElement | null },
  whatRef: { current: HTMLDivElement | null },
  subRef: { current: HTMLDivElement | null },
) {
  const row = useRef<HTMLDivElement>(null);
  const lastSig = useRef("");
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const titleRaw = titleRef.current?.textContent ?? "";
    const hasWhat = Boolean(whatRef.current);
    const hasSub = Boolean(subRef.current);
    const subKids = subRef.current?.childElementCount ?? 0;
    const last = el.lastElementChild;
    const ctlTag = last && !last.classList.contains("tx") ? last.tagName : "";
    const ctlKids = ctlTag ? last!.childElementCount : 0;
    const ctlLabel = ctlTag ? (last!.getAttribute("aria-label") ?? "") : "";
    const ctlText = ctlTag && ctlKids === 0 ? (last!.textContent ?? "") : "";
    const sig = `${titleId}\0${titleRaw}\0${hasWhat ? 1 : 0}\0${hasSub ? 1 : 0}\0${subKids}\0${el.childElementCount}\0${ctlTag}\0${ctlKids}\0${ctlLabel}\0${ctlText}`;
    if (sig === lastSig.current) return;
    lastSig.current = sig;
    const title = words(titleRaw);
    const explained = hasWhat && hasSub ? `${whatId} ${subId}` : hasWhat ? whatId : hasSub ? subId : "";
    const controls = [...el.querySelectorAll<HTMLElement>(ROW_CONTROL)]
      .filter((c) => !c.closest(".tx") && !c.parentElement?.closest('[role="tablist"], [role="radiogroup"]') && c.closest(".set-row") === el);
    controls.forEach((c, i) => {
      const field = c instanceof HTMLSelectElement || c instanceof HTMLInputElement || c instanceof HTMLTextAreaElement;
      if (field && !c.hasAttribute("aria-label") && !c.hasAttribute("aria-labelledby") && !c.labels?.length) c.setAttribute("aria-labelledby", titleId);
      if (c.hasAttribute("aria-describedby") && c.dataset.rowWords === undefined) return;
      const byTitle = c.getAttribute("aria-labelledby") === titleId;
      const name = words(c.getAttribute("aria-label") ?? (field ? c.labels?.[0]?.textContent : c.textContent));
      const ids = [byTitle || !title || name.includes(title) ? "" : titleId, i === 0 ? explained : ""].filter(Boolean).join(" ");
      if (ids) { c.setAttribute("aria-describedby", ids); c.dataset.rowWords = ""; }
      else if (c.dataset.rowWords !== undefined) { c.removeAttribute("aria-describedby"); delete c.dataset.rowWords; }
    });
  });
  return row;
}

/**
 * One setting: a title, ONE line of explanation, the control. Anything longer (a caveat, how it works) goes in `help`, a tip
 * that opens from a "?" next to the title. `id` is what search jumps to (`focusSetting`). `what` is for a row whose name alone does
 * not say what it is (a lab): the explanation in the text's own colour, with `sub` then left for its state.
 */
export function Setting({ id, title, what, sub, help, control, lock, flipKey }: { id?: string; /** The row's key in a list whose rows move (`useRowMotion`). */ flipKey?: string; title: ComponentChildren; what?: ComponentChildren; sub?: ComponentChildren; help?: ComponentChildren; control?: ComponentChildren; lock?: OrgLockInfo }) {
  const label = typeof title === "string" ? title : "this setting";
  const uid = useId();
  const titleId = `set-row-t-${uid}`, whatId = `set-row-w-${uid}`, subId = `set-row-s-${uid}`;
  const titleRef = useRef<HTMLSpanElement>(null);
  const whatRef = useRef<HTMLDivElement>(null);
  const subRef = useRef<HTMLDivElement>(null);
  const row = useRowWords(titleId, whatId, subId, titleRef, whatRef, subRef);
  const change = useContext(ChangedRows).get(id ?? "");
  useNewWords(subRef, typeof sub === "string" ? sub : undefined);
  return (
    <div ref={row} class="set-row" data-setting={id} data-flip-key={flipKey} data-locked={lock ? "" : undefined}>
      <div class="tx">
        <div class="ti"><span ref={titleRef} id={titleId}>{title}</span>{change && <span class="set-changed" data-now={change.now ? "" : undefined} title="Changed from default"><span class="sr-only">Changed from default</span></span>}{(help || change) && <HelpTip label={label} change={change}>{help}</HelpTip>}</div>
        {what && <div ref={whatRef} class="wh" id={whatId}>{what}</div>}
        {sub && <div ref={subRef} class="su" id={subId}>{sub}</div>}
        {lock && <div class="su"><OrgLock {...lock} /></div>}
      </div>
      {/* A locked setting keeps its control in view, showing the value the organisation chose, but nothing in it can be pressed. */}
      {lock && control !== undefined ? <fieldset class="set-lock-ctl" disabled aria-label={`${label}, set by your organisation`}>{control}</fieldset> : control}
    </div>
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

/** What a jump to a setting does besides scroll and flash: how long the flash lasts, and whether the keyboard goes there too. */
export type FocusSettingOptions = {
  ms?: number;
  /** Also move focus to the row's first control (a search pick: the keyboard follows the eye). Off for links and routes,
   *  which only show the row. */
  focus?: boolean;
};

/** The first control a person would use in a setting's row or card: the "?" tip and roving radios off the Tab order are skipped. A row's
 *  button that is off it only because its long list is one stop (common/rowStops.ts) is not. */
const CONTROL = 'button[data-row-off]:not(:disabled):not(.set-help-btn), button:not(:disabled):not(.set-help-btn):not([tabindex="-1"]), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])';

/** Can take the keyboard now: not disabled, by itself or by a locked setting around it, and not folded away. */
export const canUse = (el: HTMLElement): boolean => {
  if (el.matches(":disabled") || el.closest("fieldset[disabled], [hidden], [inert]")) return false;
  const fold = (el.tagName === "SUMMARY" ? el.parentElement?.parentElement : el)?.closest("details:not([open])");
  return !fold;
};
/** Every control inside `root` that Tab stops at, in order. */
export const controlsIn = (root: HTMLElement): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(`${CONTROL}, summary, .set-help-btn`)].filter(canUse);

/** The control the keyboard goes to: a row's own switch when it can be used, before a button its words carry; else the first one. */
export const controlOf = (el: HTMLElement): HTMLElement | null =>
  (el.classList.contains("set-row") ? el.querySelector<HTMLElement>('[role="switch"]:not(:disabled)') : null) ?? el.querySelector<HTMLElement>(CONTROL);

/**
 * Scroll a setting into view and flash it, so the eye finds it (smoothly, unless motion is reduced). With `focus`, the
 * keyboard lands on its first control as well. Returns false when this section has no such row.
 */
export function focusSetting(id: string, root: ParentNode = document, { ms = 1800, focus = false }: FocusSettingOptions = {}): boolean {
  const el = settingEl(id, root);
  if (!el) return false;
  // Simple first: a row may sit inside a closed "More options" disclosure. Open every one around it, so a search hit or a
  // link always lands on something the person can see.
  for (let d = el.closest("details"); d; d = d.parentElement?.closest("details") ?? null) d.open = true;
  el.scrollIntoView?.({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
  if (focus) controlOf(el)?.focus({ preventScroll: true });
  el.classList.remove("set-flash");
  void el.offsetWidth; // restart the animation when the same row is found twice
  el.classList.add("set-flash");
  setTimeout(() => el.classList.remove("set-flash"), ms);
  return true;
}

/**
 * After a link has shown a row: the next Tab goes on from there, not from the top of the page, and a screen reader says the row. The
 * row itself gets the keyboard, never its switch, and only while the keyboard is on nothing nearer than the page around the row.
 */
function goOnFrom(el: HTMLElement): void {
  const at = document.activeElement;
  if (at && at !== document.body && !(at !== el && at.contains(el))) return;
  if (!el.hasAttribute("tabindex")) {
    el.tabIndex = -1;
    el.addEventListener("blur", () => el.removeAttribute("tabindex"), { once: true });
  }
  el.focus({ preventScroll: true });
}

/**
 * Told to the document, with the row's id, when a jump looks for a row its section is not showing. A section that can hide rows
 * behind a filter (Labs) listens and shows them all, so a link or a search pick still lands.
 */
export const SETTING_WANTED = "mini-setting-wanted";

/**
 * True once a search or a link has asked for one of these rows (`ids`, or a row whose id starts with one ending in "-"). For a row
 * that is left out while there is nothing for it to control: asked for, it shows, so nothing Settings search names is a dead end.
 */
export function useWanted(...ids: readonly string[]): boolean {
  const [wanted, setWanted] = useState(false);
  // Before paint: the jump looks for its row as soon as the section is drawn, and asks only once.
  useLayoutEffect(() => {
    if (wanted) return;
    const on = (e: Event) => {
      const id = String((e as CustomEvent<unknown>).detail);
      if (ids.some((x) => x === id || (x.endsWith("-") && id.startsWith(x)))) setWanted(true);
    };
    document.addEventListener(SETTING_WANTED, on);
    return () => document.removeEventListener(SETTING_WANTED, on);
  }, [wanted]);
  return wanted;
}

/** Looks before the row nearest to a missing one is taken: a section that is slow to load has had its time. */
const INSTEAD_AFTER = 12;
/**
 * `focusSetting` for a row that is not on the page yet (the section is still loading): look again every `every` ms, up to `tries`
 * times. With `focus`, a row whose switch is still off limits (its value is being read) gets the keyboard once it can be used,
 * unless the person has moved on. Without it, the row itself is where Tab goes on from (`goOnFrom`). Returns the cancel.
 */
export function focusSettingSoon(id: string, root: ParentNode = document, { tries = 30, every = 100, focus = false, instead }: { tries?: number; every?: number; focus?: boolean; /** For a row that its page does not show now (rowInstead.ts): the row nearest to it, and what to do once that one is lit. */ instead?: { at?: string; said: () => void } } = {}): () => void {
  let n = 0;
  let t: ReturnType<typeof setTimeout> | undefined;
  // A key, a press or typing since the pick means the person has moved on: the row still shows, and the keyboard stays with them.
  let moved = false;
  const MOVES = ["keydown", "input", "pointerdown"] as const;
  const onMove = (e: Event) => { if (!(e as KeyboardEvent).repeat) moved = true; };
  const done = () => { for (const type of MOVES) document.removeEventListener(type, onMove, true); };
  for (const type of MOVES) document.addEventListener(type, onMove, true);
  const land = (from: Element | null) => {
    const el = settingEl(id, root);
    if (!el || moved || el.contains(document.activeElement) || document.activeElement !== from) { done(); return; }
    const control = controlOf(el);
    if (!control && ++n < tries) { t = setTimeout(() => land(from), every); return; }
    control?.focus({ preventScroll: true });
    done();
  };
  const look = () => {
    if (focusSetting(id, root, { focus: focus && !moved })) {
      if (focus) { land(document.activeElement); return; }
      const el = settingEl(id, root);
      if (el && !moved) goOnFrom(el);
      done();
      return;
    }
    if (instead && n >= INSTEAD_AFTER && (!instead.at || n + 1 >= tries || focusSetting(instead.at, root, { focus: focus && !moved }))) { instead.said(); done(); return; }
    if (++n >= tries) { done(); return; }
    if (n === 1) document.dispatchEvent(new CustomEvent(SETTING_WANTED, { detail: id }));
    t = setTimeout(look, every);
  };
  t = setTimeout(look, 0);
  return () => { clearTimeout(t); done(); };
}
