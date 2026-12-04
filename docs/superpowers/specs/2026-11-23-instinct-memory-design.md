# Instinct-style memory for the Agent: design and plan

Date: 2026-11-23. Branch: `instinct-memory`. Owner instruction (in chat, 2026-11-23): copy everything Instinct's memory
does, including the two pieces first proposed as non-goals (the markdown file store with history, and nightly edits
that apply on their own). All phases approved up front.

Sources: <https://supermemory.ai/blog/reverse-engineering-instinct-memory/> (a teardown by probing, not Instinct's
code), <https://docs.aside.com/help/memory> (Aside's public help page; says nothing about internals).

## 1. Intent

Instinct's memory, as reverse-engineered: memory is a tree of markdown files with history; a background job (about
once every 24 hours) reorganises it; the model reads it with list / read / grep / history tools and keyword search
over per-file aliases; every turn carries a derived one-pager about the person. Aside documents memories from
browsing, chats and tasks, 30 / 90 / never retention, and an Overview / History / Configure screen.

Mini already has memory v2 (`apps/agent/src/core/memory/`): typed scoped items, BM25 recall, proposals, retention,
fading, refusal of secrets, the Memory sheet, an eval harness. This work adds what Instinct has and Mini lacks.

## 2. Goals

1. Aliases on items, indexed for recall (Instinct's answer to paraphrase).
2. A Dream pass: at most once per 24 hours, one model call, that merges duplicates, rewrites, generalises, adds
   aliases, tags what an item is about, and retires incidental items. It applies its changes (owner instruction;
   replaces D18's "proposals only"), every change is logged and one Undo reverses a whole pass.
3. A one-pager per scope, written by the Dream pass, injected every turn under a token cap, with a deterministic
   fallback when there is no fresh one.
4. Daily and weekly digests of finished tasks, so single episodes can expire.
5. Memory as a markdown file tree in Instinct's layout with a commit history, and one read-only model tool to
   list, read, grep and inspect history.
6. Sheet: aliases, a Files tab, a History tab with Undo per Dream pass, a "Tidy now" button.

## 3. Non-goals and anti-goals

- No vector search (Instinct has none; MEM12 stays optional).
- The model keeps its `remember` / `forget` tools (D17). Instinct's memory is read-only to the agent; Mini's is not.
- Anti-goal: a forgotten item surviving anywhere (one-pager, digest, file history). Forgetting must stay complete.
- Anti-goal: person-wide memory text persisted in workspace storage (D19). Each store keeps its own derived data.
- Anti-goal: the Dream pass destroying information. It may add, supersede, edit (with `before` kept) and fade. It
  never deletes, never touches pinned items, and never rewrites, merges or retires what the person typed.

## 4. Constraint found during research (changes phase 6)

Instinct stores real files in a real git repository. In Mini today:

- the Agent's `host.fs` grant is read-only on `${workspace}` (`apps/agent/manifest.json`), there is no app-private
  data folder, and `host.git` has no `init`;
- memory is listed as sealed at rest (`docs/design/data-protection.md`), and a git repository would keep forgotten
  items in its objects.

So the file tree and its history live in sealed kv (phase 5): same layout, same front matter, same tools, same
"commit" history, and forgetting scrubs history. A plain-text copy in a real git repository on disk (phase 6) needs
the Agent's file grant widened to read-write for every install and puts memory on disk unencrypted; it is not built
without a separate, explicit yes from the owner.

## 5. Approaches considered

| Approach | Trade-off | Verdict |
|---|---|---|
| A. Replace the kv store with files in git | Literal copy. Rewrites the engine, loses sealing, person scope and the forgetting guarantee, needs new host permissions. | Rejected |
| B. Keep the engine; add aliases, Dream, one-pager, digests; render the store as a versioned markdown tree inside kv with read tools | Same behaviour for the model and the person, keeps every existing guarantee, incremental. Not readable by outside tools. | Chosen |
| C. B plus a one-way plain-text mirror in a real git repository | Adds outside readability. Needs the permission change and breaks sealing for the mirrored copy. | Phase 6, held |

## 6. Design

All new code is in `apps/agent/src/core/memory/` unless said otherwise. Pure modules take no platform.

### 6.1 Item fields (types.ts)

```ts
/** Other words someone might search this by (8 at most, 40 characters each). Indexed, never shown to the model as text. */
aliases?: string[];
/** What the item is about: files group by it. */
about?: { kind: "person" | "org" | "decision"; name: string };
/** A roll-up of finished tasks. `parts` is the source of `text`, so one part can be removed and the text rebuilt. */
digest?: { period: "day" | "week"; from: number; to: number; parts: { id: string; chats: string[]; text: string }[] };
```

`SaveRequest` gains `aliases?` and `about?`. `LogEntry` gains `run?: string` (the Dream pass that made it) and the
ops `"alias" | "retire" | "digest"`. `Shard` gains `dreamedAt?: number` and
`page?: { text: string; at: number; by: "dream"; basis: Record<string, number> }` (`basis`: item id to `updatedAt`).

### 6.2 Aliases (phase 1)

- `helpers.ts`: `cleanAliases(raw: unknown): string[]` (trim, lower-case, de-duplicate, drop ones already in the
  text's content words, cap 8 x 40, pass each through the same secret / sensitive screen as text).
- `engine.ts`: `make` and `save` carry aliases; a "same" duplicate merges new aliases into the existing item;
  `rank` indexes `text + detail + aliases`; `locate` also matches an exact alias.
- `actions.ts` + manifest `agent.memory.remember.v1`: optional `aliases` and `about`.
- Eval: new fixtures and metrics `alias.r3` (floor 0.9) and `alias.hardR3` (floor 0.8, the synonym questions keyword search alone misses) with baseline entries in the same commit.

### 6.3 Dream pass (phase 2)

Pure `dream.ts`:

```ts
export type DreamOp =
  | { op: "merge"; ids: string[]; text: string; aliases?: string[] }          // new item supersedes ids
  | { op: "rewrite"; id: string; text: string; aliases?: string[]; why?: string } // edit, `before` kept
  | { op: "generalise"; from: string[]; text: string; type: "preference" | "fact" | "procedure" } // new item via save()
  | { op: "alias"; id: string; aliases: string[] }
  | { op: "about"; id: string; about: { kind: "person" | "org" | "decision"; name: string } }
  | { op: "retire"; id: string; why?: string };                                 // fades to dormant
export interface DreamPlan { ops: DreamOp[]; pages: Partial<Record<"person" | "workspace" | "project", string>> }
export function dreamPrompt(items: MemoryItem[], cfg: MemoryConfig, now: number): { system: string; user: string; ids: string[] }
export function parseDream(raw: string): DreamPlan            // tolerant JSON extraction; unknown ops dropped
export function vetDream(plan: DreamPlan, items: MemoryItem[], cfg: MemoryConfig): { ops: DreamOp[]; dropped: { op: DreamOp; why: string }[] }
```

`vetDream` rules (deterministic, tested): ids must exist, be active and be in the prompt; no op on pinned items;
`merge` / `rewrite` / `retire` only on items whose author is `agent`, `dream` or `import`, never on digests;
`merge` needs 2+ ids of one type in one shard and a text whose content words overlap the sources (`overlap` >= 0.5
against the union); `rewrite` text must overlap the old text >= 0.4 unless it is a dated correction of a
conflicting pair; every text and alias passes `screen()` from `safety.ts`; at most `dreamMaxOps` (25) ops.
Item text is fenced in the prompt and labelled as data, as in `inject.ts`.

Engine (`engine.ts`): `dreamDue(ctx)`, `dreamApply(ops, pages, ctx, run)` (inside `serial`; writes log entries with
`by: "dream"`, `run`; `generalise` goes through `save()` as author `dream` so D17 rules apply; sets `dreamedAt` and
`page`), `undoRun(run, ctx)` (reverses that run's entries newest first), `dreamRuns(ctx)` for the sheet.

Orchestration `dream-run.ts`: `runDream(engine, platform, ctx, cfg, o)`: returns early unless due (24 h per
workspace context) or `o.force`; rolls digests (6.5); builds the prompt under `dreamInputTokens` (12,000) by
retention score; one `platform.complete` call capped at `dreamOutputTokens` (2,000); parse, vet, then apply when
`cfg.dream === "apply"`, or save each op as a proposal when `"propose"`; records a history commit (6.6). A failed
or absent model still rolls digests and commits. Never throws into a run.

Triggers: after a finished run in `core/loop.ts` beside `recordTask` (skipped for dry runs, sub-agents, memory
off); "Tidy now" in the sheet (`force`); a daily host schedule if the existing `schedule` capability supports an
app-level entry without new host work (otherwise recorded as not done).

Settings: `memoryDream` (`apply` default | `propose` | `off`), `memoryDreamModel` (empty: the chat's model).

### 6.4 One-pager (phase 3)

`onepager.ts`: `pageValid(shard)`: the stored page is used only while every id in `basis` still exists, is not
superseded, and has the same `updatedAt`; otherwise it is ignored (so an edit or a forget drops it at read time,
whatever code path made the change). `composePage(items, cfg, now)`: the deterministic fallback (top facts by
retention score, recent digests and tasks). `pageBlock(pages, items, cfg)`: `<memory kind="profile" as-of="...">`
under `onePagerTokens` (default 1,200; setting `memoryOnePagerTokens`, 0 turns it off). Instinct's is about 4,250
tokens; Mini's default is smaller because every turn pays for it.

`inject.ts` / `context-review.ts`: with a valid model-written page the core block lists pinned items only and the
page follows; without one the core block is unchanged and the fallback page adds what it does not list. Pages
never include proposed, dormant or superseded items.

### 6.5 Digests (phase 4)

`digest.ts` (pure): `rollDigests(shard, cfg, now)`: for each finished calendar day with episodes and no digest,
one `episode` item with `digest.period = "day"`; for each finished ISO week with daily digests, one weekly item.
Text is rendered from `parts` only. Daily digests expire after `keptDays` (90), weekly after `digestWeeklyDays`
(365). `dropParts(shard, ids, chatId?)`: when the person removes an episode or deletes a chat, its parts leave
every digest, the text is re-rendered, and an empty digest is deleted. Called from `remove`, `forget`, `clear` and
`forgetChat`. The Dream pass may not rewrite digests.

### 6.6 File tree and history (phase 5)

`files.ts` (pure): `renderTree(items, pages, ctx, now): { path: string; text: string; ids: string[] }[]`.

| Path | From |
|---|---|
| `README.md` | index of folders with counts |
| `profile.md` | the one-pager(s) |
| `entities/people/<slug>.md`, `entities/orgs/<slug>.md` | items grouped by `about` |
| `knowledge/facts/`, `knowledge/preferences/`, `knowledge/procedures/` | one file per item |
| `knowledge/decisions/<slug>.md` | items with `about.kind === "decision"` |
| `comms/chats/<chat>.md` | episodes by chat |
| `timeline/daily/YYYY-MM-DD.md`, `timeline/weekly/YYYY-Www.md` | digests |
| `workstreams/active/<project>.md`, `workstreams/completed/<project>.md` | project-scope items; completed when nothing was used or changed for 30 days |

Each file has front matter (`id`, `type`, `scope`, `aliases`, `updated`, `links`) and `[[id]]` links (replaced /
conflicting / digest parts / same `about`). Paths are slugs of our own text; never a way to read outside the tree.

`history.ts`: commits `{ id, at, by, message, run?, changes: { itemId, path, op: "add" | "edit" | "remove", before?, after? }[] }`,
kept per store (`mem2.hist` in kv, and in the person store for person items), newest 150, under 400,000 bytes.
`commit()` diffs the current items against a stored head (`itemId -> text hash + path`). `scrub(ids)` removes a
forgotten item's entries and texts from every commit. Commits are made by the Dream pass and by a checkpoint
before it (changes since the last commit, attributed by the engine log).

Model tool `agent.memory.files.v1` (read-only, `sideEffect: "none"`): `op: "list" | "read" | "grep" | "log" | "show"`
with `path`, `pattern` (plain text or a safe subset: case-insensitive substring, `|` alternatives), `commit`,
`limit`. Added to `OWN_TOOLS`, the manifest, and a worker handler; dropped when memory is off.

### 6.7 Sheet

`MemorySheet.tsx`: aliases under an item, a "Tidied" pill for author `dream`, tabs "Files" (tree and file text) and
"History" (commits, with "Undo this tidy" on Dream passes), and "Tidy now". Controller methods run on the
view-side engine, as the sheet does today.

## 7. Phases (each commit touches five files or fewer; typecheck and memory tests green before the next)

| Phase | Commits |
|---|---|
| 1 Aliases | 1a types, helpers, engine, actions, memory.test · 1b inject, manifest, MemorySheet · 1c eval fixtures, run, baseline |
| 2 Dream | 2a types, config, dream.ts, dream.test · 2b engine (apply / undoRun / due), dream-run.ts, tests · 2c loop trigger, settings, manifest |
| 3 One-pager | 3a onepager.ts, inject, context-review, tests · 3b dream writes pages, config / manifest setting, eval check |
| 4 Digests | 4a digest.ts, types, engine hooks, tests · 4b dream-run rolls digests, eval `forgetting` additions |
| 5 Files | 5a files.ts, history.ts, tests · 5b engine / dream-run commits and scrub, tests · 5c tool: actions, tools.ts, manifest, worker, tests |
| 6 Sheet + docs | 6a controller, uiState, MemorySheet, css, tests · 6b DECISIONS (new rows replacing D18), research doc § 5, PUNCHLIST PL-57, PARITY_PLAN |
| Held | plain-text git mirror on disk (section 4) |

Verification per commit: `pnpm --filter @mini-app/agent typecheck`,
`pnpm --filter @mini-app/agent exec vitest run test/memory.test.ts test/memory-eval` plus the new test files; the
full `pnpm --filter @mini-app/agent test` at the end of each phase. No ESLint is configured in this repository.

## 8. Calls made without asking

- Default Dream mode is `apply` (owner instruction); `propose` and `off` remain as settings.
- One-pager default 1,200 tokens, not Instinct's 4,250.
- Decisions are an `about.kind`, not a fifth item type, to avoid changing every per-type table.
- The Dream pass never edits person-typed or pinned items, and never deletes.
- Phase 6's on-disk mirror is held for an explicit yes (section 4).
