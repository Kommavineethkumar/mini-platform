# Examples

Two walkthroughs. The first reads **Notes**, a real app that ships with Mini, to show how the pieces in this documentation fit together in an app you can open and run. The second builds a small app from nothing, **Water**, with a widget for the Dashboard, and runs it on the real host.

Every file shown here is included from the repository, not retyped, so it is the code that ran. The finished apps are in `apps/notes` and `developer/examples/water`; `developer/examples/cap-tour` has a snippet for every capability.

## Walkthrough: Notes

Notes keeps plain-text notes per workspace, lets people search and pin them, shows pinned notes in the sidebar and on the Dashboard, and accepts text sent from other apps. It is about 500 lines of TypeScript.

| File | Role |
| --- | --- |
| `manifest.json` | One view, six actions, two capabilities, a setting, a widget and three intents |
| `src/core.ts` | Pure logic: titles, search, sorting, validation, sidebar entries, widget data. No imports |
| `src/worker.ts` | The six actions, run headless by the host |
| `src/api.ts` | The UI's typed client for the same actions, and `explain()` for errors |
| `src/App.tsx` | The view: list, editor, search, autosave |
| `test/` | vitest tests with a fake `ctx` |

### 1. The design decision: the UI is a client of the actions

Notes has no private API. The view calls `notes.create.v1`, `notes.list.v1` and the rest, the same actions an agent, the `mini call` command or another app uses. There is one code path, so what an agent can do and what the UI can do never drift apart, and the agent gets the same validation and error messages.

```ts file=../apps/notes/src/api.ts region=client
const notes = mini.typed<NotesActions>();

export const api = {
  /** `kind`: only notes of that kind (clips, recipes and so on); left out, every kind. `limit`: more than the usual 200 (at most 2,000). */
  list: (kind?: NoteKind, limit?: number) => notes.call("notes.list.v1", { ...(kind ? { kind } : {}), ...(limit ? { limit } : {}) }).then((r) => r.notes),
  /** How many notes there are; `undefined` where Mini cannot say. */
  count: () => notes.call("notes.list.v1", { limit: 1, total: true }).then((r) => r.total),
  /** One note as it is stored now. Rejects when it is gone or in Trash. */
  get: (id: string, expectedWorkspace?: string) => notes.call("notes.get.v1", { id, expectedWorkspace }).then((r) => r.note),
```

`mini.typed<NotesActions>()` gives typed `call` for the app's own actions. The type `NotesActions` lives in `core.ts` next to the logic, and the worker uses the same type with `defineWorker<NotesActions>`, so a renamed field is a compile error in both places.

### 2. Actions, honestly classified

The manifest describes every action for people and agents:

```json file=../apps/notes/manifest.json entry=actions:notes.restore.v1
{
  "id": "notes.restore.v1",
  "title": "Restore a note from Trash",
  "description": "Brings a note back from Trash with its text, pin and earlier versions as they were.",
  "input": {
    "type": "object",
    "properties": {
      "id": {
        "type": "string"
      },
      "expectedTrashedAt": {
        "type": "integer",
        "minimum": 0,
        "description": "For Undo, restore only the note moved to Trash at this timestamp"
      },
      "expectedWorkspace": {
        "type": "string",
        "description": "Reject the write if the active workspace has changed"
      }
    },
    "required": [
      "id"
    ]
  },
  "output": {
    "type": "object",
    "properties": {
      "note": {
        "type": "object",
        "description": "The note as it is now",
        "properties": {
          "id": {
            "type": "string"
          },
          "title": {
            "type": "string",
            "description": "its first line"
          },
          "text": {
            "type": "string",
            "description": "all of it, as Markdown"
          },
          "kind": {
            "type": "string",
            "enum": [
              "note",
              "clip",
              "bookmark",
              "transcript",
              "recipe",
              "notebook"
            ]
          },
          "pinned": {
            "type": "boolean"
          },
          "createdAt": {
            "type": "number",
            "description": "ms time"
          },
          "updatedAt": {
            "type": "number",
            "description": "ms time"
          },
          "agentAccess": {
            "type": "string",
            "description": "read when agents and apps may not change it. Left out otherwise"
          }
        },
        "required": [
          "id",
          "title",
          "text",
          "kind",
          "pinned",
          "createdAt",
          "updatedAt"
        ]
      },
      "restored": {
        "type": "boolean",
        "description": "false when it was not in Trash"
      },
      "undo": {
        "type": "object",
        "description": "How to take this change back: one of Notes' own actions and its input, with what it does in a line.",
        "properties": {
          "action": {
            "type": "string"
          },
          "input": {
            "type": "object"
          },
          "title": {
            "type": "string"
          }
        }
      }
    },
    "required": [
      "note",
      "restored"
    ]
  },
  "sideEffect": "local",
  "handler": "worker",
  "preview": {
    "kind": "text",
    "template": "Takes note {id} out of Trash, with its text, pin and versions as they were"
  }
}
```

Creating, updating and restoring are `local`; listing and searching are `none`; deleting is `destructive`, so an agent is always asked first. The widget action is `none` because the Dashboard calls it on a timer.

### 3. Storage: one key per note

```ts file=../apps/notes/src/worker.ts region=storage
const kv = {
  get: async (ctx: WorkerCtx, id: string, expectedWorkspace?: string): Promise<Note | null> => {
    const r = await ctx.cap<{ value?: Note | null }>("storage.kv", expectedWorkspace === undefined ? "get" : "getGuarded", { key: KEY_PREFIX + id, expectedWorkspace });
    const note = r?.value ?? null;
    if (note !== null && !isNote(note)) throw unread("That note");
    return note;
  },
  set: (ctx: WorkerCtx, n: Note, expectedWorkspace?: string) => ctx.cap("storage.kv", expectedWorkspace === undefined ? "set" : "setGuarded", { key: KEY_PREFIX + n.id, value: n, expectedWorkspace }),
};
```

Each note is a key `note:<id>`. Writes are small and independent, `list` finds the family by prefix, and nothing ever approaches the 1 MB value limit.

### 4. An action, start to finish

```ts file=../apps/notes/src/worker.ts region=create
/** Makes a note. `id`: one agreed on with others that may be making it too (`idTogether`); null when one of them already has. */
async function createNote(input: NotesActions["notes.create.v1"]["input"], ctx: WorkerCtx, id?: string): Promise<CreatedNote | null> {
  if (input.expectedWorkspace !== undefined && input.expectedWorkspace !== ctx.context.workspace) throw Object.assign(new Error("Workspace changed; return to the original workspace to save."), { code: "conflict" });
  // A capture (an intent with a source) keeps where it came from as a citation footer.
  const text = requireText(captureText(requireText(input?.text), { url: input.url, title: input.sourceTitle, app: input.app }));
  const asked = optionalKind(input?.kind), asLook = lookPatch(input?.look);
  const now = Date.now();
  // Kin: a capture from another app keeps the entry it was saved from (ids only), when that app named one.
  // "Save to Notes": a capture the person saved from Notes' own sheet passes the Browser tab on (capture/relay.ts).
  const source = captureSource(input?.kinFrom, ctx.actor, input?.kinPage) ?? relayedSource(input?.kinSource, ctx.actor);
  // Kin: a note an agent run created keeps the chat that made it (ids only), when the run's guard named one.
  const madeBy = makerOf(input?.kinFrom, ctx.actor);
  // Kin: a copy Notes made for Passing paper keeps the note it was copied from (Notes' own id, only from Notes itself).
  const original = await forkOriginal(ctx, input?.forkOf, input.expectedWorkspace);
  const forkedFrom = original?.id;
  // What it is: the kind asked for; else a copy is what its original is; else a capture that names a web page (its
  // `url`, or the Browser tab it was saved from) is a clip; else a plain note, which stores no `kind` at all.
  const kind = asked ?? (original ? kindOf(original) : source || /^https?:/i.test(safeUrl(input.url) ?? "") ? "clip" : "note");
  // The same note asked for again in the same chat: one is enough, and it stays as it is.
  const there = id === undefined && madeBy && !forkedFrom ? await madeAlready(ctx, text, kind, madeBy, now) : undefined;
  if (there) return { id: there.id, note: view(there), already: true, undo: null };
  const note = withKind<Note>({ id: id ?? newId(now), text, pinned: input.pinned === true, createdAt: now, updatedAt: now, ...(source ? { source } : {}), ...(madeBy ? { madeBy } : {}), ...(forkedFrom ? { forkedFrom } : {}) }, kind);
  // A copy looks like the note it is a copy of.
  const look = asLook ? patched({}, asLook) : lookOf(original);
  if (look.icon || look.cover) note.look = look;
  // "Kept about this": a note jotted in Notes' own panel about a chat cites that chat (about/source.ts).
  if (!note.source) { const about = aboutSource((input as { aboutChat?: unknown })?.aboutChat, ctx.actor); if (about) note.source = about; }
  if (id === undefined) await kv.set(ctx, note, input.expectedWorkspace);
  else if (!await swapNote(ctx, null, note, input.expectedWorkspace)) return null;
  ctx.log("created", note.id);
  // The way back to what an app made it of. Never a reason for the note not to be there.
  const way = wayOfCreate(input, ctx.actor);
  if (way) try { await ctx.cap("storage.kv", "set", { key: wayKey(note.id), value: way }); } catch (e) { ctx.log("way back not kept", String((e as Error)?.message ?? e)); }
  await publishSidebar(ctx);
  // With a sum of its words: a line added since and taken out again leaves it the note that was made, and it can still go.
  const undo = undoCreate(note);
  // In a team's place Notes shows the team's notes, and this one is not among them: whoever reads the answer is told where it went.
  return { id: note.id, note: view(note), undo: { ...undo, input: { ...undo.input, expectedMark: markOf(note.text) } }, ...(isTeamWorkspace(ctx.context) ? { message: OWN_NOTE } : {}) };
}
```

`requireText` and the other validators come from `core.ts`; they throw errors whose message is a plain sentence. The action logs an id, never the text, and only touches the sidebar when it matters.

### 5. The sidebar, without ever failing the action

```ts file=../apps/notes/src/worker.ts region=sidebar
async function publishSidebar(ctx: WorkerCtx) {
  try {
    const pinned = (await indexedLive(ctx, "pinnedOnly", SIDEBAR_LIMIT, false)) ?? (await newestLive(ctx, SIDEBAR_LIMIT, true));
    const shown = pinned.notes.filter((n) => n.pinned);
    // Pins as places: each pinned note's kept spot (place.ts), read only to say whether it is still in the note.
    let spots = new Map<string, unknown>();
    try { spots = await readMany(ctx, shown.flatMap((n) => [spotKey(n.id), placesKey(n.id)])); } catch (e) { ctx.log("spots not read", String((e as Error)?.message ?? e)); }
    // The recent rows are a glance: if they cannot be read, the pinned rows still go out.
    let recent: Note[] = [];
    let total = 0;
    try { ({ notes: recent, total } = (await indexedLive(ctx, "updated", RECENT_WINDOW, false)) ?? (await newestLive(ctx, RECENT_WINDOW, false))); } catch (e) { ctx.log("recent notes not read", String((e as Error)?.message ?? e)); }
    const listed: SidebarEntry[] = [
      ...sidebarEntries(pinned.notes, (n) => placeStateOf(n.text, spots.get(spotKey(n.id))), (n) => morePlaceStates(titleOf(n.text), n.text, spots.get(placesKey(n.id)))),
      ...recentEntries(recent),
    ];
    // Last, so that little can change between reading the marks and putting them back.
    let marked: SidebarEntry[] = [];
    let open = new Map<string, unknown>();
    try {
      marked = (await ctx.cap<{ entries?: SidebarEntry[] }>("shell.sidebar", "list", {}))?.entries ?? [];
      const ids = onlyOpenIds(listed, marked);
      if (ids.length) open = await readMany(ctx, ids.map((id) => `${KEY_PREFIX}${id}`));
    } catch (e) { ctx.log("open notes not read", String((e as Error)?.message ?? e)); }
    const rows = withOpenRows(listed, marked, (id) => { const n = open.get(`${KEY_PREFIX}${id}`); return isNote(n) && !isTrashed(n) ? n : undefined; });
    await ctx.cap("shell.sidebar", "set", { entries: total > rows.length ? [...rows, ALL_NOTES_ROW] : rows });
  } catch (e) { ctx.log("sidebar not updated", String((e as Error)?.message ?? e)); }
}
```

Publishing the pinned notes is a courtesy to the person, so a failure is logged and swallowed. The sidebar is a view of the data, not the data. Note that it runs in the **worker**, so the sidebar is right even if Notes has never been opened this session.

### 6. Autosave and being a good frame

```ts file=../apps/notes/src/App.tsx region=autosave
const flush = useCallback(async () => {
  window.clearTimeout(timer.current);
  do { if (!await runSave()) return false; } while (pending.current !== null);
  return true;
}, [runSave]);
```

The editor saves 700 ms after typing stops. When the view is hidden or the workspace changes it **flushes at once**, so switching away never loses text; when it becomes visible again it reloads, because an action may have changed the data in the meantime. It also opens the note named by `mini.view.params` when it is opened from the sidebar or a Dashboard card.

The same component reacts to the workspace changing and to visibility:

```ts file=../apps/notes/src/App.tsx region=visibility
const offVis = mini.on("visibility", (v) => { if (v) refreshOnReturn(); else { returning.current = null; void flush(); } });
```

### 7. Errors in plain words

```ts file=../apps/notes/src/api.ts region=errors
/** Say what went wrong in plain words. */
export function explain(e: unknown): string {
  const code = (e as { code?: string })?.code;
  const msg = (e as { message?: string })?.message ?? String(e);
  switch (code) {
    case "not_in_mini": return msg;
    case "capability_not_granted":
    case "capability_not_declared": return "Notes is not allowed to store data. Reinstall it, or allow storage in the app's settings.";
    case "request_denied": return "That change was not allowed.";
    case "request_expired": return "Nobody answered the approval request in time.";
    case "network_error": return "Can't reach Mini right now. Is it still running?";
    case "timeout": return "That took too long. Try again.";
    case "worker_error": return `Notes could not do that: ${msg}`;
    default: return msg;
  }
}
```

The view maps host error codes to sentences. Nothing the person sees is a code.

### 8. Being a good citizen of Mini

```json file=../apps/notes/manifest.json entry=intents
[
  {
    "intent": "show.note",
    "title": "Open the note",
    "view": "main"
  },
  {
    "intent": "share.url",
    "title": "Save to Notes",
    "view": "capture"
  },
  {
    "intent": "share.text",
    "title": "Save to Notes",
    "view": "capture"
  },
  {
    "intent": "create.note",
    "title": "New note",
    "action": "notes.create.v1",
    "map": {
      "text": "{$.title}\n\n{$.text}",
      "url": "$.url",
      "sourceTitle": "$.sourceTitle",
      "app": "$.app",
      "kinFrom": "$.kinFrom",
      "kinPage": "$.kinPage",
      "kind": "$.kind"
    },
    "result": {
      "view": "main",
      "params": {
        "noteId": "$.id",
        "made": "app"
      }
    }
  }
]
```

Three intents make Notes a target of "send to": a link, some text or "new note" from any other app lands in a note, with `map` shaping the incoming data into the action's input. The widget declaration makes a "Pinned notes" card on the Dashboard whose rows open the note. See [Integrating with Mini](integrating.md).

### 9. Tests

`apps/notes/test` has a fake `ctx` (`fake-ctx.ts`), tests for the pure logic (`core.test.ts`), the actions (`worker.test.ts`), the sidebar entries and the widget data. Run them with `pnpm --filter @mini-app/notes test`. The rule they follow: **test through the same entry points an agent would use**, with a fake only for the host.

## Build a tiny widget app end to end

You will build Water: log what you drink, see today against a goal, and put two cards on the Dashboard. It takes about fifteen minutes. The commands assume the Mini repository as the working directory and a built `mini` binary at `target/debug/mini`.

### 1. Scaffold

```sh
node tools/create-app.mjs water --id dev.acme.water --title "Water" --publisher acme:Acme
pnpm install
```

This creates `apps/water` with a view, one worker action and a test (see the [Quickstart](quickstart.md)). The next steps replace its files with the ones below. The finished app is also in `developer/examples/water` if you would rather copy it.

### 2. The manifest

One view, four actions, one capability, one setting and two widgets. Three actions are `none` (they only read); `water.log.v1` is `local`.

```json file=examples/water/manifest.json
{
  "schema": "mini.app/v1",
  "id": "dev.acme.water",
  "name": "Water",
  "version": "0.1.0",
  "publisher": { "id": "acme", "name": "Acme" },
  "description": "Log the water you drink and see today's total on your dashboard.",
  "icon": "icon.svg",
  "category": "productivity",
  "entry": { "ui": "ui/index.html", "worker": "worker.js" },
  "views": [
    { "id": "main", "title": "Water", "slots": ["pane", "sidebar-panel", "full-page"], "default": "pane" }
  ],
  "actions": [
    {
      "id": "water.log.v1",
      "title": "Log water",
      "description": "Adds an amount of water, in millilitres, to today's total.",
      "input": { "type": "object", "properties": { "ml": { "type": "integer", "minimum": 1, "maximum": 5000, "description": "Millilitres drunk" } }, "required": ["ml"] },
      "output": { "type": "object", "properties": { "todayMl": { "type": "integer" }, "goalMl": { "type": "integer" } }, "required": ["todayMl", "goalMl"] },
      "sideEffect": "local",
      "handler": "worker"
    },
    {
      "id": "water.today.v1",
      "title": "Today's water",
      "description": "Returns how much water was logged today and the daily goal.",
      "input": { "type": "object", "properties": {} },
      "output": { "type": "object", "properties": { "todayMl": { "type": "integer" }, "goalMl": { "type": "integer" } }, "required": ["todayMl", "goalMl"] },
      "sideEffect": "none",
      "handler": "worker"
    },
    {
      "id": "water.widget.today.v1",
      "title": "Water today (widget data)",
      "description": "Widget data: today's total against the goal.",
      "input": { "type": "object", "properties": {} },
      "output": { "type": "object" },
      "sideEffect": "none",
      "handler": "worker"
    },
    {
      "id": "water.widget.week.v1",
      "title": "Water this week (widget data)",
      "description": "Widget data: a bar chart of the last few days.",
      "input": { "type": "object", "properties": { "days": { "type": "integer", "minimum": 3, "maximum": 14 } } },
      "output": { "type": "object" },
      "sideEffect": "none",
      "handler": "worker"
    }
  ],
  "widgets": [
    {
      "id": "today",
      "title": "Water today",
      "description": "What you have drunk today, against your goal",
      "action": "water.widget.today.v1",
      "sizes": ["s", "m"],
      "defaultSize": "s",
      "refreshSec": 300
    },
    {
      "id": "week",
      "title": "Water this week",
      "description": "A bar for each of the last days",
      "action": "water.widget.week.v1",
      "sizes": ["m", "l"],
      "defaultSize": "m",
      "refreshSec": 600,
      "input": { "type": "object", "properties": { "days": { "type": "integer", "minimum": 3, "maximum": 14, "default": 7 } } }
    }
  ],
  "capabilities": [
    { "id": "storage.kv", "reason": "Keep your daily totals on this device" }
  ],
  "settings": [
    { "key": "goalMl", "type": "number", "title": "Daily goal (ml)", "default": 2000 }
  ],
  "roles": ["desktop", "server"],
  "minHost": "0.1.0"
}
```

Two things to notice. The widget actions (`water.widget.*`) are ordinary actions with `sideEffect: "none"`; the `widgets` entries only point at them and say which sizes and refresh interval to use. And the second widget has an `input` schema, which becomes a small settings form on the Dashboard ("days": 3 to 14).

### 3. The logic, with no imports

```ts file=examples/water/src/core.ts
// Pure logic shared by the worker and the view. No imports: it is bundled into worker.js.

export const DEFAULT_GOAL_ML = 2000;

/** The kv key for a day, in UTC: `day:2026-11-07`. */
export const dayKey = (at: number): string => `day:${new Date(at).toISOString().slice(0, 10)}`;

/** The last `n` day keys, oldest first, ending with the day of `now`. */
export function lastDays(n: number, now: number): { key: string; label: string }[] {
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return Array.from({ length: n }, (_, i) => {
    const at = now - (n - 1 - i) * 86_400_000;
    return { key: dayKey(at), label: names[new Date(at).getUTCDay()]! };
  });
}

/** `goalMl` from the person's settings, falling back to the default when it is missing or not a positive number. */
export function goalOf(settings: Record<string, unknown> | undefined): number {
  const v = settings?.goalMl;
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : DEFAULT_GOAL_ML;
}

export function requireMl(v: unknown): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 5000) throw new Error('"ml" must be a whole number between 1 and 5000');
  return v;
}

/** Widget data (CONTRACT § 3.7): a metric with a delta against yesterday. */
export function todayWidget(todayMl: number, yesterdayMl: number, goalMl: number) {
  const left = Math.max(0, goalMl - todayMl);
  return {
    kind: "metric" as const,
    title: "Water today",
    value: todayMl,
    unit: "ml",
    delta: { value: todayMl - yesterdayMl, good: todayMl >= yesterdayMl },
    caption: left === 0 ? "Goal reached" : `${left} ml to go of ${goalMl} ml`,
    updatedAt: Date.now(),
  };
}

/** Widget data: a bar chart, one bar per day. */
export function weekWidget(days: { label: string; ml: number }[], goalMl: number) {
  const total = days.reduce((sum, d) => sum + d.ml, 0);
  return {
    kind: "chart" as const,
    title: "Water this week",
    subtitle: `${Math.round(total / days.length)} ml a day on average, goal ${goalMl} ml`,
    chart: "bar" as const,
    series: [{ name: "Water (ml)", points: days.map((d): [string, number] => [d.label, d.ml]) }],
    updatedAt: Date.now(),
  };
}
```

All the decisions are here: what a day is (UTC, so totals do not change when you travel), how the goal falls back to a default, what a valid amount is, and what each widget looks like. Because it has no imports, it is trivial to test and is bundled into both the worker and the view.

### 4. The worker

```ts file=examples/water/src/worker.ts
import { defineWorker } from "@mini/sdk/worker";
import type { WorkerCtx } from "@mini/sdk/worker";
import { dayKey, goalOf, lastDays, requireMl, todayWidget, weekWidget } from "./core";

export type Actions = {
  "water.log.v1": { input: { ml: number }; output: { todayMl: number; goalMl: number } };
  "water.today.v1": { input: Record<string, never>; output: { todayMl: number; goalMl: number } };
  "water.widget.today.v1": { input: Record<string, never>; output: ReturnType<typeof todayWidget> };
  "water.widget.week.v1": { input: { days?: number }; output: ReturnType<typeof weekWidget> };
};

async function read(ctx: WorkerCtx, key: string): Promise<number> {
  const r = await ctx.cap<{ value?: number | null }>("storage.kv", "get", { key });
  return r.value ?? 0;
}

export default defineWorker<Actions>({
  async "water.log.v1"(input, ctx) {
    const ml = requireMl(input?.ml);
    const key = dayKey(Date.now());
    const todayMl = (await read(ctx, key)) + ml;
    await ctx.cap("storage.kv", "set", { key, value: todayMl });
    ctx.log("logged", ml);
    return { todayMl, goalMl: goalOf(ctx.settings) };
  },

  async "water.today.v1"(_input, ctx) {
    return { todayMl: await read(ctx, dayKey(Date.now())), goalMl: goalOf(ctx.settings) };
  },

  // A widget action has sideEffect "none" and returns WidgetData; the Dashboard draws it.
  async "water.widget.today.v1"(_input, ctx) {
    const now = Date.now();
    const [today, yesterday] = await Promise.all([read(ctx, dayKey(now)), read(ctx, dayKey(now - 86_400_000))]);
    return todayWidget(today, yesterday, goalOf(ctx.settings));
  },

  async "water.widget.week.v1"(input, ctx) {
    const n = Math.min(14, Math.max(3, Math.floor(input?.days ?? 7)));
    const days = await Promise.all(lastDays(n, Date.now()).map(async (d) => ({ label: d.label, ml: await read(ctx, d.key) })));
    return weekWidget(days, goalOf(ctx.settings));
  },
});
```

`read` unwraps the `{value}` that `storage.kv/get` returns. `water.log.v1` adds to today's total and returns the new state. The two widget actions only read and return `WidgetData`.

### 5. The view

```tsx file=examples/water/src/main.tsx
import "@mini/kit";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Empty, ErrorNote, Field, StepsBar } from "@mini/kit";
import type { Actions } from "./worker";

const water = mini.typed<Actions>();

function App() {
  const [today, setToday] = useState<{ todayMl: number; goalMl: number } | null>(null);
  const [custom, setCustom] = useState("");
  const [error, setError] = useState<string | null>(null);

  const refresh = () => water.call("water.today.v1", {}).then(setToday, (e) => setError((e as Error).message));
  useEffect(() => {
    void refresh();
    const off = mini.on("visibility", (visible) => { if (visible) void refresh(); });
    return off;
  }, []);
  useEffect(() => { mini.ui.setTitle("Water", today ? `${today.todayMl} of ${today.goalMl} ml` : undefined); }, [today?.todayMl]);

  async function log(ml: number) {
    setError(null);
    try { setToday(await water.call("water.log.v1", { ml })); setCustom(""); } catch (e) { setError((e as Error).message); }
  }

  if (!today) return <div class="mini-root" style={{ padding: 20 }}>{error ?? "Loading…"}</div>;
  const customMl = Number(custom);
  return (
    <div class="mini-root" style={{ padding: 20, display: "flex", flexDirection: "column", gap: 14, maxWidth: 380 }}>
      {today.todayMl === 0 ? <Empty icon="chart" title="Nothing logged yet" sub="Log a glass to get started." /> : (
        <div>
          <div class="num" style={{ fontSize: 30, fontWeight: 600 }}>{today.todayMl} <span class="muted" style={{ fontSize: 14 }}>of {today.goalMl} ml</span></div>
          <StepsBar done={Math.min(today.todayMl, today.goalMl)} total={today.goalMl} />
        </div>
      )}
      <div style={{ display: "flex", gap: 8 }}>
        <Button onClick={() => log(250)}>+ Glass 250 ml</Button>
        <Button onClick={() => log(500)}>+ Bottle 500 ml</Button>
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
        <Field label="Other amount (ml)" value={custom} onInput={setCustom} onEnter={() => customMl > 0 && log(customMl)} width={160} />
        <Button kind="primary" disabled={!(customMl > 0)} onClick={() => log(customMl)}>Log</Button>
      </div>
      <ErrorNote error={error} />
    </div>
  );
}

const root = document.getElementById("app")!;
mini.ready().then(() => render(<App />, root), (e) => { root.textContent = (e as Error).message; });
```

The view calls the actions through `mini.typed<Actions>()`, shows an empty state when nothing is logged, refreshes when it becomes visible, sets the pane title, and shows errors with `ErrorNote`. Everything is a kit component, so it is right in dark mode without any extra code.

### 6. Test

```ts file=examples/water/test/worker.test.ts
import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import type { WorkerCtx } from "@mini/sdk/worker";
import worker from "../src/worker";
import { dayKey, goalOf, lastDays, requireMl, todayWidget } from "../src/core";

/** A fake ctx with an in-memory storage.kv: enough to test actions without the host. */
function fakeCtx(settings: Record<string, unknown> = {}) {
  const kv = new Map<string, unknown>();
  const ctx = {
    log: () => {}, settings, actor: { kind: "user" }, context: { workspace: "local:test" },
    cap: async (_c: string, op: string, a: any) => (op === "get" ? { value: kv.get(a.key) ?? null } : (kv.set(a.key, a.value), {})),
  } as unknown as WorkerCtx;
  return { ctx, kv };
}

describe("water actions", () => {
  it("adds up what is logged today", async () => {
    const { ctx } = fakeCtx();
    await worker["water.log.v1"]({ ml: 250 }, ctx);
    expect(await worker["water.log.v1"]({ ml: 500 }, ctx)).toEqual({ todayMl: 750, goalMl: 2000 });
    expect(await worker["water.today.v1"]({}, ctx)).toEqual({ todayMl: 750, goalMl: 2000 });
  });
  it("uses the goal from settings", async () => {
    const { ctx } = fakeCtx({ goalMl: 3000 });
    expect((await worker["water.today.v1"]({}, ctx)).goalMl).toBe(3000);
  });
  it("rejects amounts that make no sense", async () => {
    const { ctx } = fakeCtx();
    await expect(worker["water.log.v1"]({ ml: 0 }, ctx)).rejects.toThrow(/between 1 and 5000/);
    expect(() => requireMl(1.5)).toThrow();
  });
});

describe("widget data", () => {
  it("is a metric with a delta against yesterday", async () => {
    const { ctx, kv } = fakeCtx();
    kv.set(dayKey(Date.now() - 86_400_000), 1000);
    await worker["water.log.v1"]({ ml: 1500 }, ctx);
    const w = await worker["water.widget.today.v1"]({}, ctx);
    expect(w).toMatchObject({ kind: "metric", value: 1500, unit: "ml", delta: { value: 500, good: true }, caption: "500 ml to go of 2000 ml" });
  });
  it("says when the goal is reached", () => {
    expect(todayWidget(2100, 0, 2000).caption).toBe("Goal reached");
  });
  it("is a bar chart with one point per day, oldest first", async () => {
    const { ctx } = fakeCtx();
    await worker["water.log.v1"]({ ml: 400 }, ctx);
    const w = await worker["water.widget.week.v1"]({ days: 5 }, ctx);
    expect(w.kind).toBe("chart");
    expect(w.series[0]!.points).toHaveLength(5);
    expect(w.series[0]!.points[4]![1]).toBe(400);
  });
  it("passes the SDK's shape check (null means valid)", async () => {
    const { ctx } = fakeCtx();
    await worker["water.log.v1"]({ ml: 300 }, ctx);
    expect(checkWidgetData(await worker["water.widget.today.v1"]({}, ctx))).toBeNull();
    expect(checkWidgetData(await worker["water.widget.week.v1"]({ days: 7 }, ctx))).toBeNull();
    expect(checkWidgetData({ kind: "chart" })).toMatch(/series/);
  });
  it("lastDays ends today and goalOf ignores junk", () => {
    expect(lastDays(3, Date.UTC(2026, 10, 7)).map((d) => d.label)).toEqual(["Thu", "Fri", "Sat"]);
    expect(goalOf({ goalMl: "lots" })).toBe(2000);
  });
});
```

```sh
pnpm --filter @mini-app/water test
```

```text
 ✓ test/worker.test.ts (8 tests)
```

### 7. Build, pack and install

```sh
pnpm --filter @mini-app/water build
node tools/pack-apps.mjs --apps water
target/debug/mini serve --port 17410 --profile /tmp/water-try --dev &
target/debug/mini app install packages/.local/dev.acme.water.minipkg --yes --profile /tmp/water-try
```

```text
Installed Water 0.1.0 (user)
```

### 8. Call it

```sh
target/debug/mini call water.log.v1 '{"ml":250}' --profile /tmp/water-try
target/debug/mini call water.widget.today.v1 '{}' --profile /tmp/water-try
```

```json
{ "goalMl": 2000, "todayMl": 250 }
{
  "kind": "metric",
  "title": "Water today",
  "value": 250,
  "unit": "ml",
  "delta": { "value": 250, "good": true },
  "caption": "1750 ml to go of 2000 ml",
  "updatedAt": 1794072598788
}
```

(`updatedAt` is the current time in milliseconds, so yours differs.) And the weekly chart, as three bars:

```sh
target/debug/mini call water.widget.week.v1 '{"days":3}' --profile /tmp/water-try
```

```json
{
  "kind": "chart",
  "title": "Water this week",
  "subtitle": "83 ml a day on average, goal 2000 ml",
  "chart": "bar",
  "series": [{ "name": "Water (ml)", "points": [["Thu", 0], ["Fri", 0], ["Sat", 250]] }],
  "updatedAt": 1794072598807
}
```

Change the goal in Water's settings and call `water.today.v1` again: `goalMl` follows. A bad amount is refused in plain words:

```sh
target/debug/mini call water.log.v1 '{"ml":0}' --profile /tmp/water-try
```

```text
mini: "ml" must be a whole number between 1 and 5000 (worker_error)
```

### 9. See it on the Dashboard

Open Mini, choose the Dashboard, **Add widget**, and pick **Water today** or **Water this week**. The Dashboard calls your widget action on its own, draws the result with Mini's components, and refreshes it every five or ten minutes, on focus, and on demand. The card shows whatever your action returned; if the shape were wrong, [`checkWidgetData`](testing.md#testing-widgets) in your test would have told you.

A host without widgets still installs Water; it simply has no cards. That is the safe way to ship a new surface: declare it, and everything else keeps working.

### 10. Where to go next

* Add a `water.undo.v1` action (`local`) and a "Undo" button.
* Add an `items[].action` button to a list widget so a card can do something.
* Handle `intents`: a `create.note`-style handler that logs water from text.
* Read [Packaging and publishing](publishing.md) and publish it to your organisation.
