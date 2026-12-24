# Advanced apps with different stacks: what is possible, and the ways to do it

24 December 2026. Asked by Pavi: can Mini's agent and Builder make advanced apps with different stacks, the way Claude Code works?
This page is a proposal with a working proof on the branch `proof/advanced-apps`. Nothing here is in Mini's main version.

## Short answer

Yes. Mini's agent already works much like Claude Code: it plans, writes files, runs programs, reads the errors and tries again.
What was missing is the place around it: a project folder it may work in freely, and a way for an app to bring its own server.
The proof adds both, and Mini's agent used them to build a Stock app with a React screen, a Python server and a real database.

## What Mini can do today (main version at `9351757`, read in the code and tried)

| | Builder's apps | Apps that ship with Mini | Mini's agent |
| --- | --- | --- | --- |
| Made of | One web page, plus small jobs and tools | Any web stack for the screen, plus a small background script | Whatever it writes into your workspace folder |
| Database | Key-value storage. A list holds 5,000 records at most | The same storage, or files | SQLite works when Python or Node runs it |
| Own server | No | Yes, a helper program. It can't come inside the app, and it runs with all your rights on the computer | It can start one in Terminal |
| Packages, builds, tests | No. Builder tries the page out in a preview | Yes, by a developer | Yes, but you are asked before **every** command |
| Turns a folder into an app | It writes only its own format | By a developer with the `mini` command | No. Nothing tells it the format, and the starter projects need Mini's own source code |

Mini can also start **Claude Code and Codex** for a turn. It gives them an empty folder and three minutes, so they can't build a project there.

Earlier finding that still counts: an app from Builder drops a save that Mini refuses, without telling anyone. A stock app kept 3,000 of 10,000 products after a restart. That is not fixed yet.

## How the others do it

| Tool | The loop | Where the code runs | Stacks |
| --- | --- | --- | --- |
| [Claude Code](https://code.claude.com/docs/en/how-claude-code-works) | Gathers context, acts, checks, repeats | Your computer, a cloud machine, or one you connect to | Any: "any command you could run" |
| [Bolt](https://support.bolt.new/building/supported-technologies) | Writes and runs in the browser | The browser | JavaScript only. Python and PHP are named as not supported |
| [Lovable](https://docs.lovable.dev/introduction/faq) | Writes a project | Its own hosting | One web stack with PostgreSQL. No choice of framework |
| [Replit](https://docs.replit.com/references/agent/overview) | Writes, sets up, and tests in a real browser | Its cloud | The pages I read don't list them |

**What comes from the loop:** many files, reading errors, running tests, trying again. Mini has this.
**What comes from the place:** which languages work, and how safe it is. Claude Code can use any language only because it runs commands on a real computer.
Its limits on those commands are [off until you turn them on, and work on macOS, Linux and WSL2, not on Windows itself](https://code.claude.com/docs/en/sandboxing).

Claude Desktop has the same question for its local extensions. It [recommends Node.js, because it ships with the app on macOS and Windows](https://claude.com/docs/connectors/building/mcpb).

## The ways to do it, in the order I'd pick them

### 1. Full apps on your own computer (recommended)

Builder stays for small apps. For a big one, Mini's agent works in a project folder and makes an app with its own server and database.

- **You get:** real databases, other languages, packages and tests. Data stays on the computer and works offline.
- **It costs:** work per system. Linux works in the proof. The Mac part is written but has never run. Windows has no part yet, so such an app doesn't start there. Each teammate has their own data until shared data is built. Phones can't run it.
- **Safety:** the computer itself holds the app's server to its own files, with no internet. An app that needs the internet goes through Mini, which asks for each site.

### 2. Let Claude Code or Codex build inside Mini (add to way 1)

Give them the project folder in place of the empty one, and more time.

- **You get:** the strongest coding agents, for people who already use them.
- **It costs:** each person needs their own account and install. It builds apps but doesn't run them, so it needs way 1 as well.

### 3. Bigger web apps only

Builder writes many files in React with a database in the page.

- **You get:** the same on every system and on phones, easy sharing, the least risk.
- **It costs:** no other languages and no server. This is how Bolt and Lovable limit themselves, and it doesn't answer "different stacks".

### 4. Run apps on a server

The Portal or a cloud service runs each app in a container.

- **You get:** any language, one shared set of data for a team, phones too.
- **It costs:** hosting money for as long as apps run, someone to keep it safe and running, and company data leaves the computer. It needs the internet.

Way 4 fits later, for apps a whole team must share. An app made in way 1 already has a separate server, so it could move there.

## The proof

**What I added on the branch**

- An app can bring its own server inside its package, and Mini starts it, passes requests to it, and replaces it when the app is updated.
- The person reads "It can use only this app's own files and data, and cannot reach the internet" before adding it. Linux enforces it.
- An app's agent actions reach the same server, also while its window is closed.
- Three tools for Mini's agent: start a project, run a command held to that folder (no question asked), and add packages (asked each time).
- A starter project and a skill that says how to work.

**What happened (ran)**

- Asked for a Stock app for 50,000 products, Mini's agent wrote the server, the screen, 20 tests and five actions, then packed it. It asked **once**, for the packages.
- The app imported 50,000 made-up products in under two seconds. The totals match the file exactly. They were still there after Mini restarted and after an update.
- Using it showed three faults that every test had missed: text over the boxes in the import window, a table under a panel, and an agent action that failed only inside Mini. One message in the chat got all three fixed in version 0.1.1.
- A second app, written to misbehave, was refused all nine times: your files, the home folder, Mini's own sign-in token, Stock's database, its own program, websites, Mini's own port, and two other routes. A later check of my own found one gap, other programs' environments when Mini runs as root, and that is closed. It could write only in its own folder.
- Node works the same way as Python inside the limits.

**What this does not show**

- No real AI model was connected. A stand-in, a Claude that saw only what Mini sends a model, wrote the app. I wrote the three fixes myself, in the model's place. Real models may do better or worse.
- Not run on a Mac or on Windows. Not tried with teammates, on a phone, or from the Portal.
- Builder can't start such an app yet. You ask Mini's agent.

## What is left for way 1

In the order it matters:

1. **Let the agent see its app.** Open the project in a test window and hand the agent a picture and the errors. All three faults were of this kind.
2. **Run it on a Mac**, then decide on Windows. Until Windows can hold a program to its own files, such an app should refuse to start there, as it does now.
3. **Bring the language along.** Macs and Windows computers often have no Python or Node. Mini would download one once, with your yes. Node is 28 MB for a Mac and 38 MB for Windows.
4. **Data:** a separate database per workspace (today one per app), a backup before an update, and a way back.
5. **Builder:** offer "Make it a full app" when a request is too big for one page.
6. **Sharing:** the Portal should check these apps, and a team needs shared data. The task on updating published apps covers the update part.
7. **Fix the lost saves in Builder's apps**, whichever way you choose.

## For developers

| Piece | Where |
| --- | --- |
| Limits on a program: Landlock and seccomp on Linux 6.7 or newer, `sandbox-exec` on macOS (never run), refused elsewhere | `crates/mini-caps/src/confine.rs` |
| `host.process` op `confined`: only `cwd` can be written, a free `PORT`, network only with `network: true` | `crates/mini-caps/src/process.rs` |
| `host.service`: `${appDir}`, `confined: true` in the manifest, op `request` for workers, a new version replaces the running helper | `crates/mini-host/src/service.rs` |
| `mini app new <name> --stack react-python` | `tools/templates/app-react-python`, `crates/mini/src/appdev.rs` |
| `mini app new <name> --stack react-web`: way 3, the database in the page and no server. Tables in memory, saved to `storage.kv` in pieces of about 32 KB with an atomic swap of the list of pieces | `tools/templates/app-react-web` (`src/db/engine.ts`) |
| `platform.project.new.v1`, `.run.v1`, `.packages.v1`, skill `build-full-app` | `apps/platform` |

- A worker may now manage its own app's helper for whoever called the action, as `schedule` already allows. Before, only the app or the Agent app itself could.
- The starter holds Mini's app library as a built file (285 KB). In a release build that would take the binary over its 25 MB budget. Serve it from the host beside `/shared/v1/kit.css` instead.
- Known gaps: with the network on, `npm` can reach any address, not only the registry. The confined port rule also allows that port number on other computers. A stopped helper starts again on the next call, not by itself. `/etc` and `/proc` can be read, so a held program can see which other programs run and how they were started. It can't read their memory or environment. That held only for ordinary users at first: with Mini run as root it could read them, so a held program now gives up root's rights.
- Found on the way: `mini app pack` never replaces a file, Mini's worker engine has no `URLSearchParams`, `mini app check` does not try an app's actions, and `agent.ask.v1` ends after 10 minutes, so long builds belong in the Agent's window.
- Tests: `cargo test -p mini-caps confine`, `cargo test -p mini-host --test integration service::`, `cargo test -p mini appdev`, `apps/platform` with vitest.
- Why `react-web` does not use SQLite: an app's page may not compile WebAssembly (its CSP has no `wasm-unsafe-eval`), and sql.js calls its build without WebAssembly deprecated. That build took 110 to 480 ms for searches and totals over 50,000 rows, against 8 to 57 ms with WebAssembly. Allowing WebAssembly is a decision for Mini's host and was not made here. A worker action also has no WebAssembly.
- In `react-web` an action can read and write up to about 70,000 rows of eight short fields inside the worker's 64 MB. Above that it says so. `handler: "ui"` actions use the page's data instead, while Mini is open.
