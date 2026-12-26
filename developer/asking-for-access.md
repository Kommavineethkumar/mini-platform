# Asking for access, and going on after a no (`mini.access`)

A person can say no to a permission when they install your app, allow it for an hour or a week, or take it back at any time. Your app
should ask when it needs something, say why, and stay useful after a no.

```ts
const r = await mini.access.use("host.fs", "To save the report beside your other files", () => mini.fs.writeText(path, text));
if (!r.ok) showLine(r.says);   // one calm line; nothing else changed
```

`use` does the work. When it is refused for want of this access, Mini shows its card with your reason, and the work is done again after a yes.

## What the person sees

Mini draws the card: what is asked for in Mini's words, and under it your reason, marked as yours (*Notes says: "…"*). They choose
**Don't allow**, **Allow once** (where one call is a thing) or **Choose for how long…**, which opens your app's page in the Library: an hour, a day, a
week, or until they take it back. A yes there answers your app at once. The page also shows what the app really used lately and takes any of it back.

## The calls

| Call | What it does |
| --- | --- |
| `mini.access.check(capability)` | How it stands. Asks nobody. |
| `mini.access.ask(capability, { reason })` | Shows the card and waits, at most two minutes. A no is an answer, not an error. |
| `mini.access.use(capability, reason, run)` | Does `run`, and asks once if it is refused. |
| `mini.access.onChange(cb)` | An access began, ended by itself or was taken back. |
| `mini.access.openPage()` | Your app's page in the Library. |

`check` and `ask` answer `{ state, ok, until?, canAsk, askAgainAt?, answer? }`. `state` is `allowed`, `once` (the next call, within 10 minutes), `off`,
`organisation` or `undeclared`.

## The rules

- **Declare it first.** You can ask only for what your manifest lists; anything else is `undeclared`, and no card is shown.
- **From an open view.** A worker, a widget, an agent and a remote session can't ask.
- **One card at a time, and not again soon.** After a no you can ask for the same thing again in an hour; after a second no, in a day. `canAsk` and
  `askAgainAt` say so. When `canAsk` is false, offer `openPage()`.
- **Some things have no card:** terminals, programs, saved passwords, the microphone, other programs' windows and a server of your own are allowed on
  your app's page only.
- **Ask from a press,** when it is needed, never when the app opens.
- **Write the reason for the person:** what they get, in one line of at most 160 letters. Line breaks and hidden marks are taken out.
- **Once is one call.** Asking for a list and then a file is two.
- The end of an access holds on every call, whatever your screen shows, so handle a refusal at any time.
