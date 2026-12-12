// Earned leash proposals (TRUST-SPEC.md 6.12, step 9c): the "1 proposal" strip that sits above the Trust ledger's list and
// on the Requests page. Each card is the approval card's four cells with two buttons, "Not now" and "Widen for 30 days";
// never an Always. Nothing widens until the person accepts, and accepting is the host's to check (TRUST-HOST.md Part 4).
//
// Rule 7: a proposal shows only in the main window, the ledger and the Requests page. The strip renders nothing for any other
// surface (island, menu bar, phone, lock screen, portal, inside a run), and it is mounted nowhere else.
import "./leashStrip.css";
import { useState } from "preact/hooks";
import { api } from "../../api/client";
import { LeashProposalCard } from "../../frame/LeashProposal";
import { leashVia, mayShowLeashProposal, type LeashProposal, type LeashSurface } from "../../state/leash";
import type { TrustLine } from "../../state/trustModel";
import { humanError } from "../common/errors";
import { leashCardId, leashRefusal, notNowMessage, proposalCount, proposalsFor, widenedMessage } from "./trustLogic";

export interface LeashStripProps {
  /** The ledger's lines (ask lines included: the host lists them only with `?include=blocks`). */
  lines: readonly TrustLine[];
  /** Where the strip is shown; only the main window, the ledger and the Requests page show anything. */
  surface: LeashSurface;
  now: number;
  /** An answer went through: what to announce. The lines should be read again. */
  onAnswered: (said: string) => void;
  /** The host refused because the proposal moved or ended: read the lines again. */
  onStale: () => void;
}

export function LeashStrip({ lines, surface, now, onAnswered, onStale }: LeashStripProps) {
  const [busy, setBusy] = useState<string | undefined>();
  const [error, setError] = useState("");
  const via = mayShowLeashProposal(surface) ? leashVia(surface) : undefined;
  if (!via) return null;
  const items = proposalsFor(lines, now);

  const answer = async (lineId: string, p: LeashProposal, accept: boolean) => {
    setBusy(lineId);
    setError("");
    try {
      const res = accept ? await api.acceptLeash(lineId, { to: p.to, via }) : await api.declineLeash(lineId, { via });
      onAnswered(accept ? widenedMessage(p, res?.line) : notNowMessage(p, res?.line));
    } catch (e) {
      const plain = leashRefusal(e);
      setError(plain?.text ?? humanError(e));
      if (plain?.reload) onStale();
    } finally {
      setBusy(undefined);
    }
  };

  if (!items.length && !error) return null;
  const heading = proposalCount(items.length);
  return (
    <section class="ls-strip" aria-label={heading}>
      {items.length > 0 && <h4 class="ls-head">{heading}</h4>}
      {items.map(({ line, proposal }) => (
        <div key={line.id} id={leashCardId(line.id)} class="ls-item" tabIndex={-1}>
          <LeashProposalCard proposal={proposal} busy={busy !== undefined}
            onAccept={() => void answer(line.id, proposal, true)} onNotNow={() => void answer(line.id, proposal, false)} />
        </div>
      ))}
      {error && <div class="ls-err" role="alert">{error}</div>}
    </section>
  );
}
