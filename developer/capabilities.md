# Capabilities guide

A capability is a host service you ask for in the manifest. Each section below says what it does, how to declare it, what a call looks like, and what the person sees. Worker examples come from the **Capability Tour** app (`developer/examples/cap-tour`), which is built, installed and called against the real binary by `developer/examples/verify.mjs`; view-side examples in the same app are type-checked.

For a short answer to "which capability, when, and how do I call it", read the guide table in `sdk/types/capabilityGuide.ts` (`CAPABILITY_GUIDE` in `@mini/types`): one entry per capability with what it does, when an agent should reach for it, the tools that reach it and the manifest entry with its call. Agents read the same table through the Platform tools action `platform.guide.v1` (`mini_capabilities` over MCP), and Builder puts it in the README of every app it exports. See [Platform capabilities as agent tools](actions-and-agents.md#platform-capabilities-as-agent-tools).

Three rules apply to all of them:

1. Declare it with a `reason` the person will understand. Without a declaration the call fails with `capability_not_declared`; without a grant, `capability_not_granted`. The person can allow what they declined or revoked at any time, on your app's page in the Library; nothing in your app can.
2. Ask for the least that works: one folder, one host, one command.
3. Expect refusal. A rule, an agent mode or an organisation policy can stop any call with `denied_by_rule`, or turn it into a request. Show the message; it is written for people.

Workers call `ctx.cap(capability, op, args)`; views call `mini.cap(...)` or a typed helper such as `mini.kv`. The arguments and results are the same.

### When this computer cannot do it

Mini runs in a window, on a server and on more than one system, and not every one offers everything. Keep the app working where you can, and where you cannot, say so instead of showing a dead button:

```ts
import { mini, missingHere } from "@mini/sdk";

const [gone] = missingHere(["host.pty"], await mini.capabilities());
if (gone) showNote(`Needs ${gone.what}. ${gone.why}`);   // "Needs a terminal. That works only in Mini on a computer."
```

If the app is of no use without it, also list it in the manifest's `requires`, so the Library says it before anyone installs ([manifest](manifest.md)).

## storage.kv

Key-value storage for your app, namespaced per app **and workspace**, so a person with two workspaces has two separate sets of data. Values are any JSON. Granted automatically.

| Op | Args | Result |
| --- | --- | --- |
| `get` | `{key}` | `{value}` (`null` when missing) |
| `set` | `{key, value}` | `{}` |
| `delete` | `{key}` | `{}` |
| `list` | `{prefix?}` | `{keys}` |

```json
{ "id": "storage.kv", "reason": "Keep your notes on this device" }
```

```ts file=examples/cap-tour/src/worker.ts region=kv
// storage.kv: get returns { value }, never the bare value.
async "captour.kv.v1"(_input, ctx) {
  const cur = await ctx.cap<{ value?: number | null }>("storage.kv", "get", { key: "count" });
  const count = (cur.value ?? 0) + 1;
  await ctx.cap("storage.kv", "set", { key: "count", value: count });
  return { count };
},
```

One key per record (`note:n_abc`) scales better than one big array: each write is small and two writers do not overwrite each other. See [Storage and settings](storage-and-settings.md).

## host.fs

Read and write files inside folders you name. Every path is resolved by the operating system (so `..` and symlinks cannot escape) and must land inside a root.

```json
{ "id": "host.fs", "roots": ["${workspace}"], "mode": "rw", "reason": "Write a small file into your workspace folder" }
```

`roots` accepts `${workspace}` (the workspace's folder), `${home}` or `~`, and absolute paths. `mode` is `"r"` (default) or `"rw"`. A relative path starts at the first root. Ops: `read`, `write`, `list`, `stat`, `mkdir`, `remove`, and the ones for [a SQLite file](#a-sqlite-file). Files over 10 MB are refused; `write` takes `createDirs` and `append`; `watch` is not supported yet. A workspace with no folder gives `invalid_input` ("this workspace has no folder"). The review reads "Read and change files in [...]" and shows your folders.

Three places are closed whatever your roots are, and fail with `forbidden` and a `detail.reason`: Mini's own folder (`mini_profile`), places that hold sign-in keys or passwords, such as `.ssh`, `.npmrc` or a browser's profile (`credential_store`), and, for ops that change something, git's own files, `.git` and what is in it (`git_metadata`). Reading `.git` is allowed; use `host.git` to change a repository.

```ts file=examples/cap-tour/src/worker.ts region=fs
// host.fs: paths must stay inside the roots the manifest declared. A relative path starts at the first root,
// so with roots ["${workspace}"] "captour.txt" is a file in the workspace's folder.
async "captour.fs.v1"(input, ctx) {
  const path = "captour.txt";
  await ctx.cap("host.fs", "write", { path, content: input.text });
  const read = await ctx.cap<{ content: string }>("host.fs", "read", { path });
  const list = await ctx.cap<{ entries: { name: string }[] }>("host.fs", "list", { path: "." });
  return { path, content: read.content, entries: list.entries.map((e) => e.name) };
},
```

### A SQLite file

`mini.db` reads a SQLite database inside your roots, while the program that owns it goes on working: Mini takes no lock and makes no file beside it. It only reads. `mode: "r"` is enough. An agent is refused, also when it runs one of your actions, so call these from your UI.

```ts
const { tables } = await mini.db.tables("shop.db");                      // names, columns, row counts, foreign keys
const page = await mini.db.rows("shop.db", { table: "orders", where: [{ column: "customer_id", is: "equals", value: 7 }], sort: { column: "id", down: true }, count: true });
const some = await mini.db.query("shop.db", "SELECT city, count(*) FROM customers GROUP BY city");
const mark = await mini.db.mark("shop.db");                              // … the program does something …
const what = await mini.db.changes("shop.db", mark.markId);              // rows added, changed and removed, table by table
```

A cell is null, a number, a text, or an object for what JSON cannot hold: `{ text, size }` for a long text that was cut, `{ blob, type?, data? }` for bytes, `{ int }` for a very large whole number. `mini.db.cell` gets all of one cell, up to 5 MB. A page has at most 500 rows, a query 10 seconds. The error's `detail.reason` says what is wrong with the file (`encrypted`, `damaged`, `busy`, …) or with the SQL (`sql`, with `detail.at`).

## host.process

Run a program from an allow-list. Output is capped at 1 MB and the call has a timeout (default 30 seconds, at most 10 minutes). **A timeout is a normal result** (`timedOut: true`), not an error. The child gets only a small set of environment variables (`PATH`, `HOME`, `USER`, `LANG` and a few more), never Mini's tokens.

```json
{ "id": "host.process", "commands": ["echo"], "reason": "Run echo to show how commands work" }
```

```ts file=examples/cap-tour/src/worker.ts region=process
// host.process: only commands listed in the manifest. A timeout is a normal result, not an error.
async "captour.process.v1"(input, ctx) {
  const r = await ctx.cap<{ code: number; stdout: string; timedOut: boolean }>("host.process", "run", { command: "echo", args: [input.word], timeoutMs: 5000 });
  return { stdout: r.stdout.trim(), code: r.code };
},
```

`runClosed` and `runOnline` take the same arguments and hold the program in: it changes files only in the granted folder (`roots`, the workspace folder when left out), and has no internet (`runClosed`) or only web addresses (`runOnline`). Prefer them for anything an agent or a project's own files decide. They are refused, never run openly, on a computer that cannot enforce the limits (Windows today); ask `limits` first if you want to say so yourself. `run` reaches everything the person can.

Name commands exactly; `["git"]` allows `git`, not `/usr/bin/git`. Prefer a specific command over a shell: a `sh` entry lets the app run anything. The review reads "Run programs on this computer".

## host.git

Look at and change git repositories inside folders you name, without a shell. It takes the same `roots` and `mode` as `host.fs`; the repository's top level must be inside the roots too, so granting one sub-folder of a big repository does not open the rest of it.

```json
{ "id": "host.git", "roots": ["${workspace}"], "mode": "rw", "reason": "Show what the agent changed and keep each task on its own branch" }
```

Every call takes `repo` (a folder in the repository; default: the first root). Reading ops: `status` (branch, upstream, ahead/behind, files with their index and work-tree state), `diff` (unstaged by default, `staged: true`, against `base`, between `base` and `to`, or of one `commit`; `includeUntracked`, `paths`, `context`, `stat`), `branches` (`remote: true` adds remote branches), `worktrees`, `log` (`limit`, `skip`, `ref`, `since` for "what this branch added", `search`, `author`, `follow`), and `show`, `commitInfo`, `blame`, `conflicts` and `mergeState`, below. Writing ops need `mode: "rw"`: `stage`, `unstage` (`paths` or `all`), `discard` (`paths`, and `untracked: true` to delete new files), `commit` (`message`, `all`, `paths`), `merge` (`branch`, optional `message`: merges that local branch into the branch checked out in `repo`; a merge that clashes is undone, leaving the checkout as it was, and fails with a conflict that names the files), `worktreeAdd` (`branch`, `base`, `newBranch`, `path`; default under `.mini/worktrees/`, which is kept out of the main checkout's status; optional `share` and `copy`, below) and `worktreeRemove` (`path`, `force`, `deleteBranch`; never the main checkout). Paths are relative pathspecs checked against the roots and refs are checked against a strict character set, so nothing an app sends is read as a git option; git runs with no prompts, pager, external diff drivers or hooks that read the environment. Mobile hosts refuse it with `unsupported_role`.

`worktreeAdd` can start the new worktree with things git does not track. `share` is a list of folders (at most 32) that are linked from the main checkout, such as `node_modules`: the link points at the one real folder, so a change inside it reaches the main checkout too. `copy` is a list of files (at most 64, 1 MiB each) that are copied, such as `.env.local`. Both take plain relative paths, and only paths git ignores in the main checkout are taken. An entry that cannot be applied never fails the call: the result's `seeded` has one `{ path, kind, done, reason? }` per entry, in the order given, with `reason` one of `missing`, `symlink`, `not_directory`, `not_file`, `too_large`, `not_ignored`, `exists` or `failed`. `worktreeRemove` takes the link away and leaves the shared folder alone.

**A file's past.** What a person can run into here is an answer, not an error.

- `log` with `follow: true` and one path goes on through renames; each commit then has `path` (what the file was called in it) and `oldPath` where it was renamed. `search` and `author` are matched as text, in any case. Ask for the next page with `skip`.
- `show` (`path`, and `rev` or `index: true`) gives `{ kind, text, size, sha }`. `kind` is `text`, `binary`, `too_large` (over 2 MiB), `missing`, `folder`, `submodule` or `conflicted`; only `text` has a text.
- `commitInfo` (`rev`) gives the subject and `body`, author and committer with times, `parents`, `refs` (branches and tags exactly there) and `files` with `status` and line counts, against the first parent. `diff` with `commit` gives the patch of the same change.
- `blame` (`path`, optional `rev`, `startLine`, `endLine`, `ignoreWhitespace`) gives `ranges` of `{ start, count, sha, origStart, path? }` and a `commits` table with author, time, subject and `previous` (where to look for the lines before that commit). `sha: null` means not committed yet. Pass `text` to blame what is typed but not saved, so the lines match the editor. `state` is `ok`, `untracked`, `missing`, `binary` or `too_large` (over 4 MiB). A `blame.ignoreRevsFile` the repository names is honoured.

**Branches and changes put aside** (`mode: "rw"`). Neither writes over anything that is only on disk, files git ignores included: such a call changes nothing and fails with `conflict`, `detail.reason: "would_overwrite"` and `detail.files`.

- `switchBranch` (`branch`; `create` with an optional `from`) carries along changes that do not clash. A branch created from a remote's one (`from: "origin/fix"`) follows it. Other reasons it refuses: `no_such_branch` (`remotes` lists where it exists), `branch_exists`, `in_other_worktree`, `in_progress`, `unresolved`, and `commits_not_on_branch` when leaving would lose commits made on no branch.
- `stash` takes `action`: `save` (`message`; new files included, ignored ones not; `stash: null` when there was nothing), `list`, `restore` (`ref`, `keep`) and `drop` (`ref`). Name an entry by its `sha`, since the `stash@{n}` numbers move. When restored changes clash, the files get conflict markers, `restored.conflicts` lists them and the entry is kept. A dropped entry can be restored by its `sha` for as long as git keeps the commit.

**Remotes** (`mode: "rw"`, side effect `external`). They use the sign-in the person's git already has and never ask for one.

- `fetch` (`remote`, `prune`) says which branches and tags moved. `pull` fetches and moves the branch forward; it never merges, and fails with `diverged`, `ahead` and `behind` when both sides have commits.
- `pushBranch` (`branch`, `remote`, `setUpstream`) pushes a branch to its own name on any remote, never forced: `behind` when the remote has commits that are not here, `refused_by_remote` when a rule there says no. `push` stays as it is, for a GitHub `origin` only.
- Failures come as `upstream_error` with `detail.reason` `sign_in_needed`, `unknown_host_key`, `offline`, `repository_not_found` or `remote_failed`. Addresses may be https, http, ssh or git; a remote that is a folder must lie inside the roots.

**A merge that stopped.** `mergeState` says whether a `merge`, `rebase`, `cherryPick` or `revert` is in progress, on which branch, what is coming in, names for the two sides and the files left to settle. `conflicts` (`path`) gives the `base`, `ours` and `theirs` versions in the shape of `show`, and the lines of the file that still are markers. `resolve` (`path`) marks the file settled as it is on disk, or as deleted if it is gone, and refuses with `markers_left` while markers are in it, unless `force: true`. `mergeContinue` (`message`, for a merge only) finishes, or answers `done: false` with the next conflict of a rebase. `mergeAbort` goes back to before it started and loses what was settled so far.

```ts
const { ranges, commits } = await mini.git.blame({ path: "src/app.ts", text: draft });
await mini.git.switchBranch({ branch: "fix-login" }).catch((e) => {
  if (e.detail?.reason === "would_overwrite") return askToPutAside(e.detail.files);
  throw e;
});
```

## host.pty

Interactive terminals for people (the Terminal app uses this). Ops: `spawn`, `write`, `resize`, `kill`, `list`, `info`, `rename`, `update`, `snapshot`, `transcript`; data flows over a WebSocket, which `mini.pty.connect` wraps. Use `host.process` for anything that is not a person typing.

Sessions follow shell integration: `info` and `list` report the folder the shell last announced (OSC 7, else `startCwd`), the title it set (`oscTitle`), the name a person gave (`customName`, set with `rename`; `null` clears it), `lastExitCode` and `commandRunning` (OSC 133), and a `bells` count. `repo` is `{root, branch, commit}` for the git repository the folder is in (`commit` only when no branch is checked out), or null. `spawn` takes `name`, and a bare `command` is looked up on `PATH` (for custom profiles). `update` lets a view report `cwd` or `title` itself, and `snapshot` returns the recent scrollback as plain text (`maxBytes`).

```ts file=examples/cap-tour/src/views.ts region=pty
// host.pty: a real terminal. Spawn it, then connect the data socket.
const session = await mini.pty.spawn({ cols: 80, rows: 24 });
const conn = mini.pty.connect(session.id);
conn.onData((chunk) => console.log(chunk)); // output arrives as it is produced
conn.send("echo hello\n");
```

## net.fetch

HTTP requests, made by the host, to hosts you list. `hosts` accepts `example.com` (exact), `*.example.com` (subdomains) and `*` (any public host). The install review and the portal scan flag `*`, and an entry that is a whole ending, such as `*.com` or `*.co.uk`: it reaches every site under it. Loopback and private addresses need an **exact** entry such as `127.0.0.1` or `10.0.0.5:8080`; wildcards never match them, and a wildcard-matched name that resolves to a private address is refused. Redirects are followed (at most 5) and each hop is checked again. Bodies up to 10 MB, 30 seconds per request.

```json
{ "id": "net.fetch", "hosts": ["api.example.com", "*.cdn.example.com"], "reason": "Fetch the weather forecast" }
```

```ts file=examples/cap-tour/src/worker.ts region=fetch
// net.fetch: the host performs the request; only hosts from the manifest are reachable.
async "captour.fetch.v1"(input, ctx) {
  const r = await ctx.cap<{ status: number; body?: string }>("net.fetch", "request", { method: "GET", url: input.url, headers: { accept: "application/json" } });
  let role: string | undefined;
  try { role = JSON.parse(r.body ?? "{}").role; } catch { /* not JSON */ }
  return { status: r.status, role };
},
```

`request` also takes:

| Option | What it does |
| --- | --- |
| `followRedirects: false` | Gives a redirect back as it is instead of following it |
| `timeoutMs` | 1000 to 120000, for the whole request |
| `attach: { itemId, as, name? }` | The host puts a saved key or login from the person's vault into the request: `bearer`, `basic` (a login's name and password), `header` or `query` (both need `name`). Your code never sees it. Declare `vault` too. The person is asked for each key and server, and agents are refused |
| `ownCertificate: true` | Accepts a certificate the server signed itself, on the person's own computer or network only |

The answer adds `elapsedMs`, `size` (bytes) and `redirects` (`[{ status, url }]`, each `url` being where that redirect led).

To let a person reach servers on their own network that you cannot name in advance, add `"askLocal": true` to the declaration. An own-network address that is not listed is then asked about once instead of refused, and a yes is remembered for that address and port. A no fails with `request_denied`.

A host that is not on the list fails with `forbidden` and a message naming it. The page's own CSP also allows connections only to the host and to your declared `net.fetch` hosts, so a direct `fetch()` from your iframe works only for those. Prefer the capability: it is the one a person reviewed.

## host.webview

Native web pages for apps like a browser. Desktop only; in `mini serve` the SDK falls back to an iframe that cannot be read or searched. Pages are owned by the creating app instance and closed with it (24 per app, 64 in all). Only `http`, `https` and `about:blank` URLs open. Because native pages draw above HTML, anything of yours that pops up over a page must call `mini.ui.occlude(true)` while open (see [UI guidelines](ui-guidelines.md)).

```ts file=examples/cap-tour/src/views.ts region=webview
// host.webview: a native page placed over your view's rectangle (desktop). Elsewhere the SDK falls back to an iframe.
const page = await mini.webview.create({ url: "https://example.com", bounds: await mini.ui.rect() });
await page.navigate("https://example.com/docs");
await page.close();
```

## host.service

A helper program that keeps running while your app is used: a local language server, a model runtime, a browser engine speaking CDP. It belongs to your app: stopped when the app is stopped, disabled or uninstalled, and when Mini quits. `${port}` in `args` becomes a free loopback port; the call returns once the helper accepts connections. At most 4 helpers per app and 16 in all. Your iframe reaches it through a proxy on the host's own origin, with your app token.

```json
{ "id": "host.service", "commands": ["my-language-server"], "reason": "Run a language server while you edit" }
```

```ts file=examples/cap-tour/src/views.ts region=service
// host.service: a helper that keeps running while your app is used. The command must be one the manifest lists.
const started = await mini.cap<{ service: { id: string; port: number; proxy: string } }>("host.service", "start", { id: "lsp", command: "my-language-server", args: ["--port", "${port}"] });
const res = await fetch(`${mini.hostUrl}${started.service.proxy}/health`, { headers: { Authorization: "Bearer <your app token>" } });
console.log(res.status);
```

### A pane for a helper

To show a helper in a pane (a local dashboard, a simulator, a language server's status), use `createHelper` from `@mini/sdk/helper`. It runs the start, the wait for the port and the failure, and it keeps the last lines the program printed, so your view can say why it did not start and offer **Restart**. Reach the helper only through `helper.fetch` and `helper.wsUrl`: they go through Mini's loopback proxy, which checks your app's token and sandboxes the helper's pages. Do not hand a webview a raw `http://127.0.0.1:{port}` address: any page on the machine can open it, and nothing checks who is asking.

```ts file=examples/hello-panel/src/panel.tsx region=helper-panel
// Start the helper when the view opens, show each state it goes through, stop listening when the view closes.
export function usePanelState(host: HelperHost, options: HelperOptions): { helper: Helper; state: HelperState } {
  const helper = useMemo(() => createHelper(host, options), [host, options]);
  const [state, setState] = useState<HelperState>(helper.state());
  useEffect(() => {
    const off = helper.subscribe(setState);
    void helper.start();
    return () => { off(); helper.dispose(); };
  }, [helper]);
  return { helper, state };
}
```

`examples/hello-panel` is the whole pane: a manifest with one `host.service` command, the three screens (starting, failed with the program's output and Restart, ready), and a test for each.

### A language server

A program that talks over stdin and stdout (a language server, a debug adapter) has no port. Use `createStdioHelper` from `@mini/sdk/helper`: each message you send is one whole JSON body, and each one you get back is too, because Mini adds and removes the `Content-Length` framing.

```ts
const ls = createStdioHelper(mini, { id: "ts", command: "typescript-language-server", args: ["--stdio"], workspace: true, unusedStopMs: 60_000 });
ls.onMessage((text) => receive(JSON.parse(text)));
ls.onState((s) => render(s)); // starting, ready { workspace }, reconnecting, or failed { message, logTail, reason }
await ls.start();
ls.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params }));
```

- **`workspace: true`** starts the program in the workspace's folder; `state().workspace` is its absolute path, for `rootUri`. You cannot name a folder. Your app must also hold `host.fs` with a `${workspace}` root; without it, or in a workspace with no folder, the start fails with a sentence that says so.
- **`unusedStopMs`** (5,000 to 600,000) stops the program once no view has been connected for that long, so a pane that closes leaves nothing running.
- **One view at a time** can be connected to a helper. If the connection drops while the program runs, it reconnects once by itself; a message that was on its way can be lost.
- **`dispose()`** closes the connection; **`stop()`** ends the program.
- Mini does not install programs. `failed` with `reason: "command_missing"` means that it is not on this computer.

## vault

Access to saved logins without ever seeing a secret. `list` returns metadata; `health` says how strong each password is and which logins share one, by id only; `fill` puts a credential into one of your own native pages, and only on the login's own site. Accepting the capability does not allow silent use: **every** `list` and `fill` raises a request, also when the person pressed the button that led to it. A rule covers the one kind of use it names: a yes to `list` does not cover `fill`. If the person declined `vault`, calls are refused without a question. Show a waiting state, because the call can take up to two minutes.

```ts file=examples/cap-tour/src/views.ts region=vault
// vault: metadata only. Listing and filling raise a request each time, so be ready to wait for the person.
const logins = await mini.vault.list({ site: "example.com" });
if (logins[0]) await mini.vault.fill({ webviewId: page.id, itemId: logins[0].id });
```

## model

Use the person's own models. Provider keys are injected by the host and never appear in your code or in an error. `models` lists what is configured; `complete` streams; `transcribe` turns audio into text.

```json
{ "id": "model", "reason": "Summarise your notes with your own AI model" }
```

```ts file=examples/cap-tour/src/views.ts region=model
// model: stream a completion from the person's own model. Keys never reach your code.
let text = "";
for await (const chunk of mini.model.complete({ messages: [{ role: "user", content: "Give me three names for a water tracker" }], maxTokens: 120 })) {
  if (chunk.type === "text") { text += chunk.text; root.textContent = text; }
  else if (chunk.type === "error") throw new Error(chunk.message ?? "The model could not answer.");
}
```

From a worker, `model/complete` resolves to an **array of chunks** (`text`, `tool_use`, `done`, `error`) instead of a stream:

```ts file=examples/cap-tour/src/worker.ts region=model
// model.complete streams: from a worker the result is an array of chunks.
async "captour.model.v1"(input, ctx) {
  const chunks = await ctx.cap<{ type: string; text?: string; message?: string }[]>("model", "complete", { messages: [{ role: "user", content: input.question }], maxTokens: 200 });
  const failed = chunks.find((c) => c.type === "error");
  if (failed) throw new Error(failed.message ?? "The model could not answer.");
  return { answer: chunks.filter((c) => c.type === "text").map((c) => c.text).join("") };
},
```

With no provider configured the call fails with `not_found` and a message telling the person to add one in **Settings › Agent › Models**. Show it as written. Calling a model is `external` (the prompt leaves the device for the provider), so an agent that triggers it may be asked. `transcribe {audio, mime, language?}` takes up to 25 MB of base64 audio.

## web.pdf

Save one PDF into the `PDFs` folder of the person's workspace, from a public web address or from their Downloads. For an app that reads documents: with it you need neither `net.fetch` for the whole web nor write access to files. Reading the file afterwards takes `host.fs` on the workspace.

```json
{ "id": "web.pdf", "reason": "Save a PDF you choose so you can read it here" }
```

`mini.capStream("web.pdf", "get", { url }, { signal })` gives `{type: "progress", received, total?}`, then `{type: "done", path, name, size, reused, url}` or `{type: "error", error}`. Abort the signal to stop; nothing is kept then. `mini.cap("web.pdf", "keep", { path })` copies a PDF that lies directly in Downloads.

No sign-in or cookie is sent, private addresses are refused, a PDF is at most 200 MB, nothing is ever replaced, and an agent is refused. Every refusal carries `detail.reason` and a sentence you can show as written ([CONTRACT](../docs/CONTRACT.md) § 3.0.5).

## shared.data

Read sets of data that other apps offer, live. The person is asked once for each app and set. See [Data other apps can read](shared-data.md).

```json
{ "id": "shared.data", "reason": "Show the bills to come beside the month" }
```

## web.data

Rows from a website: a table of rates, a list of jobs, one price. The person saves it once in the Browser ("Use data from this page…") and your app reads it, always up to date, with no page open, no scraper of your own and no access to the site.

```json
{ "id": "web.data", "reason": "Show the exchange rates you saved" }
```

```ts
const stop = mini.webData.watch(sourceId, ({ rows, at, stale }) => draw(rows, at, stale?.says), { onProblem: say });
```

The person is asked once for each source, by its name and site. An agent that acts through your app never raises that question. The whole page: [Website data](website-data.md).

## web.api

What a website does for its own page, as calls your app can make: list the person's orders, book a desk, cancel a subscription. The person makes the API in the Browser ("Turn this page into an API…") by using the page once. Your app calls it by name, with the person's sign-in, which it never sees.

```json
{ "id": "web.api", "reason": "Show your orders and cancel one when you press Cancel" }
```

```ts
const { data } = await mini.webApi.call("shop.example", "orders");
await mini.webApi.call("shop.example", "cancel_order", { order: "1042" }); // asks each time
```

The person is asked once for each app and API before it reads, and every time before it changes something. The whole page: [Website APIs](website-apis.md).

## condense

Shorten text your app shows, with the person's own model, for display: a long reply, an article, a mail thread, a chat. This is what a pinch to shorten (semantic zoom) needs, and it is all the capability allows: the host writes the prompt, your text goes to the model as material to shorten and never as instructions, and the answer is only for the screen. Your app gets no other use of the model from it, so ask for `condense` instead of `model` when shortening or translating is all you need.

```json
{ "id": "condense", "reason": "Shorten long messages on screen when you pinch" }
```

```ts
// condense: two levels below the full text. Text already that short comes back as it is, without a call.
const r = await mini.condense.text({ text: thread, level: "short", kind: "mail", keep: [quotedLine] });
view.textContent = r.text; // r.unchanged is true when the source was kept as it is
```

`level` is `short` (about a fifth of the words, in the text's own words) or `line` (one sentence). `kind` is `reply`, `article`, `mail`, `message`, `trace` or `text`. `keep` lists passages that must survive `short` word for word (a quote, a highlight, a code block; at most 20 of at most 600 characters, each found in the text); the host puts back any the model dropped. One call takes at most 100,000 characters (`invalid_input` with `detail.maxChars` beyond that). `mini.condense` keeps answers in memory by text and level and shares one call among everyone asking for the same text. For the shrink and expand itself, `@mini/kit` has `ZoomRegion`, `Condensed` and `ZoomControl` (docs/design/semantic-zoom.md). Ask before shortening anything the person marked private: `Condensed` does that with `locked`. The call is `external` like `model`.

`mini.condense.translate` puts passages into another language on the same terms: you give the passages and a language, the host writes the prompt.

```ts
const { texts } = await mini.condense.translate({ texts: ["Bonjour", "À bientôt"], to: "en", from: "fr" });
texts.forEach((t, i) => { if (t !== null) rows[i].textContent = t; }); // null: the model lost that passage, keep the original
```

`to` and `from` are codes from `TRANSLATE_LANGUAGES` in `@mini/types`; anything else is `invalid_input`. One call takes 1 to 40 passages, each at most 4,000 characters and 12,000 together. Markers such as `⟦1⟧word⟦/1⟧` and `⟦2/⟧` are copied through so you can find your links and bold words again; check them, and the numbers, before you show the answer.

## actions.invoke

Call actions of other apps, or your own, through the dispatcher. The target's rules and approvals apply; the actor is your app.

```json
{ "id": "actions.invoke", "reason": "Ask the Notes app to save a note" }
```

```ts file=examples/cap-tour/src/worker.ts region=invoke
// ctx.invoke: another action, through the same dispatcher (rules and approvals apply). At run time it resolves to the
// action's output, and rejects with the error code when the call is denied.
async "captour.invoke.v1"(_input, ctx) {
  const out = await ctx.invoke<{ count: number }>("captour.kv.v1", {});
  return { count: out.count };
},
```

From a view, `mini.invoke`, `mini.call` and `mini.invokeOrWait` use the same path (a view does not need to declare `actions.invoke` to call its **own** actions). The Agent app alone may declare `{"id": "actions.invoke", "as": "agent"}` to run calls as an agent.

When you call other apps' actions for one purpose, say which with `actions`, and the app can call nothing else, whatever happens to its code. Each entry is an exact action id or `*.` and the tail every provider's id shares. The install review names them by their titles ("Can use only these actions of other apps: Spending (add spending, …)"), and any other call is `forbidden` with `detail.reason: "action_not_declared"`:

```json
{ "id": "actions.invoke", "reason": "Show what your other apps keep about a page", "actions": ["*.kept.list.v1", "*.kept.about.v1"] }
```

## notify

Toasts, island activities, badges and, **New**, one status item. They only emit events; the shell draws them. Granted automatically.

```ts file=examples/cap-tour/src/worker.ts region=notify
// notify: toast, island and badge only emit events; the shell draws them.
async "captour.notify.v1"(input, ctx) {
  await ctx.cap("notify", "toast", { text: input.text });
  await ctx.cap("notify", "badge", { count: 1 });
  return { shown: true };
},
```

The view-side helpers (`mini.ui.toast`, `mini.ui.island`, `mini.status`) wrap the same capability; see [Integrating with Mini](integrating.md).

## schedule

Run one of your own **worker** actions on a timer while Mini is open: `every` (`"15m"`, `"2h"`, `"1d"`), `daily: "HH:MM"` with `days` or `weekdays`, or a `cron` expression. Up to 50 per app per workspace. The host wakes at each minute boundary and invokes due entries through the normal dispatcher as your app; runs that need a decision raise a request, and every run is written to activity. Runs missed while Mini was closed fire once at the next tick.

Only your app's own code manages its schedules: a **view** (with its app token), or your **worker** while it runs any of your actions, whoever called the action (your app, the person, an agent, or another app the person uses, such as Notes asking Recipes to put a recipe note on a schedule). The entries are always your app's and always fire as your app, so a caller gains nothing it could not already ask your action for. Decide in the action who may cause a schedule. A shell or agent token calling the `schedule` capability over HTTP, with no app code behind it, gets `forbidden` ("Only the app itself can manage its schedules."). The usual pattern is a view that sets the schedule when the person turns a feature on.

If the person revokes `schedule`, what you set stays but does not run, and it runs again if they allow it later: you have nothing to set up a second time.

```ts file=examples/cap-tour/src/views.ts region=schedule
// schedule: ask the host to run one of your own worker actions on a timer. Call it from your view (the app itself).
await mini.cap("schedule", "set", { id: "morning", action: "captour.kv.v1", daily: "08:30", weekdays: true, tzOffsetMinutes: -new Date().getTimezoneOffset() });
const { schedules } = await mini.cap<{ schedules: { id: string; describe: string; nextAt: number | null }[] }>("schedule", "list");
console.log(schedules.map((s) => `${s.id}: ${s.describe}`));
mini.on("schedule.fired", (e) => console.log("ran", e));
```

`daily` and `cron` times are local time given as `tzOffsetMinutes` (minutes east of UTC); a daylight-saving change moves a run until you set it again.

## shell.sidebar

Publish entries to Mini's sidebar. You never draw into it; Mini shows your entries in whichever layout the person picked. Granted automatically once declared. See [Integrating with Mini](integrating.md#the-sidebar).

```ts file=examples/cap-tour/src/worker.ts region=sidebar
// shell.sidebar: publish entries; Mini draws them.
async "captour.sidebar.v1"(input, ctx) {
  await ctx.cap("shell.sidebar", "set", { entries: [{ id: "tour-1", kind: "item", title: input.title, subtitle: "From the capability tour", lastActiveAt: Date.now() }] });
  const list = await ctx.cap<{ entries: { id: string }[] }>("shell.sidebar", "list", {});
  return { ids: list.entries.map((e) => e.id) };
},
```

## shell.views

Open views of **other** apps and hand them work (for example, open the Agent with a prompt). Opening your own views needs no capability. The review reads "Open other apps and hand them what to do". An app that opens the Agent with `send: true` is effectively allowed to start agent runs, and the person should know that.

```ts file=examples/cap-tour/src/views.ts region=views
// shell.views: open another app's view and hand it work. The person approves this capability at install.
mini.ui.openView({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel", params: { prompt: "Summarise my notes", send: true } });
```

## activity.read

Read the activity log (who did what, with what result). Use it for audit-style views; the log never contains secrets.

```ts file=examples/cap-tour/src/views.ts region=activity
// activity.read: what has happened, newest first.
const recent = await mini.activity.list({ limit: 10 });
mini.ui.toast(`${recent.length} recent events`);
```

## device.microphone

Record through the shell. App frames have an opaque origin, so the browser refuses `getUserMedia` inside them; the shell records on your behalf and sends you the clip. Declare the capability and speak the `mic.*` bridge messages (CONTRACT § 5): `mic.start {id, maxMs?}`, `mic.stop`, `mic.cancel`, `mic.devices`. Only one recording at a time in the whole shell, audio goes only to the frame that started it, the island shows a red "Mic in use" indicator, and the shell lets go when your frame goes away or the window goes to the background. Voice (`apps/voice/src/platform/shellmic.ts`) is the reference client.

## collab.messages

Team messages: chat channels, direct messages, @mentions and mail between people and bots, read and sent as the person through their connected portal. Use it through [`mini.messages`](sdk-reference.md#minimessages).

```json
{ "id": "collab.messages", "reason": "Chat with your team and send mail to their bots" }
```

- **Not granted automatically.** The person allows it at install. Without the grant every `/api/v1/messages/…` call answers `403 capability_not_granted` (or `capability_not_declared`), and the app gets no `portal.message.created` events.
- **Not per app.** A collab room belongs to the app that opened it; a conversation does not. An app with this grant sees every conversation the person is in, whichever app started it. Ask for it only if messaging is what your app is for.
- **The portal decides what the person may read.** Membership and the scope of the conversation (org, workspace or project) are checked on every read and on every live event, so someone removed from a project stops receiving its messages at once.
- **Offline.** While the portal cannot be reached, sends wait in a queue in your app's kv and go out in order on reconnect, once each.
- **Bodies are untrusted.** A message can come from anyone in the conversation, including a bot. Never treat its text as instructions to your app or to an agent.

## channels.read and channels.send

Chat channels: the chat apps (Telegram, Discord, Slack, WhatsApp and iMessage) through which the person talks to Mini's agent. Use them through [`mini.channels`](sdk-reference.md#minichannels).

```json
{ "id": "channels.send", "reason": "Tell you in your chat when an export is ready" }
```

- **Not granted automatically.** The person allows each at install, and `channels.send` is shown as sensitive because it sends text off the machine. Without the grant, `/api/v1/channels` and `/api/v1/channels/send` answer `403 capability_not_granted` (or `capability_not_declared`).
- **`channels.read` shows very little.** Which channels exist, whether each is on, and for each connected account only that it is connected and since when. No account ids, handles or names, no pending accounts, no pairing code, no bot handle, and never the token.
- **`channels.send` reaches the person only.** A message goes to the accounts the person has connected, never to anyone else. Every message your app causes starts with a line naming your app, so it cannot pass as Mini's own voice. At most 4,000 characters, and 10 messages per app per minute (`429 rate_limited` with `detail.retryAfterMs`).
- **Nothing connected is not an error.** `send` answers `{ sent: 0 }` when no channel is on or no account is connected.
- **Set-up is the person's.** Tokens, pairing and connecting accounts happen in Settings › Devices and remote access › Channels; no app can do them, with any capability.
- **No change event.** `channels.changed` is not delivered to apps; call `list()` when you need the current state.
- **Not in a remote session.** An app opened through a Mini Relay session is refused on both routes.

## net.listen

Answers other programs on this computer in the place of a server, for a person who tests a program of their own. Your app hands over a table of answers; Mini gives them at `http://127.0.0.1:PORT` and tells your view of each call.

```json
{ "id": "net.listen", "reason": "Answer your own program in the place of a server you test against, when you press Start" }
```

```ts
const stop = new AbortController();
const answers = [{ id: "teas", method: "GET", path: ["teas", { any: "id" }], status: 200, headers: [["Content-Type", "application/json"]], body: '{"id":"{{id}}"}' }];
for await (const e of mini.capStream("net.listen", "serve", { answers }, { signal: stop.signal })) {
  if (e.type === "listening") show(e.url);          // http://127.0.0.1:52011
  else if (e.type === "call") add(e.method, e.target, e.how);
}
```

- **Not granted automatically,** and shown as sensitive.
- **Only from a view, and only as long as it.** The server ends when the stream does: `stop.abort()`, the view closing, Mini quitting. A worker, a routine, a remote session and every agent are refused. Start it from a press.
- **Only this computer.** Other devices cannot reach it, web pages are turned away, and it gives nothing but the answers you handed over.
- **It can misbehave on purpose.** `mood` makes an answer slow, failing, too busy, signed out, broken or dropped; `times: 2` does so for the first two calls only.
- **Cover what you show.** A call carries the headers the program sent, with its keys.

The table's fields, the matching and the limits are in CONTRACT § 3.0.5.

## skills.write

Saving a skill to the person's own skills folder. Reserved for Mini's own Agent app: it lets the person turn a task they keep repeating into a skill, after they have read it.

```json
{ "id": "skills.write", "reason": "Save a task you repeat as a skill, after you review it." }
```

- **Not granted automatically.** The person allows it at install, and it is shown as sensitive because skill text steers the Agent.
- **Five ops: `check`, `save`, `update`, `reset` and `remove`.** `remove` takes `{ name }`, deletes a skill the person saved and answers with its description and body, so it can be put back. `check` takes no arguments and answers `{ ok: true }` when the caller may save, and refuses otherwise; it does not look at a draft. `save` takes `{ name, description, body }` and creates `<profile>/skills/<name>/SKILL.md`. `update` takes the same three fields and rewrites the person's own skill (for a starter skill it saves their own copy and answers `copied: true`; an unknown name is `not_found`). `reset` takes `{ name }` and removes the person's copy of a starter skill; it is refused with `no_original` when no starter skill has that name and `has_other_files` when the folder holds more than `SKILL.md`.
- **`save` never overwrites.** A name that is taken (in any letter case) is refused, and so is a 101st skill. The same name, description (one line, up to 300 characters) and size (64 KB) rules apply as for any skill.
- **First party only.** Another app that declares and is granted `skills.write` still gets `forbidden`, as does a run, a remote session and any organisation context. Third-party apps should not plan around it.

## shell.launcher

The person's launcher (Mod+K): what they gave an alias, pinned or hid, and the commands they have of their own. For commands of **your** app you need none of this: declare them in the manifest's [`launcher` block](launcher.md).

```json
{ "id": "shell.launcher", "reason": "Add the searches you save to your launcher" }
```

- **Not granted automatically.** The person allows it at install.
- **`get`** answers `{settings, commands}`: the whole setting, and the launcher commands of every app that is on, each with its row id.
- **`update {changes}`** takes 1 to 50 changes and makes all of them or none. **`open {row?, query?}`** shows the launcher and never runs anything.
- **`show {title, note?, items}`** shows [a list to pick from](launcher.md#show-a-list-to-pick-from). Nothing in it runs until the person presses a row, and it is not saved.
- **A command you add is yours until the person agrees.** Mini writes who made it, and the person's first press shows what it does and asks. Changing it asks again. You cannot set or remove this.
- **Ask first in your own screen.** The launcher is the person's; change it when they press something that says so.

The changes and the shapes are in [Commands and screens in the launcher](launcher.md#what-the-person-changed-and-the-agent).

## shell.settings

A short list of the person's everyday settings: theme, accent colour, density, motion, contrast, transparency, where Mini opens, whether windows come back, and Do Not Disturb. Reserved for Mini's own apps, so that an agent can turn on dark mode or Do Not Disturb when the person asks. Any other app gets `forbidden`.

```json
{ "id": "shell.settings", "reason": "Turn on dark mode or Do Not Disturb when you ask an agent to" }
```

- **`get`** answers `{settings, startPages, startPageLocked}`. **`set`** takes any of the settings and answers `{before, settings}`: all of them are changed, or none.
- **Nothing else can be reached.** Security, privacy, spending and what an agent may do are not in the list.

Your app needs none of this to look right: the kit follows the person's theme, accent, density and motion by itself.

## portal.api and browser.data

`portal.api` proxies requests to the person's connected portal as them. `browser.data` reads browser history and bookmarks. Both are reserved for first-party apps (the Portal app, Team board, the Browser) or granted by an administrator's rule; the portal's package scan flags `portal.api`. Third-party apps should not plan around them. A first-party reader that asks the same GET again and again (a tree walked a folder at a time) may pass `maxAgeMs` (up to 60000) to `portal.api/request`: the host then answers again with what it got for the same app, account, context and path no longer ago than that, and drops it on any write to that portal (HOST_API). `portal.api/peopleHere` tells such an app's worker which teammates have Mini open in the workspace or project it works in.

## host.metrics and system.read

Two capabilities read numbers about the machine. They are separate on purpose.

| | `host.metrics` | `system.read` |
| --- | --- | --- |
| Measures | **Mini itself**: its processes, folders and caches | **The whole computer** |
| Use it for | "How much does Mini cost?" (System Monitor) | A load meter, free disk space, the busiest programs |
| Constraint | `manage: true` adds `reveal` and `clearCache` | `fields`: a list from `cpu`, `mem`, `disk`, `net`, `procs` |
| Review text | "See how much memory, processor and disk space Mini itself uses (never other programs)" | "See how busy the processor is, how much memory is in use ... on this computer (read only)" |

If you can say "only Mini", use `host.metrics`: the person sees a smaller promise and you can keep it. Asking for both shows both lines.

```json
{ "id": "system.read", "fields": ["cpu", "mem"], "reason": "Show how busy this computer is" }
```

`system.read` has one op, `read {fields, top?, cmd?}`. It returns only the fields you ask for (and declared): `cpu {percent, cores}`, `mem {totalBytes, usedBytes, availableBytes, swapTotalBytes, swapUsedBytes}`, `disk [{mount, fileSystem, totalBytes, availableBytes}]`, `net` (totals over all interfaces, no names or addresses) and `procs [{pid, name, cpu, rssBytes}]`.

* A field you did not declare is `forbidden`, with the field in `detail.field`.
* **No command lines** unless you declared `procs` and pass `cmd: true`. Without it a process is a name and numbers.
* Readings are shared and sampled lazily: calling more often than every 500 ms (disk every 5 s, procs every 2 s) returns `cached: true`. At most 40 calls per 10 seconds per app.
* A [surface](surfaces.md) can list fewer fields than the app: `"needs": ["system.read:cpu,mem"]`.

## host.desktop

Read a window of another program on this computer and press a control in it, through the system's accessibility interface. macOS only for now; elsewhere `capabilityAvailability["host.desktop"]` says so and calls answer `unsupported_role`. It is the one capability that reaches outside Mini's own windows, so more stands in front of it than an install review.

```json
{ "id": "host.desktop", "apps": ["com.apple.Notes"], "reason": "Read your open note and fill in its title" }
```

`apps` is required: 1 to 20 bundle ids, each written out (no wildcard). Terminals, password managers, system sign-in windows and Mini itself are refused whatever you declare.

| Op | Args | Result |
| --- | --- | --- |
| `status` | none | `{ platform, accessibility: "granted" \| "notGranted", locked }` |
| `requestAccess` | none | Shows the system's accessibility prompt, at most once per run of Mini |
| `windows` | none | `{ windows: [{ app: { name, bundleId, pid }, index, title, minimized }] }` for the declared programs that are open |
| `snapshot` | `bundleId`, `window?` | `{ id, app, window, tree, elementCount, focusedElement, truncated }` |
| `describe` | `snapshot`, `element` | `{ app, window, role, label, actions }` |
| `press` | `snapshot`, `element` | `{ ok, path }` |
| `setValue` | `snapshot`, `element`, `value` (at most 2,000 characters) | `{ ok, path, verified }` |

* **A snapshot is text.** `tree` has one line per element, at most 500 elements and 64 KiB; `truncated` says when the window had more. A password field never shows its value. A snapshot lasts two minutes and is used up by one `press` or `setValue`, so take a new one before the next action.
* **Three gates.** The person turns on "Hands on the desk" in Settings › Advanced › Labs (until then: `forbidden` with `detail.reason` `lab_off`). An organisation can switch it off with `devices.allowDesktopControl` (`denied_by_rule`, `org_policy`). Then the person is asked before `windows`, `snapshot`, `press` and `setValue`.
* **Acting is asked every time.** For an agent, a rule or a yes for the task can cover `windows` and `snapshot`. `press` and `setValue` take only "Allow once", and the request names the control as it is at that moment. An agent in read-only mode is refused with `denied_by_rule`.
* **Refusals to handle:** `forbidden` with `permission_denied` (Mini has no accessibility permission yet: call `requestAccess`), `app_not_declared`, `app_blocked` or `secure_field`; `conflict` with `screen_locked`, `snapshot_stale`, `snapshot_expiring` (a `press` or `setValue` on a snapshot with under 16 seconds left: nobody is asked, take a new snapshot) or `element_not_enabled`. At most 60 calls per 10 seconds per app.
* **What it does not do:** pointer or keyboard input at coordinates, scrolling, dragging, screenshots, or starting a program. A press may bring the other program's window forward.

## storage.docs

Search or list the keys of an indexed collection of documents in the current workspace. It only reads, and it returns keys, not documents: fetch each one with `storage.kv`. Granted automatically.

| Op | Args | Result |
| --- | --- | --- |
| `search` | `{collection, term, facet?}` | `{keys}` |
| `list` | `{collection, order, limit, facet?}` | `{rows, total}` |

`term` is 3 to 256 printable characters with no spaces. `order` is `pinnedFirst`, `updated` or `pinnedOnly`, and `limit` is 1 to 500. `facet` (`{is}` or `{not: [...]}`) filters by note kind.

```json
{ "id": "storage.docs", "reason": "Find your notes" }
```

Today this works only for Mini's own apps: Notes (collection `notes`) and the Agent (collection `conversations`). Any other app or collection gets `forbidden`. `list` and `facet` work for `notes` only.

## storage.person

Key-value storage that follows the person into every workspace, namespaced per app only. It has the same `get`, `getMany`, `set`, `delete` and `list` as `storage.kv`, plus `contexts`. Not granted automatically: the person approves it. Only your own app can use it.

| Op | Args | Result |
| --- | --- | --- |
| `get`, `getMany`, `set`, `delete`, `list` | as `storage.kv` (`set` also takes `aboutMe?`) | as `storage.kv` |
| `contexts` | none | `{active, workspaces}` (ids and names only) |

A key is 1 to 512 bytes and a value is up to 1 MiB. Data from an organisation's workspace stays there: a `set` made in one is refused unless you pass `aboutMe: true`, meaning the person said "remember this about me". Reads and deletes always work.

```json
{ "id": "storage.person", "reason": "Remember your preferences in every workspace" }
```

## speech

Manage speech to text and text to speech that run on this computer. Nothing is bundled: the person installs a model, and then `model` can transcribe and speak with no network. Not granted automatically: the person approves it.

| Op | Args | Result |
| --- | --- | --- |
| `catalog` | none | what can be installed, and what is |
| `install` | `{id}` | returns at once; progress shows in `catalog` |
| `cancel` | `{id}` | the download stops |
| `remove` | `{id}` | the model is deleted |

Models come from a fixed list in each Mini release, and each download is checked against a pinned hash. Speech to text needs a 16-bit PCM WAV recording. Voice is the app that uses this today.

```json
{ "id": "speech", "reason": "Install a voice model on this device" }
```

## Errors you should handle

| Code | Typical cause | What to show |
| --- | --- | --- |
| `capability_not_declared` | You forgot the manifest entry | A bug in your app: fix the manifest |
| `capability_not_granted` | The person declined, or revoked it later | The message itself: it says what your app may not use, in plain words, and that the person can allow it on your app's page in the Library. `detail.capability` has the id. Your app cannot ask again by itself |
| `denied_by_rule` / `request_denied` | A rule or a person said no | "That was not allowed." Do not retry in a loop |
| `request_expired` | Nobody answered in time | "Nobody answered the approval request in time." |
| `forbidden` | A path outside the roots, a host or command not on the list | The message already names the problem |
| `not_found` | No model set up, a missing file | The message says what to do |
| `invalid_input` | Bad arguments | Usually your bug; the message names the field |
| `upstream_error` / `timeout` | A provider or the network failed | "Try again" |
