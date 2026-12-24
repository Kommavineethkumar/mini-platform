// Tidy loose tabs (flow TAB-07): the review card under the loose tray. Each proposed stack shows its name (editable), its
// tabs (untick one to leave it ungrouped) and a button that drops the whole stack (and brings it back). "Group all" makes the
// kept stacks; "Ask the agent to tidy" hands the same tabs to the Agent app instead; Cancel or Escape closes the card and
// nothing moves. The proposal and its rule are in state/tidyProposal.ts; the buttons' work in tidyApply.ts.
import { Icon } from "@mini/kit";
import { useEffect, useRef } from "preact/hooks";
import "./tidy.css";
import { keyOf } from "../../state/sidebarModel";
import { keptStacks, leftLoose, renameStack, stackName, toggleStack, toggleTab, type TidyStack } from "../../state/tidyProposal";
import { EntryIcon } from "./rows";
import { askAgentToTidy, closeTidy, editTidy, groupAll, tidyReview } from "./tidyApply";

export function TidyReview() {
  const s = tidyReview.value;
  const box = useRef<HTMLElement>(null);
  const open = !!s;
  // The keyboard lands on the card when it opens, so the person reads the proposal first.
  useEffect(() => { if (open) box.current?.focus(); }, [open]);
  if (!s) return null;
  const { proposal: p, edits: e, existing, busy } = s;
  const kept = keptStacks(p, e);
  const moving = kept.reduce((n, g) => n + g.tabIds.length, 0);
  const left = leftLoose(p, e);
  const existingLower = new Set(existing.map((x) => x.toLowerCase()));
  const onKey = (ev: KeyboardEvent) => { if (ev.key === "Escape" && !busy) { ev.preventDefault(); ev.stopPropagation(); closeTidy(); } };

  const stack = (st: TidyStack) => {
    const dropped = e.dropStacks.has(st.id);
    const name = stackName(st, e);
    const keptTabs = st.tabs.filter((t) => !e.dropTabs.has(t.id)).length;
    if (dropped) {
      return (
        <li key={st.id} class="tidy-stack dropped" style={{ "--c": st.color }}>
          <div class="tidy-sh">
            <span class="nm">{name}</span>
            <span class="sb-meta">dropped</span>
            <button type="button" class="rm-ghost tidy-keep" disabled={busy} aria-label={`Keep the group ${name}`} onClick={() => editTidy((x) => toggleStack(x, st.id))}>Keep</button>
          </div>
        </li>
      );
    }
    return (
      <li key={st.id} class="tidy-stack" style={{ "--c": st.color }}>
        <div class="tidy-sh">
          <input class="tidy-name" type="text" value={e.names[st.id] ?? st.name} maxLength={40} disabled={busy}
            aria-label={`Name of this group of ${st.tabs.length} tabs`} placeholder={st.name}
            onInput={(ev) => { const v = (ev.currentTarget as HTMLInputElement).value; editTidy((x) => renameStack(x, st.id, v)); }} />
          <span class="sb-meta num" title={`${keptTabs} of ${st.tabs.length} tabs`}>{keptTabs}</span>
          <button type="button" class="rm-ghost tidy-drop" disabled={busy} title="Drop this group" aria-label={`Drop the group ${name}`}
            onClick={() => editTidy((x) => toggleStack(x, st.id))}><Icon name="x" size={11} /></button>
        </div>
        {existingLower.has(name.toLowerCase()) && <div class="tidy-why">Adds to your group {name}</div>}
        <ul class="tidy-tabs">
          {st.tabs.map((t) => (
            <li key={keyOf(t)}>
              <label class="tidy-tab">
                <input type="checkbox" checked={!e.dropTabs.has(t.id)} disabled={busy} onChange={() => editTidy((x) => toggleTab(x, t.id))} />
                <EntryIcon e={t} size={12} />
                <span class="t" data-cut-tip="">{t.title}</span>
              </label>
            </li>
          ))}
        </ul>
      </li>
    );
  };

  return (
    <section class="tidy-review" ref={box} tabIndex={-1} aria-labelledby="tidy-review-h" aria-busy={busy || undefined} onKeyDown={onKey}>
      <div class="tidy-head">
        <Icon name="wand" size={13} />
        <span id="tidy-review-h" class="grow">{p.stacks.length ? "Review groups" : "Nothing to group"}</span>
        <span class="sb-meta num">{p.stacks.length}</span>
      </div>
      <p class="tidy-line">
        {p.stacks.length
          ? "Grouped by site, then by words the titles share. Untick a tab to leave it ungrouped."
          : "No two ungrouped tabs share a site or words in their titles."}
      </p>
      {p.stacks.length > 0 && <ul class="tidy-stacks" aria-label="Proposed groups">{p.stacks.map(stack)}</ul>}
      {p.stacks.length > 0 && <p class="tidy-line" aria-live="polite">{`${moving} ${moving === 1 ? "tab" : "tabs"} into ${kept.length} ${kept.length === 1 ? "group" : "groups"}; ${left} ${left === 1 ? "stays" : "stay"} ungrouped.`}</p>}
      <div class="tidy-foot">
        {p.stacks.length > 0 && (
          <button type="button" class="tidy-go" disabled={busy || !kept.length} onClick={() => { void groupAll(); }}>
            <Icon name="layers" size={12} />Group all
          </button>
        )}
        <button type="button" class="rm-ghost tidy-agent" disabled={busy} onClick={askAgentToTidy}>Ask the agent to tidy</button>
        <button type="button" class="rm-ghost tidy-cancel" disabled={busy} onClick={closeTidy}>Cancel</button>
      </div>
    </section>
  );
}
