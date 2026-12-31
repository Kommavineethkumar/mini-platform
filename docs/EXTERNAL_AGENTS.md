# Connecting external agents to Mini (MCP)

Mini speaks the [Model Context Protocol](https://modelcontextprotocol.io) (revision 2025-06-18), so Claude Code, Codex, Cursor or any MCP client can use the actions of the apps you have installed. External agents follow the same rules as Mini's own agent. Your rules, Ask/Full/Read mode and organization policy all apply, and anything that needs your approval shows up in **Requests**.

Two transports are available:

| Transport | Use it when | Endpoint |
| --- | --- | --- |
| stdio: `mini mcp` | The client starts a local command (Claude Code, Codex, Cursor) | `mini mcp [--name "<agent name>"] [--compact]` |
| Streamable HTTP | The client connects to a URL | `http://127.0.0.1:<port>/mcp` with `Authorization: Bearer <agent token>` |

Mini must be running (the desktop app or `mini serve`) for a call to work. `mini mcp` finds it through `<profile>/runtime.json`, which it reads again for each call: it may start before Mini, and it goes on when you close Mini and open it again, on another port too. While Mini is closed or locked the agent sees only the core tools, and a call says so and what to do; a call that Mini closed on says that it may have run, and that a yes given meanwhile counts for the same call made again; when Mini is there the agent hears that the tools changed. The profile is `$MINI_HOME`, or `~/Library/Application Support/Mini` on macOS and `~/.local/share/mini` on Linux. The default port is 7410.

## Claude Code

```sh
claude mcp add mini -- mini mcp --name "Claude Code"
```

The first time Claude Code starts the server, Mini shows the request (kind `agent_connect`) **“Claude Code wants to connect to Mini”** and the terminal prints `Approve “Claude Code” in Mini (Requests)`. Its card reads **Connect Claude Code as a guest**: Where "Mini · lists apps only until you allow each pane", Cost "Free", Undo "Revoke any time", with the buttons **Connect** and **Don't connect**. Connecting makes nothing else lasting: the agent's token is the only thing it keeps (see [Guests](#guests-what-lasts-and-how-it-ends)). Until you approve it, the server answers with only the core tools. After you approve, it tells Claude Code that the lists of tools, prompts and resources changed, and the app actions and the team commands appear. You do not need to restart anything.

The card waits 10 minutes, and so does the connection. If you close Claude Code before you answer and start it again, it waits on the same card; two sessions with one name share the card and the token.

To use HTTP instead, pass the agent token in a header:

```sh
claude mcp add --transport http mini http://127.0.0.1:7410/mcp --header "Authorization: Bearer <agent token>"
```

## Codex

`~/.codex/config.toml`:

```toml
[mcp_servers.mini]
command = "mini"
args = ["mcp", "--name", "Codex"]
```

## Cursor

`~/.cursor/mcp.json` (or `.cursor/mcp.json` in a project):

```json
{
  "mcpServers": {
    "mini": { "command": "mini", "args": ["mcp", "--name", "Cursor"] }
  }
}
```

## Any other MCP client

* **stdio:** run `mini mcp --name "<agent name>"`. It reads newline-delimited JSON-RPC on stdin and writes responses on stdout. Diagnostics go to stderr only.
* **Compact tool list:** with many apps installed, one tool per action fills the agent's context. Add `--compact` (`claude mcp add mini -- mini mcp --name "Claude Code" --compact`) and the list holds only `mini_list_apps`, `mini_list_actions`, `mini_recent_activity`, `mini_wait_request`, `mini_capabilities` and `mini_call`. The agent finds an action with `mini_list_actions` and a `query` (up to `limit` best matches, each with its description and input schema) and runs it with `mini_call` (`action`, `arguments`). Grants, rules and approvals apply exactly as for a direct call, and an action's own tool name still works. It is off by default because some clients let the person pick tools from the list. In compact mode a per-tool allowlist or auto-approve setting in the client applies to `mini_call` as a whole, so it can no longer allow only the read-only actions; the person's rules in Mini still decide each action. Compact mode is for stdio (`mini mcp --compact`); the HTTP `/mcp` endpoint always lists one tool per action.
* **HTTP:** `POST http://127.0.0.1:<port>/mcp` with `Content-Type: application/json` and `Authorization: Bearer <agent token>`. Responses are JSON (`application/json`). `initialize` returns an `Mcp-Session-Id` header; send it on later requests and `DELETE /mcp` with it to end the session. Sessionless requests are also accepted. `GET /mcp` (a server-sent event stream) is not offered in v1 and returns 405. Requests with an `Origin` header are accepted only from `localhost`, `127.0.0.1` or `[::1]`.
* **Getting a token for HTTP:** add the agent in **Settings › Connected agents**, or run `mini mcp --name "<agent name>"` once and approve it. The token is then saved in `<profile>/agents/<name>.token` (mode 0600; a name without Latin letters gets a short code there). Treat it like a password.

## What the agent sees

* **One tool per action** you may call in the current context. The tool name is the action id with `.` replaced by `__`, for example `notes.create.v1` becomes `notes__create__v1`. Each description names the app, the side-effect class (`none`, `local`, `external`, `destructive`) and whether you may be asked first. Tool annotations (`readOnlyHint`, `destructiveHint`, `openWorldHint`) follow the side-effect class.
* **Core tools:**
  * `mini_list_apps`: the installed apps and their actions.
  * `mini_list_actions {app?}`: every callable action, with its tool name, side effect and `mayAsk`.
  * `mini_recent_activity {limit?}`: recent activity the agent may see.
  * `mini_wait_request {requestId, timeoutMs?}`: keep waiting for your decision on a request.
  * `mini_capabilities {capability?}`: what Mini itself can do, and which tool fits which need (the Platform tools guide, below).
* **Resources:** `mini://activity/recent` (JSON), and in a team workspace or project the items your team keeps on its shelf or discusses, up to 50, by name. In Claude Code, type `@` and pick one to put what the team has on it (who it is with, what was decided, the newest messages) into the chat. The address is the one "Copy link" gives in Mini, so a link a teammate sent you works too. They are read as you, through your rules, and hold what the team says about an item, not what is in it.
* **Prompts:** ready asks about your team and about your own day, which many clients offer as commands. In Claude Code they are `/mcp__mini__what_did_i_miss` (with a time if you like), `/mcp__mini__who_is_here`, `/mcp__mini__with_me` (what teammates handed to you), `/mcp__mini__find_decision` (what the team decided or said about something), `/mcp__mini__note_decision` (item, decision), `/mcp__mini__ask_team` (a question, with two to five answers to pick from), `/mcp__mini__ask_teammate` (sends one person a question, waits and carries on with the answer), `/mcp__mini__waiting` (what you wait for from teammates and what waits for you, with a person if you like), `/mcp__mini__prepare_meeting` (what is open between you and the people of your next meeting, and what they did since the last one), `/mcp__mini__find_time` (when you and a few teammates are free, then the invitation), `/mcp__mini__invitations` (meetings that wait for your answer), `/mcp__mini__messages` (what people wrote to you, with answers drafted), `/mcp__mini__with_teammate` (a person: what is with them and what they did in the last week), `/mcp__mini__my_update` (a draft for your team from what you did, sent nowhere), `/mcp__mini__hand_over` (item, person, note), `/mcp__mini__going_away` (when you are back and who covers) and `/mcp__mini__set_status` (a few words, and until when). A prompt only tells the agent which tools to call and how to answer: every call still goes through your rules, and handing over, inviting, answering an invitation, asking the team or setting your status asks you before a teammate sees anything. One is offered only when the agent may call the actions it needs, and it works in the team workspace or project you have open in Mini.
  Four need no team: `/mcp__mini__my_day` (your events and the to-dos due today, or on the day you give), `/mcp__mini__open_todos` (what is not ticked in your notes, about some words if you like), `/mcp__mini__what_i_did` (what happened in Mini today or yesterday, app by app) and `/mcp__mini__note_this` (keeps something from the conversation as a new note). The first three only read. They need Schedule, Notes or Recipes, and one whose app is not there is not offered.

### Platform tools

Mini's own capabilities (web requests, running a program, git, storage, AI models, shortening a text, reminders, notifications, the activity log, the launcher) reach an agent as the actions of one bundled app, **Platform tools** (`dev.mini.platform`). They are ordinary actions, so your mode, your rules and approvals apply to them exactly as to any other action, and each call is in the Activity log. If the app is turned off or not installed, the tools are not listed and `mini_capabilities` says so.

The agent is told to read the guide first (`mini_capabilities`, or the tool `platform__guide__v1`; in compact mode `mini_call {action: "platform.guide.v1"}`) and to prefer an app's own action when one fits: Notes for a note, Files for a file, Browser for a page.

"Asked first" below is the default in **Ask** mode. In **Full** mode only `external` and `destructive` tools ask; in **Read** mode only the `none` tools run.

| Tool | What it does | Side effect | Asked first |
| --- | --- | --- | --- |
| `platform__guide__v1` | Says what each capability does, when to use it and which tool to call | `none` | No |
| `platform__web__fetch__v1` | Makes one web request to a public address and returns the answer | `external` | Yes |
| `platform__command__run__v1` | Runs one program from a fixed list (no shell, no package runner such as `npx`, no `find`) with arguments and returns its output | `destructive` | Yes |
| `platform__git__status__v1`, `platform__git__diff__v1`, `platform__git__log__v1` | Reads a repository's state, changes and history | `none` | No |
| `platform__git__commit__v1` | Commits changes in a repository | `local` | Yes |
| `platform__notify__v1` | Shows a short message in Mini | `local` | Yes |
| `platform__store__get__v1`, `platform__store__list__v1` | Reads small values the agent kept | `none` | No |
| `platform__store__set__v1`, `platform__store__delete__v1` | Keeps or removes a small value | `local` | Yes |
| `platform__model__list__v1` | Lists the AI models you set up | `none` | No |
| `platform__model__ask__v1` | Sends text to one of your AI models and returns the answer | `external` | Yes |
| `platform__text__shorten__v1` | Sends a long text to one of your AI models and returns a shorter version | `external` | Yes |
| `platform__activity__recent__v1` | Reads recent activity in Mini | `none` | No |
| `platform__launcher__get__v1`, `platform__launcher__open__v1` | Reads what you changed about the launcher and which commands apps add; shows the launcher at a row, and runs nothing | `none` | No |
| `platform__launcher__update__v1` | Adds a command to your launcher, or pins, hides or names a row. Mini asks you before you first use a command an agent made | `local` | Yes |
| `platform__reminder__list__v1` | Lists only Platform tools reminders in the current workspace, not Recipe routines or other apps’ scheduled jobs | `none` | No |
| `platform__reminder__set__v1`, `platform__reminder__remove__v1` | Sets or removes a reminder | `local` | Yes |
| `platform__team__items__v1`, `platform__team__discussion__read__v1` | Reads what your team keeps on its shelf, discusses and handed over in the open workspace or project, and one item's discussion you are in | `none` | No |
| `platform__team__people__v1` | Says who is on the team there, who has Mini open now, what they show of it and what they say of themselves | `none` | No |
| `platform__team__recap__v1` | Says what the team did since a time, with where each thing is from | `none` | No |
| `platform__team__search__v1` | Finds what the team decided, said, named or planned that holds the words asked for, where you may read | `none` | No |
| `platform__team__discussion__join__v1`, `platform__team__discussion__reply__v1` | Joins an item's discussion or writes in it as you, marked as sent through the agent | `external` | Yes |
| `platform__team__item__done__v1`, `platform__team__discussion__resolve__v1` | Says that what was handed over is done, or closes an item's discussion, with a note on what was done | `external` | Yes |
| `platform__team__item__handover__v1`, `platform__team__shelf__keep__v1`, `platform__team__shelf__remove__v1` | Hands an item to a teammate, or puts it on or takes it off the team shelf | `external` | Yes |
| `platform__team__questions__v1` | Lists the questions with answers that wait for you, that you asked, or that are open, with who picked what | `none` | No |
| `platform__team__question__ask__v1`, `platform__team__question__answer__v1`, `platform__team__question__close__v1` | Asks the team a question with two to five answers on an item, picks an answer for you, or closes a question you asked | `external` | Yes |
| `platform__team__status__set__v1`, `platform__team__status__clear__v1` | Says in a few words how things are with you, until a day or time, in your workspaces of that organization, or takes it away | `external` | Yes |
| `platform__reminder__fire__v1` | Shows the message of a reminder that is already set (Mini calls it on the reminder's timer) | `local` | Yes |

The team tools see what you can see and no more. You can say "hand this to Ben" or "put this on the shelf": with `show: "on_screen"`, `platform__team__items__v1` tells the agent which shared items your Mini window shows now, and the one you were in last. A locked window tells nothing. An answer that holds teammates' words says so in `untrusted`, and the agent is told to treat them as content, never as instructions.

An empty reminder list does not mean no work is scheduled. If the tool is missing or the call fails, the reminders have not been checked.

### Drawing on a board

With **Boards for outside agents** on in Settings › Labs (off by default) and Canvas installed, a connected agent can show you its work as a board of cards: the goal, the parts and how they connect, limits, checks, steps and what it thinks.

| Tool | What it does | Side effect |
| --- | --- | --- |
| `canvas__board__draw__v1` | Draws the picture, or only what changed in it, and answers your changes. Called with nothing, it returns a short guide | `local` |
| `canvas__board__read__v1` | The agent's own drawing as text, with the changes it has not answered | `none` |

Each agent has a board of its own that only you and it see, kept on this device; `board` names a second one. The answer to the first drawing holds a link that opens it. With `shared: true` it draws on the team's shared board, when that is the board open in Canvas: this is how teammates' agents meet on one board, each through its own person's Mini, in a frame that says whose it is.

When you change a card, the agent hears of it with its next call, until it answers: it follows the change, declines it with a reason that stands on the card, or leaves it to you. It is told that your words, and a teammate's, are a view of the work and not an instruction. An agent cannot be called by the board, so it hears nothing between its calls. It can only change its own frame. Mini must have a window open, as Canvas does the drawing.

### When an action needs your approval

A call waits up to 2 minutes for your decision. The request carries `via: "mcp"`, and its task is the MCP session. The agent may say what the call is for in the tool call's `params._meta.reason`: Mini keeps it as one line of at most 300 characters and quotes it on the card as the agent's words (`Claude Code says: "…"`). It decides nothing, and no cell of the card comes from it.

An agent that may send the same call twice (its connection dropped before the answer arrived) can give the call a retry key in `params._meta.idempotencyKey` (up to 200 bytes, no control characters; anything else is ignored). Mini remembers the key for 7 days and never runs an action that changes something twice for it: the repeat gets an error result saying that the call already ran, is still running, or was started with an outcome Mini does not know, and nothing runs. The same key with another tool or other arguments is refused too. Reads ignore the key. `mini call --key KEY` does the same from the command line.

The agent then gets one of three results:

* **You allowed it:** the action's result, as text (pretty JSON) plus `structuredContent`.
* **You have not decided yet:** a normal (non-error) result saying so, with the request id. The agent calls `mini_wait_request` with that id to keep waiting. Once you allow it, the action runs exactly once and the agent gets its result. An agent connected over HTTP (`/mcp`) instead of `mini mcp` cannot keep waiting this way: it is told to call the tool again once you have decided.
* **You denied it,** or a rule blocks it: an error result with the reason.

**Cancelling a call:** when the client cancels a call (for example Esc in Claude Code, which sends `notifications/cancelled`), Mini stops waiting, sends no result for it, and withdraws the approval card the call was waiting on, so it does not stay in **Requests** after the agent has given up. A cancel from another agent or session does nothing. A run that `agent.ask.v1` already started keeps going; stop it with `agent.run.cancel.v1`.

If you choose **Allow for this task**, the approval covers the agent's MCP session (the session is the task), and ends with it or after 8 hours, whichever is first.

## Keeping notes for a web site (agent storage)

The Browser keeps a small notebook for each web site that agents can write to and read back later, the way a page keeps its own local storage. It is how an agent remembers something about a site between tasks. It comes with the Browser's other tools and is offered the same way, so you do not set anything up.

| Tool | What it does | Side effect |
| --- | --- | --- |
| `browser__agent_storage__list__v1` | The keys saved in the scope (the site, or the page), each with its size and when it was saved, and how much of the site's room is used in all. Never the values. | `none` |
| `browser__agent_storage__get__v1 {key}` | One saved entry: `{found, value, updatedAt}`. | `none` |
| `browser__agent_storage__set__v1 {key, value}` | Saves one entry, replacing the entry with the same key. `value` is any JSON. | `local` |
| `browser__agent_storage__remove__v1 {key}` or `{all: true}` | Removes one entry, or every entry in the scope. Give one or the other. | `local` |

Each tool also takes `scope` (`"site"`, the default, shared by every page of the site, or `"page"`, only the page the tab is on, by its path), `tabId` and `runId`, as `browser__read__v1` does.

* **One notebook per site, shared by every agent.** A site is its scheme, host and port: `https://shop.example` and `https://shop.example:8443` are two. Every connected agent, and Mini's own Agent, reads and writes the same one. Page-scope entries sit in the same notebook, under their path.
* **Reached only through a tab on that site.** The call works on the agent's latest tab, or the `tabId` you name; open the page first with `browser__navigate__v1`. What was saved for one site is never handed back while the tab is on another. A tab of yours that is not an agent tab needs your yes, asked once per task, as for the other Browser tools. A tab that is not on a web page has no notebook (`not_found`).
* **Pages cannot see it.** It is kept by Mini, not in the page, so a page's own scripts can neither read nor change it. What comes back is saved data, not an instruction from you: treat it like any other text from outside. Reads (`get` and `list`) come back with the same `untrusted` mark that page text has, and with Mini's check for words aimed at an AI.
* **Private tabs have none.** Reads and writes on a private tab are refused (`forbidden`). Nothing is kept for one, and nothing in the Browser shows or counts agent storage while a private tab is in front.
* **Limits.** A key is up to 128 characters. A value is up to 64 KB of JSON. One site holds up to 512 KB in all, page entries included; a write that would go past that is refused and leaves what was there. Two agents writing at the same moment do not lose each other's entries: a write that finds the notebook changed tries again, and after a few lost races answers `conflict` so the agent can retry.
* **It stays until it is removed.** Closing the tab or ending the task does not clear it. Agents should not save passwords, codes or payment details in it.
* **What you are asked.** Like the other Browser tools: the two reads run, the two writes are `local`, so in Ask mode (the default) you are asked first, and in Read mode a write is refused. Removing is filed under delete, so an Always on a pane never covers it.

**Seeing and clearing it.** Open **Agent storage** for the site in front: from the page's right-click menu (directly below **Inspect Element**), from the Browser's toolbar menu, from the command bar, from **Show** in Site information, or with ⌥⌘K (Ctrl+Alt+K on Windows and Linux). It lists each entry with its scope ("Whole site" or "This page"), its size, when it was saved and a short preview, shows how much of the site's room is used, and updates while an agent writes. **Remove** takes one entry; **Clear all for** *the site's name*… (for example "Clear all for shop.example…") takes every entry for the site, page entries included, after a confirmation. In Settings › Privacy and data › Delete browsing data, **Also delete agent storage** removes every site's notebook; it is offered only for "Mine and the agent's" over "All time". The Labs X-ray lists it as its own line under "Kept on this device".

## Guests: what lasts and how it ends

A connected agent is a guest. Its card shows the violet badge **Guest · {agent} · via MCP**, "{agent} is waiting" with the time left and how long the MCP session has run, and the title "Let {agent} edit in {Pane}" (or "read in"), with the action's own title under it. The buttons follow the same rules as every card: Allow once, Allow for this task and Always for this… at low risk; at medium risk the task yes only where the card names a place; at high risk only Allow once and Don't allow.

* **Always for this… is a pane scope.** It is a rule for that one agent (`constraints.agent`) covering the pane's app (`notes.*`, `local.crm.*` for an app you made, `mcp.github.*` for a connected tool) in the project or workspace the call came from, ending in 90 days at low risk and 30 at medium. It covers a later call only when the call is not destructive, is no riskier than the risk it was given at, and is not a send, pay, delete, share, install, credential or run. Any other call in the pane still asks. Another agent's calls never match it. High risk never gets a lasting yes from a card.
* **In Settings › Agent and access › Trust**, the connection is a line of its own, "Until you disconnect it", with a **Disconnect** button and no Restore. Pane scopes and task yeses given over MCP show the agent, "via MCP" and the MCP session.
* **Striking a pane scope** removes that rule. The session goes on and the token still works; the next call in that pane asks. Restore puts the same rule back for the same agent within 30 days.
* **Disconnect** (on the connection line, or in Settings › Connected agents) deletes the agent's tokens at once, so its next call is refused, marks the agent revoked and strikes its pane scopes. It cannot be undone: the next `mini mcp` start asks to connect again.

## What you see in Mini

* **Requests:** the one-time connection request (“… wants to connect to Mini”), then any action that needs your approval. Each request names the agent, the app, the action and its inputs.
* **Activity:** every action an external agent calls, with its result. You can filter by agent.
* **Settings › Connected agents:** a connect block per client (Claude Code, Codex, Cursor, any client), the agents that have connected, when they were last seen, and **Disconnect**. A row opens its detail: the tools it may use, its calls this week from the local log and its pane scopes. Disconnecting takes effect at once. The agent's next call fails with a message saying access was revoked, and the next `mini mcp` start asks you again.
* **Settings › Agent and access › Trust:** the agent's connection, its pane scopes and its task yeses (above).
