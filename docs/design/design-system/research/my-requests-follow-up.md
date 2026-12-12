# My requests (PTL-18): what is shown today, and what Follow up would need

Vision: `docs/design/mini-vision/portal-flows.js` `R['PTL-18']`. One list of what I asked (workspace access, listings,
devices), a detail with Asked, Decider, Status and Note, and two actions: Withdraw and Follow up ("Priya was nudged ✓").

## What My requests shows, and where each fact comes from

| Kind | Source the requester may read | Decider shown | Withdraw |
| --- | --- | --- | --- |
| Workspace access | `GET /orgs/{org}/workspace-access` → `mine` | Pending: the approver names the same response already gives under `available[].approvers` (the "Request goes to …" names on Workspaces). Decided: none. `decided_by` is stored but kept for the audit log only | Yes, while pending: `POST /workspaces/{ws}/access-requests/{id}/withdraw` |
| Listing | `GET /orgs/{org}/listings` (own rows) | Approved or rejected: `decidedBy.name`, which this response already sends. Never when the listing is `blocked` or its version is blocked (`versionBlockedAt`): who blocked is not shown | Yes, while pending (existing `POST /listings/{id}/withdraw`) |
| Device | `GET /me/devices` | None: a device row does not record who approved or revoked it | No: a device is not a request you take back. The list cannot tell an automatically approved device from one an admin approved |

Workspace access requests take no reason, so their Note reads "No reason needed". A listing's Note is the reviewer's
note.

## Follow up: not built

The step "Follow up → Priya was nudged ✓" says a person was told. Nothing in the portal tells anyone about a workspace
access request today. Asking does not notify the approvers, so a nudge would be the first message they ever get about
the request. Adding one honestly needs all of this:

1. A new `org_notifications` kind (for example `access_request_nudge`). Every row must point at a task or a
   conversation message (the table's `CHECK`), and no column holds an access request id. The kind needs its own CHECK
   case and a reference column, and `notifications_shape` rebuilds the table.
2. A rule for who gets it (the workspace's admins, or the org admins when it has none, as `approver_names` picks them)
   and a limit, such as one nudge per request per day, so it cannot be used to spam.
3. The portal inbox has to render the new kind with a way to open the request (Approvals → Workspace access).
4. The same thing for listings, which go to the approvers of a project, workspace or org scope.

That is a new notification channel, not a small change. Until it exists the portal shows no Follow up button, because
"was nudged" would claim something that did not happen.
