# Trust: what was built

This is the shell (TypeScript) half of [TRUST-SPEC.md](TRUST-SPEC.md). The host (Rust) half was not built.

## Built

**Step 1: the model.** It lives in `ui/shell/src/state/trustModel.ts`, with tests in `trustModel.test.ts`.

- It has the types from spec 5.2 (`ActionKind`, `ApprovalCard`, `Offer`, `UndoCell`, `TrustLine`).
- `offersFor(kind, risk, opts)` is the matrix from spec 5.4. A table test checks every cell against the spec.
- These invariants are checked:
  - Once and Deny are always offered, with Deny first.
  - High risk, pay and install get no task yes and no lasting yes.
  - Send, pay, delete, share and install never get Always.
  - The `injection` flag leaves only Once and Deny. `blocked` leaves only Deny.
  - Harness cards say "Allow for this conversation".
  - The primary button is the task yes at low risk and Once above that. Deny is never primary.
- `commandRisk` sorts commands into low, medium and high.
- `kindOf` and `displayedRisk` decide the kind and the risk. The displayed risk is never below the host's, and pay is always high.
- `expiryFor` gives 90 days at low risk and 30 days at medium. At high risk no lasting yes can be made from a card.
- `sentenceFor`, `statusOf` and `inPlace` are in the same file.
- `cardFromLegacy` turns a request into a card of kind other, with Once and Deny only and an unknown Undo.

**Step 3: the card and the dialog.** These are `ui/shell/src/frame/ApprovalCard.tsx` and `approvalCard.css`, wired into `RequestReview` in `Overlays.tsx`, with tests in `approvalCard.ui.test.ts`.

- The four cells sit in a `dl` in a `role="group"`.
- Undo shows a glyph and words. Risk shows an edge and a word.
- The preview shows the exact thing, with secrets hidden and control characters made visible.
- Flag notes are shown on the card.
- Grant buttons are disabled for the first 500 ms and again whenever the content changes.
- Focus goes to Don't allow at high risk. At low and medium risk it goes to the primary button once that can be pressed.
- Esc closes the dialog without deciding.
- "Always for this…" opens a scope sheet. It shows one sentence and lets you pick an end of 1, 7, 30 or 90 days, never longer than the risk allows. It sends `allow_always` with `{expiresInMs, where: "site"}`, which the host already accepts.
- The raw request detail is still there, with secrets hidden, under "Request details".

**Part of step 4.** A request toast offers "Approve" only when `inPlace(card)` is true. That means every cell is known, the risk is below high, and nothing is flagged or blocked.

**Step 9 over today's rules API.** This is `ui/shell/src/pages/settings/TrustLedger.tsx`, with `trustLogic.ts`, `trustLedger.css` and the tests in `trustLogic.test.ts`. It sits above the Rules table in Agent and access, and the table is now titled "Advanced: rules".

- Each lasting yes shows one sentence, plus chips for its source, place, when it was given and when it ends.
- Lines are grouped by who the yes is for. Org lines come first and are locked.
- You can filter Yeses and Blocks, search, and sort by "Ends soonest" or "Newest".
- Strike is one press with no confirm, and it announces itself in a `role="status"` line.
- Restore works for 30 days.
- An amber banner shows when some yeses show no end date.
- The empty state uses the spec's words. Settings search and the palette now find it.

## Choices that differ from the spec, and why

- **The shell builds the card until the host does.** The spec has the host build `detail.card` (step 2) and renders every other request with `cardFromLegacy`. Doing only that now would cut every request down to Once and Deny.
  - So `cardFor` uses a host card when there is one, and it can only narrow that card's offers.
  - Otherwise it builds the card from what the request carries (the action id, `detail.where`, `detail.input`), but only for kinds whose cells it can state.
  - Everything else falls back to `cardFromLegacy`.
  - Wherever the shell can't see something, the card is pessimistic: an unknown recipient, place, command or size allows Once only, an unknown Undo shows "Can't be undone", and pay with no stated amount is blocked.
- **Task yeses are bound only where the host binds them.** Today the host binds a task yes only to a site (`allow_task_site`, for an action whose `where` is a site). For a send, delete, share, an edit or run at medium risk, or a credential fill, no task yes is offered. The other choice was an unbound `allow_task` with a label that promises a binding the host does not enforce. This changes when the host gets `allow_task_where` (step 6).
- **Always is offered only when the request names a place.** The host can then bind the rule with `where: "site"`.
- **Struck lines are kept on this Mac.** The host has no tombstones yet (step 8), so a struck rule is kept in `localStorage` for 30 days, and Restore creates the same rule again under a new id.
- **Ends are not shown yet.** The ledger can't show an end date because the host keeps rule expiries in kv `core:rule-expiry` and does not send them to the shell. So every local yes shows "No end date shown" (amber) until the read model arrives (step 7).

## Not built

- Every host step:
  - card.rs (2)
  - expiries and clamping on decide (5)
  - `allow_task_where` and the 8-hour cap (6)
  - `GET /api/v1/trust` (7)
  - revoke, restore and add-line endpoints (8)
  - earned leash (9b, 9c)
  - harness and guest integration (10, 11)
  - phone, Portal and Dashboard (12)
- The thread card in the Agent app, the island and the menu bar (the rest of step 4).
- "Add a line" in the ledger, Renew, Export, Disconnect in the row menu, and the harness rows.

## Checked, and not checked

- Packages were installed with `pnpm install --frozen-lockfile` (Dec 8, 2026) and the checks were run on this branch:
  - `pnpm typecheck` passes in every package.
  - `pnpm --filter @mini/shell test`: 3386 pass, 1 fails. The failing test, `storeRemoteLayout.test.ts` (moving a view to another workspace), fails the same way on the commit this branch starts from, so it is not from this work.
  - `pnpm lint:style` passes.
  - Other packages: Canvas, Reader, Portal, Teamboard and Agent each have one or two failing tests, and every one of those also fails on the base commit. Editor failed once and passed on a rerun.
  - The Biome half of `pnpm lint` already fails on the base commit. This branch still adds non-null assertions and a few ARIA-role findings of the kinds the repo already has. The Rust half could not run here (no GTK libraries).
- No screen was looked at in a running Mini.
