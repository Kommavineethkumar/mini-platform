// The Suggested shelf (AK10, docs/design/app-kinds.md § 7.3 B): widgets an app or Mini thinks the person might want. It is a shelf, never
// a modal, never over another app; it draws nothing while locked, Presenting or when the organization turned suggestions off (the
// `cards` signal is empty then). A card names an app and a widget and says why in at most 80 characters: no item text, no data.
// Nothing is added without a click on "Add". A `build` card with `steps` suggests a small app instead of a widget and names the
// actions it would bring together.
import { useEffect } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import type { SuggestionCard } from "@mini/types";
import { act, cards, refreshSuggestions, shelvesOpen } from "../../state/suggestions";
import { AppIcon } from "../common/ui";
import { appById } from "../../state/store";
import "./suggested.css";

function Card({ c }: { c: SuggestionCard }) {
  const app = appById.value.get(c.app);
  const name = c.kind === "add" ? `${c.widgetTitle ?? c.widget} widget` : c.steps ? "A small app for this" : "A widget for this";
  return (
    <article class="sg-card" aria-label={`Suggested: ${name}, ${c.appName}`} data-suggestion={c.id} data-source={c.source}>
      <div class="sg-head">
        <AppIcon icon={app?.manifest.icon} appId={c.app} name={c.appName} size={28} />
        <div style={{ minWidth: 0, flex: 1 }}>
          <div class="tt">{c.kind === "add" ? `Add the ${c.widgetTitle ?? c.widget} widget?` : c.steps ? "Build a small app for this?" : "Build a widget for this?"}</div>
          <div class="st">{c.steps ? c.steps.map((s) => s.actionTitle).join(" · ") : `${c.appName}${c.kind === "build" && c.actionTitle ? ` · ${c.actionTitle}` : ""}`}</div>
        </div>
        <span class="sg-from" title={c.source === "usage" ? "From how you use Mini. Only counts are kept, on this computer." : `Suggested by ${c.appName}`}>
          <Icon name={c.source === "usage" ? "clock" : "layers"} size={12} />
        </span>
      </div>
      <p class="sg-why">{c.reason}</p>
      <div class="sg-actions">
        {c.kind === "add"
          ? <Button size="sm" kind="primary" onClick={() => void act(c.id, "add")}>Add</Button>
          : <Button size="sm" kind="primary" onClick={() => void act(c.id, "build")}>Build one</Button>}
        <Button size="sm" kind="ghost" onClick={() => void act(c.id, "notNow")}>Not now</Button>
        {c.source === "usage"
          ? <Button size="sm" kind="ghost" title="Don't suggest from my usage" onClick={() => void act(c.id, "neverUsage")}>Not from my usage</Button>
          : <Button size="sm" kind="ghost" onClick={() => void act(c.id, "neverApp")}>Don't suggest this</Button>}
      </div>
    </article>
  );
}

/** The shelf. Draws nothing when there is nothing to suggest. Counts as "a shelf on screen" so rules that need data may look. */
export function SuggestedShelf() {
  useEffect(() => {
    shelvesOpen.value += 1;
    void refreshSuggestions();
    return () => { shelvesOpen.value -= 1; };
  }, []);
  const list = cards.value;
  if (!list.length) return null;
  return (
    <section class="sg-shelf" aria-label="Suggested widgets" data-testid="suggested-shelf">
      <h2 class="sg-title">Suggested</h2>
      <div class="sg-grid">{list.map((c) => <Card key={c.id} c={c} />)}</div>
    </section>
  );
}
