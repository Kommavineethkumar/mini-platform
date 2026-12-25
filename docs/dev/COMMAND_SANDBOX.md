# The closed space for agent commands

Commands an agent runs are held in: they work in the workspace folder, with no internet, and reach nothing else. A person
can let one command reach further, and is asked each time in words that say how far. The code is
`crates/mini-caps/src/sandbox/`; the operations are part of `host.process`.

## The rule

**No wall, no command.** A computer that cannot enforce the limits refuses with a sentence that says so. Nothing falls back
to running the command openly. Before the first command Mini does not go by what the system claims: it starts a small command
that tries to read, write and connect outside, and goes on only when each try failed (`try_to_get_out`).

## Three reaches, three operations

| Reach | `host.process` | For the agent | What it gets |
| --- | --- | --- | --- |
| Closed (default) | `runClosed`, `startClosed` | `platform.command.run.v1`, `bash_background` | Changes files in the workspace folder. Reads the system's programs and the tools on `PATH`. A home and temp folder of its own. No internet. |
| Online | `runOnline`, `startOnline` | `platform.command.online.v1`, `access: "internet"` | The same, and TCP to ports 80, 443 and 53, and the person's web proxy. |
| Outside | `run`, `start` | `platform.command.outside.v1`, `access: "computer"` | Everything the person's account reaches. |

Each is an operation (and an action) of its own on purpose: rules and approvals name the operation, so a yes to a narrow one
never covers a wider one. Do not turn them into one operation with a flag. `host.process/limits` says what this computer can do.

In the project, `.git`, `.mini`, `.claude`, `.vscode`, `.husky` and the like (`KEPT` in `guard.rs`) are read-only, because other
programs act on what is in them. Commits go through `host.git`. Where the system cannot hold one of these files, Mini watches it:
a change stops the command, the file goes back to what it was, and what the command wrote is kept under `sandbox/` in the
profile folder. The answer names the files in `putBack`.

## Project commands are held another way

`platform.project.run.v1` and the other project actions (`host.process/confined`, `confine.rs`, [design](../design/advanced-apps.md))
hold a command to the one folder of an app being built, and run without asking. They give a server under test ports of its own,
which a closed command does not have, and need Linux 6.12. Because nobody is asked, that folder is never `.git` or another place
of `KEPT`, by name or through a link, and a folder that turns into a link before the command starts is refused. Use them for
building an app in its own folder; everything else goes through the operations above. One piece of code for both is still to do.

## Programs that stay running

An outside tool source that runs a program (an MCP server, `mcp_client.rs`) can be held by the same walls for as long as it lives
(`sandbox/held.rs`, `hold`): online, with its own folder (`<profile>/mcp/<name>`) as the place it works in. It may also change the
files and folders its command names (`mcp_setup.rs`, `opens`), and read where its program lies. The question before it starts names
those places. It ends with Mini. It cannot reach a database or another server on this computer on ports other than 80, 443 and 53.
One without `sandbox: true` runs as it always did, and the question says that it can open anything the person can.

## How each system does it

| System | How | Tried |
| --- | --- | --- |
| Linux, namespaces allowed | Landlock, seccomp, and user, mount, process and network namespaces | Yes, by the tests, as root and as an ordinary user, on Linux 6.18 (x86_64), and as Landlock 1, 3 and 5 stood in for |
| Linux, namespaces not allowed (Ubuntu 23.10 and later as they come, many containers) | Landlock and a tighter seccomp filter ("strict") | The mode yes, on the same computer. Not on such a system |
| macOS | A deny-by-default profile for `sandbox-exec` | **No.** It compiles, and its text is tested. The check before the first command decides on a real Mac |
| Windows | None yet: closed and online commands are refused, and the agent can ask to run outside | Compiles |

Linux needs 5.13 or later for closed commands and 6.7 or later for online ones.

## What it does not protect against

* **What the command writes in the project.** Code it changed does its work when you, or a later command outside, run it. A
  repository it makes in a subfolder is not watched.
* **Sending things out when online.** A command with the internet can send anything it reads, the project's `.env` included.
  Its UDP is not limited to web ports, and it can open web pages on your own network and web ports on this computer.
* **Learning that a file exists.** Names it already guesses can be checked, with size and dates. The contents stay closed.
* **Hard links.** A file in the folder that is also linked elsewhere (pnpm's store) is the same file in both places.
* **Using up memory or disk.** There is a time limit, an output limit and a limit on the number of processes, no others.
* **A flaw in the system's kernel.**
* **Anything that is not one of these commands:** Terminal, coding agents such as Claude Code, an MCP server that is not kept to its folder, hooks, a worktree's setup script.
* **In strict mode** a command also sees the list of running programs and their command lines. There, `chmod` and changes of
  owner or times by name fail, and it has no network at all, so a test that starts a server needs a wider reach.
* **On macOS** a program that moved to a session of its own is not stopped with the command. It stays held in.

## Changing it

* A new wall needs a try in `sandbox/tests.rs` that gets out without it. Each try there is shown to work outside first where that is safe.
* `Walls::raise` runs between `fork` and `exec`: system calls only. No allocation, locks or panics.
* What a command may read is a list of what is open. Do not turn it into a list of what is closed.
* Files in a folder a command also writes to are changed through `dirs.rs`, never by path: the command may have left a link there.
