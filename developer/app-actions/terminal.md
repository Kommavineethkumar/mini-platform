# Terminal: actions

<!-- Written by tools/build-actions-list.mjs from the app's manifest. Do not edit this page: change the manifest and run the tool again. -->

Real shells in Mini with tabs, split panes, profiles, snippets and shell integration. Sessions keep running when you close the view, you can hand a selection to the agent, and a coding agent such as Claude Code can be shown as a chat. In a team workspace, share a command and what it printed, one of your snippets, or a runbook: the steps of a task, which the team ticks off as they are done. A runbook can be made from commands you ran: tick the ones that did the job and add the words. People can leave a note on a step, and what happened the last few times stays with the runbook: when, who did it, what was left out and the notes. Plan a time for it, and the runbook says who will do it and when, with an event in Schedule if you want one. Teammates can suggest another command for one that went wrong, and whoever shared it marks the one that worked. Nothing goes before you see it and press Share, and nothing a teammate shared runs by itself. Its id is `dev.mini.terminal`. How to declare and call an action, and what to do when it fails: [What Mini's apps offer](../actions-list.md).

| Action | What it does | |
| --- | --- | --- |
| [List terminal sessions](#list-terminal-sessions) | Lists open shell sessions with their folder, process id, whether they are still running and whether a command runs in them now, and the coding agent running in each (Claude Code, Codex and so on) with what it is doing. | Reads |
| [Read terminal output](#read-terminal-output) | The visible text and recent scrollback of a terminal session (the active one by default). | Reads |
| [Whether a note can be opened as steps](#whether-a-note-can-be-opened-as-steps) | Tells Notes whether the experiment “Work through a note's commands” is on, so that it offers a note's commands to Terminal only then. | Reads |
| [Follow a project command](#follow-a-project-command) | Waits up to waitSeconds (default 30, at most 55) for a command started with terminal.task.run.v1 to finish. | Reads |
| [Open a terminal session](#open-a-terminal-session) | Starts a new shell session and shows it to the person in Terminal, in a new tab or split beside the one in front. | Changes |
| [Clear the terminal screen](#clear-the-terminal-screen) | Clears the visible screen of the active terminal session (the shell keeps running). | Changes |
| [Show a terminal session](#show-a-terminal-session) | Brings a running session to the front for the person, when Terminal is open. | Changes |
| [Show a terminal session as chat or terminal](#show-a-terminal-session-as-chat-or-terminal) | Switches a session between the terminal screen and Chat, which shows a coding agent's session (Claude Code and so on) as a conversation. | Changes |
| [Type into a terminal session](#type-into-a-terminal-session) | Types text or keys into a terminal session, as the person would: “y” to a question, or Ctrl+C to stop. | Changes |
| [Open Terminal at a session](#open-terminal-at-a-session) | Opens Terminal for the person, at the given session. | Changes |
| [Run a command in a terminal session](#run-a-command-in-a-terminal-session) | Runs one command in a terminal session the person can see, and answers its exit code and the last lines it printed. | Sends |
| [Run a long project command](#run-a-long-project-command) | Use this for a command that takes long or keeps running, like a build or a server. | Sends |

**You can hand things to it** without naming the app, with `mini.intents.send` ([how](../integrating.md#intents-send-to)): `open.terminal` (Open in Terminal).

## List terminal sessions

`terminal.sessions.v1`

Lists open shell sessions with their folder, process id, whether they are still running and whether a command runs in them now, and the coding agent running in each (Claude Code, Codex and so on) with what it is doing.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("terminal.sessions.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `sessions` | list of objects |  |
| `sessions[].id` | string |  |
| `sessions[].title` | string |  |
| `sessions[].cwd` | string |  |
| `sessions[].pid` | integer |  |
| `sessions[].status` | "running", "ended" |  |
| `sessions[].exitCode` | integer or null | How the shell itself ended. |
| `sessions[].busy` | boolean | Whether a command runs in it now. Left out when the shell does not say (shell integration is off there): then it is not known. |
| `sessions[].lastExitCode` | integer or null | How the last command that finished in it ended; null when none has, or it did not say. Left out like busy. |
| `sessions[].agent` | object | The coding agent running in this session, when there is one. |
| `sessions[].agent.id` | string |  |
| `sessions[].agent.label` | string |  |
| `sessions[].agent.status` | "working", "waiting", "done", "failed", "cancelled", "unknown" |  |
| `sessions[].agent.reason` | "permission", "question", "input" or null |  |
| `sessions[].agent.title` | string or null |  |

## Read terminal output

`terminal.output.v1`

The visible text and recent scrollback of a terminal session (the active one by default). Needs the Terminal view to be open.

**Changes nothing. Nobody is asked.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("terminal.output.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `sessionId` | string |  |
| `lines` | integer | How many of the last lines to return (default 200). 1 to 2000. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `sessionId` | string |  |
| `title` | string |  |
| `text` | string |  |

## Whether a note can be opened as steps

`terminal.steps.ready.v1`

Tells Notes whether the experiment “Work through a note's commands” is on, so that it offers a note's commands to Terminal only then. For the Notes app; it answers nothing to an agent.

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("terminal.steps.ready.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `on` | boolean |  |

## Follow a project command

`terminal.task.follow.v1`

Waits up to waitSeconds (default 30, at most 55) for a command started with terminal.task.run.v1 to finish. state is running, finished (with its exit code and the end of what it printed) or closed (the session is gone).

**Changes nothing. Nobody is asked.**

```js
const out = await ctx.invoke("terminal.task.follow.v1", { sessionId: "<its id>", mark: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `sessionId` (needed) | string | The session terminal.task.run.v1 returned. At most 200 characters. |
| `mark` (needed) | string | The mark terminal.task.run.v1 returned. At most 40 characters. |
| `waitSeconds` | integer | How long to wait for it to finish. Default 30. 0 to 55. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `state` | "running", "finished", "closed" |  |
| `exitCode` | integer or null |  |
| `output` | string |  |
| `truncated` | boolean |  |

## Open a terminal session

`terminal.start.v1`

Starts a new shell session and shows it to the person in Terminal, in a new tab or split beside the one in front. It runs no command. Returns the session id for terminal.run.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("terminal.start.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `cwd` | string | Folder to start in. Defaults to the profile's folder, else the workspace folder. |
| `profile` | string | Id of a saved Terminal profile (program, arguments, environment, colours). Defaults to the login shell. |
| `split` | "right", "down" | Split the focused pane instead of opening a new tab. |
| `name` | string | A name for the session, shown on its tab and in the sidebar. At most 80 characters. |
| `kinFrom` | string | Kin: filled in by Mini's Agent with the run's chat; leave it out. At most 200 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `sessionId` | string |  |

## Clear the terminal screen

`terminal.clear.v1`

Clears the visible screen of the active terminal session (the shell keeps running). Needs the Terminal view to be open.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("terminal.clear.v1", {});
```

It takes nothing.

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `cleared` | boolean |  |

## Show a terminal session

`terminal.show.v1`

Brings a running session to the front for the person, when Terminal is open. Get its id from terminal.sessions.v1. When Terminal may be closed, use terminal.session.open.v1. Types and runs nothing.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("terminal.show.v1", { sessionId: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `sessionId` (needed) | string | Which session (an id from terminal.sessions.v1). At most 200 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `sessionId` | string |  |

## Show a terminal session as chat or terminal

`terminal.view.v1`

Switches a session between the terminal screen and Chat, which shows a coding agent's session (Claude Code and so on) as a conversation. Without view it flips the current one. Needs the Terminal view to be open.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.** Answered by the app's own screen, so it needs a Mini window; Mini opens the screen out of sight when it is not open.

```js
const out = await ctx.invoke("terminal.view.v1", {});
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `view` | "chat", "terminal" | Which one to show. Left out: the other one. |
| `sessionId` | string | Which session (an id from terminal.sessions.v1). Defaults to the one with the keyboard. At most 200 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `sessionId` | string |  |
| `view` | "chat", "terminal" |  |

## Type into a terminal session

`terminal.input.v1`

Types text or keys into a terminal session, as the person would: “y” to a question, or Ctrl+C to stop. Use this only when a program in it waits for an answer. To run a command, use terminal.run.v1, which tells you how it ended. With appendNewline it also presses Enter. Get the session id from terminal.sessions.v1.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("terminal.input.v1", { sessionId: "<its id>", data: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `sessionId` (needed) | string | Which shell session to type into (an id from terminal.sessions.v1). At most 200 characters. |
| `data` (needed) | string | The exact text or keystrokes sent to the session, for example a command such as "npm test". At most 16384 characters. |
| `appendNewline` | boolean | Press Enter after the text so the shell runs it. Default false. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `ok` | boolean |  |
| `sessionId` | string |  |
| `bytes` | integer |  |

## Open Terminal at a session

`terminal.session.open.v1`

Opens Terminal for the person, at the given session. Use this also when Terminal is closed. Nothing is typed or run.

**Changes something kept in Mini on this computer. The person is not asked when your app calls it; an agent asks first.**

```js
const out = await ctx.invoke("terminal.session.open.v1", { sessionId: "<its id>" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `sessionId` (needed) | string | Which session (an id from terminal.sessions.v1). At most 200 characters. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `shown` | boolean |  |

## Run a command in a terminal session

`terminal.run.v1`

Runs one command in a terminal session the person can see, and answers its exit code and the last lines it printed. Use this for a command they want in their own terminal; for one result on your own, use platform.command.run.v1, and for one that takes long, terminal.task.run.v1. It waits up to waitSeconds (default 30, at most 55) for the shell to report that it finished. If it is still running when the wait ends, finished is false and exitCode null; read more with terminal.output.v1. Needs shell integration to know when a command ends; without it the command is typed, finished stays false and a note says so. When the wait runs out the command is not cancelled and keeps running in the session. Refuses a session that already runs a command. Control characters other than tab are refused.

**Something leaves the computer, or a service or other people are reached. The person is not asked when your app calls it, unless they made a rule; an agent asks first.**

```js
const out = await ctx.invoke("terminal.run.v1", { sessionId: "<its id>", command: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `sessionId` (needed) | string | Which shell session to run in (an id from terminal.sessions.v1). At most 200 characters. |
| `command` (needed) | string | One line to run, for example "npm test". No newlines. At most 16384 characters. |
| `waitSeconds` | integer | How long to wait for it to finish. Default 30. 1 to 55. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `ok` | boolean |  |
| `sessionId` | string |  |
| `finished` | boolean |  |
| `exitCode` | integer or null |  |
| `output` | string |  |
| `truncated` | boolean |  |
| `shellIntegration` | boolean |  |
| `note` | string |  |

## Run a long project command

`terminal.task.run.v1`

Use this for a command that takes long or keeps running, like a build or a server. Runs one command, such as "npm test", in a terminal session of its own that is named after it, and returns at once. Follow it with terminal.task.follow.v1 and the mark returned here. Give the sessionId of an earlier run of the same command, or of another one named in earlier, to use that session again when nothing runs in it; otherwise a new one starts. Without shell integration (shellIntegration false) the command runs, but nobody can tell when it ends.

**Something leaves the computer, or a service or other people are reached. The person is not asked when your app calls it, unless they made a rule; an agent asks first.**

```js
const out = await ctx.invoke("terminal.task.run.v1", { command: "…" });
```

**What it takes**

| Field | Type | What it is |
| --- | --- | --- |
| `command` (needed) | string | One line to run, for example "npm test". No newlines. At most 16384 characters. |
| `cwd` | string | Folder to run in. Defaults to the workspace folder. At most 4096 characters. |
| `sessionId` | string | The session an earlier run of this command used. At most 200 characters. |
| `earlier` | string | The command that session was started for, when it is not this one. The session then takes this command's name. At most 16384 characters. |
| `onlyThere` | boolean | Run in that session or not at all: started is then false and why says busy or closed. |

**What comes back**

| Field | Type | What it is |
| --- | --- | --- |
| `started` | boolean |  |
| `why` | "busy", "closed" |  |
| `sessionId` | string |  |
| `mark` | string |  |
| `cwd` | string |  |
| `shellIntegration` | boolean |  |
| `reused` | boolean |  |
