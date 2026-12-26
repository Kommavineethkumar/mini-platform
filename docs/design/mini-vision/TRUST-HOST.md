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

`detail.bind = { kind: "site" | "path" | "recipient" | "command", value: string }` when the host can name the place:
- `site`: `site_for_action` (lower-case host).
- `command`: for an action with a `command` or `cmd` input, the whole command with its arguments and its `cwd` ("npm test in ~/web"), matched exactly. It is never the folder: a yes for `npm test` must not cover another command there. With no `cwd` there is no bind, except for `platform.command.run.v1`, which runs in the workspace folder.
- `path`: the declared `path` (or `cwd`, for an action with no command) input, as given.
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
- `detail.heldIn: true` marks a call of `platform.command.run.v1` the host rates medium instead of high: the command only looks or is the project's own test, check or build (`command_risk` of the whole line), and the sandbox's own check has passed on this computer. It still asks in every mode. Its card offers the task yes for that one command; an unbound or a lasting yes is refused.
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

- `actions.invoke` accepts an optional `stain: { from: string[], to?: string, washed?: { count, of }, vouched?: { count, of } }`: `from` is the sites the stained text came from (1 to 8 lower-case hosts), `to` the site it would reach. Optional `washed {count, of}` (1 <= count <= of <= 64; taken only from an agent running a task, dropped from any other caller): how many of its marked values the person washed earlier in the run, which the card's note adds in words ("(you washed 2 of its 3 marked values earlier in this run)") and which never changes the offers. Optional `vouched {count, of}` (same bounds, same caller): how many of its marked values the person vouched for on this step ("I wrote this" / "I checked this"); a value counts once, so `washed.count + vouched.count <= of` with the same `of`. It also only adds words ("you vouched for 1 of its 2 marked values for this send only"). When the person then allows the send once, the host keeps a vouch record for a day (`actions.invoke/vouched` below). Anything else is refused with `invalid_input`.
- A stained call is never covered by a rule or a task yes, so it asks. Its request carries `detail.stain`, and its card has the flag `stained` with the note "Has text from {from} that would be sent to {to}". In brackets the note adds, as words only, that a send goes only to the person's own address (every recipient is the address of a signed-in account; the organization's domain does not count) and what the person washed earlier in the run (`washed`).
- `stained` acts like `injection`: only Allow once and Don't allow. The host refuses task yeses and Always on a stained request (`reason: "stained"`).
- Org policy `agent.stain` (in an org's context, for a stained call by anyone but the person): `"member"` (the default, and any unknown value) leaves today's card; `"admin"` routes the request to the org's approvers like an `agent.highRisk` admin rule (`routedTo: "org:<orgId>"`, `detail.policy {policy: "agent.stain", routeTo, slaMinutes}`, still only Allow once and Don't allow, and an admin's yes makes no vouch record); `"blocked"` denies it (`denied_by_rule`, "Your organization's policy doesn't let the agent send text from a web page.", `detail {policy: "agent.stain"}`). Also `{decision, routeTo?, slaMinutes?}`. It only adds a block or a route: a block from any rule wins, and a route `agent.highRisk` chose stays.
- The person washes and vouches on the Agent's own card while the host request waits, so the Agent tells the host with the capability op `actions.invoke/vouched` `{request, washed?: {count, of} | null, vouched?: {count, of} | null}` (null clears a count, a count left out stays, and at least one is given or it is `invalid_input` with `reason: "bad_request"`). A wash covers the whole run, so the Agent tells every waiting stained step of it. Only the agent run that made the request may call it (`forbidden` otherwise), only while the request is pending (`conflict`, `reason: "decided"`), and only on a stained one (`invalid_input`, `reason: "not_stained"`); a bad count is `bad_stain`. It sets or clears `detail.stain.washed` and `detail.stain.vouched`, rewrites the card's note, emits `request.updated {request}` and returns `{request, note}`. The offers never change.
- The person can wash their own address on the Agent's card, and in a personal workspace no portal tells the Agent what that address is. So the Agent asks the host one narrow question with the capability op `actions.invoke/own` `{request, value}` → `{own: boolean}`: is this address, carried in my own waiting stained request, the person's own? `request` and `value` are required non-empty strings, and `value` (trimmed, compared with ASCII case folded only, so a look-alike letter is another address, and never matched inside another address's quoted local part) must look like an email address (one `@`, something on both sides, at most 320 characters); otherwise it is `invalid_input` with `reason: "bad_request"`. The same checks as `actions.invoke/vouched` follow: only the agent run that made the request (`forbidden`), only while it is pending (`conflict`, `reason: "decided"`), only on a stained one (`invalid_input`, `reason: "not_stained"`). The value must appear in the request's own call input (`detail.input`): some string in it, split on commas, semicolons, whitespace and angle brackets, has a token equal to it, so "Name <a@b.example>" and "a@b.example, c@d.example" both count. A value the input does not carry answers `{own: false}`, not an error, so the op cannot test arbitrary addresses. `own` is true only when the value is the address of a signed-in Portal account (`own_of(...).addresses`; an organization's domain never counts). The host never lists the addresses, and the op changes nothing, logs nothing and emits nothing. The Agent keeps a yes in memory for the run only.
- The person can swap a marked address for one of their own clean addresses on the Agent's card (Swap for…, the three nearest: same domain first, then the smallest edit distance between the local parts). The Agent asks the host with the capability op `actions.invoke/swap` `{request, from, to}` → `{request, note}`, only from the person's press on its card. `request`, `from` and `to` are required non-empty strings; `from` and `to` (trimmed, compared with ASCII case folded only) must each look like one email address (one `@`, something on both sides, at most 320 characters, no whitespace, comma, semicolon, angle bracket or quote); otherwise it is `invalid_input` with `reason: "bad_request"`. The same checks as `actions.invoke/vouched` follow (`forbidden`; `conflict` with `reason: "decided"`; `invalid_input` with `reason: "not_stained"`). `to` equal to `from` is `invalid_input` with `reason: "same_value"`; a `from` the request's own input does not carry (the same tokens as `actions.invoke/own`) is `reason: "not_carried"`; a `to` that a web page showed the same run (the host's origin index below) is `reason: "stained_value"`. The host replaces each string token of `detail.input` that is `from` with `to`, keeping the rest of each string (a string with a quoted local part, and object keys, are left as they are), and builds `detail.where`, `detail.whereKind`, `detail.bind` and the card again from the new input the way the call first built them. Where the call had one recipient and it was `from`, `detail.stain.to` becomes the site of `to` (or is left out); `detail.stain.from` stays. It counts the swaps in `detail.stainSwaps` and binds the request to the SHA-256 of the new canonical input (TRUST-SPEC 3.1), so Allow once covers only the call the card now shows and an approval of the first input cannot be replayed. The stain, the flag and the offers (Allow once and Don't allow) never change. It logs `trust.swapped` with the request and the count only (no address) and emits `request.updated {request}`. When the request is allowed once: a call the host held (`waitMs`) runs again from the start with the request's own input (rules, policy and stain checked anew), where the Allow once covers it; a caller that was answered `pending` gets the rewritten input from the request (`detail.input` with `detail.stainSwaps`) and invokes with it, and the input it first sent asks again. A yes on a swapped send is taken only from a surface that showed it as it is now: `POST /requests/{id}/decide` must carry `seenSwaps` equal to `detail.stainSwaps`, or an allow is refused with `conflict`, `reason: "changed"`, and nothing is decided (Don't allow always goes). The Shell's card and the Requests page pass it; the island, the menu bar and the phone do not, so a swapped send is allowed in the main window.
- The person can undo the swaps on a waiting request from the Agent's card (Undo swap). The Agent asks with the capability op `actions.invoke/unswap` `{request}` → `{request, note}`, only from the person's press on its card. `request` is a required non-empty string (else `invalid_input`, `reason: "bad_request"`); the same gates as `actions.invoke/swap` follow (with the Stain lab off the op is `not_found` as an unknown one is; `forbidden` for any app but the one whose run made the request; `conflict` with `reason: "decided"`), and a request with no swap to undo is `invalid_input` with `reason: "not_swapped"`. The first swap of a request keeps, in `detail.stainBefore`, its `input`, `stain`, and `where`, `whereKind` and `bind` where it had them; a later swap never overwrites it. The undo puts all of them back in one step however many swaps there were, removes `detail.stainSwaps` and `detail.stainBefore`, builds the card again from the original input the way a swap does, and binds the request to the SHA-256 of the original canonical input again (a write that lost a race is `conflict`, "That request just changed. Try again."). It logs `trust.unswapped` with the request and the count only and emits `request.updated {request}`. It keeps the count it undid in `detail.stainUndone`, and the next swap counts on from it, so `seenSwaps` from a surface that showed an undone swap never matches again: a decide that carries a `seenSwaps` other than the request's current count (none after an undo) is refused with `conflict`, `reason: "changed"`. A held call that is then allowed once runs its own input, which is the original again; a caller answered `pending` sees no `detail.stainSwaps` and invokes with its own input. A swap after an undo works as the first one did. The swap and the undo take the same lock, so neither writes over the other.
- The person can swap a marked address on Mini's own approval card ("Send to my address instead"), for a send whose caller has no card of its own (a guest, another app's agent). The shell asks `POST /api/v1/requests/{id}/stain-swap {from, to}` → `{request, note}` and, for Undo swap, `POST /api/v1/requests/{id}/stain-unswap {}` → `{request, note}`. Both routes are the shell's alone, authenticated as the decide route is (the shell's token, `Caller::need_shell`): an app, an agent run, a guest or the command line is `forbidden`, a call with no valid token `unauthenticated`, and a read-only remote session is refused as for any write. They run the same code as `actions.invoke/swap` and `actions.invoke/unswap` (`swap_core` and `unswap_core` in `crates/mini-host/src/trust.rs`, each given who may and, for a swap, what more it asks), so everything above holds: the same address checks (`bad_request`, `same_value`, `not_carried`, `stained_value`), the lock, the rebuilt card, the stain and offers kept, `detail.stainBefore`, the count and its `seenSwaps` check, the allow-once bound to the new input's hash, `trust.swapped` and `trust.unswapped` with counts only and the person as the actor, and `request.updated`. With the Stain lab off both routes are `not_found`. The person's swap is narrower than the Agent's: the request's stain must be one the host found (`foundBy: "host"`) and list `from` as an `address` in `detail.stain.values` (`invalid_input`, `reason: "not_marked"`), and `to` must be one of the person's own signed-in addresses as `card::own_of` lists them, exact and ASCII case folded, never an address at an organization's domain (`reason: "not_own"`); `to` is written as the host keeps it (lower case). Neither route takes a request of Mini's own Agent (`forbidden`, `reason: "agent_card"`): its card holds its own swaps, and two surfaces rewriting one send would each show a send the other changed. Nor one the organization routes to its admins (`forbidden`, `reason: "routed"`). Every swap, from either surface, is listed on the request as `detail.stainSwapped [{from, to}]` (`from` in lower case, at most 8, oldest first) so a surface that did not make it can say what it was swapped for; an undo removes the list with `detail.stainSwaps`. The Agent's op is otherwise unchanged.
- A vouch record. When a person (not an organization's admin) allows a stained agent request once and it carries `vouched` or `washed` (or both), the host writes one ledger line: id `vouch:<request>`, `source: "vouch"`, `scope {kind: "once", label: "This send only"}`, `vouch {from, to, count?, of?, washed?}` (`count` and `of` are the vouch, left out when the person only washed; `washed {count, of}` the wash, left out when there was none; the shell reads it as "Vouched by you", "Washed by you" or "Vouched and washed by you"), `where` the stain's `to`, `endsWith: "time"`, `expiresAt` a day later, `createdFrom` the request. It logs `trust.vouched` (its summary starts "Vouched by you", "Washed by you" or "Vouched and washed by you") and emits `trust.changed`. The record covers nothing: it is never a yes, the next stained send asks again, and a denied or expired request makes none. It can be struck (Forget in the ledger, a tombstone until it would have ended), never restored (`conflict`, `reason: "vouch_cannot_restore"`) or renewed (`not_renewable`).
- Stain's own health check (the kill criterion in moonshots.html#stain). The host keeps rolling counts on this device in kv `core:stain-stats`, one key per UTC day (`YYYY-MM-DD`), the last 30 days (older days are deleted on each write and read). A stained card is a stained request by anyone but the person, asked of the person (not routed to an org's admins). `stained` moves once when such a request is made; `allowed` and `denied` move on the person's own Allow once and Don't allow on one (an org admin's decision and an expiry move nothing); `vouched` moves with `allowed` when the request carries `vouched` at that moment. When `actions.invoke/vouched` first sets a vouch on one, the host keeps the milliseconds since the request was made (at most 200 a day; only the first vouch per request, marked `detail.stainVouchMs`). Counts and durations only: never a value, a site or a recipient. `GET /api/v1/trust/stain-stats` (the shell only) → `{days: 30, stained, allowed, denied, vouched, vouchShare, medianVouchMs, theatre}`, where `vouchShare` is `vouched / (allowed + denied)` (null with nothing decided), `medianVouchMs` the median of the kept durations (null with none), and `theatre` is `(decided >= 10 and vouchShare > 0.3) or (at least 5 durations and medianVouchMs < 2000)`. Settings > Labs shows it under Stain while the lab is on.
- The host's own origin index (moonshots.html#stain, "What it needs" 3 and 4; `crates/mini-host/src/stain_origins.rs`). Only while the Stain lab is on (the first-party Agent's setting `labsStain` is `true`, read from `core:app-settings`); with it off nothing is kept or matched. What it indexes: the email addresses (lower-cased), `http(s)` URLs (exact), amounts, bank account numbers (IBANs), phone numbers, payment card numbers and bank routing numbers in web content that reaches a run through the host, with the lower-case host of the page they came from and when: the `body` of a `net.fetch` response to an agent actor (from the host of the URL it ended at), and the fields an action's output names in its `untrusted` envelope (`untrusted.fields`, else every field but `url`, `untrusted` and `injection`), returned to an agent actor or a guest with a `task` (from the output's `url`, else `untrusted.source` when it is a host). A run is the agent's app and run id, or the guest's agent id alone (a guest names its own `task` on every call, so the task cannot be what ties a read to a send). An amount is a number (ASCII digits, with `,` `.` `'` or a space between groups) with a currency marker right before or after it, at most one space between: a symbol (`€` EUR, `£` GBP, `₹` INR, `₩` KRW, `₽` RUB, `₺` TRY, `₪` ILS, `₫` VND, `₱` PHP, `฿` THB, `₴` UAH, `₦` NGN; `US$`, `C$`/`CA$`, `A$`/`AU$`, `NZ$`, `HK$`, `S$`, `R$` BRL, `MX$`, `NT$` TWD) or an upper-case ISO code from a fixed list (EUR USD GBP INR JPY CNY CHF CAD AUD NZD HKD SGD SEK NOK DKK PLN CZK HUF BRL MXN ZAR KRW RUB TRY ILS AED SAR THB PHP IDR MYR VND UAH NGN EGP ARS CLP COP TWD) standing as a whole word. A number glued to letters other than its marker is not one, and a number with no marker is never indexed. It is kept as `<currency> <value>`: the value with no leading zeros and at least two decimals (`€22` → `EUR 22.00`, `22,50 €` → `EUR 22.50`, `USD 1,250.00` → `USD 1250.00`, `1.250,00 EUR` → `EUR 1250.00`); a bare `$` or `¥` stands for several currencies and is kept as the sign (`$ 22.00`). A bank account number is an IBAN in the ISO 13616 shape: two letters (the country), two check digits, then letters and digits, 15 to 34 in all, any case, written all in one or with one space (or a no-break or thin space) after each group of four (`DE89 3704 0044 0532 0130 00`), not glued to a letter or digit on either side; a short group ends it. It is kept only when its check digits are 02 to 98, the ISO 7064 mod-97 check passes, and its length is the one its country takes (a table of 80 countries: SEPA and the other common ones; a country not in the table at any length from 15 to 34 that passes the check), as upper case with no spaces (`DE89370400440532013000`). A phone number is read in two forms only: the international form anywhere (`+`, then a country code that does not start with 0, 8 to 15 digits in all), or a number a cue word introduces: `tel`, `telephone`, `phone`, `call`, `text`, `sms`, `whatsapp`, `mobile` or `fax` (a whole word, any case, not glued to a letter or digit), then an optional `.` or `:`, then at most three plain words (ASCII letters, each with an optional `:` `.` or `,` after it, none of `order`, `ref`, `reference`, `invoice`, `booking`, `id`, `code`, `pin`, `account`, `acct`, `case`, `ticket`, `tracking`, `iban`, `date`) and white space, the number starting within 64 bytes of the cue, with 7 to 15 digits (so a `tel:` link is read too). Its digits are in groups with exactly one separator between two groups (a space, a no-break or thin space, `.` or `-`) and at most one group in parentheses, with or without a separator around it; a `(0)` after the first group is a trunk prefix and is left out of the digits. It is not one when the character before it is a letter, a digit, `/`, `#`, `_` or `+` (or a `,` `.` or `-` with a digit before it), when the character after it is a letter, a digit, `/`, `%`, `#` or `_` (or a `,` `.` or `-` with a digit after it), when its groups are a date or a span of years (three groups of 1–2, 1–2 and 4 digits or of 4, 1–2 and 1–2; two groups that are both years from 1900 to 2099), when it is two groups joined by a `.`, when it has more than 15 digits, or when any of its characters falls inside an amount or an IBAN read from the same text. It is kept as its digits, with a leading `+` when international (`+442079460958`, `4155550132`; leading zeros kept). A payment card number is 13 to 19 digits, written all in one or in groups with one separator between two groups, single spaces (or a no-break or thin space), single hyphens or single dots, the same all along, grouped as a card is printed (groups of four with a shorter or full last group, `4242 4242 4242 4242`, `4242-4242-4242-4242`, `4242.4242.4242.4242`, `4000 0000 0000 0000 006`, or four, six and five or four, `3782 822463 10005`, `3056 930902 5904`); a number spaced in groups may end after any group, so one followed by its expiry (`4242 4242 4242 4242 12/28`) is read, while one written with hyphens or dots runs to its last group (a fifth group or a dot and more digits after it make it none). Written with dots, a dot before it (`x.4242.4242.4242.4242`) or a `-`/`+` tag after it (`4242.4242.4242.4242-rc1`) is refused; a sentence's full stop after it is fine. It must pass the Luhn check and start with a known issuer's prefix at a length that issuer takes: Visa 4 (13, 16 or 19 digits), Mastercard 51 to 55 and 2221 to 2720 (16), American Express 34 and 37 (15), Discover 6011, 644 to 649 and 65 (16 to 19), JCB 3528 to 3589 (16 to 19), Diners Club 300 to 305, 36, 38 and 39 (14 to 19) and UnionPay 62 (16 to 19); Maestro's own prefixes (50, 56 to 69 outside those) are not read. It is not one when it is glued to a letter, a digit, `_`, `/` or `+` before it or to a letter, a digit, `_`, `/` or `%` after it, or to a `,` `.` or `-` that joins it to more digits, or when any of its digits fall in an amount, an IBAN or a phone number the same text holds, so an order number that fails the check, a date or a decimal number is not one. It is kept only as a hash of its digits (SHA-256 with a fixed prefix of its own, kept as `card:` and 64 hex digits), never the digits, in memory or in the database; a call's card number is hashed the same way to be compared, and the approval card names it by its last four digits only (`•••• 4242`), read from the call's own input. A bank routing number is a US ABA routing number or a UK sort code, read from text only where a label introduces it, so an order number, a zip code or a date is never one. A US ABA routing number is exactly nine digits, all in one or in three groups of three with single hyphens or single spaces (or a no-break or thin space), or single dots (US only; a dot before it or a `-`/`+` tag after it is refused), between them, the same both times (`021-000-021`, `021 000 021`, `021.000.021`), not followed by a fourth group, and not inside or glued to a longer run of digits (glued as a card number is, above), whose first two digits are 00 to 12, 21 to 32, 61 to 72 or 80 and which passes the ABA check (3 × (d1 + d4 + d7) + 7 × (d2 + d5 + d8) + (d3 + d6 + d9) a multiple of 10), with a label before it: `routing`, `ABA`, `RTN` or `transit number` (`transit no`, `transit num`), a whole word in any case (`routing` may run on, as in `routing_number` or `RoutingNumber`; `ABA` and `RTN` may not, so `database` and `abacus` are no label), ending at most 40 characters before the number with no digit between (`Routing 021000021, account 123456789` labels only the first number). A UK sort code is three pairs of digits with single hyphens or single spaces (or a no-break or thin space) between them, the same both times (`20-00-00`, `20 00 00`), not all zero, not glued to more digits and not followed by a fourth group, with a `sort code` label (`sort-code`, `sort_code`, `sortCode`) before it the same way; or with single dots (`20.00.00`, refused as a dotted US routing number is), only when the label stands right before it with nothing between but white space, `:`, `-`, `#`, `=`, quotes and the words `is`, `no` (`no.`) and `number` (`Sort code: 12.34.56`, `sort code is 12.34.56`), so a date after other words (`Sort code changed on 12.03.24`) is none. Neither is one when any of its digits fall in an amount, an IBAN or a phone number the same text holds. A routing number is kept only as a hash of its digits (SHA-256 with a fixed prefix of its own, kept as `routing:` and 64 hex digits), never the digits, in memory or in the database; a call's routing number is hashed the same way to be compared, and the approval card names it masked, a US routing number by its last three digits (`•••••• 021`) and a sort code by its last two pairs (`••-34-56`), read from the call's own input. Look-alike characters are read as ASCII first, as for amounts (every Unicode decimal digit, fullwidth letters, digits and signs). A separator used more than once groups thousands; with both `,` and `.` the last is the decimal point; one `,` or `.` before exactly three digits (with a first group of one to three digits, not all zeros) is kept in both readings (`1,250 EUR` → `EUR 1250.00` and `EUR 1.25`), and a number with spaces between groups in the whole reading and in the part next to the marker (`€22 500` → `EUR 22500.00` and `EUR 22.00`): the stricter way when it cannot be told. Bounds: at most 200 addresses, 100 amounts, 50 account numbers, 50 phone numbers, 50 card numbers and 50 routing numbers a response, 2000 addresses, 500 amounts, 200 account numbers, 200 phone numbers, 200 card numbers and 200 routing numbers a run (each kind counted on its own), 256 runs (the one seen longest ago goes first), 320 characters a token, 2,000,000 characters read; a token is forgotten a day after it was seen; never any page text but the tokens. The index is kept in the host's own database too (kv `core:stain-origins`, one row a run key with its tokens, sites and times and each kind's overflow sites; sealed like the person's other data, on this device only: never synced, left out of a `.minibackup` and skipped when a backup carries it, and in a namespace no app's `storage.kv` reaches), so a restart of Mini in the middle of a run keeps what it read: the rows are read back once, on the first read or send after the start, checked as strictly as the index keeps them (a token of at most 320 characters, a lower-case host for a site, a time no later than now, each kind within its run bound with what does not fit kept as that kind's overflow, at most 256 runs) and joined with what the run read since; each change is written through, and a token or run past a day is deleted on the next read or send and by the ten-minute housekeeping. A row is matched only for its own run key, exactly as in memory: the app the host verified from the caller's token and its run id (an Agent run resumed under the same run id after a restart is the same run), or the guest's agent id; naming a run or a task never widens what is matched. The one way a run takes in another's reads is its chat: the app that made an agent run names the chat it belongs to with the capability op `actions.invoke/stainChat {task, chat}` (`link_chat`, `Index::link`; only the app's own live run, its run id the `task`), and the host keeps the link with the app it verified from the caller's token and the workspace of the call itself, so a run can join only a chat of its own app in its own workspace; a guest has no chat. The run then starts with what every earlier run of that chat still keeps, each token with its own site and the time it was seen (forgotten a day after that), within the run's bounds (what does not fit is kept as that kind's overflow from its site, so it stains more, never less), and its row keeps the chat (`chat: [app, workspace, id]`, read back only when the app is the row key's own), so a follow-up after a restart takes them in too. A run that was linked before the rows could be read back takes them in when they are. `chat: null` takes a run out of its chat (allowed after it ended, joining is not): later runs take in nothing from it, and it keeps what it took in. The Agent names its run's chat at the start of every run, a sub-agent's root chat for a sub-agent, and none for a run walled in a Room, a private run or an Incognito one (Kin's `chatKinOfRun` rule), and takes a run that touched a private tab or went Incognito out of its chat at its end, so nothing crosses a Customs wall (`apps/agent/src/core/stain-chat.ts`). A chat id is a claim of the app, never of the model; a wrong one only marks more within the app's own runs. A bound never hides a token: when a response held more addresses than are kept (too many, a token too long, too much text, or the run is full), the site is remembered as having given more, and any address the run sends afterwards is stained from that site; when it held more amounts than are kept (too many, too much text, or the run's amounts are full), any amount the run sends afterwards in an amount field is; when it held more account numbers than are kept, any account number the run sends afterwards is; when it held more phone numbers than are kept, any phone number the run sends afterwards is; when it held more card numbers than are kept, any card number the run sends afterwards (in any string or a card field) is; when it held more routing numbers than are kept, any routing number the run sends afterwards (in labelled text or a routing or sort code field) is. Each overflow counts only for its own kind, so a page with many links does not stain a payment that carries no address, a page with many prices does not stain a send that carries no amount, and none of them stains a transfer that carries only an account number or a text message that carries only a phone number. The index is dropped the moment the lab is turned off, its rows in the database included (on the settings write, and again on the next read or send, which also deletes rows a start finds with the lab off; while that delete has not gone through, nothing is written), so turning it on again starts from nothing. The match: an `actions.invoke` by such an actor whose action's side effect is `external`, before any rule, mode or task yes is weighed, takes every string in its input (at most 128 levels deep), tokenizes it the same way for addresses, account numbers, phone numbers, card numbers and routing numbers, reads the amounts of its amount fields, the phone numbers of its phone fields, the card numbers of its card fields and the routing numbers of its routing and sort code fields, and looks them up in its own run's index. An account number matches anywhere in any string of the input, like an address (a mail's body that says "please pay DE89 3704 …" carries it), by its canonical form, so lower case and spaces make no difference; and a string in an account field (a key ending in `iban`, `account`, `accountNumber`, `accountNo` or `accountNr`, any case, `_` and `-` ignored: `iban`, `account`, `payee_account`, `bankAccountNo`) matches when it is the same valid IBAN once look-alikes are read as ASCII, it is upper-cased and its spaces, dashes and dots are taken out (`de89-3704-0044-0532-0130-00`). A phone number matches in any string of the input only in the forms the page scan reads (the international form, a cued number, a `tel:` link: a mail's body that says "please text +44 20 7946 0958" carries it, "my old number was 020 7946 0958" does not), and in a phone field: a key ending in `phone`, `tel`, `mobile`, `number`, `to`, `recipient`, `recipients`, `callee`, `sms` or `whatsapp` (any case, `_` and `-` ignored), whose string, once look-alikes are read as ASCII and a leading `tel:` is set aside, is as a whole one number of the page shapes with no cue needed (each part of it split by `,` or `;` on its own), or whose value is a whole JSON number of 7 to 15 digits, or a list of those. Two phone numbers are the same when their digits are equal, a number with no `+` having its leading zeros set aside (a trunk prefix, or the `00` that dials out); or, unless both have a `+`, when the shorter has at least 7 digits and the longer ends with it. So `+1 415-555-0132` and `(415) 555-0132` are the same, a page's `+44 20 7946 0958` matches a text to `020 7946 0958` or `0044 20 7946 0958`, and two numbers with a `+` match only when equal. Card numbers are matched like account numbers, in any string of the input in the shapes the page scan reads; and a value in a card field (a key ending in `card`, `cardNumber`, `cardNo`, `cardNum`, `ccNumber`, `ccNum` or `ccNo`, or a key that is `pan` or `cc` as a whole, any case, `_` and `-` ignored, so `creditCard`, `payment_card` and `cc_number` too but never `bcc`; and `number` in an object with an expiry or a security code beside it, a key starting with `exp` or holding `cvc` or `cvv`, or `csc`) matches when it is the same card number once look-alikes are read as ASCII and its spaces, dashes and dots are taken out, or a whole JSON number that is one. Routing numbers are matched in any string of the input where a label introduces them, in the shapes the page scan reads; and a value in a routing field (a key holding `routing`, or one that is `aba`, `abaNumber`, `abaNo`, `abaNum`, `rtn` or `rtnNumber` as a whole, or ends in `transitNumber`, any case, `_` and `-` ignored, so `routingNumber` and `bank_routing_number` too but never `abacus` or `database`) matches a US routing number, and a value in a sort code field (a key holding `sortCode`, so `sort_code` and `bankSortCode` too) a UK sort code, when it is the same number once look-alikes are read as ASCII and its spaces, dashes and dots are taken out, or a whole JSON number that is one (its leading zeros put back). Amounts are read only from amount fields, never from other text: a key `amount` or `price` (any case) anywhere in the input, `total` or `value` only in an object that has `currency` or `currencyCode` beside it, at the top level the keys the action declares in `card.cost.money` (`amountFrom`, with `currencyFrom` as its currency), and any string in the input that is as a whole one amount with its currency (`"€22"`, `"EUR 22.00"`). A number or a numeric string in an amount field takes the currency beside it: an ISO code of the list (any case) also matches the sign it may be written with (`USD` matches `$ 22.00`), a `$` or `¥` matches each of its currencies, and an amount with no currency, or with a currency field that is not one of the list, matches an indexed amount of any currency with the same value. The sign of a number is dropped, and a numeric string is read the same way as page text (both readings where ambiguous). Email addresses match exactly (ASCII lower case; a look-alike letter, a plus tag or a longer domain is another address). A link matches however it is written: scheme and host case, the default port, a sign-in part, percent escapes of plain ASCII, a trailing slash, and anything added after `?` or `#` are set aside, and a link under a page's link (a longer path) matches it too; an address written inside a link (`mailto`-style or percent-escaped) is read as an address. An input with more than 5000 tokens, or too large to read in full, counts as carrying what the run read. Two things are no stain, as in the Agent's own check (`stainFlag`, apps/agent/src/core/stain.ts): a `browser.navigate.*` call whose link is exactly one the page wrote, and content going back to the site it came from (an amount, an account number or a phone number too: a payment or a call whose `url` is the site that showed it). With a hit and no declared `stain`, the call is stained as if the caller had declared `{from: <the matched sites, in the order seen, at most 8>, to: <the call's site, or its where when that is a host; left out otherwise>}`, and `detail.stain` carries `foundBy: "host"` (a caller's `stain` that names `foundBy` is `bad_stain`). Everything above then holds: it asks, only Allow once and Don't allow, the org rule, the health check. A declared stain gains the matched sites (still at most 8), keeps its own, and gets no `foundBy`. A declared stain is never removed.
- The values the host names (moonshots.html#stain, "What it needs" 4; `found_values` in `crates/mini-host/src/stain_origins.rs`). A stain the host found by itself (`foundBy: "host"`, the call declared none) also lists the values it matched in `detail.stain.values`: `[{kind, value, at, from}]`, at most 8, in input order, and `detail.stain.more` (a count of at least 1) when it matched more; only with the Stain lab on. `kind` is `address` (an email address), `link`, `amount`, `iban`, `phone`, `card` or `routing`; `value` is the token as the index keeps it (`refunds@claims.example`, `EUR 22.00`, `DE89370400440532013000`, `+442079460958`), but a card number by its last four digits only (`•••• 4242`, read from the call's own input) and a routing number masked (`•••••• 021` or `••-34-56`, read the same way), never their digits or the hash the index keeps; `at` is the input path where the call carries it, keys joined by `.` and a list's place in brackets (`to`, `message.body`, `recipients[1]`, `payee[0].iban`; `input` for an input that is one string; `amount+fee` for a declared amount and fee that together make the page's amount), the first place it is found when it is in more than one; `from` is the sites (1 to 8) whose pages gave it, never the site the call goes back to. A value and a path longer than 120 characters are cut and end in `…`. The leaves of the input are read in order, each as the whole input is read (a field with its key, so a phone, account or amount field is read as one, with its object's `currency` or `currencyCode` and, at the top, the declared `card.cost.money` keys). A site whose tokens overflowed names no value (no token of it is known), so a stain may carry sites and no `values`; an input not read in full lists only the values found in it. The values are already in the input the person approves, so the list adds no new data; it is words only and never changes the offers, the note or whether the call asks. A declared stain gets no list (Mini's Agent lists its own values on its own card). A caller's `stain` that names `values` or `more` is `bad_stain`; a request made before the host listed values has none, and reads as before. A swap (`actions.invoke/swap`) drops the swapped address from the list (a swap takes only an address, so a card or routing number is never swapped) and keeps the other values and their sites as first named, so the list never names a site the stain does not (the list goes when nothing is left); Undo (`actions.invoke/unswap`) puts back the stain as it was asked, its list included. The shell's approval card (`ApprovalCardBody`, which the review dialog and the phone sheet draw) shows them under the stained line, one plain line each, "Marked: refunds@claims.example in to, from harbourferries.example", then "and 3 more"; no value is a link.
- What the index keeps, seen and forgotten by the person (Settings › Labs › Stain; `list`, `forget_kept`, `Index::kept` and `Index::forget_entry` in `crates/mini-host/src/stain_origins.rs`). `GET /api/v1/trust/stain-origins` → `{entries: [{id, kind, display, site, seenAt, overflowed}], more}` lists one entry for each token and site, whatever runs read it (`seenAt` the latest time any did), and one for each site and kind whose content held more than is kept (an overflow, `display: null`; an overflow of addresses is listed as `address` and covers links too). `kind` is a listed value's kind (`address`, `link`, `amount`, `iban`, `phone`, `card`, `routing`); `display` is the token as a stain lists it (cut to 120 characters); a card number is `••••` and a routing number `••••••`, since the index keeps only their hash and never their last digits: the hash is never listed, nor is any digit. `overflowed` says the entry's site held more of its kind than is kept, so any value of that kind the run sends is stained from it whatever the list holds. An `id` is the first 128 bits of a SHA-256 over a random key the index makes in memory (never in the database) and the entry's parts, so it names no token, a card's hash included, and is new after a restart. The list is sorted by site and then the latest seen first, at most 2000 entries with `more` counting the rest, and the rows in the database are read back first (a read that fails is an `internal` error, not an empty list). `POST /api/v1/trust/stain-origins/forget` takes `{id}` or `{all: true}` and nothing else (`invalid_input`, `reason: "bad_request"`) → `{forgotten}`. One entry is forgotten in every run that kept it: the token from that site, or that site's overflow of that kind; a run left with nothing goes. That includes the copies follow-up runs of a chat took in, so a later run of the chat does not bring it back. The rows of the runs it changed are written again and an emptied run's row is deleted at once; `{all: true}` empties the index and deletes every row, as turning the lab off does, and the index keeps recording after it. A write or delete that fails is tried again with the next change and by the ten-minute housekeeping; the index in memory is what is matched either way, so what was forgotten stains nothing from then on, and a restart does not bring it back. An id that names nothing kept is `not_found` with `reason: "not_kept"`; a forget of one entry before the rows could be read back is an `internal` error (it would be undone by the read). It logs `trust.stain_forgotten {all, count}` as the person, counts only. Both routes are the shell's alone (`Caller::need_shell`): an app, an agent run (the Agent itself included), a guest or the command line is `forbidden`, there is no capability op for either, and a read-only remote session is refused both, as for any route not on its list. With the Stain lab off both are `not_found`.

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

# Part 4: earned leash, host (spec step 9b)

The pure model is `crates/mini-host/src/leash.rs`, the twin of `ui/shell/src/state/leash.ts`. Both run the shared cases in `sdk/js/contract/leash-proposal.cases.json` (`maxLeash` for every kind and risk, and 69 proposal cases with their expected counters). The Rust test is `leash::tests::proposals_equal_the_shared_cases`, and the TS test is the "shared cases" block in `leash.test.ts`. Days in the cases are written as ISO dates (`2026-12-04`). The host writes them as "4 December" in UTC.

## Levels, read off the line

There is no leash field on `Rule`. The level comes from the rule and its rows in `leash_history`:

| Level | The line | Meaning |
|---|---|---|
| 3 | an `allow` rule | runs without asking |
| 2 | an `ask` rule with a standing `widened` row at level 2, a future `expiresAt` and an end at most 30 days after the widening | asks once per task. The card is narrowed to the task yes (primary) and Don't allow. The host still takes `allow_once`. |
| 1 | any other `ask` rule | asks every time |
| none | a `deny` rule, or a line that is not a local rule | none |

- **Ceilings:**
  - `max_leash(kind, risk)` follows the matrix: send, delete and share never reach 3, and pay, install and high risk earn nothing.
  - The source caps it: `you` 3, `guest` and `task` 2, the others 1.
  - A wildcard pattern (`*` or `?`) caps at 2 unless the kind is edit or guest.
  - A run line made in Settings (no request origin, no risk) counts as high risk.
  - An org ceiling (`limit_mode` below full, or `policy::high_risk`) means no proposal.
- **Proposals** are made only for local `ask` rules whose actor is `agent` or `external`, and only while the core setting `labs.leash` is `true`. **The default is `false`.** Shortening and expiry work whatever the setting. Widening happens only through the accept endpoint, which is the person's own act.
- **Earning:**
  - 3 clean uses propose level 2.
  - 8 clean uses propose level 3.
  - After a "Not now" or a rewind, 3 more clean uses are needed.
  - A run counts once per line, however many calls it makes. A further call in the same run is not a new use, unless the run has been flagged since, or something reset the streak.
- **Where uses come from:**
  - an allow line's `approvedBy: "rule:<id>"`
  - the yes the person gave on a request raised by an ask line (`detail.leash = { line, level }`), when the call then ran
  - calls covered by a task yes given on such a request
- **Flagged runs:** a stained call (Part 2) flags its task in kv `core:leash-flagged/<task>`. Uses in a flagged task are recorded with `flaggedRun: true` and do not count. While the last use is flagged, nothing is proposed.
- **What resets the streak:** a rewind, a strike (`struck`), a Deny on a request the line raised (`denied`) and `reported`. A "Not now" (`declined`) only cools. A strike never writes `declined`.

## Store

Migration v8 adds:

```sql
CREATE TABLE leash_history (id INTEGER PRIMARY KEY AUTOINCREMENT, line_id TEXT NOT NULL, at INTEGER NOT NULL,
  event TEXT NOT NULL, run_id TEXT, because TEXT, detail_json TEXT);
CREATE INDEX leash_history_line ON leash_history (line_id, at, id);
CREATE INDEX activity_task ON activity (task, kind);
```

- **`line_id`** is a trust line id (`rule:<id>` or `req:<id>`).
- **`event`** is one of `used`, `rewound`, `forgiven`, `proposed`, `widened`, `declined`, `shortened`, `expired`, `struck`, `denied` or `reported`.
- **The store API:**
  - `leash_apply(rule, rows)` changes the rule and appends its rows in one transaction. It refuses a `widened` row above level 1 on a rule with no `expiresAt` (`reason: "leash_needs_end"`).
  - `leash_append(rows)`
  - `leash_history(line_id)`
  - `activity_for_task(task, kind, limit)`
  - History keeps at most 500 rows per line.

## On `/trust` lines

Each local rule line carries `leash: LeashMeta` (`sdk/types`). Ask and deny rules are listed only with `GET /api/v1/trust?include=blocks`, so a level 1 or level 2 line appears there. Level 3 lines are allow lines and are listed by default.

```ts
interface LeashMeta {
  level: 1 | 2 | 3;
  since: number;               // when the line reached this level
  endsAt: number | null;       // = expiresAt at levels 2 and 3; null at level 1
  uses: number;                // since `since`
  rewinds: number; forgiven: number; cleanStreak: number;
  coolUntilClean?: number;     // absent when 0
  lastUseFlagged?: boolean;    // absent when false
  max: 1 | 2 | 3;              // the most this line could ever earn
  because?: string;            // the newest sentence saying why it is as it is
  proposal?: LeashMetaProposal; // only while labs.leash is on and the line has earned one
}
interface LeashMetaProposal {
  from: 1 | 2; to: 2 | 3; title: string; because: string;
  what: { text: string; sub?: string }; where: { text: string; sub?: string };
  cost: { text: string; sub?: string }; undo: { text: string; sub?: string };
  acceptLabel: string;         // "Widen for 30 days"; there is never an Always
  offeredAt: number; endsAt: number;
  counters: { uses: number; rewinds: number; forgiven: number; cleanStreak: number; streakSince: number | null;
              forgivenInStreak: number; coolUntilClean: number; lastUseFlagged: boolean };
}
```

A request raised by an ask line carries `detail.leash = { line: "rule:<id>", level: 1 | 2 }`. Every `action.invoke` activity row now also carries:
- `trustLine: "req:<id>"`, the task yes or once-yes that let the call run
- `leashLine: "rule:<id>"`, the ask line whose question was answered

These sit beside the existing `approvedBy`.

## Endpoints

These are shell only, and refused for a relay (phone) session or a surface token.

- **`POST /api/v1/trust/{lineId}/leash/accept`** with body `{ to?: 2 | 3, via?: "main" | "settings" | "ledger" | "requests" }` returns `{ line: TrustLine }`.
  - It widens one level: level 2 becomes `ask` with an end, and level 3 becomes `allow` with an end.
  - `expiresAt = now + min(the risk's longest end, 30 days)`, so it is never more than 30 days.
  - It writes a `widened` row with `detail { level, endsAt, wasEndsAt, via }` and `because: "You widened this to <phrase> on <day>. It ends <day>."`
  - It logs `leash.widened` with `{ line, level, expiresAt, via }` and emits `trust.changed` and `rules.changed`.
- **`POST /api/v1/trust/{lineId}/leash/decline`** with body `{ via? }` ("Not now") returns `{ line }`.
  - A line above level 1 whose end is more than 7 days away is cut to `now + 7 days`, with "Because you said not now, this ends <day> (was <day>)."
  - Otherwise it says "Because you said not now, Mini won't propose again until 3 more clean uses."
  - It writes `declined` and logs `leash.declined` with `{ line, expiresAt, was, via }`.
- **`POST /api/v1/trust/leash/rewound`** with body `{ task: string, actions?: string[] }` returns `{ shortened: string[], touched: string[] }`.
  - The shell reports a Replay rewind of a run's steps.
  - Apps report their own runs with the capability op `actions.invoke/rewound`, which takes the same body and reads only that app's calls.
  - The host reads which line approved each step from its own `action.invoke` rows (`approvedBy`, `trustLine`, `leashLine`). It never takes this from the caller.

Refusals (`error.detail.reason`):

| Reason | Error | When |
|---|---|---|
| `surface_not_allowed` | `forbidden` | `via` is anything but the four above (island, menubar, phone, lock, portal, run, dashboard, ...), or the call comes from a relay session or a surface token. An app token gets `forbidden` from `need_shell`. |
| `no_proposal` | `conflict` | proposals are off, not yet earned, cooling down, after a flagged run, under a ceiling, or decline with nothing proposed |
| `proposal_changed` | `conflict` | `to` is not what is proposed now |
| `not_a_leash_line` | `not_found` or `forbidden` | not a `rule:` line (`not_found`), or not a local rule for an `agent` or `external` actor (`forbidden`) |
| `bad_task` | `invalid_input` | an empty or over-long `task` |

## Shortening (on by default)

- **Rewind:**
  - An allow line, or a widened ask line, that approved a rewound step goes back to `ask` with no end. The `rewound` and `shortened` rows (`detail { level: 1, wasLevel, wasEndsAt }`) and the rule change are written in one transaction, with `because: "Because you rewound it on <day>, it asks every time again."` It logs `leash.shortened` with `{ line, from, run }` and is listed in `shortened`.
  - A task yes is struck (`revokedAt`), with the same rows and activity.
  - An ask line at level 1, a once-yes, or a step nobody approved changes nothing. The line's history only gets `rewound`, and the line is listed in `touched`.
- **Expiry:**
  - A widened line whose end passes goes back to `ask` with no end, without being deleted. A deleted ask rule in Full mode would let the action run unasked. The host writes `expired` with "Ended <day>. It asks every time again." and logs `leash.expired`.
  - A plain allow rule still ends as before.
- **Strike:** striking a rule line records `struck`.

## Activity kinds

| Kind | Detail |
|---|---|
| `leash.proposed` | `{ line, to, because }`, once per proposal |
| `leash.widened` | `{ line, level, expiresAt, via }` |
| `leash.declined` | `{ line, expiresAt, was, via }` |
| `leash.shortened` | `{ line, from?, run }` |
| `leash.expired` | `{ line, level, expiresAt }` |
| `trust.ended` | `{ line: "harness:<id>", harness, agent, struck, endsWith: "session" }`, written when a harness line ends with its agent's process, whether it was struck or ended on its own |

# Part 5: guests (spec step 11, sections 7, 5.6 and 6.1 to 6.5)

A guest is an external agent (Claude Code, Codex, any MCP client) that connects to Mini over MCP. It lists apps only until the person allows each pane. The code is `crates/mini-host/src/guest.rs`; the tests are `crates/mini-host/tests/guests.rs` and `crates/mini-mcp/tests/connect.rs`.

## Connect

`POST /api/v1/agents/connect` raises an `agent_connect` request, as before. Its card:

```ts
{
  v: 1, kind: "connect", risk: "medium", title: "Connect {agent} as a guest",
  who: { kind: "external", name: "{agent}" },
  what:  { text: "Connect {agent} as a guest", source: "mini" },
  where: { text: "Mini · lists apps only until you allow each pane", source: "mini" },
  cost:  { text: "Free", source: "mini" },
  undo:  { text: "Revoke any time", state: "undoable", source: "mini" },
  offers: [{ id: "deny", decision: "deny", label: "Don't connect" }, { id: "once", decision: "allow_once", label: "Connect", primary: true }]
}
```

- Only `allow_once` connects. `allow_always` is still taken from older shells and makes nothing lasting. Any other allow is refused with `invalid_input`, `reason: "connect_once"`.
- The connection itself is the only thing that lasts: the agent's token. It shows in `/trust` as a line of its own (below).

## A guest's call

- Guest calls reach the host as `POST /api/v1/actions/invoke` with the agent's external token, so the request has `via: "mcp"`. The MCP server sends the MCP session id as `task`.
- `InvokeRequest` gains `claim?: string`: what the agent says the call is for. The MCP server takes it from the tool call's `params._meta.reason`, as one line of at most 300 characters (`mini_mcp::MAX_CLAIM_CHARS`). The host keeps it on an asking request as `detail.claim` (cut to 300 again) and only for an external actor. Requests from an external actor also carry `detail.sessionStartedAt`, the first time the host saw that MCP session (kept in memory, at most 4096 sessions).
- The card of a guest's call into a pane:

```ts
{
  kind: "guest", who: { kind: "external", name: "{agent}" }, via: "mcp",
  title / what: { text: "Let {agent} edit in {Pane}" | "Let {agent} read in {Pane}", sub: "{action title}" },
  because: { text: "{agent} says: \"{claim}\"", by: "agent" },   // only when the call carried a claim (120 characters shown)
  guest: { agentId: "ag_…", pane: "Notes", pattern: "notes.*", verb: "edit" | "read", session?: "{MCP session}", sessionStartedAt?: number },
  offers: …   // the matrix: "O T A D" at low, "O T· A D" at medium, "O D" at high
}
```

- `read` is used when the action has no side effect or its verb reads. The shell shows the violet Guest badge "Guest · {agent} · via MCP", a "{agent} is waiting" line with the time left and how long the MCP session has run, and the because line as the agent's words.

## Pane scope

- "Always for this…" on a guest's card makes a pane scope, not a rule for the one action:

```ts
{
  actorKind: "external", actionPattern: "{appprefix}.*", where: "*" | "{place}", decision: "allow",
  scope: { kind: "project", id } | { kind: "workspace", id },   // the context the call came from
  kind: "guest", risk: "{the card's risk}", constraints: { agent: "ag_…" },
  expiresAt: now + 90 days (low) | 30 days (medium), createdFrom: { requestId, via }
}
```

- `constraints.agent` binds the rule to that one agent. Another agent's calls, and every caller that cannot name an agent, never match it.
- A pane scope covers a call only when all of these hold:
  - the call is not destructive;
  - the call's risk is no higher than the risk the scope was given at;
  - the call's kind is not send, pay, delete, share, install, credential or run.

  Any other call in the pane asks as before. So a pane scope never covers more than a card could have allowed for good.
- High risk never gets a lasting yes from a card (`lasting_needs_ledger`) and gets no task yes (`task_yes_not_offered`).
- `fullModeForGuests` is unchanged: it caps an org member whose role is `guest`, not an MCP guest.
- A task yes on a guest's card lasts for the MCP session (its `task`), within the usual 8-hour cap.

## On `/trust` lines

Guest lines carry three new fields:

```ts
via?: "mcp";
session?: { id: string; startedAt?: number; endsAt?: number };   // the MCP session the yes was given in
constraints?: { amountMax?: …, agent?: string };
```

- **The connection:**

```ts
{
  id: "agent:<agentId>", ref: { store: "agent", id: "<agentId>" }, source: "guest", decision: "allow",
  who: { kind: "external", name: "{agent}", id: "<agentId>" }, kind: "connect", action: "connect",
  where: "*", whereLabel: "Mini", scope: { kind: "everywhere", label: "Lists apps only until you allow each pane" },
  risk: "medium", givenAt, expiresAt: null, endsWith: "disconnect", revocable: "now",
  status: "active" | "revoked", lastUsedAt?: number, via: "mcp"
}
```

- **A pane scope** is a `rule:<id>` line with `source: "guest"`, `who: { kind: "external", name, id: "<agentId>" }`, `via: "mcp"`, `constraints.agent`, and the `session` the yes was given in (no `endsAt`: the scope outlives the session).
- **A task yes** given in an MCP session keeps `scope.kind: "task"`, with `scope.label: "This MCP session"`, `via: "mcp"` and `session: { id, startedAt, endsAt }`, where `endsAt` is the yes's own end.

## Strike and Disconnect

- **Striking a pane scope** (`POST /api/v1/trust/rule:<id>/revoke`) removes the rule as for any line. The session goes on, the token still works, and the next call in the pane asks. Restore puts the same rule back for the same agent.
- **Disconnect** is `DELETE /api/v1/agents/{id}`, or striking the `agent:<id>` line. Both:
  - delete the agent's tokens at once, so the next call gets 401;
  - mark the agent `revoked`;
  - keep the connection line struck for 30 days;
  - strike the agent's pane scopes;
  - log `agent.revoked` and emit `trust.changed`.
- A struck connection line cannot be restored: the call is refused with `conflict`, `reason: "agent_cannot_restore"`. The agent asks to connect again.

# Part 6: leftovers

This part covers the strike that ends a widening, forgive, renewing in place, bulk keep, ended lines and export. The code is in `crates/mini-host/src/trust.rs` and `crates/mini-host/src/leash.rs`. The tests are in `crates/mini-host/tests/trust.rs` and `tests/leash.rs`, with unit tests in `trust::tests`. None of these endpoints can widen what an agent may do without asking.

## A strike never loosens an ask line

In Full mode, a deleted `ask` rule lets its action run unasked, so a strike on an ask line never deletes the rule. `POST /api/v1/trust/rule:<id>/revoke` on a local rule works like this:

| The line | What the strike does | The response's `line.status` | Restore |
|---|---|---|---|
| level 2 (a widened `ask` rule) or level 3 that the leash widened (an `allow` rule with a standing `widened` row) | The rule goes back to `ask` with no end, under the same id. One `struck` row is written in the same transaction: `because: "You struck this on <day>. It asks every time again."`, `detail { level: 1, wasLevel, wasEndsAt, wasDecision }`. A tombstone `{ line, rule, revokedAt, until, kept: true }` is kept for 30 days. | `revoked` | It widens the line again, to its old level and its old end. It writes a `widened` row with `detail { level, endsAt, restored: true }` and "You restored this on <day>. It ends <day>." It is refused with `conflict`, `reason: "expired_while_struck"`, once that end has passed. It is refused with `conflict`, `reason: "changed_since_struck"`, if the rule was changed since (it is no longer the same narrowed `ask` rule at level 1), and that tombstone is dropped. |
| level 1 (a plain `ask` rule) | The rule stays exactly as it was. Only a `struck` row is written. | the line as it is (`active`) | Nothing to restore (`not_found`). |
| a plain `allow` rule | It is removed with a tombstone, as before. | `revoked` | As before. |
| a `deny` rule | Unchanged: it is removed with a tombstone. | `revoked` | As before. |

- While a kept tombstone stands, `/trust` lists the struck line (the narrowed rule's line is replaced by it), so the ledger row shows Restore.
- A `struck` row with a because sentence counts as an end for the level's `since`, like `shortened` and `expired`. A strike resets the streak, as before.
- **Expiry keeps ask rules too.** A local `ask` rule whose `expiresAt` passes, whether widened or not, keeps the rule with no end. It logs `trust.expired` with `kept: "ask"`. Only `allow` rules are deleted at their end.

## Forgive (spec 6.12)

`POST /api/v1/trust/{lineId}/leash/forgive` with body `{ at?: number, via?: "main" | "settings" | "ledger" | "requests" }` returns `{ line: TrustLine }`.

- It answers only from those four surfaces, and it is refused for a relay session or a surface token, as accept and decline are (`surface_not_allowed`).
- `at` names one rewind: the `at` of a `rewound` row, as listed in `leash.ticks`. When `at` is left out, the newest unforgiven rewind is used. A rewind that is already forgiven, or that does not exist, is refused with `conflict`, `reason: "no_rewind"`.
- It appends a `forgiven` row with `detail { of: <the rewind's at>, via }` and no because. It logs `leash.forgiven` with `{ line, of, via }` and emits `trust.changed`.
- A forgiven rewind counts as clean: it neither resets the streak nor cools. Forgiving changes no rule and no end. If the line has now earned a proposal (only while `labs.leash` is on), the proposal still waits for the person to accept it.

`LeashMeta` gains `ticks?: LeashTick[]`, the last 5 rewinds, oldest first, left out when there are none:

```ts
interface LeashTick { at: number; forgiven: boolean; run?: string }
```

## Renew in place

`POST /api/v1/trust/{lineId}/renew` with body `{ expiresInMs?: number, confirm?: string }` returns `{ line }`.
`POST /api/v1/trust/{lineId}/renew/preview` with body `{ expiresInMs? }` returns `{ sentence, needsConfirm, expiresAt, risk, kind }` and changes nothing.

- Both are shell only. Both are refused for a relay session or a surface token (`forbidden`, `reason: "surface_not_allowed"`).
- **What it renews:** a local `allow` rule for `agent` or `external`:
  - a live line, whose `expiresAt` is set in place;
  - a line that ended in the last 30 days (`ENDED_NS` tombstone), which comes back under the same id;
  - a line that ended while it was struck, which comes back under the same id.
- It keeps the line's id, its `constraints`, its scope and its use count (kv `core:trust-use`).
- **The end** has the same limits as a lasting yes:
  - The default and the longest end come from `expiry_for(risk)`: low 90 days, medium 30.
  - Where the line needs the ledger, they come from `ledger_expiry(risk)`: high 7 days by default and 30 at most. The line needs the ledger if it is send, pay, delete, share or install, if it is high risk, or if it carries an `amountMax`.
  - `expiresInMs` is clamped to the longest end.
  - A run line made in Settings with no risk counts as high.
- **Confirm:** where the line needs the ledger, `needsConfirm` is true, and `confirm` must be the preview's `sentence`. Otherwise the call is refused with `invalid_input`, `reason: "confirm_mismatch"`, with the host's sentence in `detail.sentence`.
- It logs `trust.renewed` with `{ line, expiresAt, was, via: "settings", kind, risk }` and emits `trust.changed` and `rules.changed`.

Refusals (`error.detail.reason`):

| Reason | Error | When |
|---|---|---|
| `not_renewable` | `invalid_input` | not a `rule:` line, not an `allow` rule, or not for `agent` or `external` |
| `renew_by_proposal` | `conflict` | a line the earned leash widened, or a struck widening: it renews only by a new proposal the person accepts |
| `use_restore` | `conflict` | a struck line whose end has not passed |
| `confirm_mismatch` | `invalid_input` | the sentence was not typed back where it is needed |
| `bad_expiry` | `invalid_input` | `expiresInMs` is zero or negative |
| none | `forbidden` | an org line |
| `gone` | `not_found` | no such line, or its tombstone is gone (the message stays "No such line."; a 404 with no reason is a host without the renew route) |

## Keep (bulk)

`POST /api/v1/trust/keep` with body `{ ids: string[], days?: number }` returns `{ kept: TrustLine[], skipped: { id, reason }[] }`.

- Shell only, and refused for a relay session or a surface token, as renew is.
- It takes 1 to 500 ids (`bad_ids`). `days` is 1 to 30 and defaults to 30 (`bad_days`).
- For each local `allow` rule with no end, it sets `expiresAt = now + min(days, the longest ledger end for its risk)` in place. Its id, constraints, scope and uses are kept.
- An id is skipped, never changed, with one of these reasons: `not_found`, `org_line`, `not_a_yes`, or `has_end` (it already has an end).
- It logs `trust.kept` with `{ line, expiresAt, legacy, via: "settings" }` for each line.

Keep only ever adds an end to a line that had none.

## Ended lines

`GET /api/v1/trust?include=ended` (comma-separated with `blocks`: `?include=blocks,ended`) also lists lines that ended in the last 30 days.

- The source is the `ENDED_NS` tombstones: allow rules that reached their end, and harness lines that ended with their agent's process, which now leave a tombstone `{ line, endedAt, until, struck }` too.
- An ended line has `status: "ended"`, `endedAt`, and `expiresAt` set to the end it reached (`endedAt` for a harness line). It has no `leash`.
- An id that is live again (renewed) is not listed twice.
- Ended lines come after the other lines, newest end first. The `blocks` filter applies to them too.

## Export

`GET /api/v1/trust/export` (shell only) returns:

```ts
{ format: "mini-trust.v1"; exportedAt: number; device: { name: string; os: string }; lines: TrustLine[] }
```

- It contains every line, blocks and ended lines included.
- `createdFrom.requestId` and `leash.proposal` are left out.
- Lines never carry inputs or previews.
- The ledger cuts the file to the lines on screen and adds each line's sentence. An older host (404) gets the shell's own file.

## Activity kinds

| Kind | Detail |
|---|---|
| `trust.renewed` | `{ line, expiresAt, was, via, kind, risk }` |
| `trust.kept` | `{ line, expiresAt, legacy, via }` |
| `leash.forgiven` | `{ line, of, via }` |
| `trust.expired` | as before, plus `kept: "ask"` when an ask rule stayed at its end |

# Part 7: the Portal's yes for a task, and the leash glyph (plan rows 12 and 9c)

An org admin may allow a request routed to them for the rest of its task, where the Mac's card offers that. This is spec 5.11's "Allow once, Allow for this task, Don't allow". An admin's decision still makes no rule (T7). The code is in `crates/mini-portal/src/service/admin.rs`, `crates/mini-host/src/policy.rs` (`admin_decision`, `admin_allow`) and `apps/portal/src/approvalCard.ts`. The tests are `crates/mini-portal/tests/agent_request_task.rs`, `crates/mini-host/tests/trust_surfaces.rs` and `apps/portal/src/approvalCard.test.ts` and `approvals-queue.test.ts`.

## Portal

- `agent_requests` gains `allowed_for TEXT NULL CHECK (allowed_for IN ('once','task'))`. The migration `agent_request_allowed_for` adds it with a hook (`ensure_columns`), so it runs again harmlessly. A request decided before it has no value, which the host reads as once.
- `POST /agent-requests/{id}/decide` with `{ decision, note? }`:

| `decision` | Stored | When |
|---|---|---|
| `allow`, `allow_once`, `approve` | `allowed`, `allowedFor: "once"` | always |
| `allow_always` (older clients) | `allowed`, `allowedFor: "once"` | always: an admin never makes a lasting line |
| `allow_task` | `allowed`, `allowedFor: "task"` | only when `detail.card.offers` has an offer with `id: "task"`, and the card is neither `blocked` nor flagged `injection` or `stained`. Otherwise `invalid_input` with `reason: "task_not_offered"`, and nothing is decided. |
| `deny`, `reject` | `denied`, no `allowedFor` | always |

- Requests carry `allowedFor` when they have one. The `agent_request.decide` audit row has it too.

## Host

- `route_to_admins` reads `request.allowedFor` with the status. `"allowed"` with `allowedFor: "task"` calls `admin_allow(…, task: true)`. Any other allowed answer is Allow once, as before.
- `admin_decision(request, task)`:
  - The decision is the `decision` of the task offer on the host's own stored card: `allow_task`, `allow_task_where` (T·, bound to `detail.bind`) or `allow_task_site`.
  - With no task offer, or a blocked card, it is `allow_once`. The Portal's answer never names a place or a decision.
- `admin_allow` decides as the org (`by: "org:<id>"`) through `decide_full`. Every limit on a person's task yes holds:
  - No task yes at high effective risk, or for pay or install.
  - No unbound yes for send, delete or share.
  - `allow_task_where` needs a task and a bind.
  - `allow_task` with no task is `allow_once`.
  - Every task yes ends after 8 hours.
  - If the host refuses the task yes, the admin's yes is `allow_once` for that one request.
- No rule and no grant is made (T7): a task yes is a request allowance.
- **The place of a routed call.** A call routed to the admins now carries its place (`detail.bind`) to the allowance check. Before, it carried none, because an admin's yes was only ever once for the exact input. A routed call is still covered only by an allowance the org decided for that routed request (`routed_to` and `decided_by` are both `org:<id>`). A person's own yes never covers it, and an org's yes never covers a call that is not routed.
- **`/trust`.** An admin's task yes is a `task` line like any other: it ends with its task or after 8 hours, and the person can strike it. Its `givenVia` and `createdFrom.via` are `"portal"` when the request has no `decidedVia` and was decided by `org:<id>`.

## The leash glyph in a pane header (shell only)

- The glyph reads `GET /api/v1/trust?include=blocks` and needs no new host field.
- **A line the leash touched:**
  - a level 2 ask line (`leash.level == 2`, `leash.endsAt` in the future);
  - or a level 3 allow line whose `leash.since` is later than its `givenAt`, with an end in the future (`accept` and Restore keep the rule's `created_at`, so `since` moves only when the leash widens it).
  - Struck, ended and org lines never count.
- **A line belongs to an app** when its `action` is one of the app's manifest action ids, or a `*` or `?` pattern that matches one. `cap:` lines never belong to an app.
- **What shows:** the widest touched line, and of those the one that ends soonest. Pressing it opens core Settings with `{ section: "agent", row: "trust", line }`.

