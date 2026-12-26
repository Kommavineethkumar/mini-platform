# __TITLE__

A Mini __KIND__ (`__ID__`) that keeps a list: add, search, edit, tick off, delete with undo, a widget and two launcher commands.

## Make it yours

| To change | Edit |
| --- | --- |
| What an item holds | `Item` and `cleanItem` in `src/items.ts`. Everything else follows the type |
| What people see | `src/main.tsx` and `src/styles.css` |
| What the agent, the launcher and the command line can do | the action in `manifest.json` and the same id in `src/worker.ts` |
| The widget | `widget.v1` in `src/worker.ts`, and its `preview` in `manifest.json` |
| What it starts with in the dev host | `dev.json` |
| The icon | `icon/*.svg`, drawn together in `icon.svg` |

Every record has a key of its own in Mini's storage (`src/store.ts`). For a second kind of record, call `createStore` again with another prefix.

## Try it

```sh
node ~/mini/tools/dev-host/server.mjs --app . --build "npm run watch"   # your app in a browser, with the data in dev.json
mini app dev . --build "npm run watch"   # the same in the real Mini, when it runs with --dev
mini app check .
mini app pack dist
```

To give this app a page in the Library, add a `listing/` folder: see "Store listing" in Mini's publishing guide.
