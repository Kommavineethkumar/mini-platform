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

```ts file=../apps/notes/src/api.ts lines=1-12
// The UI talks to the same actions an agent would: one code path (src/worker.ts) for both.
import { mini } from "@mini/sdk";
import type { AgentAccess, NoteKind, NotesActions } from "./core";
import type { ImportFile } from "./portable";

const notes = mini.typed<NotesActions>();

export const api = {
  /** `kind`: only notes of that kind (clips, recipes and so on); left out, every kind. `limit`: more than the usual 200 (at most 500). */
  list: (kind?: NoteKind, limit?: number) => notes.call("notes.list.v1", { ...(kind ? { kind } : {}), ...(limit ? { limit } : {}) }).then((r) => r.notes),
  /** One note as it is stored now. Rejects when it is gone or in Trash. */
  get: (id: string, expectedWorkspace?: string) => notes.call("notes.get.v1", { id, expectedWorkspace }).then((r) => r.note),
```

`mini.typed<NotesActions>()` gives typed `call` for the app's own actions. The type `NotesActions` lives in `core.ts` next to the logic, and the worker uses the same type with `defineWorker<NotesActions>`, so a renamed field is a compile error in both places.

### 2. Actions, honestly classified

The manifest describes every action for people and agents:

```json file=../apps/notes/manifest.json lines=30-65
      "title": "Save to Notes",
      "slots": [
        "pane",
        "sidebar-panel",
        "dock"
      ],
      "default": "pane",
      "unlisted": true
    },
    {
      "id": "about",
      "title": "Kept about this",
      "slots": [
        "sidebar-panel",
        "pane"
      ],
      "default": "sidebar-panel",
      "unlisted": true
    }
  ],
  "actions": [
    {
      "id": "notes.create.v1",
      "title": "Create a note",
      "description": "Adds a note. The first line becomes its title. Give url, sourceTitle or app to keep where a capture came from as a citation under the note. Give kind to say what it is; a capture from a web page is a clip unless you say otherwise.",
      "input": {
        "type": "object",
        "properties": {
          "text": {
            "type": "string",
            "description": "Note text (markdown-ish plain text)"
          },
          "pinned": {
            "type": "boolean"
          },
          "kind": {
```

Creating and updating are `local`; listing and searching are `none`; deleting is `destructive`, so an agent is always asked first. The widget action is `none` because the Dashboard calls it on a timer.

### 3. Storage: one key per note

```ts file=../apps/notes/src/worker.ts lines=7-18
import { heldKey } from "./baton";
import { sentKey } from "./board/send";
import { ALL_NOTES_ROW, onlyOpenIds, withOpenRows } from "./openRow";
import { LAUNCHER_NOTES, searchScreen } from "./launcherScreen";
import { KIN_SOURCE_FIELD, kinCitedPage, kinSourceOf, type SidebarEntry } from "@mini/types";
import { relayedSource } from "./capture/relay";
import { aboutLookup, aboutTerms } from "./about/match";
import { aboutSource } from "./about/source";
import { findMeeting, startMeeting, type MeetingStore } from "./meeting/serve";
import { dateOf, datedTodos, dayOf, todosIn, type DatedTodo, type Todo } from "./todos/model";
import { TODO_NOTE_KEY, WIDGET_LINES_TEXT, WIDGET_NOTES, WIDGET_TEXT, newTodoNote, tickIn, todoWords, todosWidget, undoTick, withTodo } from "./todos/widget";
import { mayHoldTicked, tickedSince, type TickedTodo } from "./todos/ticked";
```

Each note is a key `note:<id>`. Writes are small and independent, `list` finds the family by prefix, and nothing ever approaches the 1 MB value limit.

### 4. An action, start to finish

```ts file=../apps/notes/src/worker.ts lines=25-34

/** Keys per `getMany`. A note holds up to 200k characters, so a batch stays a few MB at worst. */
const MANY_BATCH = 16;
/** `getMany` batches in flight once the first has shown the host has it. */
const MANY_CONCURRENCY = 2;
/** One-key `get`s in flight on hosts without `getMany`. */
const GET_CONCURRENCY = 8;
/**
 * Notes a search reads at once, and a list, a widget or the sidebar while the index cannot answer: about 13 MB of
 * text if each note is full length and uses two bytes per character.
```

`requireText` and the other validators come from `core.ts`; they throw errors whose message is a plain sentence. The action logs an id, never the text, and only touches the sidebar when it matters.

### 5. The sidebar, without ever failing the action

```ts file=../apps/notes/src/worker.ts lines=20-23
import { appendAsk, appendText, foldName, foldedTitle, newRunningNote } from "./append";
import { copiedText, copyAsk } from "./copyNote";
import { type UnchangedNote, unchangedAnswer, unchangedAsk, unchangedIn } from "./unchanged";
import { backupAsk, backupPage } from "./backup";
```

Publishing the pinned notes is a courtesy to the person, so a failure is logged and swallowed. The sidebar is a view of the data, not the data. Note that it runs in the **worker**, so the sidebar is right even if Notes has never been opened this session.

### 6. Autosave and being a good frame

```ts file=../apps/notes/src/App.tsx lines=80-85
const sameReadingVisit = (a: NoteReading, b: NoteReading) => a.room === b.room && a.id === b.id && a.scope === b.scope &&
  a.actor === b.actor && a.epoch === b.epoch && a.navigation === b.navigation;
const readingContextKey = () => {
  const c = mini.context;
  return JSON.stringify([c?.account, c?.org, c?.workspace, c?.project]);
};
```

The editor saves 700 ms after typing stops. When the view is hidden or the workspace changes it **flushes at once**, so switching away never loses text; when it becomes visible again it reloads, because an action may have changed the data in the meantime. It also opens the note named by `mini.view.params` when it is opened from the sidebar or a Dashboard card.

The same component reacts to the workspace changing and to visibility:

```ts file=../apps/notes/src/App.tsx lines=93-94
const sortSetting = (): "recent" | "title" => (mini.settings.sort === "title" ? "title" : "recent");
const UNICODE_WS = /\s/;
```

### 7. Errors in plain words

```ts file=../apps/notes/src/api.ts lines=14-30
  /** `forkOf`: Passing paper's Copy only, the note the new one is a copy of (Notes' own id; the worker keeps it only from Notes itself). */
  create: (text: string, pinned = false, expectedWorkspace?: string, forkOf?: string, kind?: NoteKind) => notes.call("notes.create.v1", {
    text, pinned, expectedWorkspace, ...(forkOf ? { forkOf } : {}), ...(kind ? { kind } : {}),
  }),
  /** `expectedUpdatedAt`: refuse the write when the note changed after that time (a change made from a text read earlier). */
  update: (id: string, patch: { text?: string; pinned?: boolean; kind?: NoteKind; agentAccess?: AgentAccess }, expectedWorkspace?: string, expectedUpdatedAt?: number) => notes.call("notes.update.v1", { id, ...patch, expectedWorkspace, ...(expectedUpdatedAt !== undefined ? { expectedUpdatedAt } : {}) }).then((r) => r.note),
  /** Moves the note to Trash; `permanent` deletes it for good. */
  remove: (id: string, expectedWorkspace?: string, permanent = false, expectedTrashedAt?: number) => notes.call("notes.delete.v1", { id, expectedWorkspace, ...(permanent ? { permanent: true, expectedTrashedAt } : {}) }).then((r) => r.deleted),
  /** To Trash and back for a job over many notes (picknotes/): only while the note is as it was then. `toTrash` answers when it went, which `fromTrash` names. */
  toTrash: (id: string, expectedWorkspace: string | undefined, expectedUpdatedAt: number) => notes.call("notes.delete.v1", { id, expectedWorkspace, expectedUpdatedAt }).then((r) => ({ deleted: r.deleted, trashedAt: r.undo?.input.expectedTrashedAt })),
  fromTrash: (id: string, expectedWorkspace: string | undefined, expectedTrashedAt: number) => notes.call("notes.restore.v1", { id, expectedWorkspace, expectedTrashedAt }).then((r) => r.note),
  restore: (id: string, expectedWorkspace?: string) => notes.call("notes.restore.v1", { id, expectedWorkspace }).then((r) => r.note),
  trash: (kind?: NoteKind) => notes.call("notes.trash.list.v1", kind ? { kind } : {}).then((r) => r.notes),
  revisions: (id: string) => notes.call("notes.revisions.list.v1", { id }).then((r) => r.revisions),
  /** Adds `.md` files as notes; answers what became a note and what was skipped, each with why (portable.ts). */
  importFiles: (files: ImportFile[], duplicates?: "keep", expectedWorkspace?: string) => notes.call("notes.import.v1", { files, ...(duplicates ? { duplicates } : {}), expectedWorkspace }),
  restoreRevision: (id: string, revisionId: string, expectedWorkspace?: string) => notes.call("notes.revisions.restore.v1", { id, revisionId, expectedWorkspace }).then((r) => r.note),
```

The view maps host error codes to sentences. Nothing the person sees is a code.

### 8. Being a good citizen of Mini

```json file=../apps/notes/manifest.json lines=231-283
        "type": "object",
        "properties": {
          "notes": {
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "id": {"type": "string"},
                "title": {"type": "string"},
                "text": {"type": "string"},
                "kind": {"type": "string"},
                "pinned": {"type": "boolean"},
                "createdAt": {"type": "number", "description": "ms time"},
                "updatedAt": {"type": "number", "description": "ms time"},
                "snippet": {"type": "string", "description": "the words around the match"}
              }
            }
          }
        },
        "required": [
          "notes"
        ]
      },
      "sideEffect": "none",
      "handler": "worker",
      "preview": {
        "kind": "text",
        "template": "Lists notes that contain every word of “{query}”. Changes nothing."
      }
    },
    {
      "id": "notes.get.v1",
      "title": "Read a note",
      "description": "Reads one note by its id: its text and when it last changed. A note in Trash is not read. agentAccess read means agents may read this note but not change it.",
      "input": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string"
          },
          "expectedWorkspace": {
            "type": "string",
            "description": "Reject the read if the active workspace has changed"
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
