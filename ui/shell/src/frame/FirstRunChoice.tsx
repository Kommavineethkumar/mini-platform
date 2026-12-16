// The true first run: instead of silently opening whichever app sorts first, offer Browser, Editor or Agent as numbered
// rows. Real buttons, the first focused; a row launches by click, Enter or its number, through the normal open path
// (`openView`). The rows come from `firstRunOffer`, so whatever is installed is what is listed.
import { Kbd, formatShortcut } from "@mini/kit";
import { useEffect, useRef } from "preact/hooks";
import type { ContextsTree } from "@mini/types";
import { contexts, finishFirstRunChoice, firstRunOffer, firstRunShown, layout, openView } from "../state/store";
import { focusFrontView } from "./focusReturn";

/** Names are presentation only: use the exact active directory path or show the generic chooser. */
function landingPlace(tree: ContextsTree | null) {
  if (!tree) return null;
  const active = tree.active;
  if (!active.account) {
    if (active.org || active.project) return null;
    const local = tree.local.find(w => w.id === active.workspace);
    return local?.name ? { name: local.name, detail: "Personal workspace", offline: false } : null;
  }
  const account = tree.accounts.find(a => a.id === active.account);
  const org = account?.orgs.find(o => o.id === active.org);
  const workspace = org?.workspaces.find(w => w.id === active.workspace);
  const project = active.project ? workspace?.projects.find(p => p.id === active.project) : undefined;
  if (!workspace?.name || !org?.name || (active.project && !project?.name)) return null;
  return {
    name: project?.name ?? workspace.name,
    detail: project ? [workspace.name, org.name].join(" · ") : org.name,
    offline: account?.status === "offline",
  };
}

export function FirstRunChoice() {
  const choices = firstRunOffer.value;
  const first = useRef<HTMLButtonElement>(null);
  const empty = layout.value.items.length === 0;
  useEffect(() => { if (empty) first.current?.focus(); }, [empty]);
  // Something else opened (palette, launcher): the choice has been made for them.
  useEffect(() => { if (!empty) finishFirstRunChoice(); }, [empty]);
  const pick = (appId: string) => { finishFirstRunChoice(); openView({ appId }); focusFrontView(); };
  // A bare number picks that row. Typing in a field, or a chord with a modifier, is never a pick.
  useEffect(() => {
    if (!firstRunShown.value) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.defaultPrevented || !/^[1-9]$/.test(e.key)) return;
      const t = e.target;
      if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      // A dialog, menu or result list owns its keys: a digit there belongs to it, not to the first-run rows.
      if (t instanceof Element && t.closest("[role=dialog],[role=listbox],[role=menu]")) return;
      const c = firstRunOffer.value[Number(e.key) - 1];
      if (!c) return;
      e.preventDefault();
      pick(c.appId);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [firstRunShown.value]);
  // On screen it stands in for the empty pane (Panes.tsx reads the same signal and draws none).
  if (!firstRunShown.value) return null;
  const range = choices.length > 1 ? `1 to ${choices.length}` : "1";
  const place = landingPlace(contexts.value);
  return (
    <section class="first-run" aria-labelledby="first-run-title">
      <header style={{ minWidth: 0, overflowWrap: "anywhere" }}>
        <h2 id="first-run-title">{place ? `Start in ${place.name}` : "What would you like to start with?"}</h2>
        {place && <p class="muted" style={{ margin: "var(--sp-1) 0 0" }}>
          {place.detail}{place.offline && " · Portal offline"}
        </p>}
      </header>
      <ol class="first-run-choices">
        {choices.map((c, i) => (
          <li key={c.appId}>
            <button type="button" class="first-run-btn" ref={i === 0 ? first : undefined} aria-label={`Start with ${c.name}`} aria-keyshortcuts={String(i + 1)} onClick={() => pick(c.appId)}>
              <Kbd>{i + 1}</Kbd><span class="first-run-name">{c.name}</span>
            </button>
          </li>
        ))}
      </ol>
      <p class="first-run-hint">Press {range} to choose, or <Kbd>{formatShortcut("Mod+K")}</Kbd> to search everything.</p>
    </section>
  );
}
