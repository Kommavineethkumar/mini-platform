# Collaborative SDK and platform accessibility (design)

Date: 2026-11-14. Status: **built** (SDK, host proxy, portal rooms; see `collaboration-framework.md` for what came next). Companion to `portal-collaboration-and-pm.md` (roles, scope tree) and `portal-realtime-and-gateway.md` (org event feed, snapshots).

## 0. Summary

1. **`mini.collab` / `createCollabRoom`** (`sdk/js/src/collab.ts`, types in `sdk/types/collab.ts`): a small room API any app can opt into. A room is a keyed map of entries plus a separate arrangement map, synced by last-writer-wins per entry on a server sequence number. No CRDT library, no new dependency.
2. **Scope is resolved, not chosen.** The shell tells the app which scope it is in (`personal` | `workspace` | `project`) and the person's effective role. Personal rooms live in `mini.kv` and never leave the device; team rooms go through the host to the portal.
3. **Guards on both sides.** The SDK throws a typed `CollabPermissionError` before any I/O; the portal enforces the same rule and its `403` maps to the same error.
4. **Accessibility is one shell-wide system**: one announcer, one command table for arrangement, one status pill, one set of CSS rules for forced colours and reduced motion.

### 0.1 What the inspection found (facts this design rests on)

| Fact | Where | Consequence |
| --- | --- | --- |
| Bridge envelopes are `{mini: 1, type, id?, re?}`; `Bridge.request` matches replies by `re`. | `sdk/js/src/protocol.ts`, `bridge.ts` | New messages reuse this; no protocol bump. |
| `InitInfo.context` is `{account?, org?, workspace, project?}`; no role is sent to apps. | `protocol.ts`, `sdk/types/index.ts:248` | Add an optional `collab` field to `init` and a `collab.scope` push. |
| The shell already has roles: `OrgNode`, `WorkspaceNode`, `ProjectNode` each carry `role: string`. | `sdk/types/index.ts:346-348`, `store.contexts` | Role resolution is a pure function over data the shell already holds. |
| Served roles: org `owner, admin, approver, developer, member, guest`; workspace `admin, member`; project `manager, member`. **`viewer` does not exist.** | `apps/portal/src/perms.ts:3`, collab doc § 1.1 | `viewer` is a new role value; needs a portal change (§ 9, D1). |
| `mini.kv` is `get/set/delete/list(key, expectedWorkspace?)` over capability `storage.kv`, with workspace-guarded variants. | `sdk/js/src/caps.ts:15-28` | Personal storage uses the guarded variants. |
| App iframes are sandboxed without same-origin (opaque origin; shell posts with `"*"`). | `ui/shell/src/frame/bridge.ts` `post` | **`BroadcastChannel` opened inside an app frame cannot reach other frames.** The shell must own the channel and relay (§ 4.3). |
| Portal events reach apps as host events `portal.invalidate` / `portal.event` / `portal.resync`. | `apps/teamboard/src/live.ts` | Team rooms subscribe the same way with a new `collab.*` event family. |
| The portal has no generic per-app shared state store. Snapshots are read-only, ≤ 512 KB, expiring. | realtime doc § 3 | Team rooms need one new portal table and four routes (§ 4.2). Snapshots are used only for "share a frozen copy". |
| Announcer exists but is sidebar-only: `sbAnnounce` signal, cleared then set in a microtask. | `ui/shell/src/frame/sidebar/dnd.ts:20,62` | Promote to a shell-wide announcer; keep the clear-then-set trick. |
| `useFocusScope(ref, {onEscape, trap, menu, autofocus, first, restore})` | `ui/kit/src/components.tsx:467` | Reused for the arrange menu and pill popover. |
| Pane grips are `role="separator"`, focusable, Arrow = 24 px. No `aria-valuenow`, no Shift step, no snap. | `ui/shell/src/frame/Panes.tsx:228-256,271-278` | Extend in place (§ 6.2). |
| `MoveTarget = {slot:"pane", index} | {slot:"dock"} | {slot:"sidebar-panel"}`; `moveItem`, `openBeside`, `popOut`, `setMode` exist. | `state/layout.ts:22`, `state/store.ts:430-473` | Keyboard arrangement maps onto existing actions. |
| **No "magnetic" snapping, "runtime merge" or "detach" code or doc was found** in `ui/shell/src` or `docs/`. | grep, 2026-11-14 | § 6 defines the keyboard contract against an interface (`ArrangeOps`); the pointer-side magnetic feature must implement it. If that work lives on another branch, reconcile names before building. |
| Tests: vitest 3.2.7; SDK tests in `sdk/js/test/*.test.ts` with fakes via `harness.ts`; shell tests beside source (`*.test.ts`, `*.ui.test.ts`). | `package.json` files | § 8 follows these conventions. |

## 1. Scope and isolation

### 1.1 Resolution

```
context.account absent                      → personal
context.account present, project present    → project   (key: prj id)
context.account present, project absent     → workspace (key: ws id)
```

A local workspace is always personal. A portal-connected context is team scope **unless the person has switched this app to their personal copy** (§ 1.3). The shell resolves; the app never guesses.

### 1.2 Isolation rules (invariants, each has a test in § 8)

* **I1.** A personal room performs no network I/O and posts nothing to the shell relay with a team scope key.
* **I2.** Personal and team rooms never share a storage key: personal keys are prefixed `collab/v1/p/`, and the team cache `collab/v1/t/<scopeKey>/`.
* **I3.** A team event whose `scopeKey` differs from the room's is dropped before it reaches the reducer.
* **I4.** Switching context disposes the room. A disposed room rejects writes with `CollabClosedError` and ignores late deliveries.
* **I5.** Personal reads and writes use the guarded kv calls with `expectedWorkspace = context.workspace`, so a write racing a workspace switch fails rather than landing in the other workspace.

### 1.3 Personal overrides and forks in a team scope

Two distinct features, both local-only:

* **Overlay** (`room.personal`): a personal map layered over the shared doc. `room.view()` returns shared entries with overlay entries applied on top. Typical use: my own column order, my collapsed groups, a private draft of one entry. Never sent. Works for read-only roles, which is the point: a viewer can still arrange their own view.
* **Fork** (`room.fork()`): copy the current shared doc into a new personal room (`origin` records where it came from). The fork is an ordinary personal room. `fork.diffFromOrigin()` and `room.adopt(entries)` let someone with write access bring chosen entries back; adopt is a normal guarded `update`.

## 2. Roles and capabilities

```ts
// sdk/types/collab.ts
export type CollabRole = "owner" | "admin" | "manager" | "developer" | "approver" | "member" | "guest" | "viewer";
export type CollabScopeKind = "personal" | "workspace" | "project";

export interface CollabCapabilities {
  canRead: boolean;
  canWrite: boolean;     // change shared entries
  canArrange: boolean;   // change the shared arrangement
  isPersonal: boolean;
}

export interface CollabScope {
  kind: CollabScopeKind;
  /** Stable key: "p:<workspace>" | "w:<account>/<org>/<ws>" | "j:<account>/<org>/<ws>/<prj>". */
  key: string;
  account?: string; orgId?: string; workspaceId: string; projectId?: string;
  /** Human names for the pill and announcements. */
  label: { workspace: string; project?: string; org?: string };
  role: CollabRole;
  capabilities: CollabCapabilities;
  /** A guest of the organisation, whatever `role` says: the Portal gives a guest a project as its viewer, and refuses them messages and shares. */
  guest?: boolean;
  /** Me, for presence. Absent in personal scope. */
  self?: { id: string; name: string };
}
```

### 2.1 Effective role

Pure function, `sdk/types/collab.ts` (shared by shell, SDK and tests):

```ts
export function effectiveRole(r: { org?: string; workspace?: string; project?: string }, kind: CollabScopeKind): CollabRole;
export function capabilitiesFor(role: CollabRole, kind: CollabScopeKind): CollabCapabilities;
```

Rules, in order (first match wins), mirroring collab doc § 1.1 implications:

1. `personal` → `owner`.
2. org `owner` → `owner`; org `admin` → `admin`.
3. workspace `admin` → `admin` (workspace scope) or `manager` (project scope, implicit).
4. project `manager` → `manager`.
5. Any of org/workspace/project role `viewer` with no higher scoped role → `viewer`.
6. org `guest` → `guest`.
7. Otherwise the org role if it is `developer` or `approver`; else `member`.
8. Unknown strings → `viewer` (fail closed).

A project that another workspace shares (`sharedFrom`, 2026-12-28) counts no workspace role: `rolesInPlace(org, workspace, project)` leaves it out, so an admin of the workspace that takes part is a `viewer` there when that is what they were given. The Portal's events name the owning workspace; Mini's host puts the one the person has the project in (`OrgEvent::seen_from`), so apps compare ids as anywhere else.

| Role | canRead | canWrite | canArrange |
| --- | --- | --- | --- |
| owner, admin, manager | yes | yes | yes |
| developer, approver, member | yes | yes | yes |
| guest | yes | **no** | **no** |
| viewer | yes | no | no |
| (personal, any) | yes | yes | yes |

Guest is read-only to match the served matrix ("Create, edit, move and comment on tasks: guest no"). `canArrange` is separate from `canWrite` so an org can later allow "members edit, only managers rearrange" through room policy without an API change:

```ts
export interface CollabRoomPolicy { write?: CollabRole[]; arrange?: CollabRole[] }  // narrows, never widens
```

## 3. SDK API

### 3.1 Entry points

```ts
// sdk/js/src/collab.ts
export function createCollabRoom<T = unknown, A = unknown>(mini: CollabHost, name: string, opts?: CollabRoomOptions<T>): Promise<CollabRoom<T, A>>;

// mini.ts adds:  collab: makeCollab(callerBase, bridge accessors)
export interface MiniCollab {
  /** Current scope; throws not_ready before mini.ready(). */
  scope(): CollabScope;
  onScope(cb: (s: CollabScope) => void): () => void;
  room<T = unknown, A = unknown>(name: string, opts?: CollabRoomOptions<T>): Promise<CollabRoom<T, A>>;
}

export interface CollabRoomOptions<T> {
  /** Force personal storage even in a team context. Default: follow scope. */
  scope?: "auto" | "personal";
  /** Reject a remote or local value; return a reason string to refuse. */
  validate?: (id: string, value: unknown) => string | null;
  policy?: CollabRoomPolicy;
  /** Presence heartbeat. Default 20 s; 0 disables presence. */
  presenceMs?: number;
  /** Max serialized entry size. Default 32 KB (hard cap 64 KB). */
  maxEntryBytes?: number;
}
```

`name` matches `^[a-z0-9][a-z0-9._-]{0,63}$`. Rooms are per app: the app id comes from the token, never from the caller.

### 3.2 Room

```ts
export interface CollabEntry<T> { id: string; value: T; seq: number; by: string; at: number }

export interface CollabRoom<T, A> {
  readonly name: string;
  readonly scope: CollabScope;
  readonly capabilities: CollabCapabilities;
  /** true when !canWrite. Reactive through subscribe("access"). */
  readonly readOnly: boolean;
  readonly status: "loading" | "live" | "offline" | "closed";

  // read
  get(id: string): CollabEntry<T> | undefined;
  entries(): CollabEntry<T>[];
  arrangement(): Record<string, A>;
  /** Shared doc with the personal overlay applied. */
  view(): { entries: CollabEntry<T>[]; arrangement: Record<string, A> };

  // write (shared). Throw CollabPermissionError synchronously-in-promise when not allowed.
  update(id: string, value: T, o?: { ifSeq?: number }): Promise<CollabEntry<T>>;
  remove(id: string, o?: { ifSeq?: number; seen?: true }): Promise<void>;
  arrange(patch: Record<string, A | null>): Promise<void>;
  /** Several ops, applied in order, one round trip, all-or-nothing on permission. */
  batch(ops: CollabOp<T, A>[]): Promise<void>;
  /** Non-throwing variants for UI code. */
  tryUpdate(id: string, value: T): Promise<CollabResult<CollabEntry<T>>>;
  tryArrange(patch: Record<string, A | null>): Promise<CollabResult<void>>;

  // personal (never sent)
  readonly personal: {
    set(id: string, value: T): Promise<void>;
    clear(id?: string): Promise<void>;
    arrange(patch: Record<string, A | null>): Promise<void>;
    has(id: string): boolean;
  };
  fork(name?: string): Promise<CollabRoom<T, A>>;
  adopt(entries: { id: string; value: T }[]): Promise<void>;
  /** Writes the portal refused when they were re-sent after a portal restore, kept on this device. */
  unsent(): CollabUnsentWrite[];
  /** Let kept unsent writes go (those, or all). Nothing is sent. A string is an entry id; an arrangement write is passed as
   *  the write itself or `{ op: "arr", id }`, since an entry and an arrangement key may share an id. */
  discardUnsent(writes?: (string | Pick<CollabUnsentWrite, "op" | "id">)[]): Promise<void>;
  /** The changes to entries that wait on this device for the portal, oldest first; the `waiting` event says when that list changes. */
  waiting(): CollabWaitingWrite[];
  /** Take a waiting change back, as if it was never made. False when it went out, or is about to. */
  takeBack(id: string): Promise<boolean>;

  // presence
  presence(): CollabPeer[];
  setPresence(p: { selection?: string[]; cursor?: CollabCursor | null; editing?: string | null }): void;

  subscribe<K extends keyof CollabEvents<T, A>>(type: K, cb: (e: CollabEvents<T, A>[K]) => void): () => void;
  close(): void;
}

export type CollabOp<T, A> =
  | { op: "set"; id: string; value: T; ifSeq?: number }
  | { op: "del"; id: string; ifSeq?: number }
  | { op: "arr"; key: string; value: A | null };

export type CollabResult<V> = { ok: true; value: V } | { ok: false; error: CollabError };

export interface CollabPeer {
  id: string; name: string; role: CollabRole; session: string;
  /** Index 0-7 into the kit presence palette; paired with a shape (§ 7.3), never colour alone. */
  hue: number;
  selection?: string[]; cursor?: CollabCursor; editing?: string; at: number;
}
export interface CollabCursor { target?: string; x?: number; y?: number; anchor?: number; head?: number }

export interface CollabEvents<T, A> {
  change: { entries: CollabEntry<T>[]; removed: string[]; origin: "local" | "remote" | "window"; by?: CollabPeer };
  arrange: { patch: Record<string, A | null>; origin: "local" | "remote" | "window"; by?: CollabPeer };
  presence: { peers: CollabPeer[]; joined: CollabPeer[]; left: CollabPeer[] };
  access: { capabilities: CollabCapabilities; role: CollabRole; readOnly: boolean };
  status: { status: CollabRoom<T, A>["status"] };
  conflict: { id: string; mine: T; theirs: CollabEntry<T> };
  /** A re-send after a portal restore was refused (conflict, forbidden, too_large, invalid): `writes` is the whole kept list,
   *  `message` a sentence the app can show. Kept writes survive a reopen and are never re-sent on their own. The event fires
   *  after the list is saved; `stored` is false when the device copy could not be written (lost if the app closes), and
   *  `message` says so. A refusal during load is merged with the list saved earlier, never written over it. */
  unsent: { writes: CollabUnsentWrite[]; message: string; stored: boolean };
  /** Changes made offline that were refused once the portal was back. Their promise resolved long ago (`pending: true`), so the
   *  room says it: once, with a sentence the app can show, and with the values, which are kept nowhere else. A write whose
   *  promise is still awaited rejects instead. Held until the first listener; for an app that listens to neither this nor `conflict`, Mini shows `message`. */
  refused: { writes: CollabRefusedWrite[]; message: string };
}
export type CollabRefusedWrite = CollabUnsentWrite;
export interface CollabUnsentWrite { id: string; op: "set" | "del" | "arr"; value?: unknown; code: string; at: number }
```

### 3.3 Errors

```ts
export type CollabErrorCode = "collab_forbidden" | "collab_conflict" | "collab_closed" | "collab_too_large" | "collab_invalid" | "collab_offline";

export class CollabError extends MiniApiError { readonly collabCode: CollabErrorCode }
export class CollabPermissionError extends CollabError {
  readonly action: "write" | "arrange";
  readonly role: CollabRole;
  readonly scope: CollabScopeKind;
}
export class CollabConflictError extends CollabError { readonly current: CollabEntry<unknown> }
export class CollabClosedError extends CollabError {}
export const isCollabPermissionError: (e: unknown) => e is CollabPermissionError;
```

`CollabPermissionError` sets the base `code` to `"forbidden"` and `status` 403, so existing `isMiniError` handling keeps working. Message is plain words: "You have view-only access to Design review (guest). Ask a project manager for edit access."

Guard order in every write: closed → permission → validate → size → I/O. The permission check is first among the real checks so a read-only client never serializes or sends.

### 3.4 UI helpers (`sdk/js/src/collabUi.ts`, tree-shakeable, no framework)

```ts
export function bindReadOnly(room: CollabRoom<any, any>, root: HTMLElement): () => void;
```

Sets `data-collab-readonly`, `aria-readonly="true"` on `[data-collab-editable]` descendants, and `inert` on `[data-collab-write-only]` controls; undoes on `access` change. Preact apps use `@mini/kit` instead:

```ts
// ui/kit/src/collab.tsx
export function useCollabRoom<T, A>(name: string, opts?): { room?: CollabRoom<T, A>; entries; arrangement; peers; readOnly: boolean; status };
export function CollabStatusPill(p: { scope: CollabScope; peers?: CollabPeer[]; status?: string; compact?: boolean }): JSX.Element;
/** Ends a line that says someone may only look. Opens Mini's own question for more access, or draws nothing where Mini cannot ask. */
export function AskForAccess(p: { collab: { who? } | undefined; item?: string }): JSX.Element | null;
export function PresenceStack(p: { peers: CollabPeer[]; max?: number }): JSX.Element;
export function PeerSelection(p: { peer: CollabPeer; children }): JSX.Element;   // outline + name tag around a selected item
export function PeerCursor(p: { peer: CollabPeer }): JSX.Element;
```

### 3.5 "Injected" collaboration

For apps that do not import the API, a manifest declaration lets the shell do the visible half:

```jsonc
// manifest.json
"collab": { "rooms": ["board"], "injectStatus": true }
```

With `injectStatus`, the shell renders the status pill in the pane header for that view and announces mode changes, with no app code. Data sync still needs the app to call `mini.collab.room(...)`; state cannot be injected into an app that does not model it. A capability `collab.room` is added to the manifest schema and granted like `storage.kv`.

## 4. Storage and sync

### 4.1 Document model

```ts
export interface CollabDoc<T, A> {
  v: 1;
  room: string;
  head: number;                                   // highest seq applied
  entries: Record<string, { value: T; seq: number; by: string; at: number } | { tomb: true; seq: number; by: string; at: number }>;
  arrangement: Record<string, { value: A; seq: number; by: string }>;
}
```

Merge rule: for each entry or arrangement key, the higher `seq` wins. In team scope the portal assigns `seq` (one counter per room, inside the transaction). In personal scope the SDK assigns it locally. Tombstones are kept 30 days so a late offline write cannot resurrect a deleted entry.

Optimistic local writes carry `seq: head + ε` flagged pending; the server echo replaces them. `ifSeq` gives compare-and-set: mismatch → `409` → `CollabConflictError` and a `conflict` event. Without `ifSeq`, last writer wins and the loser gets a `change` with `origin: "remote"`.

This is deliberately not a text CRDT. Entries are the unit of conflict; apps that need character-level merging keep text in small entries or bring their own merge in `validate`/app code. Stated as a non-goal.

### 4.2 Team transport (**Next**: needs portal work)

New portal table and routes, behind the `Tx` trait like every other portal feature:

```
collab_rooms(org_id, scope_kind, scope_id, app_id, room, head, created_at)        PK(org_id, scope_kind, scope_id, app_id, room)
collab_entries(room_pk…, ns 'e'|'a', key, value_json, seq, by_user, at, tomb)     PK(room_pk…, ns, key)
```

| Route (under `/portal/v1/orgs/{org}`) | Purpose | Who |
| --- | --- | --- |
| `GET /collab/{scopeKind}/{scopeId}/{appId}/{room}?since=<seq>` | Full doc, or entries with `seq > since` | can see the scope |
| `POST …/{room}/ops` body `{ops: WireOp[], session}` → `{head, applied: [{i, seq}], rejected: [{i, code, current?}]}` | Apply ops | per-op: write or arrange |
| `POST …/{room}/presence` body `WirePresence` | Heartbeat; not stored, not audited | can see the scope |
| `DELETE …/{room}` | Drop a room | owner, admin, manager of the scope |

Limits: 64 KB per entry, 2 000 entries and 4 MB per room, 50 ops per request; the portal sets no per-session request rate on room ops. Over-limit → `413` → `collab_too_large`. A `429` or `5xx` (from a proxy in front of the portal, say) keeps the ops queued and retries them after `Retry-After`, else with backoff (collaboration-framework.md § Canvas rendering).

Events on the existing org feed (`events::translate` gets three lines), audience "who can see the scope", re-checked per delivery as today:

```jsonc
{"seq":88,"type":"collab.ops","orgId":"org_…","at":1794342751757,"actorId":"usr_…",
 "scope":{"kind":"project","projectId":"prj_…","workspaceId":"ws_…"},
 "target":{"kind":"collab","id":"<appId>/<room>"},
 "data":{"head":412,"session":"s_9f2","ops":[{"op":"set","id":"card_7","seq":412,"value":{…}}]}}
```

`collab.ops` inlines ops when the frame is ≤ 8 KB; otherwise `data.ops` is omitted and the client fetches `?since=`. `collab.presence` is broadcast but **not** written to the replay buffer or audit log (it would flush the 1 024-event buffer). `resync` on the feed → room refetches from `since = 0`.

Host side: `mini-host` proxies `/api/v1/collab/…` to the portal with the person's token and forwards `collab.*` feed events to apps as host events `portal.collab.ops` / `portal.collab.presence`, the same path `portal.event` takes. The SDK ignores echoes whose `session` is its own.

Until the portal routes ship, team rooms can run on the personal driver with a banner "Not yet shared" — the driver interface (§ 4.4) makes that a one-line switch, and it lets the SDK and UI land first.

### 4.3 Local multi-window sync

Because app frames have opaque origins, the **shell** owns the channel:

* Shell opens `new BroadcastChannel("mini.collab.v1")` once (shell origin is real and shared by pop-out windows).
* App → shell: `collab.local` `{room, scopeKey, payload}`. Shell forwards to every other registered frame of the same `appId` (`framesOf(appId)`), and posts `{appId, room, scopeKey, payload, from: windowId}` on the channel. Other shell windows deliver to their frames of that app.
* Shell → app: `collab.local` with the same payload.

The shell does not interpret `payload`; it enforces only `appId` match and an 64 KB cap. This path carries personal-room changes between windows (personal has no server echo) and gives team rooms instant same-device echo ahead of the feed. Where `BroadcastChannel` is missing the shell falls back to frames in the same window only.

```ts
type WireLocal =
  | { k: "ops"; head: number; session: string; ops: WireOp[] }
  | { k: "presence"; peer: WirePresence }
  | { k: "bye"; session: string };
type WireOp =
  | { op: "set"; id: string; value: unknown; seq?: number; ifSeq?: number; by?: string; at?: number }
  | { op: "del"; id: string; seq?: number; ifSeq?: number }
  | { op: "arr"; key: string; value: unknown | null; seq?: number };
interface WirePresence { session: string; id: string; name: string; role: CollabRole; selection?: string[]; cursor?: CollabCursor; editing?: string; at: number }
```

### 4.4 Drivers and personal storage

```ts
interface CollabDriver {
  load(since?: number): Promise<{ doc?: CollabDoc<unknown, unknown>; ops?: WireOp[]; head: number }>;
  send(ops: WireOp[]): Promise<{ head: number; applied: { i: number; seq: number }[]; rejected: { i: number; code: string; current?: unknown }[] }>;
  presence?(p: WirePresence): void;
  listen(cb: (m: WireLocal) => void): () => void;
  close(): void;
}
```

* `personalDriver`: kv keys, guarded by `expectedWorkspace`:
  * `collab/v1/p/<room>/meta` → `{v:1, head, origin?}`
  * `collab/v1/p/<room>/e/<id>` → entry; `…/a/<key>` → arrangement value
  * One key per entry, so a write is one small kv set rather than rewriting the doc.
* `teamDriver`: HTTP + host events as § 4.2. Keeps a read cache under `collab/v1/t/<scopeKey>/<room>/…` for instant paint and offline read; pending ops queue in `…/q` and flush on reconnect (rejected ops surface as `conflict`). Its `meta` may hold `whole: {seq, epoch}`: every row through `seq` is stored, as read in that run of the portal (`restoreEpoch`), so an open stores only newer rows. Back online, the room reads `?since=<covered>` and reloads whole only when the generation or the epoch differs, or the host names no epoch.
* Overlay: `collab/v1/o/<scopeKey>/<room>/e|a/<key>`. Never passed to a driver's `send`.

Presence: heartbeat every 20 s and on change (throttled to 10/s for cursors); a peer is dropped after 45 s silence or on `bye`. Timers stop while the view is hidden (`visibility` event), per the "idle is free" rule.

## 5. Bridge messages

Added to `InitInfo` (optional, so older shells and SDKs interoperate; `parseInit` validates when present):

```ts
interface InitInfo { /* … */ collab?: CollabScope }
```

| Direction | `type` | Payload | Notes |
| --- | --- | --- | --- |
| shell → app | `collab.scope` | `{scope: CollabScope}` | On context switch, role change, personal/team toggle. SDK emits `access` on every open room, or closes rooms whose `scope.key` changed. |
| app → shell (request) | `collab.scope.get` | `{}` → reply `{scope}` | For SDKs whose `init` had no `collab`. |
| app ↔ shell | `collab.local` | `{room, scopeKey, payload: WireLocal}` | § 4.3 relay. |
| app → shell | `collab.status` | `{room, peers: {id,name,role,hue,editing?}[], status, readOnly, waiting?}` | Feeds the shell pill; throttled to 2/s by the SDK. With `waiting`, the shell also remembers the count per app, place and room on this device (`ui/shell/src/state/unsent.ts`), and says it when the app's last view closes, when the account is back online, and when the place is taken from its person (the changes stay on the device and go out if they get it back). |
| app → shell | `collab.mode` | `{mode: "personal" \| "team"}` | App asks to switch its view to the personal copy; shell answers with `collab.scope`. |
| app → shell | `announce` | `{text, priority?: "polite" \| "assertive"}` | Lets a sandboxed app speak through the shell's live region (§ 6.3). ≤ 200 chars, rate-limited 1 per 500 ms per frame. |
| shell → app | `arrange` | `{action: ArrangeAction, slot, rect}` | Informs the app after a move so it can restore inner focus. |

Shell changes: `state/bridgeMsg.ts` gains parsers for the five app → shell types (strict shape checks, as existing ones); `frame/AppFrame.tsx` includes `collab` in `init`; a new `state/collabScope.ts` holds `resolveScope(contexts, context, personalOverride) → CollabScope` and the relay.

## 6. Accessibility: arrangement and runtimes

Target: WCAG 2.2 AA. Relevant criteria: 2.1.1 Keyboard, 2.1.2 No trap, 2.4.3 Focus order, 2.4.7/2.4.11 Focus visible and not obscured, 2.5.7 Dragging movements (every drag has a non-drag equivalent), 2.5.8 Target size, 1.4.1 Use of colour, 1.4.11 Non-text contrast, 2.3.3 Animation, 4.1.2 Name/role/value, 4.1.3 Status messages.

### 6.1 One command table

```ts
// ui/shell/src/state/arrange.ts  (pure; all pointer and keyboard paths call it)
export type ArrangeAction =
  | { kind: "attachBeside"; side: "left" | "right" }
  | { kind: "split"; axis: "row" | "column" }
  | { kind: "movePane"; dir: "left" | "right" | "up" | "down" }
  | { kind: "moveTo"; target: MoveTarget }
  | { kind: "detach" }                              // to its own runtime/window
  | { kind: "merge"; into: string }                 // runtime/window id
  | { kind: "resize"; grip: number | "dock"; step: "fine" | "snap"; dir: -1 | 1 }
  | { kind: "resizeTo"; grip: number | "dock"; snap: number };

export interface ArrangeOps {
  can(a: ArrangeAction, itemId: string): { ok: true } | { ok: false; reason: string };
  run(a: ArrangeAction, itemId: string): ArrangeOutcome;
  snapPoints(grip: number | "dock"): SnapPoint[];
}
export interface SnapPoint { px: number; ratio: number; label: string }   // "half", "one third", "two thirds", "minimum", "edge of Notes"
export interface ArrangeOutcome { ok: boolean; announce: string; focus: { itemId: string; windowId?: string } | null }
```

`run` returns the sentence to announce and where focus must go, so behaviour and announcement cannot drift apart. Mapping to existing code: `attachBeside` → `openBeside`/`moveItem`; `moveTo` → `moveItem`; `detach` → `popOut`; `resize` → `resizePair`/`setDockHeight`. `split` (row axis) and `merge` are new and belong to the magnetic/runtime work (§ 0.1 last row).

### 6.2 Keyboard

Shortcuts are proposals; **check against the existing table in `ui/kit/src/keys.ts` and the native menu before binding** and move any that collide. Every action is also in the palette and in a pane-header **Arrange** menu button (`aria-haspopup="menu"`), so no action is shortcut-only.

| Action | Shortcut (mac / other) | Also |
| --- | --- | --- |
| Open Arrange menu for focused pane | `⌃⌥A` / `Ctrl+Alt+A` | Header button, context menu |
| Attach beside left / right | `⌃⌥[` / `⌃⌥]` | Menu |
| Split (stack) | `⌃⌥\` | Menu |
| Move pane left/right/up/down | `⌃⌥⇧←→↑↓` | Menu |
| Focus next / previous pane | `⌃⌥←` / `⌃⌥→` | F6 cycles regions |
| Detach to its own runtime | `⌃⌥D` | Menu |
| Merge into another runtime | `⌃⌥M` → listbox of runtimes | Menu |
| Focus grip | Tab (grips are already in the tab order) | |

The Ctrl+Alt arrange chords are deliberately fixed, not remappable commands. They are dispatched by `arrangeKey` in `ui/shell/src/frame/Frame.tsx` from the physical key (`e.code`) so that AltGraph layouts, key repeat and IME composition never trigger them, and the chords are kept clear of the OS and browser chords in `ui/shell/src/state/shortcutsModel.ts`. The Mod+/ shortcuts sheet lists all of them, read-only, from the same `ARRANGE_CHORDS` list that reserves them, so the sheet and the reserved set cannot drift. `Mod+Shift+H` and `Mod+Shift+D` are ordinary catalogued commands (`commons.toggle`, `zoomout.toggle`) and appear in the sheet with their remappable keys.

On a focused grip (`role="separator"`):

| Key | Effect |
| --- | --- |
| Arrow | 24 px (current behaviour) |
| Shift+Arrow | Jump to the next magnetic snap point in that direction |
| Home / End | Minimum / maximum |
| Enter | Open a small menu listing snap points by name |
| Escape | Restore the size the grip had when it received focus |

Grip semantics to add: `aria-valuemin`, `aria-valuemax`, `aria-valuenow` (percent of the pair), `aria-valuetext` ("Notes 40 percent, Board 60 percent"), `aria-controls` the leading pane. The separator pattern makes screen readers announce the value on change, so resize needs no extra live message except for snaps.

Arrange menu: `role="menu"` with `useFocusScope(ref, {menu: true, onEscape, restore: true})`; items unavailable for a reason are `aria-disabled="true"` with the reason as `aria-describedby` (not removed), so people learn the option exists. Merge target picker: `role="listbox"`, type-ahead, each option named "Window 2: Browser, Notes".

Drag alternatives (2.5.7): every drop zone reachable by pointer drag has a `moveTo` menu entry. Zones stay `aria-hidden` as today; they are a pointer affordance only.

### 6.3 Announcements

Promote the sidebar pattern to the shell:

```ts
// ui/shell/src/state/announce.ts
export const politeText = signal("");  export const assertiveText = signal("");
export function announce(text: string, o?: { priority?: "polite" | "assertive"; key?: string; coalesceMs?: number }): void;
```

* Two always-mounted regions in `Frame.tsx`: `<div class="sr-only" role="status" aria-live="polite" aria-atomic="true">` and an `role="alert"` twin. Mounted empty at boot (regions inserted with content are often not read).
* Clear, then set in a microtask (existing trick) so a repeated sentence is re-read.
* `key` + `coalesceMs`: messages with the same key inside the window replace each other; used for presence and edits. `sbAnnounce` becomes a thin alias, then is removed.
* Pop-out windows mount their own regions; `announce` targets the window that has focus.
* Assertive is used only for losing edit access while editing and for a failed save.

| Event | Sentence (polite unless noted) | Coalescing |
| --- | --- | --- |
| Magnetic snap | "Snapped to half. Notes 50 percent, Board 50 percent." | key `snap`, 400 ms |
| Attach / move | "Board moved to the right of Notes. 2 panes." | none |
| Split | "Board stacked below Notes." | none |
| Detach | "Board detached to a new window. Focus is in Board." | none |
| Merge | "Board merged into Window 1, pane 3 of 3." | none |
| Action refused | "Cannot split: this window already has 3 panes." | none |
| Mode switch | "Team workspace: Design review. You can edit as member." / "Personal space. Only you can see changes here." / "Team workspace: Design review. View only (guest)." | key `mode`, 0 |
| Access change mid-session | "Your access changed to view only." (assertive if an editor is focused) | none |
| Peer opens / leaves the item in front | "Asha has this open." / "Asha and Ravi have this open." / "Ravi no longer has this open." (collaboration-framework.md, "On the item itself") | key `presence`; after 3 s here, 10 s gone |
| Peer edits the item in front | "Asha added a card." / "Asha changed this." Never per keystroke; never for the focused item's own text (that goes to `conflict` UI). | key `item-changed`; once in 5 min for each person |
| Sync state | "Offline. Changes will sync when you reconnect." / "Back online. 4 changes synced." | key `sync`, 2 s |

A setting **Settings → Accessibility → Collaboration announcements**: `all` | `joins and access only` (default) | `off`. Mode and access messages are never suppressed. Not built yet (2026-12-24).

### 6.4 Focus

* `ArrangeOutcome.focus` is applied after the layout commit in a `requestAnimationFrame`: focus the pane's frame element, then post `focus` to the app so it can restore its inner focus (apps keep their own `document.activeElement`; a moved iframe that is re-parented reloads, so `moveItem` must keep reordering by CSS grid placement, as `Panes.tsx` does now, not by DOM moves).
* Detach: focus moves to the new window's pane. When that window closes or the view merges back, focus returns to the pane header it left from, or the nearest remaining pane (`focusedId` fallback already exists in `store.focused`).
* Arrange menu and pill popover: `restore: true`. If the trigger no longer exists (the pane moved windows), focus goes to the pane itself.
* Focus not obscured (2.4.11): the pill and peer tags never overlay the focused control; peer name tags flip sides near edges.
* No keyboard trap in frames: `⌃⌥←/→` and F6 are handled by the shell via the existing shortcut forwarding (`sdk/js/src/shortcut.ts`), so focus can always leave an app.

### 6.5 Forced colours, contrast, motion

```css
/* ui/kit/src/tokens.css + ui/shell/src/styles.css */
@media (forced-colors: active) {
  .collab-pill, .grip, .snap-guide, .peer-tag, .peer-outline { forced-color-adjust: auto; border: 1px solid CanvasText; background: Canvas; color: CanvasText; }
  .grip:focus-visible, .pane:focus-within > .pane-head { outline: 2px solid Highlight; outline-offset: 1px; }
  .snap-guide.hot { border: 2px dashed Highlight; }        /* not a colour wash */
  .peer-outline { outline: 2px dotted CanvasText; }         /* distinct from focus (solid Highlight) */
  .collab-pill[data-readonly] { border-style: dashed; }
  .collab-pill svg { fill: currentColor; }
}
@media (prefers-reduced-motion: reduce) {
  .pane, .snap-guide, .peer-cursor, .collab-pill * { transition: none; animation: none; }
}
```

* Reduced motion also honours the shell's own `motionPref` signal (`:root[data-motion="reduce"]`, existing pattern): magnetic snap is an instant jump with no spring; remote cursors update position at most 4 times/s without tweening; the live dot does not pulse; pane moves cross-fade ≤ 100 ms or cut.
* Non-text contrast: grip focus ring, snap guide and peer outlines ≥ 3:1 against both themes; add cases to `ui/kit/src/contrast.test.ts`.
* Target size: grips get a 24 px hit area (visual 4 px); pill and menu button ≥ 24 px, 44 px under `pointer: coarse`.
* Peer colours: 8 hues from the kit, each paired with a fixed shape glyph (● ■ ▲ ◆ ★ ⬟ ⬢ ✚) and always the name. Selection outline style differs from the focus ring (dotted vs solid).

## 7. Indicators

### 7.1 Workspace & Collab status pill

One component (`CollabStatusPill`), two homes: the shell top band (always, for the active context) and, for apps with `injectStatus` or their own use, the pane header.

| State | Icon (shape) | Text | Border |
| --- | --- | --- | --- |
| Personal | single person | "Personal" | solid |
| Team, can edit | two people | "Design review · Can edit" | solid |
| Team, view only | two people + lock badge | "Design review · View only" | dashed |
| Team, personal copy active | person over two people | "Design review · My copy" | double |
| Offline | cloud with slash appended | "… · Offline" | unchanged |

Meaning is carried by icon shape, words and border style; colour only reinforces. Compact mode (pane < 360 px) hides the text visually but keeps it as the accessible name.

Markup: a `<button class="collab-pill" aria-haspopup="dialog" aria-expanded>` whose accessible name is the full sentence ("Team workspace Design review, you can edit as member, 3 people here"). It is **not** a live region; changes are announced through `announce` (§ 6.3) so the pill does not chatter. The popover (`role="dialog"`, `useFocusScope` with trap and restore) contains: scope and role in words, what the role allows, people here (a `ul`, each "Asha, manager, editing Card 7"), "Switch to my personal copy" / "Back to team", "Start a new personal copy", and for read-only roles who to ask.

### 7.2 Read-only in apps

* Editable regions get `aria-readonly="true"`; write-only controls are `inert` and visually present with a lock glyph and tooltip, not hidden, when hiding would shift layout; destructive controls are removed.
* A one-line banner at the top of the view on first entry: "View only. You can still arrange your own view." (`role="note"`, dismissible, not a live region; the mode announcement already spoke.)
* A blocked attempt (e.g. keyboard move in a board) announces the `CollabPermissionError` message once and does nothing else. No toast storm: same message is suppressed for 10 s.

### 7.3 Presence

* `PresenceStack`: a `ul aria-label="People here"`; each `li` is initials + shape glyph with `title`/accessible name "Asha (manager)". Overflow "+2" is a button opening the pill popover.
* `PeerSelection`: outline plus a name tag; the selected item gets `aria-describedby` → hidden text "Selected by Asha". An item being edited by a peer adds "Asha is editing".
* `PeerCursor`: `aria-hidden="true"` (pointer position is not meaningful non-visually); the information that matters, selection and editing, is exposed as above.

## 8. Test specifications

SDK (`sdk/js/test/`, vitest, fakes from `harness.ts`; add `fakeCollabDriver`, `fakeKv`, `fakeBridgeEnv`):

**`collab-roles.test.ts`**
1. `effectiveRole` table: every rule in § 2.1, including workspace admin → manager in a project, unknown string → viewer, personal → owner.
2. `capabilitiesFor`: full role × kind matrix equals the § 2.1 table.
3. `CollabRoomPolicy` narrows (`write: ["manager"]` makes member read-only) and never widens (listing `guest` does not grant write).

**`collab-room.test.ts`**
4. `update` in a read-only room rejects with `CollabPermissionError` (`action: "write"`, `code: "forbidden"`, role and scope set) and the driver's `send` is never called.
5. `arrange` rejects with `action: "arrange"` when `canArrange` is false while `update` still succeeds under a policy that splits them.
6. `tryUpdate` returns `{ok: false, error}` and does not throw.
7. `batch` with one forbidden op applies none.
8. Guard order: closed beats permission; permission beats validation and size.
9. Higher `seq` wins per entry; a lower-seq remote op is ignored; tombstone blocks resurrection by an older set.
10. `ifSeq` mismatch → `CollabConflictError` and a `conflict` event carrying mine and theirs.
11. Optimistic entry is replaced by the server echo; own-session echo does not emit a second `change`.
12. `collab.scope` with new capabilities emits `access` and flips `readOnly`; with a different `scope.key` closes the room (I4), after which writes reject with `CollabClosedError` and deliveries are ignored.
13. Oversized entry → `collab_too_large` before I/O; invalid room name rejected.

**`collab-isolation.test.ts`**
14. I1: a personal room makes zero `fetch` calls and zero `collab.local` posts carrying a team key (spy on both).
15. I2: key prefixes; writing the same id in personal and team rooms leaves the other untouched.
16. I3: an event for another `scopeKey` or another room does not change state.
17. I5: personal writes pass `expectedWorkspace`; a guarded failure surfaces as an error, not a silent write.
18. Overlay: `personal.set` changes `view()` but not `entries()`, calls no driver `send`, and works when `readOnly`.
19. `fork()` yields a personal room with equal entries and `origin` set; editing the fork does not touch the source; `adopt` is refused when read-only.

**`collab-sync.test.ts`**
20. Two rooms on a shared fake relay converge after interleaved ops from both.
21. Offline queue: ops made while `offline` flush in order on reconnect; a rejected op emits `conflict`.
22. `resync` triggers a full reload.
23. Presence: heartbeat cadence with fake timers; peer dropped after 45 s; `bye` drops at once; timers stop while hidden; joined/left arrays correct.
24. `collab.status` posts are throttled to 2/s.

**`protocol.test.ts` (extend)**
25. `parseInit` accepts a missing `collab`, accepts a valid one, rejects a malformed one with a readable problem.

Shell (`ui/shell/src/state/`):

**`collabScope.test.ts`**: 26. `resolveScope` for a local workspace, a portal workspace, a portal project, and the personal-override toggle. 27. Relay delivers only to frames of the same `appId`, not to the sender, and drops payloads over the cap.

**`bridgeMsg.test.ts` (extend)**: 28. Each new message type: valid shape parses, each malformed field is rejected; `announce` over 200 chars is rejected.

**`arrange.test.ts`**: 29. Each `ArrangeAction` produces the expected layout via the existing layout helpers. 30. `can` refuses with a reason at max panes, single pane, missing slot support. 31. `snapPoints` returns sorted, de-duplicated points within min/max; Shift step picks the next one in the direction and stops at the ends. 32. Every outcome has a non-empty `announce` and a `focus` that exists in the resulting layout. 33. Escape restores the starting size.

**`announce.test.ts`**: 34. Clear-then-set re-announces an identical string. 35. Coalescing by key replaces within the window and batches presence into one sentence ("Asha and 2 others joined"). 36. Preference `off` silences presence and edits but not mode and access. 37. Per-frame rate limit for app-sent `announce`.

Shell UI (`*.ui.test.ts`) and kit (`ui/kit/src/`):

**`arrange.ui.test.ts`**: 38. Grip exposes `aria-valuenow/min/max/valuetext` and updates on Arrow. 39. Arrange menu: opens from the shortcut and the button, arrow navigation, disabled items are focusable with a described reason, Escape restores focus to the trigger. 40. After `movePane`, `detach` and `merge`, `document.activeElement` is the pane named in `ArrangeOutcome.focus`. 41. Live regions exist and are empty at mount.

**`collab.test.tsx` (kit)**: 42. Pill accessible name for each of the five states; `data-readonly` set; text present in the DOM in compact mode. 43. Popover traps and restores focus. 44. `PresenceStack` names include role; `PeerCursor` is `aria-hidden`; `PeerSelection` adds the describedby text. 45. `a11y.test.tsx` (extend): no nested interactive elements in the pill or stack.

**`tokens.test.ts` / `contrast.test.ts` (extend)**: 46. A `forced-colors: active` block exists for `.collab-pill`, `.grip`, `.snap-guide`, `.peer-outline`, and a `prefers-reduced-motion` block removes their transitions (the existing tests already assert media blocks by parsing CSS). 47. Peer hues and guides meet 3:1 in both themes.

Manual pass before release: VoiceOver + Safari/WebKit shell, NVDA + Windows build, Windows High Contrast, keyboard-only run of every row in § 6.2, 200 % text scale.

## 9. Open decisions

* **D1. `viewer` role.** Not served today. Options: (a) add `viewer` to workspace and project roles in the portal (recommended; small, matches the request); (b) treat it as a client-only alias of `guest`. The SDK type includes it either way.
* **D2. Portal store for team rooms** (§ 4.2) is new server work and needs an owner decision under the collab doc's "Next" rule. Without it only personal rooms and same-device sync work.
* **D3. Guest write access.** This design keeps guests read-only, matching the task matrix. If guests should edit rooms in projects they were invited to, change one row in § 2.1.
* **D4. Magnetic arrangement and runtimes.** No existing implementation was found. Confirm where that work lives and align it to `ArrangeOps` before Phase 5.
* **D5. Shortcut set** in § 6.2 needs a collision check against the native menu on macOS and Windows.

## 10. Phasing (each phase ≤ 5 files, type-check and tests green before the next)

| Phase | Files | Result |
| --- | --- | --- |
| 1 | `sdk/types/collab.ts`, `sdk/types/index.ts`, `sdk/js/test/collab-roles.test.ts` | Types, `effectiveRole`, `capabilitiesFor` |
| 2 | `sdk/js/src/collab.ts`, `errors.ts`, `mini.ts`, `index.ts`, `test/collab-room.test.ts` | Room core, personal driver, guards |
| 3 | `sdk/js/src/protocol.ts`, `ui/shell/src/state/bridgeMsg.ts`, `state/collabScope.ts`, `frame/AppFrame.tsx`, tests | `init.collab`, `collab.scope`, relay |
| 4 | `ui/shell/src/state/announce.ts`, `frame/Frame.tsx`, `frame/sidebar/dnd.ts`, `styles.css`, test | Shell-wide announcer |
| 5 | `state/arrange.ts`, `frame/Panes.tsx`, `frame/commands.ts`, `ui/kit/src/keys.ts`, tests | Keyboard arrangement, grip semantics (after D4) |
| 6 | `ui/kit/src/collab.tsx`, `tokens.css`, `index.ts`, `frame/TopBand.tsx`, test | Pill, presence, forced-colours and motion rules |
| 7 | Portal crate: table, routes, `events::translate`; host proxy; `teamDriver` | Team sync (after D2) |
| 8 | `apps/teamboard` (shared column arrangement) then `apps/notes` | First adopters; `docs/CONTRACT.md` § 5 updated |

Verification per phase: `pnpm -r exec tsc --noEmit`, `pnpm -r test`, and `cargo test` for phase 7.
