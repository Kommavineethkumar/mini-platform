import { Button, Card, KV } from "@mini/kit";

/** The organisation in three facts, and how many approvals wait for an approver. Home no longer shows it: the facts are in
 *  the greeting line and the approvals count is a row of "Needs you". Kept for pages that want the summary as cards.
 *  `people` is undefined until counted (or when the portal has no directory); `approvals` is undefined for anyone who may not open Approvals, which hides that card. */
export function HomeSummary({ orgName, people, workspaces, role, approvals, onApprovals }: {
  orgName: string; people?: number; workspaces: number; role: string; approvals?: number; onApprovals?: () => void;
}) {
  return (
    <div class="portal-stats" data-testid="home-summary">
      <Card>
        <h2 class="cap-t" style={{ margin: 0 }}>{orgName}</h2>
        <KV keyWidth={96} rows={[
          ["People", people === undefined ? "…" : String(people)],
          ["Workspaces", String(workspaces)],
          ["Your role", role],
        ]} />
      </Card>
      {approvals !== undefined && (
        <Card>
          <h2 class="cap-t" style={{ margin: 0 }}>Approvals</h2>
          <div class="num" style={{ fontSize: "var(--fs-head)", fontWeight: "var(--fw-semibold)" }}>{approvals}</div>
          <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>waiting for an approver</div>
          {onApprovals && <Button size="sm" onClick={onApprovals}>Open approvals</Button>}
        </Card>
      )}
    </div>
  );
}
