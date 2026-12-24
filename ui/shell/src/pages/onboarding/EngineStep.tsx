// First-run step "How should Mini browse?": Built-in (recommended), WebKit where offered, Chromium for developers.
import type { ComponentChildren } from "preact";
import { Icon, Pill, Tile, textPx } from "@mini/kit";
import { LeadTile } from "../../frame/LeadTile";
import { googleNotice, type EngineCard } from "../settings/engineLogic";

/** One selectable engine. An unavailable one stays visible but greyed out, with the reason under it. */
export function EngineChoice({ card, selected, onPick }: { card: EngineCard; selected: boolean; onPick: () => void }) {
  const { engine: e } = card;
  const icon = e.builtIn ? "globe" : e.family === "chromium" ? "puzzle" : "cpu";
  return (
    <button type="button" role="radio" class="onb-engine" aria-checked={selected} aria-disabled={card.disabled} data-engine={e.id} data-disabled={card.disabled ? "1" : undefined}
      onClick={() => { if (!card.disabled) onPick(); }}>
      <LeadTile><Tile icon={icon} size={34} radius={10} /></LeadTile>
      <span class="onb-engine-tx">
        <span style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", flexWrap: "wrap" }}>
          <span style={{ fontSize: textPx(13.5), fontWeight: "var(--fw-semibold)" }}>{card.title}</span>
          {card.tag && <Pill kind="ok">{card.tag}</Pill>}
        </span>
        <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>{card.sub}</span>
        {card.note && <span style={{ fontSize: "var(--fs-sm)" }}>{card.note}</span>}
        {googleNotice(e) && <span class="muted" data-testid="engine-google-notice" style={{ fontSize: "var(--fs-sm)" }}>{googleNotice(e)}</span>}
        <span style={{ display: "flex", flexWrap: "wrap", gap: "3px var(--sp-35)", fontSize: "var(--fs-sm)" }}>
          <Fact icon="download">{card.engine.builtIn ? <><b>0 MB</b> to download</> : <>Download <b>{card.size}</b></>}</Fact>
          <Fact icon="cpu">{card.ram}</Fact>
          {card.downloads && !card.disabled && <Fact icon="refresh">Downloads in the background</Fact>}
        </span>
        {card.disabled && card.reason && <span role="note" class="onb-engine-why" style={{ display: "flex", gap: "var(--sp-15)", alignItems: "flex-start", fontSize: "var(--fs-sm)" }}><span style={{ display: "flex", flex: "none", paddingTop: "var(--sp-05)" }}><Icon name="info" size={12} /></span>{card.reason}</span>}
      </span>
      <span class="onb-pick" aria-hidden="true"><Icon name="check" size={12} stroke={2} /></span>
    </button>
  );
}

const Fact = ({ icon, children }: { icon: string; children?: ComponentChildren }) => (
  <span style={{ display: "inline-flex", gap: 5, alignItems: "center", color: "var(--muted)" }}><Icon name={icon} size={12} /><span>{children}</span></span>
);
