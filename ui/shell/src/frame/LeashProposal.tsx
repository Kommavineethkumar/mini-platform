// Earned leash proposal card (TRUST-SPEC.md 6.12, screens 04 and 64). Mini proposes; nothing widens until the person
// accepts. The card reuses the approval card's look (four cells: What, Where, Cost, Undo) and offers exactly two buttons,
// "Not now" and "Widen for 30 days": never an Always. The accept button waits for the click-through guard (5.10).
//
// Mounted only by the proposal strip (`pages/settings/LeashStrip.tsx`) in the Trust ledger and on the Requests page (rule 7:
// never the island, menu bar, phone or inside a run). Accepting is the host's to enforce (step 9b endpoints).
import "./approvalCard.css";
import "./leashProposal.css";
import { useEffect, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { CLICK_GUARD_MS } from "../state/trustModel";
import { LEASH_LEVEL_LABEL, type LeashCell, type LeashLevel, type LeashProposal } from "../state/leash";

/** The leash glyph: three beads, the level in words for screen readers and on hover. */
export function LeashBeads({ level, decorative = false }: { level: LeashLevel; /** Inside a control that names the level itself. */ decorative?: boolean }) {
  const label = `How much the Agent may do: ${LEASH_LEVEL_LABEL[level]}`;
  return (
    <span class="lp-beads" {...(decorative ? { "aria-hidden": "true" } : { role: "img", "aria-label": label, title: label })}>
      {[1, 2, 3].map((i) => <i key={i} class={i <= level ? "on" : undefined} />)}
    </span>
  );
}

function Cell({ term, c }: { term: string; c: LeashCell }) {
  return (
    <div class="ac-cell">
      <dt>{term}</dt>
      <dd>
        <span class="ac-head" title={c.text}>{c.text}</span>
        {c.sub && <span class="ac-sub">{c.sub}</span>}
      </dd>
    </div>
  );
}

export interface LeashProposalCardProps {
  proposal: LeashProposal;
  onAccept: () => void;
  onNotNow: () => void;
  /** While an answer is being sent, both buttons wait. */
  busy?: boolean;
}

export function LeashProposalCard({ proposal: p, onAccept, onNotNow, busy = false }: LeashProposalCardProps) {
  const [armed, setArmed] = useState(false);
  const key = `${p.title}|${p.to}|${p.endsAt}`;
  useEffect(() => {
    setArmed(false);
    const t = setTimeout(() => setArmed(true), CLICK_GUARD_MS);
    return () => clearTimeout(t);
  }, [key]);
  const titleId = `lp-t-${p.offeredAt}-${p.to}`;
  const becauseId = `${titleId}-b`;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a card, not a form; the approval card is a role="group" div the same way
    <div class="approval-card leash-proposal" role="group" aria-labelledby={titleId} aria-describedby={becauseId}>
      <div class="ac-top">
        <span class="lp-tag">Proposal</span>
        <span class="ac-class">More room for the Agent</span>
        <span style={{ flex: 1 }} />
        <LeashBeads level={p.from} />
        <span class="lp-arrow" aria-hidden="true">→</span>
        <LeashBeads level={p.to} />
      </div>
      <div class="lp-title" id={titleId}>{p.title}</div>
      <div class="ac-because" id={becauseId}>{p.because}</div>
      <dl class="ac-cells">
        <Cell term="What" c={p.what} />
        <Cell term="Where" c={p.where} />
        <Cell term="Cost" c={p.cost} />
        <Cell term="Undo" c={p.undo} />
      </dl>
      <div class="lp-foot">
        <span class="lp-note">Sending, paying and deleting never earn past asking.</span>
        <Button class="lp-not-now" disabled={busy} onClick={onNotNow}>Not now</Button>
        <Button kind="primary" class="lp-accept" disabled={busy || !armed} onClick={onAccept}
          title={`${p.undo.text}. A rewind shortens it at once.`}>
          {p.acceptLabel}
        </Button>
      </div>
    </div>
  );
}
