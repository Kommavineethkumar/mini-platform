# Builder: what an app can do for Mini

"Teach Mini to convert money, so I can just ask." Until now the best Builder could do was an app with a converter on its
page; Mini's Agent could not use it. A **tool** is a piece of an app's own code with named inputs that the Agent and other
apps can call, also while the app is closed. The code is `apps/builder/src/core/app/tools.ts`; the models read about it from
`platform.ts` (the planner) and `prompt.ts` (the builder).

Tables (`builder-app-records.md`) already give the Agent the records of an app. A tool is for the rest: converting, looking
up, totalling, checking, drafting.

## What the app writes

One block per tool, before the page's script. A browser never runs a script of this type.

```html
<script type="text/mini-tool" id="convert" data-title="Convert money"
  data-about="Converts an amount to another currency at today's rate."
  data-input='{"amount":"number!","from":"text!","to":"text!"}' data-output='{"amount":"number","rate":"number"}'>
const res = await mini.fetch("https://api.frankfurter.dev/v1/latest?base=" + encodeURIComponent(input.from));
if (!res.ok) throw new Error("The rates are not available right now.");
const rate = (await res.json()).rates[input.to];
return { amount: input.amount * rate, rate };
</script>
```

| Attribute | Meaning |
| --- | --- |
| `id` | lowercase letters, digits and dashes, at most 24; the action is `<app id>.<id>.v1` |
| `data-title`, `data-about` | what it does, for the person and for the Agent that chooses it |
| `data-input`, `data-output` | the fields, with the types of a table; `!` means it must be given |
| `data-does` | `reads` (the default), `changes` or `removes` |

A tool has no page, like a scheduled job (`builder-app-jobs.md`), and gets the same calls: `localStorage`, `mini.table`,
`mini.fetch`, `mini.ask`, `mini.use`, `mini.notify`. Inputs are checked before it runs. What it saves is written together
when it has finished. A sentence it throws is what the one who asked reads. At most 8 tools an app.

The page calls the same code with `await mini.tool("convert", { … })`, so the app's button and the Agent cannot disagree.

## What keeps it honest

The model writes this code, so what it may do is not taken on trust.

- **The side effect is worked out, not claimed.** Removing is `destructive`. Anything that calls `mini.fetch` or `mini.ask` is
  `external`, since the inputs may be the person's words. Changing the app's data, or a notification, is `local`. Only a tool
  that does none of these is `none`, and only that runs without the Agent asking.
- **A tool that does more than it said is refused.** One that `reads` and tried to save, or `changes` and tried to remove a
  record, fails with a sentence and nothing is saved.
- **Nothing is loosened.** Its websites, the AI model and other apps are read from its code with the rest of the app's: the
  person is asked before the app is kept and again when it is added. The host checks the same list on every call.
- Builder says before "Add to my Mini" what the Agent will be able to do.

The checks (`app.tool`) refuse what cannot work, with words the model can act on, and the smoke run runs each tool once with
plausible inputs, so a mistake in one starts a repair turn. The internet is refused there, so what a tool does with a real
answer is first seen in Mini.
