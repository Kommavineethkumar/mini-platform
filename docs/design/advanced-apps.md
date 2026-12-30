# Advanced apps with different stacks: what is possible, and the ways to do it

24 December 2026. Asked by Pavi: can Mini's agent and Builder make advanced apps with different stacks, the way Claude Code works?
Pavi chose all four ways below on the same day, and asked for them in Mini's main version. "What is in Mini" says how far each is.

## Short answer

Yes. Mini's agent already works much like Claude Code: it plans, writes files, runs programs, reads the errors and tries again.
What was missing is the place around it: a project folder it may work in freely, and a way for an app to bring its own server.
Mini has both now, and its agent used them to build a Stock app with a React screen, a Python server and a real database.

## What Mini could do before (main version at `9351757`, read in the code and tried)

| | Builder's apps | Apps that ship with Mini | Mini's agent |
| --- | --- | --- | --- |
| Made of | One web page, plus small jobs and tools | Any web stack for the screen, plus a small background script | Whatever it writes into your workspace folder |
| Database | Key-value storage. A list holds 5,000 records at most | The same storage, or files | SQLite works when Python or Node runs it |
| Own server | No | Yes, a helper program. It can't come inside the app, and it runs with all your rights on the computer | It can start one in Terminal |
| Packages, builds, tests | No. Builder tries the page out in a preview | Yes, by a developer | Yes, but you are asked before **every** command |
| Turns a folder into an app | It writes only its own format | By a developer with the `mini` command | No. Nothing tells it the format, and the starter projects need Mini's own source code |

Mini can also start **Claude Code and Codex** for a turn. It gives them an empty folder and three minutes, so they can't build a project there.

Earlier finding that still counts: an app from Builder drops a save that Mini refuses, without telling anyone. A stock app kept 3,000 of 10,000 products after a restart. It is being fixed on its own.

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

## The ways to do it

### 1. Full apps on your own computer

Builder stays for small apps. For a big one, Mini's agent works in a project folder and makes an app with its own server and database.

- **You get:** real databases, other languages, packages and tests. Data stays on the computer and works offline.
- **It costs:** work per system. Linux works. The Mac part is written but has never run. Windows has no part yet, so such an app doesn't start there. Each teammate has their own data unless the app runs on a server (way 4). Phones can't run it.
- **Safety:** the computer itself holds the app's server to its own files, with no internet. An app that needs the internet goes through Mini, which asks for each site.

### 2. Let Claude Code or Codex build inside Mini (add to way 1)

Give them the project folder in place of the empty one, and more time.

- **You get:** the strongest coding agents, for people who already use them.
- **It costs:** each person needs their own account and install. It builds apps but doesn't run them, so it needs way 1 as well.

*Built after this page was written, tried only without a real account:* a chat in the Agent can be given a project folder, and Claude Code or Codex then works there for up to 30 minutes at a time. How it is held to the folder is in [AGENT_HARNESSES](../AGENT_HARNESSES.md#in-a-project-folder).

### 3. Bigger web apps only

Builder writes many files in React with a database in the page.

- **You get:** the same on every system and on phones, easy sharing, the least risk.
- **It costs:** no other languages and no server. This is how Bolt and Lovable limit themselves, and it doesn't answer "different stacks".

### 4. Run apps on a server

The Portal or a cloud service runs each app in a container.

- **You get:** any language, one shared set of data for a team, phones too.
- **It costs:** hosting money for as long as apps run, someone to keep it safe and running, and company data leaves the computer. It needs the internet.

Way 4 fits later, for apps a whole team must share (a design, a proof and the prices: `advanced-apps-server.md`). An app made in way 1 already has a separate server, so it could move there.

## What is in Mini

**Way 1, full apps on your own computer**

- An app can bring its own server inside its package. Mini starts it, passes requests to it, and replaces it when the app is updated.
- The person reads "It can use only this app's own files and data, and cannot reach the internet" before adding it, and the system enforces it. An update that would drop that limit asks again.
- Each workspace has its own server and its own data. Mini copies the data before an update. Going back never throws away what was entered since.
- Mini brings Python or Node when the computer has none, once, after the install review says so: about 22 to 32 MB for Python, 53 to 59 MB for Node.
- An app's agent actions reach the same server, also while its window is closed.
- Mini's agent can start a project from a starter (React with a Python or a Node server), run its commands held to that folder without asking, open the app in a throwaway Mini to look at it and use it, and add packages, which it asks about each time.

**What happened when it was tried (Linux)**

- Asked for a Stock app for 50,000 products, Mini's agent wrote the server, the screen, 20 tests and five actions, then packed it. It asked **once**, for the packages.
- The app imported 50,000 made-up products in under two seconds. The totals match the file exactly. They were still there after Mini restarted and after an update.
- Using it showed three faults that every test had missed: text over the boxes in the import window, a table under a panel, and an agent action that failed only inside Mini. That is why the agent can now open its app before handing it over.
- A safety review before the merge found ways out of the limits that the first version had left open: the same port number on another computer, Mini's own folder when `mini` is installed in `~/.local/bin`, the terminal Mini was started from, and an update that dropped the limit without asking. Each is closed and has a test.

**What this does not show**

- No real AI model was connected. A stand-in, a Claude that saw only what Mini sends a model, wrote the Stock app. The three fixes were made in the model's place. Real models may do better or worse.
- Not run on a Mac or on Windows. Not tried on a phone or from the Portal.

## What is left for way 1

1. **A Mac.** The profile is written and starts from "nothing allowed", so what it forgets keeps an app from starting. It needs one session on a real Mac.
2. **Windows.** An app with its own server does not start there, on purpose, until Windows can hold it. The review says so before the app is added, as it does on Linux older than 6.12. The way I'd take, read about and not built:
   - **An app's server** in an [AppContainer](https://learn.microsoft.com/windows/win32/secauthz/appcontainer-isolation): Windows' own box for apps, with files and the network shut unless given. It fits a program whose needs are few and known. Windows also [shuts ports on the same computer](https://learn.microsoft.com/en-us/windows/security/operating-system-security/network-security/windows-firewall/troubleshooting-uwp-firewall) for such a program, so Mini would talk to it through a pipe (`transport: "stdio"` exists already) instead of a port.
   - **Building an app** needs a shell and many tools, which is why [Codex left AppContainer out](https://openai.com/index/building-codex-windows-sandbox/) and uses two extra Windows users with firewall rules, set up once with administrator rights. Mini could do the same later, or build in WSL2.
3. **Builder.** Offer "Make it a full app" when a request is too big for one page.
4. **The Portal** does not check these apps in a special way yet.

## For developers

| Piece | Where |
| --- | --- |
| Limits on a program. Linux 6.12 or newer: Landlock, seccomp, and Mini making `bind`, `connect` and `listen` itself. macOS: `sandbox-exec` (never run). Elsewhere refused | `crates/mini-caps/src/confine.rs`, `confine/linux.rs` |
| `host.process` ops `confined` and `confinedStart`: only `cwd` can be written, four ports on this computer, network only with `network: true` | `crates/mini-caps/src/process.rs` |
| Python and Node as Mini brings them, pinned by size and SHA-256 | `crates/mini-caps/src/runtimes.rs`, `runtimes.json` |
| `host.service`: `${appDir}`, `confined: true` in the manifest, op `request` for workers | `crates/mini-host/src/service.rs` |
| Data per workspace, the copy before an update, going back (`dataVersion`) | `crates/mini-host/src/service_data.rs` |
| `mini app new <name> --stack react-python` or `react-node` | `tools/templates/app-server` with `app-<stack>` over it, `crates/mini/src/appdev.rs` |
| `mini app try`, `mini app call`: a throwaway Mini, always held to the project | `crates/mini/src/apptry.rs` |
| `platform.project.*`, skill `build-full-app` | `apps/platform` |
| `mini app new <name> --stack react-web`: way 3, the database in the page and no server. Tables in memory, saved to `storage.kv` in pieces of about 32 KB with an atomic swap of the list of pieces | `tools/templates/app-react-web` (`src/db/engine.ts`) |

- Why Mini makes the socket calls: Landlock holds a program to a port number, not to an address, so the same port on another computer stayed open. The kernel hands `bind`, `connect` and `listen` to Mini, which copies the address once, checks the copy, and makes the call on its own handle to the socket.
- An app's server gets a share of the computer: 2 GB of memory, 64 programs, and 10 GB of data for each workspace (`Room` in `service.rs`). More memory or programs than that end it, and the app is told why. Data at its limit can be read and deleted, not added to.
- A worker may manage its own app's helper for whoever called the action, as `schedule` already allows. Before, only the app or the Agent app itself could.
- The starter holds Mini's app library as a built file. After a change in `sdk/js`, run `node tools/build-starter-sdk.mjs`; `--check` says whether it is current.
- Known gaps: with the network on, `npm` can reach any address, not only the registry. A project command (not a server) can see which other programs run and how they were started, though not their memory or environment, and may leave a process behind that stays inside the limits. Two people signed in to the same computer can reach each other's servers on their ports, as with every local server.
- Found on the way: `mini app pack` never replaces a file, Mini's worker engine has no `URLSearchParams`, `mini app check` does not try an app's actions, and `agent.ask.v1` ends after 10 minutes, so long builds belong in the Agent's window.
- Tests: `cargo test -p mini-caps confine`, `cargo test -p mini-host --test integration service::`, `cargo test -p mini app`, `apps/platform` with vitest.
- In Mini's own window, each from `mini app new` to its end: `node tools/e2e/advanced-server.e2e.mjs` (Python and Node), `advanced-web.e2e.mjs` and `advanced-agent-folder.e2e.mjs` (a stand-in for Claude Code). Way 4 has no screen yet, so nothing there to test.
- Why `react-web` does not use SQLite: an app's page may not compile WebAssembly (its CSP has no `wasm-unsafe-eval`), and sql.js calls its build without WebAssembly deprecated. That build took 110 to 480 ms for searches and totals over 50,000 rows, against 8 to 57 ms with WebAssembly. Allowing WebAssembly is a decision for Mini's host and was not made here. A worker action also has no WebAssembly.
- In `react-web` an action can read and write up to about 70,000 rows of eight short fields inside the worker's 64 MB. Above that it says so. `handler: "ui"` actions use the page's data instead, while Mini is open.
