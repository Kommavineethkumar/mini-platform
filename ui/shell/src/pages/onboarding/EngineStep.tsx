// First-run step "How should Mini browse?": Built-in (recommended), WebKit where offered, Chromium for developers.
import type { ComponentChildren } from "preact";
import { Icon, Pill, Tile, textPx } from "@mini/kit";
import type { EngineCard } from "../settings/engineLogic";

/** One selectable engine. An unavailable one stays visible but greyed out, with the reason under it. */
export function EngineChoice({ card, selected, onPick }: { card: EngineCard; selected: boolean; onPick: () => void }) {
  const { engine: e } = card;
  const icon = e.builtIn ? "globe" : e.family === "chromium" ? "puzzle" : "cpu";
  return (
    <button type="button" role="radio" aria-checked={selected} aria-disabled={card.disabled} data-engine={e.id} data-disabled={card.disabled ? "1" : undefined}
      onClick={() => { if (!card.disabled) onPick(); }}
      style={{ display: "flex", gap: 12, alignItems: "flex-start", textAlign: "left", padding: "13px 14px", border: 0, borderRadius: 12, background: "var(--raised)", width: "100%",
        boxShadow: selected ? "0 0 0 1.5px var(--sys-accent), var(--card-shadow)" : "var(--card-shadow)", transition: "box-shadow var(--dur-fast) var(--ease)", opacity: card.disabled ? 0.55 : 1, cursor: card.disabled ? "not-allowed" : undefined }}>
      <Tile icon={icon} size={34} radius={10} />
      <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 5 }}>
        <span style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: textPx(13.5), fontWeight: 600 }}>{card.title}</span>
          {card.tag && <Pill kind="ok">{card.tag}</Pill>}
        </span>
        <span class="muted" style={{ fontSize: "var(--fs-sm)" }}>{card.sub}</span>
        {card.note && <span style={{ fontSize: "var(--fs-sm)" }}>{card.note}</span>}
        <span style={{ display: "flex", flexWrap: "wrap", gap: "3px 14px", fontSize: "var(--fs-sm)" }}>
          <Fact icon="download">{card.engine.builtIn ? <><b>0 MB</b> to download</> : <>Download <b>{card.size}</b></>}</Fact>
          <Fact icon="cpu">{card.ram}</Fact>
          {card.downloads && !card.disabled && <Fact icon="refresh">Downloads in the background</Fact>}
        </span>
        {card.disabled && card.reason && <span role="note" style={{ display: "flex", gap: 6, alignItems: "center", fontSize: textPx(12.5) }}><Icon name="info" size={13} />{card.reason}</span>}
      </span>
      <span aria-hidden="true" style={{ width: 16, height: 16, flex: "none", borderRadius: "50%", marginTop: 2, boxShadow: `inset 0 0 0 ${selected ? "5px var(--accent)" : "1.5px var(--hair3)"}`, transition: "box-shadow var(--dur-base) var(--ease)" }} />
    </button>
  );
}

const Fact = ({ icon, children }: { icon: string; children?: ComponentChildren }) => (
  <span style={{ display: "inline-flex", gap: 5, alignItems: "center", color: "var(--muted)" }}><Icon name={icon} size={12} /><span>{children}</span></span>
);
