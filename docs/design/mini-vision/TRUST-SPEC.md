# Trust: the four-cell approval card and the Trust ledger (build spec)

Status: proposal, December 2026. Second pick from the agent area of the design hub (the first was the context rail). Design and plan only: nothing here is built. Mock: `trust-spec.html` (card builder, live ledger, matrix, build checklist). Concept pages: `agent.html#ledger`, `agent.html#guests`, `language.html` (shared parts), `command.html#island`, `mobile.html` (lock-screen approvals), `portal.html#touch`.

Costs are first guesses. File paths are real as of the commit this was written against; line numbers are left out on purpose.

## 1. Summary

Two small things that fix one trust gap.

1. **The four-cell card.** Every request for a yes, from any agent, on any surface, answers four questions in the same order: **What** will happen, **Where** it will happen, what it will **Cost**, and how to **Undo** it. The cells are facts Mini works out from the real call, never text the agent wrote about itself. Four buttons, offered by risk: **Allow once**, **Allow for this task**, **Always for this…**, **Don't allow**.
2. **The Trust ledger.** One list of every yes that is still alive: what it covers, where, who it was for, when it ends. Rules from "Always allow", per-task yeses, guest agents, a harness's own "always allow", and organisation lines all show up in it. Strike a line to revoke it. Every lasting yes has an expiry.

They ship in that order. The card is useful alone (PRs 1 to 4). The ledger needs the card's scope sentence and the host's expiry column (PRs 5 to 9).

## 2. The problem

- **Approvals are scattered and look different everywhere.** The in-thread card (`AskCard.tsx`), the shell dialog (`RequestReview`), the Requests page, the island, the menu bar, the phone and the Portal each show a different subset of the request. None shows Cost or Undo. The island and menu bar can allow a medium-risk request from a one-line summary.
- **"Always allow" is forgotten.** `allow_always` writes a rule that never expires, covers the exact action id anywhere (`where: "*"`), and is offered on every request kind except install and connect, including deletes and credential fills. The only UI that can narrow it (the Requests page, `LimitChoice`) defaults to "never expires". The shell dialog (`Overlays.tsx`) and the island send no limits at all.
- **Yeses live in five places** and no screen lists them: host `Rule` rows, host `Grant` rows, allowed `ApprovalRequest` rows that still cover a task, the agent app's per-chat `PermissionRule[]`, and what Claude Code, Codex and ACP agents keep for themselves after "Allow for this conversation".
- **A task-wide yes covers any input.** `allow_task` covers the action for any input within the task. For send, share and delete that means "to anyone", "everything".
- **Agent words can pass for Mini's words.** The harness requests show the agent's own title (`PermissionAsk.title`) as the question. A persuasive agent can write the card.

## 3. What exists today

### 3.1 Host (Rust)

| Piece | Where | What it does today |
| --- | --- | --- |
| `ApprovalRequest` | `crates/mini-contract/src/lib.rs`, mirrored in `sdk/types/index.ts` | `{id, kind, actor, appId?, action?, capability?, summary, detail, risk, status, decision?, limits, task?, createdAt, expiresAt, decidedBy?, decidedAt?, routedTo, answer?, via?}`. No cost, no undo. `detail` is free JSON. |
| `RequestKind` | same | `action`, `capability`, `credential`, `agent_connect`, `install`, `update`, `question`. |
| `Decision` | same | `allow_once`, `allow_task`, `allow_task_site`, `allow_always`, `answer`, `deny`. |
| `Risk` | same | `low`, `medium`, `high`. For actions: `risk_for(SideEffect)` in `dispatch.rs`: none/local to low, external to medium, destructive to high. For harness asks: `agent_permission` in `dispatch.rs`: kind read/search/think low, edit/delete/move/execute high, else medium. `mcp_client.rs`: stdio server high, HTTP server medium. |
| `Rule` | same | `{id, actorKind (user\|agent\|external\|any), actionPattern, where, decision, scope?, source ("local" or "org:<id>"), createdAt}`. No expiry, no constraints. |
| `Grant` | same | App capability grant. Has `expiresAt?` and `grantedBy` (`"request"` for an explicit always-allow). |
| Evaluation | `dispatch.rs`: `evaluate_with_mode`, `matching_rule_among` | Org rules beat local; then specificity; then stricter decision. A matching `allow` rule returns `Verdict::Allow` for any side effect, destructive included. Person's allow is set aside under an org ceiling (`set_aside_by_ceiling`). |
| Org policy | `crates/mini-host/src/policy.rs`: `high_risk`, `limit_mode`, `agent_domains` | `agent.highRisk` with `blocked`, `member` (asks even under an allow rule) or `admin` (routes to the org's admins). Precedent for "a rule cannot silence this". |
| `allow_always` | `dispatch.rs`: `decide_from` | Inserts `Rule{actionPattern: r.action or cap:..., where: "*" or the site when limits.where="site", source: "local"}`. `limits.expiresInMs` writes kv `core:rule-expiry/<ruleId>`; `live_rules` deletes expired rules silently. Also inserts a `Grant` for capability requests. An org admin's decision (`by = org:<id>`) goes through the same path and creates a **local** rule (needs a test and a decision, see 10.7). |
| `allow_task`, `allow_task_site` | `crates/mini-store/src/lib.rs`: `request_take_allowance_at` | The allowed request row itself is the line. Covers by actor, action, task (and host for `_site`), optional `limits.expiresInMs`. Ends on `end_task` (`dispatch.rs`, in-memory `ended_tasks`). No other cap. |
| `allow_once` | same | Bound to a SHA-256 of the canonical input the person saw, consumed compare-and-set, fresh for 1 hour. Keep as is. |
| Where/site | `dispatch.rs`: `where_for_action`, `site_for_action` | "Where" only from schema-declared keys (`url`, `href`, `path`, `cwd`, `domain`, `host`). Sets `detail.where`, `detail.whereKind` (`site` or `path`). |
| Request detail for actions | `dispatch.rs`, `Verdict::Ask` branch | `detail: {input, appName, actionTitle, sideEffect, where, whereKind, invocation, context}`, `summary: "<actor> wants to <title> (<app>)"` (an app by its name; `app_words.rs`), TTL `REQUEST_TTL_MS` 10 min. |
| Harness asks | `dispatch.rs`: `agent_permission`; `acp_turn.rs`: `PermissionAsk{title, kind, offered}`, `Permission{Once, Lasting, Refused, Unanswered}`, `chosen_option` | Request `detail.about` already says "A lasting choice is kept by the agent, not by Mini." Mini stores nothing. `allow_task`, `allow_task_site` and `allow_always` all collapse to `Lasting`. |
| Claude Code | `claude_runtime.rs`: `answer`, `lasting_rules`, `kind`, `label` | `can_use_tool` per call. Offers "Allow once", "Allow for this conversation" (only when Claude suggested rules), "Deny". Lasting rules get `destination: "session"` forced (process lifetime). Mini sees the structured `input` here but drops it before `PermissionAsk`. |
| Codex | `codex_runtime.rs`: `answer` | Read-only sandbox, `approvalPolicy: on-request`. Asks only for commands and file changes beyond the sandbox. Choices `accept`, `acceptForSession`, `decline`. |
| Pi | `pi_runtime.rs` | Started with `--no-tools`: nothing to ask. |
| Kept agents | `acp_session.rs`: `Sessions` | Idle 10 minutes, at most 4. `end_account` exists; ending one thread does not. |
| External (MCP) | `crates/mini-mcp/src/lib.rs`: `handle_text(actor, session, ...)` | The MCP session id is the invocation `task`, so "for this task" is the session. `via: "mcp"`. A call waits up to 2 minutes, then returns pending and the agent calls `mini_wait_request`. |
| Connect | `api.rs`: `agent_connect`, `revoke_agent` | `agent_connect` request (medium). Revoke deletes tokens and sets status `revoked`. |
| Rules API | `api.rs`: `list_rules`, `create_rule`, `update_rule`, `delete_rule`; event `rules.changed` | Org rules refuse edit and delete. Delete is hard. |
| Decide API | `api.rs`: `decide_request`; `DECIDE_SURFACES = menubar, island` | `limits {expiresInMs?, where?: "site"\|"any"}`. |
| Activity | `state.log` in `decide_from` | `request.decided` row with decision, actor, `by`, `decidedVia`. Calls note `approvedBy` (`"allowance"` or a request id), never a rule id. |
| Store tables | `crates/mini-store/src/lib.rs` | `rules`, `grants`, `requests`, `activity`, `kv`. |

### 3.2 Shell and apps (TypeScript)

| Piece | Where | What it does today |
| --- | --- | --- |
| Request dialog | `ui/shell/src/frame/Overlays.tsx`: `RequestReview`, `KIND_LABEL` | Title = `r.summary`, pill "{risk} risk", KV rows (Asked by, Action, Permission, Expires), raw JSON `detail`. Buttons: Deny, Allow once, Allow for this task (only when `r.task`), Always allow (all kinds but install and agent_connect). Sends no `limits`. |
| Requests page | `ui/shell/src/pages/requests/index.tsx`, `logic.ts`: `KIND_META`, `RISK_META`, `decisionsFor`, `buildLimits`, `LimitChoice`, `taskSite`, `siteOf` | Detail pane with a who-to-what chain, readable detail, optional expiry (15 min, 1 h, 1 day) and where (this site, anywhere). `decisionsFor(credential)` offers "Always allow here". `allow_task_site` offered as "Allow on {host} for this task". |
| Island and menu bar | `ui/shell/src/pages/island/NotchIsland.tsx`, `pages/menubar/GlanceSections.tsx`, `state/glanceModel.ts` (`inPlace`), `glanceBoot.ts` (`decide`) | Allow in place when `risk !== "high"` and kind is not credential, install, update, question or agent_connect. Allow sends `allow_once` with `via: "menubar"`; summary only. Presenting mode hides the summary. |
| In-thread card | `apps/agent/src/ui/AskCard.tsx`: `RequestCard`, `RISK`, `RiskPill`, `expiresIn`, `looksLikeSecret`; `askBridge.ts`: `reviewRequest` | "Allow {what}?", risk pill and one-line effect, diff, input preview, Review (opens the shell dialog; the Agent never decides), Deny and steer, Always say no in this chat. |
| Risk labels (agent app) | `AskCard.tsx` `RISK`, `apps/agent/src/core/permissions.ts` `classifyActionRisk` | `RiskClass`: `read` "Reads", `write_local` "Changes in Mini", `write_external` "Changes outside Mini", `send_publish` "Sends or publishes", `destructive` "Deletes", `credential` "Uses credentials". Pill kinds neutral, agent, warn, warn, danger, danger. |
| Agent-app rules | `apps/agent/src/core/types.ts`: `PermissionRule{id, actionPattern, inputPrefix?, host?, decision, scope: once\|run\|chat\|bot\|workspace, createdAt, note?}`; `permissions.ts`: `evaluatePermissionRules`, `derivePermissionRule`; `gate.ts`: `prepareToolCall`; `ui/Inspector.tsx` | Stored on the conversation. Only `ask` and `deny` bite: the header of `permissions.ts` says an `allow` never widens the mode and the host stays the enforcer. `derivePermissionRule` narrows to a folder or the command's first word (too broad for commands: `rm ` would match every rm). |
| Guard | `apps/agent/src/core/guard.ts` | Injection scan drops a run to Ask even from Full. First sensitive action per site asks (`allow_task_site`). |
| Rules settings | `ui/shell/src/pages/settings/AgentAccess.tsx`, `rules.ts` (`ACTOR_KINDS`, `validateRule`, `isOrgRule`, `ruleSource`, `orgName`), `core.ts` (`AGENT_MODES`) | Modes Ask/Full/Read and a rules table with add, edit, delete, org rules locked. Listens on `rulesTick`. |
| Connected agents | `ui/shell/src/pages/settings/Agents.tsx` | List, Revoke. |
| Client | `ui/shell/src/api/client.ts` | `rules`, `createRule`, `updateRule`, `deleteRule`, `requests`, `decide`, `agents`, `revokeAgent`. |
| Undo infrastructure | `apps/agent/src/core/snapshots.ts` (`SNAPSHOT_MAX_BYTES` 256 KiB, `isUnsafeSnapshot`), `rewind-files.ts`, `files.ts` (`PATH_WRITERS = {editor.write.v1}`, `x.create.v1` paired with `x.delete.v1`), `apps/files` checkpoints (`files.checkpoint.*`, 1 MiB) | Rewind restores files a run changed; there is no Trash in Files. |
| Redaction | `ui/shell/src/pages/common/redact.ts`, `looksLikeSecret` | Used by Activity and AskCard. |

### 3.3 Gaps the code shows

1. Two risk vocabularies (host low/medium/high, agent six classes) and no mapping between them.
2. `ApprovalRequest` and `ActionDef` carry nothing for Cost or Undo.
3. `allow_always` has no default expiry, no narrowing by default, no kind gating.
4. Task lines cover any input; ended tasks are an in-memory set.
5. Harness "lasting" answers are invisible to Mini and over-granted: `allow_task` becomes the agent's `allow_always` option (`chosen_option`, asserted in `crates/mini-host/tests/host.rs`).
6. `PermissionAsk` drops the structured input, so Mini cannot build cells for harness calls.
7. Expired rules vanish silently; nothing is logged.

## 4. What changes

- A shared **card payload** (`detail.card`) built by the host for every request, rendered by one component on every surface.
- A shared **risk and kind model** (`ActionKind` x `Risk`) that decides which buttons exist.
- Lasting yeses become **ledger lines**: they carry a scope sentence, a place, a source and a mandatory expiry. High-risk lasting yeses cannot be made from a card.
- A **read model** (`GET /api/v1/trust`) that merges the five stores, plus revoke and restore.
- The harness's own "always" becomes a visible, endable line (Mini ends the kept process).
- Nothing about `allow_once` binding, org policy, modes or who may decide changes.

## 5. The card

### 5.1 Anatomy

```
[ Who badge ]  Agent · Sends or publishes            [ risk edge: green / amber / red ]
Send an email to accounts@northwind.example          title
Because you asked: "send Northwind the over-budget note."     because line
What                Where                      Cost       Undo
1 email, 86 words   Mail · accounts@northwind  Free       ⚠ Can't be undone
                    .example                              It leaves your Mac
[ preview: subject, first lines, attachments ]
[ Don't allow ]  [ Allow once ]  [ Allow for this task ]  [ Always for this… ]
```

Cells are always What, Where, Cost, Undo, in that order, on every surface. A surface that cannot show all four cannot offer a yes at medium or high risk (section 5.7).

### 5.2 Payload

Built by the host (new `crates/mini-host/src/card.rs`), stored in `ApprovalRequest.detail.card`, so no schema migration. TypeScript in `sdk/types/index.ts`, Rust mirror in `mini-contract`.

```ts
export type ActionKind =
  | "send" | "pay" | "delete" | "edit" | "run" | "site" | "share" | "install" | "guest" // the nine in the matrix
  | "credential" | "connect" | "other";
export type UndoState = "undoable" | "partly" | "no" | "readonly";
export interface CardCell {
  text: string;            // headline: at most 6 words, at most 40 characters before middle-ellipsis
  sub?: string;            // one line, at most 80 characters; dropped in compact forms
  source: "mini" | "agent"; // who stated it. "agent" cells render a small "from Codex" tag
  unknown?: boolean;       // the fallback copy was used
}
export interface UndoCell extends CardCell { state: UndoState; until?: number /* ms epoch: undoable until */ }
export type OfferId = "once" | "task" | "always" | "deny";
export interface Offer {
  id: OfferId;
  decision: Decision;            // allow_once | allow_task | allow_task_site | allow_always | deny
  label: string;                 // exact copy, section 5.5
  bound?: string;                // place the yes will be bound to, in words ("northwind.example")
  primary?: boolean;
  defaultExpiryMs?: number;      // always only
  maxExpiryMs?: number;          // always only
}
export interface ApprovalCard {
  v: 1;
  kind: ActionKind;
  risk: Risk;                    // never lower than request.risk
  riskClass?: RiskClass;         // the Agent app's label, for the header
  title: string;
  because?: { text: string; by: "you" | "run" | "agent" | "org" };
  who: { kind: "agent" | "external" | "harness" | "app"; name: string; harness?: "claude" | "codex" | "acp" };
  what: CardCell; where: CardCell; cost: CardCell; undo: UndoCell;
  preview?: { kind: "text" | "diff" | "command" | "list" | "capabilities"; text: string; more?: number };
  offers: Offer[];               // computed by offersFor(kind, risk, flags), section 5.4
  blocked?: string;              // when set, only Don't allow exists (pay with no stated amount)
  flags: ("injection" | "outside_org" | "public" | "sudo" | "new_site" | "mixed_script" | "legacy_expired")[];
  via?: "mcp" | "cli" | "integration" | "phone";
  routedTo: string;              // "user" or "org:<id>"
  expiresAt: number;
}
```

Rules for the payload:

- **Mini states the cells.** `what`, `where`, `cost` and `undo` come from the action definition, the validated input and Mini's own stores. Agent-written text (an ACP `title`, Claude's tool `description`, a model's reasoning) can appear only in `because` (quoted, `by: "agent"`) and `preview`.
- **Harness cells.** When Mini can only see what the agent said, the cell is built from that text and marked `source: "agent"`.
- **Offers are decided by the host and pessimistically.** `offers` uses the host's risk and `undo.state` as the host knows it. The Agent app may display a better Undo (a checkpoint exists in its own store) but it cannot change `offers`.
- **Old rows.** A request with no `detail.card` (rows from before the change, and kinds the host did not build) is rendered by `cardFromLegacy(request)` in the shell: kind `other`, cells filled from `summary`, `detail.where` and `detail.appName`, Undo "Can't be undone" with `unknown: true`, offers `once` and `deny` only.

### 5.3 Risk and kind

One table maps both vocabularies. The host computes `Risk`; `RiskClass` stays the Agent app's header label.

| RiskClass (label) | Default Risk | Raised to high when |
| --- | --- | --- |
| `read` (Reads) | low | sealed content leaves via cli or mcp (`reads: "sealed"`) |
| `write_local` (Changes in Mini) | low | path is a system, dotfile or credential path |
| `write_external` (Changes outside Mini) | medium | command is not on the project-local list; site action is a submit, sign-in or purchase |
| `send_publish` (Sends or publishes) | medium | any recipient is not the person's own address or org domain, is unknown, or the target is public |
| `destructive` (Deletes) | high, medium for one item that is recoverable | permanent, more than 10 items, or outside the person's workspace folders |
| `credential` (Uses credentials) | high | always |

The displayed risk is `max(request.risk, mapped)`. Pay is always high. The host's `risk_for(SideEffect)` stays the floor.

`ActionKind` is chosen in this order: the action's declared `card.kind` (new optional manifest hint, 5.8), the words of the action id (`classifyActionRisk` word sets, reused), the request kind (`install`, `update`, `credential`, `agent_connect`), then `other`. Harness calls map from the agent's tool kind: execute to `run`, edit to `edit`, delete to `delete`, fetch to `site`, read/search to `site` or `edit` by tool name, else `other`.

Command risk (kind `run`): **low** = a single command from a short read-only list (`ls`, `cat`, `pwd`, `git status|log|diff|show`, `rg`, `head`, `tail`, `wc`), no shell metacharacters; **medium** = a project-local build or test command from a second list (`npm test`, `cargo test`, `pnpm lint` and similar) with no metacharacters beyond `&&`; **high** = everything else, including pipes into shells, `sudo`, `curl`, `ssh`, `rm`, `chmod`, redirects to files. Unknown is high.

### 5.4 Which buttons, by action kind and risk

Legend: **O** Allow once, **T** Allow for this task, **T·** Allow for this task bound to the place in the Where cell, **A** Always for this… (always bound, always expiring), **D** Don't allow. `-` means that risk cannot occur for the kind (the host raises or lowers it).

| Kind | Low | Medium | High |
| --- | --- | --- | --- |
| Send message | - | O T· D | O D |
| Pay | - | - | O D |
| Delete | - | O T· D | O D |
| Edit file | O T A D | O T· A D | O D |
| Run command | O T A D | O T· D | O D |
| Open site | O T· A D | O T· D | O D |
| Share data | - | O T· D | O D |
| Install | - | O D | O D |
| External agent enters a pane | O T A D | O T· A D | O D |

Other request kinds: **credential** (vault fill; high risk, but the agent never sees the value) O T· D, site-bound; **connect** (new guest agent) "Connect" and "Don't connect", nothing lasting beyond the connection itself, which is a ledger line; **update**: O D; **question**: unchanged (answered, not allowed).

Why these cells:

- **High risk gets only once-yeses.** A lasting yes at high risk is made in the ledger (section 6.8), with the scope typed out, an expiry of at most 30 days and a typed confirm. That breaks the muscle memory of clicking the biggest button.
- **Pay is never task-wide.** Pay and install never offer T or A from the card. A capped pay line ("up to £50 to Northwind Print, 7 days") is a ledger-created line (open question 10.2).
- **T· is not T.** For send, share, delete, open site and the medium rows, the task yes is bound: `allow_task_site` generalised to `allow_task_where` (alias kept), covering that action on that exact host, recipient domain or folder only (PR 6). The bound place is spoken on the button.
- **Always is only offered where undo or scope is bounded.** Edit and guest-pane and low-risk site can hold a lasting line. Send, pay and delete never offer Always at any risk, and neither do share, install or anything at high risk. From a card, a lasting line for those is not possible; at medium, send and delete still offer a bound task yes (T·), and a ledger-made line (6.8) is the only lasting form, at most 30 days.
- **Once is always there, and Deny is always there**, first in tab order for high risk.
- **Flags remove offers.** `injection` (the run was flagged by the guard, `guard.ts`): only O and D. `blocked`: only D. `legacy_expired` (the person's earlier yes expired): all offers stay but the card says so.

The same function, `offersFor(kind, risk, flags)`, lives in `ui/shell/src/state/trustModel.ts` (TS) and `card.rs` (Rust). A shared table test keeps them equal (PR 1 and PR 2). The matrix in `trust-spec.html` is generated from the same function and is the reference.

Small changes to the person's own lists (write one down, tick it off, plan it: `is_small_change`) are kind `edit`, so at low risk they can be allowed for the task; `other` stays once only. A task yes for a command is bound to that command with its arguments and folder, never to the folder.

Primary button: **Allow for this task** at low risk, **Allow once** at medium and high. Don't allow is never primary.

### 5.5 Copy

Exact labels: `Allow once`, `Allow for this task` (site-bound: `Allow {host} for this task`; place-bound: `Allow for this task, {place} only`), `Always for this…` (opens the scope sheet, 5.6), `Don't allow`. Harness cards swap the task label for `Allow for this conversation` (section 8). Guests use the same words; the card badge says Guest.

Rules:

1. **Title** is what will happen, imperative, sentence case, names the object, 60 characters at most, no question mark: "Send an email to accounts@northwind.example". Not "Allow sending?".
2. **Cells** are headlines of at most 6 words or 40 characters. A What that names the one thing it is about ("Delete a note: 'Old ideas'") is as long as a title, 60 characters. Details go in `sub` (80 characters) or the preview. Numbers are exact. Currency with its sign, and the code when two currencies appear.
3. **Where** names the pane or app and the object, never "here": "Mail · accounts@northwind.example", "Files · ~/Downloads/old", "Browser · tab 'Halden Inbox' (your identity)". Several recipients: first, then "+3 others", all in the preview.
4. **Domains and addresses** show the domain in bold. A name with mixed scripts or an `xn--` label is shown in its raw form with the flag `mixed_script`. Paths and addresses truncate in the middle so the filename or domain stays visible; the full value is in the title attribute and the preview.
5. **Because line**: one sentence starting with "Because", saying who decided and ending with a way out. Built-in agent: "Because you asked: '…'" quoting the person's own message that started the run (at most 90 characters), not the model's words. Org rule: "Because Halden Studio asks first for this." Agent claim from a harness or guest: `Claude Code says: "…"`, quieter style, never in Mini's voice.
6. **Preview** is the exact thing: command with its arguments, in monospace and never truncated (control characters shown as visible glyphs), diff for edits (`StepDiff`), message head for sends, for any other change what it writes as plain lines ("Amount: 450", "Date: 29 Dec 2026") with no ids and no keys of the input, capability sentences for installs (the same sentences as "What it can touch").
7. **No** exclamation marks, "Are you sure", "wants to", jargon (token, scope, grant, rule id). Secrets never appear: previews pass through `redact.ts`; a value that `looksLikeSecret` is replaced by "(looks like a secret, hidden)".
8. **Expiry** is spoken as a date and a duration: "until 2 January (30 days)".

### 5.6 The cells, per action kind

For each kind: exact content, then what to show when it is unknown. "Unknown" always means: say so, in the cell, and do not let it widen what is offered.

**Send message** (email, chat, post, webhook)
- What: "Send 1 email, 86 words". Add "+ 2 files" when there are attachments. Chat: "Post 1 message, 12 words". Webhook: "Send 1 request to {host}".
- Where: "{App} · {recipient}" ("Mail · accounts@northwind.example"). Multiple: "+N others". Outside the org domain: sub "Outside Halden Studio". Public post: "Anyone can read it".
- Cost: "Free". With files: "Free · sends 2 files, 1.1 MB".
- Undo: no, "Can't be undone", sub "It leaves your Mac". Exceptions: saved as draft is undoable; scheduled send is `partly` with `until`.
- Unknown: recipient missing or unparseable: Where "Recipient not shown" (red), offers O and D only.

**Pay**
- What: "Pay £1,240.00 to Northwind Print". The amount is mandatory.
- Where: "{wallet or account} · {merchant domain}".
- Cost: amount plus fee: "£1,240.00 + £0.40 fee". Fee from the action's declared field only.
- Undo: `partly`, "Refund request only", unless the action declares `no` (transfers, gift cards, crypto).
- Unknown: amount or currency not parseable: `blocked: "Mini won't let anything spend without a stated amount."` Only Don't allow. Cost "Amount not stated" (red).

**Delete**
- What: "Delete 214 files", "Delete a note: 'Q3 plan'". The name comes from what the same app told the agent about that id (`item_names.rs`); with none, sub "Mini can't tell which from here". A name changes the words and never the offers. Count exact; an unbounded glob says "Delete an unknown number of files" and sets `blocked` to once-only (O D).
- Where: "Files · ~/Downloads/old". Preview lists the first 8 and "and 206 more".
- Cost: "Free". Optional sub "Frees 1.2 GB".
- Undo: `no`, "Can't be undone". `partly`, "Can be brought back", when the app has an action that restores what this one deletes (`bills.delete` and `bills.restore`). `partly` when run checkpoints exist for some items ("3 of 214 have a checkpoint"). `undoable` only for an item the same run created in this task (its app has the paired delete), shown as "Undoable: it was made in this task".
- Unknown count or path: as above.

**Edit file**
- What: "Edit 3 lines in budget.test.js" (from `StepDiff` additions and deletions), "Create budget.test.js", "Replace budget.test.js".
- Where: "Editor · ~/Projects/mini-docs" (folder, not file). Notes: "Notes · Finance notebook".
- Cost: "Free".
- Undo: `undoable`, "Rewind restores it" when the Agent app holds a snapshot (path writer, under `SNAPSHOT_MAX_BYTES`, `existed`); `partly` for a file over the cap ("Too large to snapshot; the diff is kept"); `no` for harness edits ("Runs outside Mini's checkpoints").
- Unknown: no diff available (harness): What from the agent's title, `source: "agent"`.

**Run command**
- What: "Run: npm test". First 40 characters of the command; the full command is in the preview.
- Where: for the workspace's own commands how far they reach: "This workspace only", "This workspace and the internet", "This whole computer" (`docs/dev/COMMAND_SANDBOX.md`). Otherwise "Terminal · {cwd}", sub "On this Mac" (or the host for `ssh`). Flags: `sudo` (red chip "Runs as administrator"), network use ("Uses the network").
- Cost: "Free · up to {timeout}" from `ActionDef.timeoutMs` (default 30 s, max 10 min); otherwise "Free".
- Undo: `readonly` for the low list ("Read only"); otherwise `no`, "Can't be undone", sub "Commands can change anything on this Mac".
- Unknown: command not shown (harness gave no command): What "Run a command" (agent title), Where "Outside Mini", O and D only.

**Open site**
- What: "Open northwind.example", "Search the web for 'library hours'", "Click 'Submit' on northwind.example" (the words are the page's own, from the agent's last look at that tab), "Type in a field on northwind.example".
- Where: "Browser · tab 'Halden Inbox'", sub "Its own identity" or "Your identity" (a personal tab is a separate, high-risk read). Host in bold.
- Cost: "Free".
- Undo: navigation or read: `undoable`, "Close the tab"; a form submit, send, purchase: `no`, "Can't be undone".
- First action on a new site: flag `new_site`, sub "First time on this site in this task".

**Share data** (upload, public link, send files out, release sealed content over cli or mcp)
- What: "Share 12 files, 4.2 MB", "Make 'Q3 plan' public", "Release private chats to Claude Code".
- Where: "{App} · {recipient or host}"; link shares say "Anyone with the link".
- Cost: "Sends 4.2 MB off this Mac".
- Undo: `partly` for a link that can be turned off ("Link can be turned off; copies already taken can't be recalled"), else `no`, "Can't be undone".
- Unknown size: "Size not stated" in Cost; O D only.

**Install** (install, update, start an MCP server)
- What: "Install Atlas Notes 1.2", "Update Atlas Notes", "Start MCP server 'files' (runs a program on this Mac)".
- Where: "Library · this workspace" (the install scope), or "On this Mac" for a server.
- Cost: "Free".
- Undo: `undoable`, "Uninstall removes it and its data too" (HOST_API says uninstall deletes the app's data); MCP stdio server: `partly`, "Stopping it ends it; what it did stays".
- Preview: "What it can touch" sentences, new or wider ones first.

**External agent enters a pane** (guest knock; `via: mcp`)
- What: "Let Claude Code read in Notes", "Let Claude Code edit in Notes", "Connect Claude Code as a guest" (kind `connect`).
- Where: "Notes · Finance notebook", one pane only.
- Cost: "Free".
- Undo: `undoable`, "Closes when the task ends. Revoke any time", with `until` when the session has a timer ("Closes in 30 min").
- Badge: violet "Guest · Claude Code · via MCP". The pane's pane mark shows the knock.

When Cost cannot be computed and the kind's default is not "Free" (only `other` with an external side effect), the cell says "Not stated" with sub "Mini can't see what this costs", and offers stay as the matrix says for `other` (O D). The shell draws that cell only where money may be involved (a payment, or a request whose own words speak of money; `saysCost` in `state/trustModel.ts`), because elsewhere it told the person nothing.

### 5.7 Cost and Undo: how they are computed or declared

Both are computed by `card.rs` in this order; the first that answers wins.

**Cost**
1. Declared: new optional `ActionDef.card.cost` in the manifest: `{ money: {amountFrom, currencyFrom, feeFrom?} }`, `{ dataOut: true }`, or `{ free: true }`.
2. Derived from the input and kind: `dataOut` for share and send with attachments (sum of attachment sizes from the input, when declared); `timeoutMs` for run.
3. Kind default: "Free" for send, edit, delete, open site, run, install, guest. Never for pay (pay with no declaration blocks, 5.6) or `other` with an external effect ("Not stated").

**Undo**
1. Read class: `readonly`.
2. Declared: new optional `ActionDef.card.undo: {state, note?, windowMs?}`. App authors know best.
3. Derived from what Mini can see: path writer with an agent snapshot (undoable), `x.create.v1` paired with `x.delete.v1` (undoable for the creating run), Files checkpoint exists for the path (partly or undoable), a draft or scheduled item (`until`).
4. Kind default (the table in 5.6).
5. A change inside Mini that nothing above answers says `partly`, "May be possible to undo", sub "Mini can't be sure from here".
6. **Unknown collapses to `no`**: red "Can't be undone" with sub "Mini can't tell what this changes". The language page keeps three states; unknown is never shown as a fourth and never as blank. Open question 10.3 asks whether to add "Can't tell".

`readonly` shows "Read only" with a neutral dot. The four glyphs are `↺` undoable, `◐` partly, `⚠` can't be undone, `·` read only, always with the words; colour is never the only signal.

### 5.8 Manifest hints (additive)

```jsonc
// in an action of mini.app/v1, all optional
"card": {
  "kind": "pay",                                   // ActionKind
  "undo": { "state": "partly", "note": "Refund request only" },
  "cost": { "money": { "amountFrom": "amount", "currencyFrom": "currency", "feeFrom": "fee" } },
  "whereFrom": ["merchantUrl"]                     // extra declared keys for Where, same roles as url/path
}
```

Whether `ActionDef` rejects unknown fields was not checked (section 12); if it does, the field is added to the struct in `mini-contract` and `sdk/types`.

### 5.9 Buttons and the scope sheet

- **Allow once**: `allow_once`. Covers exactly the input shown (existing hash binding). Subtext on hover or in the sheet: "Covers exactly what you see."
- **Allow for this task**: `allow_task`, or `allow_task_where` when bound. Ends with the task (host cap 8 hours, new) or the MCP session.
- **Always for this…**: opens an inline sheet, not a menu. It shows the line as one sentence ("Let Claude Code edit files in ~/Projects/mini-docs, for 30 days.") with three chips: **Who** (this agent, this bot; never "anyone" from a card), **Where** (the exact place, or a parent folder or domain the host accepts as a prefix of the request's where), **Until** (1 day, 7 days, 30 days, 90 days, capped by risk, 6.4). Confirm button: `Allow always for this`. Sends `allow_always` with `limits {expiresInMs, whereValue, who}`.
- **Don't allow**: `deny`. The agent receives "The person refused this call." and Mini never retries silently. The card closes with an inline result line for 4 seconds ("Denied. Claude Code was told no.").

When a request is already covered by a ledger line there is no card. The run step gets a mark: "Allowed by your yes of 28 Nov" linking into the line (the mark language.html calls "the mark left after a permission"). The host puts `approvedBy: "rule:<id>"` in the call's activity detail.

### 5.10 Keyboard and screen reader

- The card is `role="group"` labelled by its title; the cells are a `<dl>` (`dt` What, Where, Cost, Undo), so a screen reader hears "What: Send 1 email, 86 words. Where: Mail, accounts@northwind.example. Cost: Free. Undo: Can't be undone, it leaves your Mac." Risk is also spoken ("High risk. Sends or publishes.").
- A new card never takes focus. A polite `role="status"` line says "{agent} is waiting for you to allow: {title}". The dialog (`Review`) takes focus and returns it to the opener on close (`focusReturn.ts`).
- Initial focus inside the dialog: **Don't allow** at high risk, the primary button at low and medium.
- Tab order: Don't allow, Allow once, Allow for this task, Always for this… (the safest first). Arrow keys do not move between buttons.
- Esc closes the dialog without deciding; the request stays waiting and the status line says so. There is no keyboard shortcut for a yes at medium or high risk. `Mod+Enter` keeps meaning "Review" in the thread card.
- **Click-through guard:** buttons that grant are disabled for 500 ms after the card mounts or its content changes (a request replaced under the pointer). Not an animation, so reduced motion keeps it.
- Undo state has glyph plus words; risk edge has a word label; dark and light tokens only (`--a-grn`, `--a-amb`, `--a-red`, `--a-ext`); 4.5:1 contrast checked by `ui/kit/src/contrast.test.ts`.
- Countdown ("Expires in 8 min") is `aria-hidden` text plus a `time` element; announcements fire at 1 minute left, once.

### 5.11 Where the card appears, and the compact forms

| Surface | Code today | Form | Buttons it may offer |
| --- | --- | --- | --- |
| In the thread | `AskCard.tsx` `RequestCard` | Compact: title, Who and risk label, What and Where lines, Undo glyph, Review. | Review only (the Agent app never decides). |
| Shell dialog (over the pane) | `Overlays.tsx` `RequestReview` | Full: four cells in a row (≥ 520 px), preview, all offers. | All offers from `card.offers`. |
| Requests page | `pages/requests/index.tsx` | Full inside the detail pane plus the who-to-what chain and `LimitChoice` replaced by the scope sheet. | All offers. |
| Island, menu bar | `NotchIsland.tsx`, `GlanceSections.tsx`, `glanceModel.ts` | Line form: line 1 "What → Where", line 2 "Cost · Undo glyph and word". Full card on expand. | Allow once and Don't allow, only when the line shows What, Where and Undo; otherwise Review. `inPlace` changes from "risk is not high" to "card present, risk is not high, every cell fits". Presenting mode hides everything but "Needs you". |
| Phone, lock screen | `mobile.html`, `apps/remote` | Stacked 2 x 2 (< 520 px). With details off the lock screen says only that something needs you and the button is Review. | Allow once (biometric) and Don't allow (never needs biometric). No lasting yes from a phone (S7). |
| Portal approvals | `apps/portal/src/sections/Approvals.tsx`, `policy.rs` `route_to_admins`, `redact.rs` | Full, plus "Asked by Ada on studio-mac", SLA countdown, redacted preview. | Allow once, Allow for this task, Don't allow. An admin never creates a line (org policy is how an org makes lasting rules). |
| Dashboard "Needs you" | `apps/dashboard` inline approvals; `GET /requests` gives apps summaries only | Title and risk only. | Don't allow, and "Open". No yes at medium or high (it cannot show four cells). |
| External agent (guest) | `mini_wait_request` text for the agent | Not a card. The agent's text says "waiting for approval in Mini", never repeats cells. | n/a |

Three forms: **Full** (≥ 520 px, four cells in a row), **Stacked** (2 x 2, phone and narrow panes), **Line** (island, menu bar, notification). A form may drop `sub` and the preview, never a cell.

## 6. The ledger

### 6.1 Sources

| `TrustSource` | Where the line comes from | Store behind it |
| --- | --- | --- |
| `you` | A yes the person made lasting: Always from a card, a rule made in Settings, a chat or bot rule from the Agent's Inspector | host `rules` rows; the agent app's `permissionRules` |
| `task` | `allow_task` and `allow_task_where` still alive | allowed `requests` rows |
| `harness` | Claude Code "Allow for this conversation", Codex `acceptForSession`, an ACP agent's `allow_always` | new in-memory registry on `HostState` (lines die with the process) |
| `guest` | A connected external agent, and per-pane scopes it was let into | `agents` (`agent_connect` allowed) and `rules` with `actorKind: "external"` |
| `org` | `Rule.source = "org:<id>"`, and `agent.highRisk` and `agent.domains` policy | `rules` rows and cached policy |
| `app` | A capability `Grant` whose `grantedBy` is `"request"` (install-time grants stay in Library) | `grants` rows |

Deny and ask lines are listed under a separate **Blocks** filter ("Always say no in this chat", org blocks). The default view is yeses only, because that is what silently accumulates.

### 6.2 Types

Fit the existing `Rule`, `Grant` and `PermissionRule`. Additions to existing types are optional fields.

```ts
// sdk/types/index.ts
export interface Rule {            // existing fields unchanged, plus:
  expiresAt?: number;              // replaces kv core:rule-expiry (migrated)
  constraints?: { amountMax?: { value: number; currency: string }; inputPrefix?: string };
  createdFrom?: { requestId?: string; runId?: string; via?: DecidedVia | "settings" };
  kind?: ActionKind;
  legacy?: boolean;                // made before expiries existed
}
export interface PermissionRule {  // apps/agent/src/core/types.ts, plus: expiresAt?: number
}
export type DecidedVia = "main" | "island" | "menubar" | "phone" | "portal";

export type TrustSource = "you" | "task" | "harness" | "guest" | "org" | "app";
export type TrustStatus = "active" | "expiring" | "expired" | "revoked" | "ended" | "overridden";

export interface TrustLine {
  id: string;                                   // "rule:<id>" | "req:<id>" | "grant:<id>" | "harness:<agent>:<n>" | "org:<ruleId>"
  ref: { store: "rule" | "chatrule" | "request" | "grant" | "harness" | "policy"; id: string };
  source: TrustSource;
  decision: "allow" | "ask" | "deny";
  who: { kind: "agent" | "external" | "harness" | "any"; name: string; id?: string };
  kind: ActionKind;
  action: string;                               // "mail.send.v1", "notes.*", "cap:vault.fill"
  sentence: string;                             // "Let Claude Code create notes in Finance notebook"
  where: string;                                // "*" or host, folder, recipient domain
  whereLabel: string;                           // "Finance notebook" or "Anywhere"
  constraints?: Rule["constraints"];
  scope: { kind: "everywhere" | "workspace" | "project" | "task" | "session" | "chat" | "bot"; id?: string; label: string };
  risk: Risk;
  givenAt: number;
  givenVia?: DecidedVia | "settings";
  expiresAt: number | null;                     // null: never (shown amber)
  endsWith?: "task" | "session" | "time";
  uses?: number;                                // from kv core:trust-use
  lastUsedAt?: number;
  revocable: "now" | "end-session" | "admin-only";
  locked?: { orgId: string; orgName: string };
  status: TrustStatus;
  revokedAt?: number;
  createdFrom?: { requestId?: string; runId?: string };
}
```

`sentence` is built by one function (`sentenceFor(line)` in `trustModel.ts`) from `who`, the kind's verb, the object and the place, so the same words appear on the card's scope sheet and in the ledger.

### 6.3 Sources of truth and the read model

New `crates/mini-host/src/trust.rs`: `GET /api/v1/trust?source=&status=&include=blocks`, assembled on read from the stores above (no new table for lines). It computes `status`, `sentence`, `uses` and `lastUsedAt`, orders org lines first then by soonest expiry, and returns at most 500 lines with a cursor. A `trust.changed` event (like `rules.changed`) wakes the shell; `AgentAccess.tsx` already watches `rulesTick`, so the same tick is reused.

### 6.4 Expiry defaults

| Line | Default | Longest from a card | Longest anywhere |
| --- | --- | --- | --- |
| Task (`task`, `guest` session) | until the task or MCP session ends | 8 hours (host cap, new) | 8 hours |
| Always, low risk | 90 days | 90 days | 90 days; "never" only from Settings with a typed confirm |
| Always, medium risk | 30 days | 30 days | 30 days |
| Always, high risk | none from a card | n/a | 7 days default, 30 days longest, ledger only |
| Harness (`harness`) | until the process ends (idle 10 min, at most 4 kept) | n/a | n/a |
| Org | until the org changes it | n/a | n/a |

Expiry warns 3 days ahead (status `expiring`, amber) and never renews on its own. A renewal reopens the scope sheet; it is not a one-click extend. When a covered call arrives after expiry the card carries the flag `legacy_expired` and the because line "Your earlier yes for this ended on 2 December."

### 6.5 Revoke

Strike is one press, no confirm, for an allow line (it only tightens). Lifting a block or removing an ask line is a normal confirm (it loosens).

| Line | What striking does | A running task |
| --- | --- | --- |
| `you` rule | Deletes the rule and writes a 30-day tombstone in kv `core:trust-revoked/<id>` holding the full line. `rules_revision` bumps, so `live_rules` stops applying it at the next call. | A call already executing finishes. The next gated call asks, and the card says "You struck your earlier yes for this." The run is not stopped. A request already waiting is unaffected. |
| `task` | Sets `detail.revokedAt` on the allowed request row; `request_take_allowance_at` skips it. | Same: the task continues, the next call asks. |
| `app` grant | `delete_grant` plus tombstone. | The app's next capability call is refused. |
| `guest` pane scope | Removes the rule. The MCP session continues; the agent's next call asks. | Same. "Disconnect" (existing `revoke_agent`) is a separate, stronger action in the line's menu. |
| `harness` | Ends the kept agent process (new `Sessions::end_thread` in `acp_session.rs`). If a turn is running the sheet offers **End after this turn** (default) and **End now**. | A turn ended now fails with "Mini ended this agent because you struck its permission." What it already did stays; Mini cannot undo it. |
| `org` | Not strikable. Shows "Set by Halden Studio" and a lock. No button. | n/a |

Admin decisions never create lines, and an admin cannot strike a person's lines.

### 6.6 Restore

Within 30 days a struck `you`, `guest` or `app` line has **Restore**: re-inserts the tombstoned rule or grant with its original id and expiry (a line whose expiry has passed shows "Expired while struck" and Renew instead). `task` lines restore while the task lives. `harness` lines cannot be restored (the process is gone): the row says "It will ask again." Restore changes nothing else.

### 6.7 Audit trail

Every change is an Activity row, no inputs stored:

- `trust.created` (rule or line made; `createdFrom.requestId`, `via`),
- `trust.used` (not per call: first use and a running count in kv `core:trust-use/<id>`; the call's own activity row carries `approvedBy: "rule:<id>"`),
- `trust.expired` (the sweep in `live_rules` tombstones instead of deleting silently and logs),
- `trust.revoked`, `trust.restored`, `trust.ended` (task or harness line ended).

`request.decided` rows keep the decision and `decidedVia`. The ledger line shows "Given on this Mac, from the island, 28 Nov 10:31" from `createdFrom.via` and `givenAt`.

### 6.8 Making a lasting yes in the ledger

"Add a line" in the ledger header opens the same scope sheet with every field typed out. It is the only way to make: a high-risk line, a capped pay line, or a never-expiring low-risk line. Rules: the action must be exact (no `*` for send, pay, delete, share, install), a place is required, expiry is required unless low and typed-confirmed, and the sentence is read back in the confirm button: `Allow Claude Code to send mail to northwind.example for 7 days`.

### 6.9 Org-locked lines

Org lines sit first, locked, with the org's name resolved by `orgName` and "Set by Halden Studio". They cannot be struck, edited or hidden. A person's allow line that an org policy overrides gets status `overridden` with the sentence "Halden Studio still asks first." (the `agent.highRisk` `member` behaviour) or "Blocked by Halden Studio". A line cannot lift an org ceiling (`set_aside_by_ceiling`).

### 6.10 Export

`GET /api/v1/trust/export` returns `mini-trust.v1` JSON: `{exportedAt, device, lines: TrustLine[]}`. Inputs and previews are not included; `where` values are. Menu: "Export lines…" saves a file. Org admins do not see the ledger; they see policy lines and Activity (open question 10.8).

### 6.11 Ledger UI

Lives in Settings, Agent and access, above the Rules table (`AgentAccess.tsx`). Rules stays as the pattern editor for power users under "Advanced: rules"; local allow rules appear in both. With a split pane open, the ledger opens as a sheet filtered to the focused pane's app.

Row: one sentence, place, then chips for Who, Source, Risk, "Given {date} on {surface}", "Used {n} times, last {date}", expiry. Actions: **Strike** (primary look) or **Restore**, a menu with Disconnect, Renew, Details, Export. Group by Who; filter by source and Blocks; sort by soonest expiry (default) or last used; search on sentence and place. At more than 50 lines the list virtualises.

States:

| State | What it shows |
| --- | --- |
| Empty | "No lasting yeses. Everything that can change something outside Mini asks." A link to how modes work. |
| Many | Group headers with counts, search, sort, "12 yeses, 3 end this week, 2 never end". |
| Expiring | Amber chip "Ends in 2 days"; a banner when any line ends within 3 days with Renew. |
| Expired | Greyed rows for 30 days: "Ended 2 Dec. It asks again." Renew opens the sheet. |
| Revoked | Struck-through sentence, "Struck 5 min ago", Restore for 30 days. |
| Never (legacy) | Amber "Made before yeses had an end date. Still right?" with Keep 30 days, Strike, and a bulk "Set all to 30 days". Nothing changes behaviour until the person acts. |
| Org | Locked lines first, lock icon, no button. |
| Harness only | A Pi row "Pi runs without tools. Nothing to allow." and a Codex row "Codex only asks beyond its sandbox, so reads and sandboxed commands never appear here." |
| Error | The standard `ErrorState` with retry (`pages/common/ui.tsx`). |

Strike announces through a `role="status"` line ("Struck: edit files in ~/Projects/mini-docs. Claude Code will ask next time. Restore"), and the Restore button keeps focus position.

### 6.12 Earned leash

Earned leash is the ledger's living edge: a lasting yes can grow, for a limited time, from the record of how it behaved. It is a *proposal engine on top of the ledger*, not a second permission system. It adds no new kind of line, no new decision and no new way to say yes. (Concept page: `agent.html#earned-leash`, formerly `#probation`; FLOWS LIB-10 uses "Probation" for app versions, which is unrelated.)

**What it may and may not do.**

- It never changes a leash by itself. It computes a *proposal*, a card the person accepts or refuses (rule 6). Nothing widens silently, ever.
- Every widened line has an end (rule 8). An earned widening is always 30 days, less than the 90-day low-risk default, and cannot be renewed except by a new proposal that the person accepts.
- It can only shorten on its own: a rewind, a refused card, an expiry, an org ceiling or a guard-flagged run. Every shortening writes the `because` sentence on the line.
- It never goes past the matrix (5.4). The ceiling for a kind and risk comes from the same table: `maxLeash(kind, risk)` is 3 if the cell has A, 2 if it has T or T· but no A, 1 otherwise. So send and delete stop at 2 (and only at medium), pay, install and anything high are 1 (no proposal at all), and "Always" is never what level 3 means for those kinds.

**Levels, as ledger lines.** The leash level is not a new field of truth; it is read off the line.

| Leash | What the person sees | The line it maps to |
| --- | --- | --- |
| 1, asks every time | The default; no widening | No line, or an existing `ask` rule |
| 2, asks once per task | The first call in a task asks; the yes is a task yes bound to the place (T·), so the rest of that task does not ask | A `you` line with `decision: "ask"` and `meta.leash = 2`, `expiresAt` = accepted + 30 days. The card for the first call offers only "Allow for this task, {place} only" and Deny |
| 3, runs without asking | Runs inside the place with no card; still shows in Replay | A `you` line with `decision: "allow"`, `meta.leash = 3`, `expiresAt` = accepted + 30 days, only where the matrix has A at that risk |

`harness` lines are excluded: Mini cannot bound or see where Claude Code, Codex or an ACP agent keeps its own lasting yes (section 8, open question 10.6), so it cannot honour an end date there. `org` lines are never proposed. `guest` and `task` lines can earn level 2 for the same session scope only.

**Data it needs** (one small table, beside `rules`):

```ts
// sdk/types/index.ts: optional, on TrustLine and Rule
export interface LeashMeta {
  level: 1 | 2 | 3;
  since: number;               // when the person accepted this level
  endsAt: number | null;       // mirrors expiresAt; null at level 1
  uses: number;                // from approvedBy "rule:<id>" (step 7), since `since`
  rewinds: number;             // Replay rewinds of a step this line allowed
  cleanStreak: number;         // uses since the last rewind, a forgiven rewind counts as clean
  coolUntilClean?: number;     // after "Not now": clean uses still needed before a new proposal
  proposal?: { to: 2 | 3; because: string; offeredAt: number };
}
export type LeashEvent = "used" | "rewound" | "forgiven" | "proposed" | "widened" | "declined" | "shortened" | "expired";
// leash_history(rule_id, at, event, run_id?, because?)   append-only; counters are derived from it
```

`uses` already exists (step 7). `rewinds` comes from the Replay checkpoint that already records every undo (`rewind-files.ts`, `snapshots.ts`): each rewound step carries the `approvedBy` of the call that made it, and a step approved by `rule:<id>` or a bound task yes appends `rewound` for that line. A rewind of a step nobody approved (a plain Allow once) does not touch any line.

**Pure function.** `leashProposal(line, history, maxLeash) -> Proposal | null` in `trustModel.ts` (twin in Rust, shared JSON fixture like `offersFor`). Level 1 to 2 needs `cleanStreak >= 3`; 2 to 3 needs `cleanStreak >= 8`; neither when `coolUntilClean > 0`, `maxLeash` is lower, the line is `overridden` by an org ceiling (rule 5), or the run that made the last use was flagged by the guard (rule 3). It returns the `because` sentence from the same counters ("Because the last 9 runs went clean, ..."), so the words and the numbers cannot disagree.

**Events.**

| Event | Effect on the line | Written to the ledger and Activity |
| --- | --- | --- |
| Proposal | None. A card waits in the ledger and on the Requests page: four cells (What: widen X to {level}; Where: the line's place; Cost: nothing; Undo: "Ends {date}; a rewind shortens it at once"), buttons "Widen for 30 days" and "Not now", never an Always | `leash.proposed` with the `because` |
| Accept | Level raised, `expiresAt` = now + 30 days (never longer), `since` = now | `leash.widened`: "You widened this to {level} on {date}. It ends {date}." |
| Not now | Level unchanged; `coolUntilClean` = 3; if the line is already widened its `expiresAt` becomes `min(expiresAt, now + 7 days)` | `leash.declined`: "Because you said not now, this ends {date} (was {date})." Never repeated for 3 clean uses |
| Rewind | Level 1 at once, `expiresAt` cleared (the rule becomes `ask` or is tombstoned for 30 days like a strike), `coolUntilClean` = 3 | `leash.shortened`: "Because you rewound it on {date}, it asks every time again." |
| Forgive | The red tick becomes a ring and counts as clean; it never widens anything | `leash.forgiven` |
| Expiry | Line ends per rule 8; the ledger shows "Ended {date}. It asks again." | `leash.expired`; counters persist, so Mini may propose again (the ledger's Renew is the same card) |

Strike (6.5) still works on any earned line and is instant; a strike writes no `declined` (you did not answer a proposal) and resets `cleanStreak`.

**Where it shows.** The ledger row gets the leash glyph (three beads), the end date in the existing expiry chip, and the `because` sentence under the line; proposals sit above the list as "1 proposal" cards. In a pane header the glyph is that app's leash, with the end date on hover and focus. Proposals appear only in the main window, the ledger and the Requests page (rule 7): never on the island, menu bar, phone or lock screen, and never inside a run.

**Privacy and org.** Counters live on the device. Admins see policy and Activity, not the ledger (open question 10.8). An org `limit_mode` or `agent.highRisk` ceiling hides the proposal (rule 5).

**Tests (steps 9b and 9c).** `leashProposal` table: streak 2 gives none, 3 gives level 2, 8 at level 2 gives level 3; send and delete never exceed 2; pay, install and anything high give none; `coolUntilClean` blocks; an org ceiling blocks; a flagged run does not count and blocks. A rewind of a step approved by the line shortens it in one transaction, with the `because` row; a rewind of a once-yes touches no line. Accept never sets `expiresAt` beyond 30 days; a line with `meta.leash` and no `expiresAt` is rejected by the host. Decline shortens a widened line to at most 7 days. An expired line asks again. No code path from a page, a file, an agent message or a guard-flagged run can accept a proposal.

## 7. External MCP agents (Guests)

- **Connect** is a card of kind `connect`: "Connect Claude Code as a guest", Where "Mini · lists apps only until you allow each pane" (what the tool list exposes after approval is unchanged), Undo "Revoke any time". Buttons: Connect, Don't connect. A line `guest` appears, with the token's status; Disconnect is the existing revoke.
- **Calls** arrive as ordinary host requests with `via: "mcp"` and `task = MCP session`. Same card, violet Guest badge, "Claude Code is waiting" and the request's own countdown (10 minutes; the agent sees a pending result after 2 minutes and keeps waiting with `mini_wait_request`).
- **Per-pane scope.** "Let Claude Code edit in Notes" is a rule: `actorKind: "external"`, pattern `notes.*`, `scope` the project or workspace. No new concept; it is a rule with a pane's app prefix. The card's Where names the pane; the pane mark shows the knock.
- **Revoke** on a pane scope removes the rule; the session continues and the next call asks.
- Guests can never be given a lasting yes at high risk from a card, and `fullModeForGuests` still applies.

## 8. Harness differences

| | Built-in loop | Claude Code | Codex | Pi | ACP agent | External MCP guest |
| --- | --- | --- | --- | --- | --- | --- |
| Who asks | Mini's dispatcher | Claude Code, per tool call (`can_use_tool`) | Codex, only past its read-only sandbox | nobody (`--no-tools`) | the agent, `session/request_permission` | the host, on each call |
| What Mini sees | the whole call | tool name and structured input (dropped today, kept in PR 10) | command or file-change request with reason | n/a | title, kind and option names | the whole call |
| Cells | all `source: mini` | derived from tool input, `source: mini` for What and Where; Cost "Not stated"; Undo "Can't be undone, outside Mini's checkpoints" | derived from command or paths; same | none | from the agent's title, `source: agent` | all `source: mini` |
| Task label | Allow for this task | **Allow for this conversation** (Claude's own wording) | **Allow for this conversation** | n/a | **Allow for this conversation** | Allow for this task (= session) |
| Lasting | host `Rule` or request | Claude's session-only rule, forced `destination: "session"` | `acceptForSession` | n/a | `allow_always` if offered, kept by the agent | host rule |
| Ledger line | `you` / `task` | `harness` | `harness` | static note | `harness` | `guest` / `you` |
| Revoke | rule delete | end the process | end the process | n/a | end the process | rule delete |
| Always from a card | by matrix | no: the harness has no Mini rule to write | no | n/a | no | by matrix |

Notes the card must state in words:

- **Claude Code and ACP:** "{Agent} keeps this until it exits or Mini ends it (idle 10 minutes)." The card cannot promise where an ACP agent stores an `allow_always`; the sub line says "Mini can't see where {agent} keeps this." If this proves unacceptable, open question 10.6 proposes mapping Lasting to `allow_once` for ACP.
- **Codex:** "Asked because it wants to go beyond its sandbox: {reason}". Mini never claims to see everything Codex does.
- **Pi:** nothing to ask; the ledger says so, which is the honest answer to "is Pi allowed to do things?".
- The shared kept session (`Session` in `acp_turn.rs`) already counts time waiting for the person as outside the 180 s turn limit; unchanged.
- A turn from any external harness is a step of kind `agent` in the built-in loop, not sent to Mini's own approval flow (AGENT_HARNESSES): unchanged. The harness request is the only approval that exists for those actions.

## 9. Safety rules that must never be relaxed

1. **Mini states the cells.** What, Where, Cost and Undo come from the real call. Agent text is quoted and labelled, never in Mini's voice. Harness cells say "from {agent}".
2. **Send, pay and delete ask unless a ledger line covers the exact scope.** Exact scope means the same action id (never `app.*` for these kinds) and the same place, and for pay an amount cap and a vendor. `derivePermissionRule`'s app-wide broadening and first-word command prefixes are never used for these kinds, or for run at medium or high.
3. **Never approve on a page's instruction.** Nothing a page, file, tool result, memory entry or agent message says can decide a request, create a line, or press a button. A run the guard flagged (`guard.ts`) is once-only: offers are O and D, a banner says "A page asked the agent to do this", and no lasting line can be made during that run.
4. **`allow_once` stays bound to the input shown** (SHA-256 of the canonical input, consumed once, fresh 1 hour).
5. **A yes never widens past policy.** Org deny and `blocked` win; `member` asks even under an allow line; a person's allow does not lift an org ceiling; the mode (`Read`, `Ask`) still applies. The ledger shows the override.
6. **Only the person decides, on the person's own surface.** The Agent app only opens the review (`request.review`); apps and agents cannot call decide; a typed "yes" in chat is not a decision. An admin's decision never creates a line on the person's device.
7. **No lasting yes from a surface that cannot show four cells or that is not the Mac's main window or Settings.** Island, menu bar, phone, lock screen, Dashboard and Portal offer once and deny at most (Portal also task).
8. **Every lasting yes has an end.** No card can make a "never" line; high risk lasting yes only in the ledger, at most 30 days.
9. **Unknown is pessimistic.** Unknown Undo shows as can't be undone; unknown Cost on pay blocks the card; unknown recipient or size limits offers to once.
10. **Strike is instant and needs no confirm for an allow line**, and restore changes nothing but that line.
11. **Click-through guard** of 500 ms on grant buttons; a new card never takes focus; Deny never needs biometrics or confirmation.
12. **Secrets never render.** Previews are redacted; credential cards show the site and item name, never the value; a value that looks like a secret is replaced.
13. **Hosts compare exactly** (`shop.example` does not cover `www.shop.example`), and lookalike names are shown raw.
14. **Mini does not retry a denied call**, and tells the agent why in plain words.

## 10. Open questions (Vinny's to decide)

1. **High-risk lasting yes.** Should it exist at all? This spec allows it only in the ledger, at most 30 days (7 default). Alternative: never, so high risk is always once.
2. **Capped pay lines.** "Up to £50 to Northwind Print for 7 days", ledger-made, with an amount cap checked by the host. In or out of v1?
3. **Unknown Undo.** Collapse to "Can't be undone" (this spec, keeps language.html's three states) or add a visible "Can't tell"?
4. **Expiry defaults.** 90 / 30 / 7 days and an 8 hour task cap. And is "never" allowed anywhere (this spec: low risk, Settings, typed confirm)?
5. **Legacy rules.** Nag only (this spec), or auto-expire after a grace period (60 days)?
6. **ACP persistence.** Mini cannot see where an ACP agent keeps `allow_always`. Accept with a plain warning (this spec), or map Lasting to `allow_once` for ACP agents (chattier, safer)?
7. **Admin decisions and local rules.** `decide_from` lets an org admin's `allow_always` create a local rule. Confirm this is unintended and forbid it.
8. **Org visibility.** Should admins ever see a member's ledger? This spec says no; they see policy and Activity.
9. **Phone.** Allow once only (this spec), or also Allow for this task from the lock screen?
10. **"Never for this…".** Should the card offer a persistent deny (a Block line) beside Don't allow? The Agent app has "Always say no in this chat" today.
11. **Where the ledger lives.** Settings only (this spec) or also a sidebar entry and a mac menu item?
12. **Because line source.** Quote the person's own message (this spec) or a Mini-written summary of the run's goal?
13. **Credential cards** keep O T· D (task, site-bound). Tighten to O D?

## 11. Implementation plan

Each step is one PR, behind no flag unless noted. "Tests" are what the PR must assert. Tests follow the repo's patterns: `*.test.ts` and `*.ui.test.ts` under `ui/shell/src`, `crates/mini-host/tests/{host,wave7_core,security}.rs`, `crates/mini-mcp/tests/connect.rs`.

| # | Step | Files | Tests assert |
| --- | --- | --- | --- |
| 1 | **Model, pure.** `ActionKind`, `ApprovalCard`, `Offer`, `TrustLine` types; `offersFor`, `expiryFor`, `sentenceFor`, `riskMap`, `cardFromLegacy`. | `sdk/types/index.ts`, new `ui/shell/src/state/trustModel.ts`, `trustModel.test.ts` | Matrix table equals section 5.4 exactly. Invariants: Once and Deny always present; high risk never has T or A; pay and install never T or A; send, pay and delete never have A at any risk; `injection` flag leaves only O D; `blocked` leaves only D; harness swaps the task label. `sentenceFor` is stable for each kind. |
| 2 | **Host card.** Build `detail.card` at `Verdict::Ask`; risk floor (`max`); Cost and Undo order (5.7); optional `ActionDef.card` hints. | new `crates/mini-host/src/card.rs`, `mini-contract` (hints, card struct), `dispatch.rs` | Notes create: low, undoable. Mail send: high, `no`. Pay without declared amount: `blocked`. Delete: `no`. Run `ls`: readonly; `curl x \| sh`: high. Unknown action: kind `other`, O D. `offersFor` in Rust equals the TS table (shared JSON fixture). Hash-bound `allow_once` unchanged. |
| 3 | **Card component and dialog.** One `ApprovalCard` (Full and Stacked), replaces the KV table in `RequestReview`; scope sheet stub; guard and focus rules. | new `ui/shell/src/frame/ApprovalCard.tsx` + css, `Overlays.tsx`, `ui/kit` if a shared piece is needed | Four cells in order inside a `dl`; undo glyph plus words; buttons per `offers`; initial focus Don't allow at high; grant buttons disabled for 500 ms after mount and after content change; Esc closes without deciding; legacy request renders with O D only. |
| 4 | **Thread, island, menu bar.** Compact and Line forms; `inPlace` requires a card and fitting cells; thread card shows What, Where, Undo. | `AskCard.tsx`, `NotchIsland.tsx`, `GlanceSections.tsx`, `glanceModel.ts`, tests beside them | Allow in place only for a card that shows What, Where, Undo and risk below high; Presenting hides; a legacy request shows Review only; the Agent app never calls decide. |
| 5 | **Host: lasting yeses with ends.** Rule columns `expires_at`, `constraints`, `meta`; migrate `core:rule-expiry`; `decide` limits `{expiresInMs, whereValue, who}` validated against the request; refuse `allow_always` for send, pay, delete, share, install, and for any high risk with `lasting_needs_ledger`; tombstone-on-expiry plus `trust.expired` log; default expiries by risk. | `crates/mini-store/src/lib.rs` (migration), `dispatch.rs` (`decide_from`, `live_rules`), `api.rs`, `mini-contract` | Always on a medium edit gets `expires_at` = 30 days; on a high delete is `invalid_input`; `whereValue` must be the request's place or a parent; an expired rule no longer applies and leaves an Activity row; migrated kv expiries preserved; existing rules without expiry keep working and are `legacy`. |
| 6 | **Bound task yes and caps.** `allow_task_where` (alias `allow_task_site`) for site, path and recipient; 8 hour cap; revoked flag. | `dispatch.rs`, `mini-store` `request_take_allowance_at`, `commands`, sdk types | Task yes for `northwind.example` does not cover `other.example`; a path-bound yes covers children only; past 8 hours it asks; `allow_task_site` still works; ended task asks. |
| 7 | **Trust read model.** `GET /api/v1/trust`, `trust.changed`, `uses` and `lastUsedAt` (`approvedBy: "rule:<id>"`), org lines, grants, task lines, chat rules, guests. | new `crates/mini-host/src/trust.rs`, `api.rs`, `ui/shell/src/api/client.ts` | Merge of every source; org lines first and locked; status `expiring` at 3 days; blocks excluded by default; chat rule `ask` and `deny` listed under blocks. |
| 8 | **Revoke, restore, add line.** `POST /trust/{id}/revoke`, `/restore`, `POST /trust/lines`; tombstones; task `revokedAt`; ledger-only high-risk creation with typed confirm. | `trust.rs`, `api.rs`, `mini-store` | Strike then the next invoke asks; a running tool call is not interrupted; restore covers again; restore after expiry refuses; org line refuses; admin decision creates no line; ledger-made high line is at most 30 days. |
| 9 | **Ledger UI.** `TrustLedger.tsx` and `trustLogic.ts` above Rules in Agent and access; states of 6.11; strike and restore announcements; export. | `ui/shell/src/pages/settings/TrustLedger.tsx`, `AgentAccess.tsx`, `settingsUi` | Group, sort, search; never-line is amber with Keep and Strike; org row has no button; Strike shows the status message and Restore; empty state copy; export has no inputs. |
| 9b | **Earned leash, host.** `leash_history` table; counters from `approvedBy` and from Replay rewinds; pure `leashProposal` (TS and Rust with a shared fixture); `maxLeash` from the 5.4 matrix; accept and decline endpoints (`POST /trust/{id}/leash/accept`, `/decline`) that only the main window and Settings may call; rewind, decline and expiry shortening; guard-flagged runs excluded. | `crates/mini-store/src/lib.rs`, new `crates/mini-host/src/leash.rs`, `trust.rs`, `api.rs`, `rewind-files.ts` (emit the rewound step's `approvedBy`), `trustModel.ts` | Proposal table in 6.12; a widened line always has `expiresAt` <= 30 days; send and delete never reach level 3 and pay and install get no proposal; a rewind of a step the line approved shortens it with a `because` row, a rewind of a once-yes touches nothing; decline caps a widened line at 7 days; the proposal endpoints refuse `decidedVia` island, menubar, phone, portal; no proposal while the run is flagged. |
| 9c | **Earned leash, ledger and card.** Proposal card (four cells, "Widen for 30 days", "Not now"), `because` line and leash glyph on ledger rows and pane headers, "1 proposal" strip, forgive tick; Renew reuses the card. | `ui/shell/src/pages/settings/TrustLedger.tsx`, `trustLogic.ts`, `ApprovalCard.tsx`, pane header glyph | The card has no Always and no button that widens beyond 30 days; the end date is on the row and the chip; a rewind changes the row at once and announces it; a proposal is never shown on the island or phone; the because sentence equals the counters; strike on an earned line writes no `declined`. |
| 10 | **Harness integration.** `PermissionAsk` gains `tool`, `input`, `cwd`; Claude and Codex fill them; `agent_permission` builds the card with `source: agent`; Lasting records a `harness` line; `Sessions::end_thread`; relabel to "for this conversation". | `acp_turn.rs`, `claude_runtime.rs`, `codex_runtime.rs`, `dispatch.rs`, `acp_session.rs`, `env.rs`, `host.rs` tests | Lasting creates a harness line that dies with the process; strike ends the session (after turn or now); Claude's rules keep `destination: "session"`; Pi has no ask and the ledger says so; the existing `host.rs` expectations (`allow_task` maps to the agent's always) change to the new labels. |
| 11 | **Guests.** Connect card, per-pane scope rules, `via` tag, session timer on the line; `guest` lines. | `api.rs` (`agent_connect`), `crates/mini-mcp`, `Agents.tsx`, ledger | Connect shows kind `connect`; a pane scope is an `external` rule `notes.*`; strike leaves the session and asks next call; Disconnect still revokes the token. |
| 12 | **Surfaces.** Phone and lock-screen forms, `DECIDE_SURFACES += phone`, Portal card and no-line rule, Dashboard title-only. | `apps/remote`, `apps/portal`, `apps/dashboard`, `api.rs`, `glanceBoot.ts` | Phone offers once and deny only; biometric on allow, not on deny; Portal admin decision creates no rule; Dashboard cannot allow at medium or high. |
| 13 | **Migration, nudge, docs.** Legacy banner and bulk 30 days; update CONTRACT § 4, HOST_API (rules, requests, trust), EXTERNAL_AGENTS, AGENT_HARNESSES; the "mark left after a permission" on covered steps. | `TrustLedger.tsx`, `AskCard.tsx`, docs | Existing rules unchanged in effect until acted on; covered step shows the mark and opens the line. |

PRs 1 to 4 are the card; the first useful release is PR 3. PRs 5 to 9 are the ledger. PRs 9b and 9c (Earned leash, section 6.12) come after the ledger exists and add nothing to the card. PR 10 should not wait for 9: the harness invisible-yes gap is the worst one.

## 12. What could not be verified

- No browser, no build and no test run: nothing here was opened in a browser, no Rust or TypeScript was compiled, and no test was run. Contrast, focus order and screen reader behaviour are design intent.
- Whether `ActionDef` (and the manifest schema) tolerates the new `card` hint before it is added to the struct.
- Whether Claude Code honours the forced `destination: "session"`, and where an ACP agent stores an `allow_always`. The code says "kept for this process only" for Claude; ACP persistence is the agent's.
- That `ended_tasks` (in-memory) is the only task-end signal; a host restart clears it, which is harmless for run ids but unchecked.
- The org admin path (`decide_from` creating a local rule) was read, not exercised.
- `inPlace` and island Allow semantics were read in code, not driven.
- The address-ownership, command-allowlist and own-address rules need real data (connected Mail accounts, org domains) that this review did not inspect.
