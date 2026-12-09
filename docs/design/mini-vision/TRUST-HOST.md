# Trust: the host contract (spec steps 5 to 8)

This is the contract between the Rust host and the shell for the host half of [TRUST-SPEC.md](TRUST-SPEC.md). It covers spec steps 5 (lasting yeses with ends), 6 (bound task yeses and caps), 7 (the read model) and 8 (revoke and restore). It does not cover step 2 (`card.rs`), 8's "Add a line", 9b/9c (earned leash), 10 (harness), 11 (guests) or 12 (phone, Portal, Dashboard). Defaults for the open questions are those in [DECISIONS.md](DECISIONS.md) (T1 to T13).

## Types (mini-contract and sdk/types)

- `Decision` gains `allow_task_where`: a task yes bound to the request's place (`detail.bind`). `allow_task_site` stays as an alias that only binds to a site.
- `Rule` gains optional fields, all skipped when absent so old rows and org policy rules parse unchanged:
  - `expiresAt?: number` (ms epoch). Replaces kv `core:rule-expiry/<ruleId>`, which is migrated into it once and then removed.
  - `createdFrom?: { requestId?: string; via?: string }` (`via` is a decide surface, or `"settings"` for the rules API).
  - `kind?: ActionKind` (the kind the host worked out when the rule was made from a request).
- The store keeps these in two new `rules` columns: `expires_at INTEGER` and `meta_json TEXT` (created-from and kind).

## The host's model (crates/mini-host/src/trust_model.rs)

- `kind_of(request)`: the same order and word sets as `kindOf` in `ui/shell/src/state/trustModel.ts`.
- `command_risk(cmd)`: the same lists as `commandRisk` there. Unknown is high.
- `effective_risk(request, kind)`: `max(request.risk, floor)`, where pay and credential are high, and run uses `command_risk` of the command it can see (`detail.input.command` or `cmd`), high when none.
- `expiry_for(risk)`: low 90 days default and longest, medium 30 days, high none (a lasting yes at high risk is never made from a decision).
- `TASK_YES_MAX_MS` = 8 hours.

## Request detail on an action that asks

`detail.bind = { kind: "site" | "path" | "recipient", value: string }` when the host can name the place:
- `site`: `site_for_action` (lower-case host).
- `path`: the declared `path` or `cwd` input, as given.
- `recipient`: a declared `to`, `recipient` or `email` input that is exactly one address (a string, or a list of one), lower-cased. More than one recipient, or none, means no bind.

## Decide

`POST /api/v1/requests/{id}/decide` keeps its shape. `limits` is now `{ expiresInMs?, where?: "site" | "any", whereValue? }`.

`allow_always`:
- Refused with `invalid_input`, `detail.reason = "lasting_needs_ledger"`, when the kind is send, pay, delete, share or install, or the effective risk is high.
- The rule always ends: `expiresInMs` is clamped to the longest for the risk, and a missing one takes the default. Capability grants made from a request end the same way.
- `whereValue` binds the rule to a place: it must equal the request's `detail.where` or be a parent of it (an ancestor folder of a path; a parent domain of a host), otherwise `invalid_input` with `reason = "where_not_a_parent"`. `where: "site"` keeps binding to the request's own place.
- An org admin's decision (`by = "org:<id>"`) decides the one request and creates no local rule (T7).
- The rule records `createdFrom { requestId, via }` and `kind`.

Task yeses (`allow_task`, `allow_task_site`, `allow_task_where`), for requests other than a harness's own permission asks (those wait for spec step 10):
- Refused with `reason = "task_yes_not_offered"` at high effective risk, and for pay and install.
- An unbound `allow_task` is refused for send, delete and share with `reason = "task_yes_needs_place"`.
- `allow_task_where` needs an action in a task with `detail.bind`, otherwise `reason = "no_place_to_bind"`.

## Enforcement

- `live_rules` drops a rule once `expiresAt` has passed. It writes a tombstone (kv `core:trust-ended/<lineId>`, kept 30 days), logs an activity row `trust.expired` and emits `trust.changed`. It never deletes silently.
- An `allow_task_where` covers a later call by the same actor, for the same action, in the same task, whose place matches: a site exactly (case-insensitive, `shop.example` never covers `www.shop.example`); a path equal to the bound path or inside it (`bound + "/"`); a recipient exactly, and only a call with that single recipient.
- Every task yes ends 8 hours after it was given, at its own `expiresInMs` if sooner, when its task ends, or when it is struck (`detail.revokedAt`).
- A call allowed by a rule notes `approvedBy: "rule:<id>"` in its activity detail, and kv `core:trust-use/<lineId>` keeps `{ uses, lastUsedAt }`.

## The read model

`GET /api/v1/trust?include=blocks` returns `{ lines: TrustLine[] }`, at most 500 lines. Without `include=blocks` only allow lines are listed.

```ts
interface TrustLine {
  id: string;                         // "rule:<id>" | "req:<id>" | "grant:<id>"
  ref: { store: "rule" | "request" | "grant"; id: string };
  source: "you" | "task" | "guest" | "org" | "app";
  decision: "allow" | "ask" | "deny";
  who: { kind: "agent" | "external" | "any" | "user" | "app"; name: string; id?: string };
  kind: ActionKind;
  action: string;                     // "mail.send.v1", "notes.*", "cap:vault.fill"
  where: string;                      // "*" or the place
  whereLabel: string;                 // the place, or "Anywhere"
  scope: { kind: "everywhere" | "workspace" | "project" | "task"; id?: string; label: string };
  risk: Risk;
  givenAt: number;
  givenVia?: string;
  expiresAt: number | null;           // null: no end (only legacy local rules and org lines)
  endsWith?: "task" | "time";
  legacy?: boolean;                   // a local allow rule made before yeses had an end
  revocable: "now" | "admin-only";
  locked?: { orgId: string };
  status: "active" | "expiring" | "revoked";  // expiring: ends within 3 days
  revokedAt?: number;
  createdFrom?: { requestId?: string; via?: string };
  uses?: number;
  lastUsedAt?: number;
}
```

- Rules: `org:<id>` source is `org`, locked, `admin-only`; actor kind `external` is `guest`; the rest is `you`.
- Allowed task yeses that are still alive are `task` lines, with `endsWith: "task"` and `expiresAt` = the sooner of the 8-hour cap and their own limit.
- Grants made from a request (`grantedBy: "request"`) are `app` lines.
- Lines struck within the last 30 days are listed with `status: "revoked"`.
- Order: org lines first, then the soonest end (no end last), then the newest.
- `trust.changed` is emitted whenever a line appears, ends, is struck or restored, and alongside every `rules.changed`.

## Revoke and restore

- `POST /api/v1/trust/{lineId}/revoke`: for a rule or grant, deletes it and keeps a tombstone in kv `core:trust-revoked/<lineId>` for 30 days; for a task yes, sets `detail.revokedAt`. Org lines are refused (`forbidden`). Logs `trust.revoked`. Returns `{ line }`.
- `POST /api/v1/trust/{lineId}/restore`: within 30 days, puts the rule or grant back with its original id and end. If it ended while struck, refused with `conflict`, `reason = "expired_while_struck"`. A task yes is restored while its task lives. Logs `trust.restored`. Returns `{ line }`.
- Only the person (the shell, with the same authority as the rules API) may call these.

# Part 2: the host-built card, ledger-made lines, stain and kin

## The host builds the card (spec step 2)

- New `crates/mini-host/src/card.rs` builds `detail.card` (spec 5.2, `v: 1`) for every request the host raises from an action at `Verdict::Ask`, and for capability, credential, install, update and agent_connect requests where it can state the cells. Questions get none.
- The Rust struct mirrors `ApprovalCard` in `ui/shell/src/state/trustModel.ts` field for field (camelCase JSON). Cells follow 5.6, and Cost and Undo follow the order in 5.7, including the optional manifest hint `ActionDef.card` (`kind`, `undo`, `cost.money.{amountFrom,currencyFrom,feeFrom}`, `cost.dataOut`, `cost.free`, `whereFrom`) added to `mini-contract` and `sdk/types`.
- `offers` comes from `offers_for(kind, risk, opts)` in `trust_model.rs`. It must give the same list as the shell's `offersFor` for every case in `sdk/js/contract/trust-offers.cases.json` (a Rust test reads that file; a TS test checks the shell against it too).
- `card.risk` is never below `request.risk`. Unknown is pessimistic (5.6, rule 9). Agent text never fills a cell in Mini's voice.
- The shell keeps preferring a host card and may only narrow its offers.

## Stain (Labs, from the design-hub thread)

- `actions.invoke` accepts an optional `stain: { from: string[], to?: string }`: `from` is the sites the stained text came from (1 to 8 lower-case hosts), `to` the site it would reach. Anything else is refused with `invalid_input`.
- A stained call is never covered by a rule or a task yes, so it asks. Its request carries `detail.stain`, and its card has the flag `stained` with the note "Has text from {from} that would be sent to {to}".
- `stained` acts like `injection`: only Allow once and Don't allow. The host refuses task yeses and Always on a stained request (`reason: "stained"`).

## Kin (Labs, from the design-hub thread)

- `crates/mini-host/src/sidebar.rs` keeps `from` on sidebar entries, checked the way `checkEntryKin` in `sdk/types/sidebar.ts` does, and runs the shared cases in `sdk/js/contract/sidebar-kin.cases.json`.

## Making a line in the ledger (spec 6.8, step 8)

`POST /api/v1/trust/lines` (the shell only) with:

```ts
{
  who: "agent" | "external";            // actorKind
  action: string;                        // exact for send, pay, delete, share, install (no "*")
  where: string;                         // required (not "*") for those kinds and for high risk
  kind: ActionKind;
  risk: Risk;                            // the person's own reading; the host takes max(risk, the kind's floor)
  expiresInMs?: number;                  // required except a low-risk "never"
  never?: boolean;                       // low risk only
  amountMax?: { value: number; currency: string };  // pay only, and required for pay
  confirm: string;                       // the sentence the person typed back, must equal the host's sentence
}
```

- Ends: high risk 7 days by default, 30 at most; medium 30; low 90, or never with `never: true`.
- `confirm` must equal the sentence the host builds for the line (returned by `POST /api/v1/trust/lines/preview` with the same body minus `confirm`, as `{ sentence, expiresAt }`), or the line is refused with `reason: "confirm_mismatch"`.
- A pay line covers a call only when the action declares its amount (`card.cost.money`), the currency matches and the amount is at most `amountMax`. Otherwise the call asks.
- Returns `{ line }`; logs `trust.created` with `via: "settings"`; emits `trust.changed`.

# Part 3: harness yeses (spec step 10)

- `PermissionAsk` gains `tool`, `input` and `cwd`. Claude Code (`can_use_tool`) and Codex fill them from the structured call, so `agent_permission` can build a card with `source: "agent"` cells where Mini only has the agent's words (spec 8).
- Harness cards say "Allow for this conversation" for the lasting choice. Choosing it records a harness line in an in-memory registry on `HostState`; the line dies with the agent's process.
- `/trust` lists them:

```ts
{
  id: "harness:<agentId>:<n>", ref: { store: "harness", id: "<agentId>:<n>" }, source: "harness",
  decision: "allow", who: { kind: "harness", name: "Claude Code", harness: "claude" | "codex" | "acp" },
  kind, action, where, whereLabel, scope: { kind: "session", label: "This conversation" },
  risk, givenAt, expiresAt: null, endsWith: "session", revocable: "end-session", status: "active"
}
```

- `POST /api/v1/trust/{harness line}/revoke` takes an optional body `{ when: "after_turn" | "now" }` (default `after_turn`) and ends the kept agent process (`Sessions::end_thread`). A turn ended now fails with "Mini ended this agent because you struck its permission." Restore is refused with `conflict`, `reason: "harness_cannot_restore"`.
- For ACP agents (T6) the lasting choice is kept with a plain warning in the card's note: "This agent keeps this choice itself. Mini can end it by ending the agent."
