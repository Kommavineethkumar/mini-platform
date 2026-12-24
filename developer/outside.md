# Build outside the repository

An app does not have to live in the Mini repository. You need three files, Mini's own app packages, and then your project is an ordinary npm project: Vite builds it, Vitest tests it, and `mini app pack` makes the `.minipkg`.

The packages are not on a public registry yet, so you make the files yourself, once, from a Mini checkout:

```sh
node tools/pack-sdk.mjs --out ~/mini-sdk
```

```text
@mini/types 0.1.0  mini-types-0.1.0.tgz
@mini/sdk 0.1.0  mini-sdk-0.1.0.tgz
@mini/kit 0.1.0  mini-kit-0.1.0.tgz
```

Copy that folder to any computer, or keep it next to your projects. It holds everything a project needs from Mini.

## Start a project

```sh
mini app new hello --dir ~/apps --id dev.acme.hello --publisher acme:Acme --sdk ~/mini-sdk
cd ~/apps/hello
npm install
npm test
npm run build            # writes dist/, which is what a package contains
mini app check .
mini app pack dist       # writes the .minipkg
```

For an app that keeps things, add `--start list` to begin from a working list with a widget and launcher commands instead of one button.

`--sdk` works for every kind that has something to build: an app, an add-on (`--kind plugin`), a service, a pack or an extension. Without a `mini` program at hand, `node tools/create-app.mjs hello --dir ~/apps --sdk ~/mini-sdk` in the checkout writes the same files.

To look at it while you work, with nothing installed, start the [dev host](testing.md#3-the-dev-host) from the Mini checkout. It shows your screen, widgets and launcher commands, and again after every save:

```sh
node ~/mini/tools/dev-host/server.mjs --app ~/apps/hello --build "npm run watch"
```

To see it in the real Mini, start the host with `--dev` and let it follow your build:

```sh
mini app dev ~/apps/hello --build "npm run watch"
```

## What you get

| Package | What it is for |
| --- | --- |
| `@mini/kit` | The web UI kit: the tokens, icons and Preact components Mini's own apps are drawn with. `import "@mini/kit"` once, and light, dark, the person's accent, text size and theme follow by themselves. See [UI guidelines](ui-guidelines.md) |
| `@mini/sdk` | `mini`, the typed client for the host, `@mini/sdk/worker` for headless actions, `@mini/sdk/vite` for the build and `@mini/sdk/testing` for tests |
| `@mini/types` | The shared types and the rules an install checks |

They are JavaScript with type declarations, so nothing in your project has to compile Mini's sources. Your built app does not carry the kit's base stylesheets or fonts: Mini serves one shared copy, so an app stays small and looks right when Mini's look changes.

## Moving to a newer Mini

Pack the three files again from the newer checkout and run `npm install` with the new files. Keep the three together: they are one set and are checked against each other. Set `minHost` in your manifest to the oldest Mini you have tried.

## An app that is already in the repository

Copy its folder out, then in `package.json` replace each `workspace:*` with the `file:` path of its tarball, and in `tsconfig.json` extend `@mini/sdk/tsconfig.app.json` instead of `../../tsconfig.base.json`. Nothing in `src/` changes.
