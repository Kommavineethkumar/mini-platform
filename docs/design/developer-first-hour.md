# The first hour of building an app

How someone, or their coding agent, gets from nothing to an app they would use, and what each tool is for. The guides are in
[`developer/`](../../developer/welcome.md).

## The path

1. `mini app new <name> --start list` (or `node tools/create-app.mjs`, the same files): a list app that already has typed
   storage, search, edit, delete with undo, an empty state, a widget, launcher commands and tests. A real app is mostly these
   parts, so changing one is faster than collecting them. Without `--start` the small app stays: one field, one action.
2. `node tools/dev-host/server.mjs --app <folder> --build "npm run watch"`: the app in a browser, again after every save.
3. `npm test`, with `createTestHost` refusing what Mini refuses. `mini app check .`: the install errors, then advice.
4. `mini app dev`: the same folder in the real Mini.

## Rules

* **Two doors, one template.** `kinds.json` lists what `--start` offers (`starts`: a folder, and the `--surfaces` it already
  has). `create-app.mjs` and `crates/mini/src/appdev.rs` read it the same way, and both have the tests. A new start is a folder
  and a line there, not code.
* **A stand-in must not say yes where Mini says no.** The test host and the dev host check a capability, and `actions.invoke`
  with its `actions` list, in the host's order and words. A test that passes for an app Mini refuses is worse than none.
* **The dev host is a tool, not a copy of Mini.** Widgets are drawn with the kit's own cards; the launcher and the switches are
  plain. Four parts: screen, widgets, launcher, data and access. `dev.json` in the app's folder is its scene, never packed.
* **The page's switches need the page's token.** An app's token is refused there, as an app never reaches a person's choices.
* **A watch keeps the last build that worked.** It follows the worker, the manifest, the icons and `static/` as well as the
  page, and says what is wrong instead of ending.
* **Advice teaches or stays silent.** `crates/mini/src/appdev_advice.rs` names what installs and then fails or reads badly,
  and what to write. It never fails a check. Add a rule only when it is right nearly every time.

## Known limits

* The advice about undeclared capabilities reads names out of the built `worker.js`, so a worker that carries Mini's own guide
  as text (Platform tools, Builder, the Agent) hears of calls it never makes. A name put together at run time is not seen.
* The dev host does not check an action's input against its schema, ask for approvals, or read a widget's `source`.
* The dev host runs from a Mini checkout; it is not in the packed SDK.
