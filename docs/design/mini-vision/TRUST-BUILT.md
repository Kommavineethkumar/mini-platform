# Trust: what was built

This is what was built of [TRUST-SPEC.md](TRUST-SPEC.md). The shell half came first (PR 7). The host half of spec steps 5 to 8 came next; its contract is [TRUST-HOST.md](TRUST-HOST.md) and it is described under "Host, steps 5 to 8" below.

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

## Host, steps 5 to 8

- **Lasting yeses end.** Rules carry `expiresAt` (new `rules` columns; the old kv `core:rule-expiry` is migrated). Always gets 90 days at low risk and 30 at medium, clamped. It is refused (`lasting_needs_ledger`) for send, pay, delete, share, install and anything high risk. `whereValue` may bind to the place or a parent. An org admin's decision makes no rule (T7).
- **Expiry is logged.** An ended rule leaves a tombstone, a `trust.expired` activity row and a `trust.changed` event.
- **Bound task yes.** Requests carry `detail.bind` (site, path or one recipient). `allow_task_where` covers only that place in that task; every task yes ends after 8 hours. High risk, pay and install get no task yes; an unbound task yes is refused for send, delete and share. Harness asks are left alone until step 10.
- **Read model.** `GET /api/v1/trust` merges rules, live task yeses and request grants, with end dates, uses and struck lines. `POST /api/v1/trust/{id}/revoke` and `/restore` keep 30-day tombstones.
- **Shell.** The ledger reads `/trust`, shows real end dates, strikes and restores through the host, and falls back to the PR 7 behaviour on an older host. Approval cards bind the task yes to `detail.bind`, so send, delete (one item at medium) and share (with a stated size) offer "Allow for this task, {place} only" again.

## Host, steps 2, 8 and 10 (TRUST-HOST.md Parts 2 and 3)

- **Host-built card.** `card.rs` builds `detail.card` (What, Where, Cost, Undo, offers) from the action's declared card fields; the shell narrows by the host's offers and keeps its own card for an older host.
- **Stain and Kin on the host.** `actions.invoke` takes `stain {from, to}`; the request gets the `stained` flag, the card says where the text came from, and only Allow once or Don't allow are offered. `sidebar.rs` keeps Kin's `from` links instead of dropping them.
- **Add a line.** `POST /api/v1/trust/lines` (and `/preview`) makes a ledger line, including high risk and capped pay, only with the typed confirm sentence. The ledger sheet offers it and retypes the host's sentence on `confirm_mismatch`.
- **Parent place.** The Always sheet's Where chip offers the place or a parent folder or domain and sends `whereValue`.
- **Harness yeses (step 10).** Claude Code, Codex and ACP asks carry the call and get a host card ("Allow for this conversation", never Always, none at high risk). A lasting answer records a harness line that lives with the agent's process and shows in the ledger. Striking it ends the agent after the turn or now; it cannot be restored. ACP lines carry the T6 note.
- **Refusals.** The approval card narrows itself on `blocked`, `stained` and the other decide refusals and says why.

## Earned leash host, row menu, refusals (TRUST-HOST.md Part 4)

- **Earned leash, host (9b).** `leash_history` (migration v8) and a pure `leash_proposal` shared with `leash.ts` through `leash-proposal.cases.json`. `POST /trust/{id}/leash/accept` and `/decline` answer only from the main window, Settings, the ledger or Requests. A widened line ends within 30 days; decline cuts it to 7. A rewind of a step the line approved shortens it; flagged runs never count. Proposals stay off until `labs.leash` is turned on; shortening is always on.
- **Earned leash, ledger (9c).** A Labs switch, Earned leash, off by default, turns on proposals. The ledger and Requests page show a "1 proposal" strip with "Widen for 30 days" and "Not now", and rows the leash touched show their level, end date and because sentence.
- **Agent yeses end on record.** A harness line that ends with its process writes a `trust.ended` activity row.
- **Row menu.** Renew (lines ending within 3 days or expired while struck), Disconnect (lines that name one external agent), Details, and Export of the lines on screen as JSON or CSV. "Give them 30 days" for lines with no end.
- **Refusal wording everywhere.** The Requests page, menu bar, island, request toast and commands show the plain sentence and keep only the offers the refusal leaves.

## Guests (TRUST-HOST.md Part 5, spec step 11)

- **Connect card.** An `agent_connect` request gets a host card of kind `connect`: "Connect {agent} as a guest", Where "Mini · lists apps only until you allow each pane", Undo "Revoke any time", and only Connect and Don't connect. Nothing lasting can be given there (`connect_once`).
- **A guest's card.** Calls over MCP carry the MCP session as `task` and, when the agent gives one in `_meta.reason`, a claim. The card says "Let {agent} edit in {Pane}", quotes the claim as `{agent} says: "…"`, and carries `card.guest`. The shell shows the violet Guest badge "Guest · {agent} · via MCP" and "{agent} is waiting" with a countdown and the session's age.
- **Pane scope.** Always on a guest's card makes an `external` rule for `{appprefix}.*` in the project or workspace, for that one agent (`constraints.agent`). It covers only calls a card could have allowed for good: never destructive, never riskier than it was given at, never send, pay, delete, share, install, credential or run. The scope sheet says "Let {agent} edit in {Pane}" and has no place to pick.
- **Ledger.** The connection is an `agent:<id>` line with the token's status, which ends "Until you disconnect it". Its button is Disconnect, and it has no Restore. Pane scopes and task yeses show the agent, "via MCP" and the MCP session in their chips and details. Striking a pane scope leaves the session, and the next call asks. Disconnect revokes the token and strikes the agent's pane scopes. Agent and access calls it Disconnect too.

## Surfaces (step 12)

- **Host.** `DECIDE_SURFACES` is menubar, island, phone, lock and dashboard. From any of them a task yes or Always is refused (`once_only_here`); from the Dashboard Allow once is refused above low risk (`needs_full_card`). A paired phone's decision is recorded as from phone or lock.
- **Phone (apps/remote).** Stacked cells, Allow once and Don't allow only (Don't allow only when blocked). Allow once checks presence first; Don't allow never does. With `requestDetails` off the lock form says "Something needs you in Mini".
- **Portal.** The admin sees the Mac's cells, who asked and on which device, and the no-line sentence. An admin's yes covers one request and makes no rule (T7). Allow for this task is not offered: the Portal stores only allowed or denied.
- **Dashboard.** Title only. Low risk offers Allow once; medium or high offers Open.

## Migration, nudge and docs (spec step 13)

- **Legacy nudge.** A local allow rule made before yeses had an end is listed as `legacy` and keeps working unchanged until the person acts. The ledger shows the amber banner "Some yeses were made before yeses had an end date. Still right? Give them 30 days, or strike any you don't need. Nothing changes until you do.", a bulk **Give them 30 days**, and **Keep 30 days** and **Strike** on each such row. Keeping makes the same rule (who, action, place, scope) through the rules API with a 30-day end, then removes the old one. A legacy rule with limits (`constraints`, such as one agent or a pay cap) is never remade this way, because the rules API can't carry them and the new rule would cover more: it keeps only its Strike.
- **The mark left after a permission.** The Agent keeps the host's invocation id on a step that changed something (`Step.invocation`). In the thread (`StepsBlock`) and on the run page (`RunView`), a step whose `action.invoke` row names a line it ran under with no card (`approvedBy: "rule:<id>"`, or `trustLine: "req:<id>"` for a task yes on a step that was not asked about) shows a small mark, "Allowed by your yes" or "Allowed by your yes for this task". A press opens Settings, Agent and access, with the line's row in the ledger shown, its details open and focused (`focusLine`). A line no longer listed says "That yes is no longer in the ledger. It may have ended or been struck." The code is `apps/agent/src/ui/trustMark.ts` with tests in `apps/agent/test/trust-mark.test.tsx`, and the ledger side is tested in `trustLedgerMenu.ui.test.ts`.
- **Docs.** CONTRACT § 4 (cards, `detail.bind`, what a yes may be, rules with ends and constraints, Trust lines and the activity row fields), HOST_API (invoke `claim` and `stain`, rules, decide, a Trust section with the leash endpoints and the harness revoke body, Disconnect, surface tokens), EXTERNAL_AGENTS (the connect card, the claim from `_meta.reason`, pane scopes, Disconnect) and AGENT_HARNESSES (harness cards, Allow for this conversation, harness lines and how they end).

Differs from the spec: the spec's mark reads "Allowed by your yes of 28 Nov". The Agent app can't read `/trust` (shell only), and the activity row names the line but not when it was given, so the mark has no date; the ledger it opens shows it.

## Not built

- These host steps:
  - a forgive endpoint, the leash glyph in pane headers, and a strike that ends a widening but keeps the ask line (until then a widened ask line has no Strike)
- The thread card in the Agent app, the island and the menu bar (the rest of step 4).
- Host endpoints for renew, bulk keep and export (the shell makes a new rule and deletes the old one, so the old line's use count is lost), and ended lines in `/trust`.

## Checked, and not checked

- Packages were installed with `pnpm install --frozen-lockfile` (Dec 8, 2026) and the checks were run on this branch:
  - `pnpm typecheck` passes in every package.
  - `pnpm --filter @mini/shell test`: 3386 pass, 1 fails. The failing test, `storeRemoteLayout.test.ts` (moving a view to another workspace), fails the same way on the commit this branch starts from, so it is not from this work.
  - `pnpm lint:style` passes.
  - Other packages: Canvas, Reader, Portal, Teamboard and Agent each have one or two failing tests, and every one of those also fails on the base commit. Editor failed once and passed on a rerun.
  - The Biome half of `pnpm lint` already fails on the base commit. This branch still adds non-null assertions and a few ARIA-role findings of the kinds the repo already has. The Rust half could not run here (no GTK libraries).
- Step 13 (Dec 9, 2026): `pnpm -C ui/shell typecheck` and `pnpm -C apps/agent typecheck` pass; `pnpm -C ui/shell test` 4532 pass and only `storeRemoteLayout.test.ts` fails, as before; the Agent's tests pass except `bot-face-sites.test.tsx` ("heads the bot's work"), which fails the same way with this step's changes taken out; `pnpm lint:style` passes.
- No screen was looked at in a running Mini.
