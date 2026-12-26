// The directions of a chat, in the chat itself: the versions stepper at a split, "Try another direction" under an answer, the
// line where a new one starts, and the bar over the thread. The map of them all is ChatMap.tsx, loaded when it is opened.
import { Button, Icon, IconButton } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { MAIN_BRANCH_ID, branchBlocked } from "../../core/branch";
import type { Conversation } from "../../core/types";
import type { Controller, UiState } from "../controller";
import { messageBox } from "../keyFocus";
import { compareChoices } from "../run/compare";
import { directionNames, endBranches, filesElsewhere, type TurnBranches } from "../run/branches";
import { DirectionMenu, type MenuAt } from "./DirectionMenu";
import { anchorNext } from "./place";
import { BRANCH_REASONS, MAP_LABEL, TRY_LABEL } from "./words";
import "./directions.css";

/** Whether other directions can be tried in this chat at all: mail and board work answer someone else, one turn at a time. */
export const canTryIn = (conv: Pick<Conversation, "mailOf" | "workOf"> | undefined): boolean => !!conv && !conv.mailOf && !conv.workOf;

/** Why no direction can start at an item of the open chat, in words; undefined when one can. */
export function tryBlocked(conv: Conversation | undefined, itemId: string, running = false): string | undefined {
  if (!conv) return BRANCH_REASONS.not_found;
  const why = running ? "busy" : branchBlocked(conv, itemId);
  return why && (BRANCH_REASONS[why] ?? "Not possible here.");
}

/** Start another direction at an item of the open thread. From your message its words come back to change; after an answer the box is empty. */
export async function tryFrom(c: Controller, itemId: string): Promise<boolean> {
  const edit = c.state.conv?.items.find((it) => it.id === itemId)?.kind === "user";
  if (!(await c.branchChatFromItem(itemId, { edit }))) return false;
  requestAnimationFrame(() => messageBox()?.focus({ preventScroll: true }));
  return true;
}

/** Which arrow was pressed, so the keyboard stays on it when the thread is drawn again around another version. */
let pressed: { dir: 1 | -1; until: number } | undefined;

/** "◀ 1/2 ▶" where the chat split: step between the versions, with the message kept where it is on screen. */
export function TurnVersions({ c, v, busy, what = "this message" }: { c: Controller; v: TurnBranches; busy: boolean; what?: string }) {
  const el = useRef<HTMLSpanElement>(null);
  const conv = c.state?.conv;
  const names = conv ? directionNames(conv) : undefined;
  const nameOf = (i: number) => { const m = v.members[i]; return m && (names?.get(m.id) ?? m.label); };
  const go = (d: 1 | -1) => {
    const to = v.members[v.index + d];
    if (!to) return;
    const row = el.current?.closest<HTMLElement>("[data-item], [data-direction-end]"), view = el.current?.closest(".ag-scroll");
    if (row && view) anchorNext(v.items[v.index + d], row.getBoundingClientRect().top - view.getBoundingClientRect().top);
    pressed = { dir: d, until: Date.now() + 1500 };
    void c.switchChatBranch(to.id).then((ok) => { if (!ok) { pressed = undefined; anchorNext(undefined, 0); } });
  };
  useLayoutEffect(() => {
    const p = pressed;
    const now = document.activeElement;
    if (!p || Date.now() > p.until || (now && now !== document.body && !el.current?.contains(now))) return;
    const [back, on] = el.current?.querySelectorAll<HTMLButtonElement>("button.step") ?? [];
    const want = p.dir < 0 ? back : on;
    const to = want && !want.disabled ? want : p.dir < 0 ? on : back;
    if (to && !to.disabled) { to.focus({ preventScroll: true }); pressed = undefined; }
  }, [v.members[v.index]?.id, busy]);
  const why = busy ? "Wait for the agent to finish before switching versions" : undefined;
  const count = v.members.length;
  return (
    <span ref={el} class="turn-branch" role="group" aria-label={`Version ${v.index + 1} of ${count} of ${what}`}>
      <button type="button" class="step" aria-label="Previous version" title={why ?? nameOf(v.index - 1) ?? "Previous version"} disabled={busy || v.index <= 0} onClick={() => go(-1)}><Icon name="left" size={12} /></button>
      {typeof c.toggleChatMap === "function"
        ? <button type="button" class="num" aria-label={`See all ${count} on the chat map`} title="See them on the chat map" onClick={() => c.toggleChatMap(true)}>{v.index + 1}/{count}</button>
        : <span class="num">{v.index + 1}/{count}</span>}
      <button type="button" class="step" aria-label="Next version" title={why ?? nameOf(v.index + 1) ?? "Next version"} disabled={busy || v.index >= count - 1} onClick={() => go(1)}><Icon name="right" size={12} /></button>
    </span>
  );
}

/** The button beside an answer's ⋯: go on from this answer another way. */
export function TryAfter({ c, itemId, blocked }: { c: Controller; itemId: string; blocked?: string | undefined }) {
  return (
    <span class="ag-try-after">
      <IconButton icon="branch" size={14} label={`${TRY_LABEL} after this answer`} title={blocked ?? `${TRY_LABEL}. What came next is kept`} disabled={!!blocked} onClick={() => void tryFrom(c, itemId)} />
    </span>
  );
}

/** Where the open thread stops and others went on: a direction that was just started. */
export function DirectionEnd({ c, conv, busy }: { c: Controller; conv: Conversation; busy: boolean }) {
  const v = endBranches(conv);
  if (!v) return null;
  return (
    <div class="ag-dir-end" data-direction-end="" role="note">
      <Icon name="branch" size={14} color="var(--agent)" />
      <span class="t"><b>New direction</b><span class="muted">Say what to do differently. The other {v.members.length > 2 ? "directions are" : "direction is"} kept.</span></span>
      <TurnVersions c={c} v={v} busy={busy} what="the chat from here" />
    </div>
  );
}

/** Chips in the bar before the rest are left to the map. */
const CHIPS = 4;

/** The chat's directions (when it has more than one) and where it was forked from. */
export function BranchBar({ c, s, conv, onCompare }: { c: Controller; s: UiState; conv: Conversation; /** Open Compare directions; absent: not offered. */ onCompare?: (key?: string) => void }) {
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const branches = conv.branches ?? [];
  const several = branches.length > 1;
  // In a narrow window the names scroll sideways: the open one stays in sight.
  const chips = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const row = chips.current, on = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (row && on) row.scrollLeft = on.offsetLeft - row.offsetLeft - 24;
  }, [conv.activeBranchId, branches.length]);
  if (!several && !conv.forkOf) return null;
  const canCompare = !!onCompare && compareChoices(conv, s.convs).length > 0;
  const activeId = conv.activeBranchId ?? MAIN_BRANCH_ID;
  const busy = !!s.sessions[conv.id]?.running;
  const origin = conv.forkOf;
  const names = directionNames(conv);
  // The open one is always among them, and then those used last; each keeps its place in the order they were made.
  const shown = branches.length <= CHIPS ? branches : (() => {
    const near = new Set([...branches].sort((a, b) => Number(b.id === activeId) - Number(a.id === activeId) || b.updatedAt - a.updatedAt).slice(0, CHIPS - 1));
    return branches.filter((b) => near.has(b));
  })();
  const map = typeof c.toggleChatMap === "function";
  // Replay (labs): look at a branch set aside without switching to it (ReplayBranchPeek); absent while the lab is off.
  const look = typeof c.replayEnabled === "function" && c.replayEnabled() && typeof c.openReplayPeek === "function";
  const elsewhere = several ? filesElsewhere(conv) : [];
  const files = elsewhere.reduce((n, x) => n + x.files, 0);
  const last = elsewhere[elsewhere.length - 1];
  return (
    <div class="ag-branch-bar" role="group" aria-label="Directions of this chat" data-mini-region="branch-bar" data-mini-region-label="Directions">
      {origin && (
        <button type="button" class="ag-fork-badge" title={`Open the chat this was forked from: ${origin.title}`} disabled={!s.convs.some((x) => x.id === origin.conversationId)} onClick={() => void c.open(origin.conversationId)}>
          <Icon name="split" size={12} />Forked from <span class="ag-fork-name">{origin.title}</span>{conv.worktree && " · shares worktree"}
        </button>
      )}
      {several && <Icon name="branch" size={12} color="var(--muted)" />}
      {several && <span ref={chips} class="ag-dir-chips">{shown.flatMap((b) => {
        const name = names.get(b.id) ?? b.label, on = b.id === activeId;
        return [
          <button key={b.id} type="button" aria-pressed={on} disabled={busy && !on} title={busy && !on ? "Wait for the agent to finish before switching" : on ? `${name}. You are here` : `Switch to ${name}`}
            onClick={() => { if (!on) void c.switchChatBranch(b.id); }}
            onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, direction: b.id }); }}>
            {name}
          </button>,
          ...(look && !on ? [<IconButton key={`look-${b.id}`} icon="eye" size={12} label={`Look at ${name} in Replay without switching`} onClick={() => void c.openReplayPeek(b.id)} />] : []),
        ];
      })}</span>}
      {map && shown.length < branches.length && <button type="button" class="ag-compare-open" onClick={() => c.toggleChatMap(true)}>{branches.length - shown.length} more</button>}
      <span style={{ flex: 1 }} />
      {canCompare && <button type="button" class="ag-compare-open" title="See this direction beside another one, from where they split" onClick={() => onCompare?.()}><Icon name="columns" size={12} /><span class="w">Compare directions</span></button>}
      {several && map && <button type="button" class="ag-compare-open" title="See the whole chat and its directions" onClick={() => c.toggleChatMap(true)}><Icon name="map" size={12} /><span class="w">{MAP_LABEL}</span></button>}
      {several && map && <IconButton icon="more" size={14} label="More for this direction" haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right - 264, y: r.bottom + 4, direction: activeId }); }} />}
      {files > 0 && last && (
        <div class="ag-dir-files" role="note">
          <Icon name="file" size={12} />
          <span>{files === 1 ? "A file" : `${files} files`} changed in {elsewhere.every((x) => x.branch === last.branch) ? `“${names.get(last.branch)}”` : "other directions"} {files === 1 ? "stays" : "stay"} changed. Switching does not undo files.</span>
          <Button size="sm" kind="ghost" disabled={busy} title="Opens that direction at the answer, where Undo puts its files back" onClick={() => { void c.switchChatBranch(last.branch).then((ok) => { if (ok) c.set({ keptOpen: { chat: conv.id, item: last.itemId } }); }); }}>Go to that answer</Button>
        </div>
      )}
      {menu && <DirectionMenu c={c} conv={conv} at={menu} busy={busy ? BRANCH_REASONS.busy : undefined} onClose={() => setMenu(null)} {...(onCompare && menu.direction !== activeId ? { onCompare: () => onCompare(`branch:${menu.direction}`) } : {})} />}
    </div>
  );
}
