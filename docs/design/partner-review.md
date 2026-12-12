# Partner review across Portals (Prompt 40, gated pilot)

Status: pilot. Date: 2026-11-21. Builds on [company-and-federation.md](company-and-federation.md) (addresses, signed
delivery, outbox, peer policy), shared snapshots (Prompt 10, `docs/PORTAL_API.md` § Shared snapshots) and the project
access model (Prompt 30).

## Goal

One deliberately shared, **read-only project snapshot** is reviewed by **one named person** on **another Portal**. Their
broader workspace stays out of view, and so does ours. The origin team can see the sharing record and can stop future
access. Recipients are humans only. Bots and agents cannot be recipients, and receiving a share never starts an Agent run.

## What crosses, and how

1. **Preview** (`POST /orgs/{org}/partner-shares/preview`). The sharer sees the approved recipient
   (`user:<id>@<host>`), the snapshot's title, kind, content and size, the exact direct message that will leave
   (`leavesNow`), what each later open sends (`leavesOnEachOpen`), what stays home, any blockers, and the fixed
   "cannot be recalled" text. This step changes nothing.
2. **Share** (`POST /orgs/{org}/partner-shares`). The share is recorded in `fed_shares`. The Portal then sends **an
   ordinary federated direct message** to the recipient through the existing outbox, so the existing signatures,
   retries, give-up rule and peer policy all apply. The message holds the title, the optional note and a **bounded
   reference** `mini-share:<origin host>/<share id>`. It does not hold the artifact.
3. **Open** (`POST /me/partner-shares/open` on the recipient's Portal). The recipient pastes the reference. Their Portal
   sends one signed `POST /fed/v1/share` to the origin, naming the recipient. The origin checks all of the following
   **on every open**:
   - The signature, freshness and key are valid. This is the same `verified()` helper the inbox uses.
   - The nonce is new. A replay is refused and logged.
   - The share exists and is not revoked.
   - The recipient named is the one person the share was made for, and the signer is that person's Portal.
   - The snapshot behind it is live: not revoked and not expired.
   - The org's pilot switch is on.
   - The org's federation policy still allows that Portal.

   Only after all of these pass does the origin return the snapshot (title, kind, content, sharedBy, sharedAt,
   `readOnly: true`, `cannotRecall`) and count the open. The recipient's Portal **stores nothing**. Each view is
   fetched fresh.

## Why a reference, not a copy

A copy in the recipient's mailbox cannot be revoked. With a per-open fetch, revocation takes effect **before the next
open** with no extra protocol: there is no cache to invalidate. The origin holds all the state that decides access.

## The gate

The pilot is off by default for each org (`fed_share_pilot`). Only an owner or admin can turn it on with
`PUT /orgs/{org}/partner-shares/pilot`. Turning it off stops every future open and leaves the records in place.
Turning it back on lets existing eligible shares open again. It does not undo individual revocations or bypass the
snapshot expiry and federation policy checks. The Portal asks the owner or admin to confirm either change.

Every share also needs:

- federation enabled on both Portals,
- the org's federation policy to allow the peer,
- `ViewProject` on the snapshot's project for the sharer,
- a snapshot that is project-scoped, live and no more than 64 KB,
- one human recipient on another Portal (`user:<id>@<host>`, not a bot and not on this Portal),
- at most one live share per snapshot. A second share is refused with `409 share_exists`.

## Stopping access

`DELETE /orgs/{org}/partner-shares/{id}` can be used by the sharer or by an org owner or admin. The next open is
refused with `403 share_revoked`. Each of the following also stops the next open:

- revoking or expiring the snapshot (`share_revoked`, and the record shows `snapshot_gone`),
- turning the pilot off (`share_revoked`),
- denying the peer in the federation policy (`share_revoked`),
- disabling federation on the origin. The recipient's Portal reports this as `400 federation_disabled`, but no test covers this case.

None of these needs the recipient's Portal to cooperate.

## What cannot be recalled

This text is shown in the preview, in the sharing record, in the revoke answer and in the recipient's view:

> Revoking stops every future open from the origin. It cannot recall what already left: the message with the title
> and reference stays in the recipient's mailbox, and anything the recipient deliberately copied, printed, saved or
> screenshotted while it was open is theirs to keep. Share only what you could live with being kept.

## Failure modes (as tested in `crates/mini-portal/tests/partner_review.rs`)

| Case | Behaviour |
| --- | --- |
| Peer disabled or denied by policy | Preview shows blocker `federation_denied`. Opens after the change get `403 share_revoked`. Opens work again once the peer is allowed. |
| Origin offline | The recipient's Portal answers `502 origin_unreachable`. Nothing is cached or shown. |
| Recipient Portal offline at share time | The DM waits in the outbox (`delivery.state: "retrying"`). The existing retry and give-up rules apply, and the record shows the state. |
| Duplicate delivery | The existing inbox dedupe leaves one copy, and the share stays one share. |
| Wrong recipient (a colleague on the same Portal, a person on a third Portal, a made-up id) | `404 share_unavailable`. The answer does not say whether the share exists. |
| Unsigned or wrongly signed `POST /fed/v1/share` | `401`, refused by the same checks the inbox uses. |
| Recipient's Portal has no federation | `400 federation_disabled`. It does not try to fetch. |
| Pilot off, then on, with one live and one revoked share | Both opens are refused while off. Only the eligible live share reopens after re-enabling. |
| Revocation before the next open | `403 share_revoked`. The open is refused and audited. |

## Audit

The following events are audited: `partner_share.create`, `partner_share.open`, `partner_share.open_refused` (with
code), `partner_share.revoke` and `partner_share.pilot`. The sharing record lists the recipient, the conversation,
the delivery state, `openCount` and `lastOpenedAt`.

## Deliberately left out

- Agent or bot recipients.
- Shares of whole projects or workspaces.
- Comments that travel back to the origin. The review answer is a reply in the same federated DM.
- Recipient-side caching.
- More than one live share per snapshot.
- Organisation-wide recipients.
