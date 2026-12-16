# Welcome

Mini is a small desktop app with a big idea: everything beyond the core is a **mini app**. Browser, Agent, Terminal, Editor, Notes and the Dashboard are all apps, installed and run through the same path as the one you are about to write. An app you build gets the same sidebar entries, the same permission prompts, and the same reach into agents as the ones Mini ships with.

An app is a folder with three things:

- a `manifest.json` that says what the app is, which **actions** it offers and which **capabilities** it needs;
- a UI (any framework that builds to static files; Preact and the Mini kit are the easy path);
- optionally a `worker.js` that implements the actions without a window, so people, agents, the command line and other apps can all call them.

```json
{
  "schema": "mini.app/v1",
  "id": "dev.acme.hello",
  "name": "Hello",
  "version": "0.1.0",
  "publisher": { "id": "acme", "name": "Acme" },
  "entry": { "ui": "ui/index.html", "worker": "worker.js" },
  "views": [{ "id": "main", "title": "Hello", "slots": ["pane"], "default": "pane" }],
  "actions": [{ "id": "hello.greet.v1", "title": "Greet someone", "sideEffect": "local", "handler": "worker",
                 "input": { "type": "object", "properties": { "name": { "type": "string" } }, "required": ["name"] } }],
  "capabilities": [{ "id": "storage.kv", "reason": "Remember how many greetings were given" }]
}
```

## What you can build

- **A tool with a window**: a view in a pane, the full page, the sidebar or a dock. Notes is the small, complete example.
- **A tool agents can drive**: every action you declare becomes a typed tool for Mini's Agent and for external agents such as Claude Code, with Mini asking the person before anything risky happens.
- **A source of live information**: sidebar entries, island activities, a status item in the top band, and widgets for the Dashboard.
- **A bridge to a service**: `net.fetch` for allow-listed hosts, `model` for the person's own AI models, `host.service` for a helper program that has to keep running.
- **Something for a team**: publish to a project, workspace or organisation, with an approver in the middle, and let organisation admins configure it with `orgSettings`.

## How this documentation is organised

| If you want to... | Read |
| --- | --- |
| Get something running in ten minutes | [Quickstart](quickstart.md) |
| Understand the vocabulary | [Concepts](concepts.md) |
| Look up a manifest field | [Manifest reference](manifest.md) |
| Look up an SDK call | [SDK reference](sdk-reference.md) |
| Use a capability such as files, network or models | [Capabilities guide](capabilities.md) |
| Make your actions good for agents | [Actions and agents](actions-and-agents.md) |
| Appear in the sidebar, the top band, the Dashboard | [Integrating with Mini](integrating.md) |
| Make it feel native | [UI guidelines](ui-guidelines.md) |
| Test your worker without starting Mini | [The test host](test-host.md) |
| Ship it | [Packaging and publishing](publishing.md) |
| Know what a person is trusting you with | [Security model](security.md) |

> **Note.** Everything here is checked against the real `mini` binary. The code samples are real files in `developer/examples/`, built, packed, installed and called by `developer/examples/verify.mjs`. Features that are still landing in the host carry a **New** label; they are described by the contract, and the page says what works today.

## Before you start

You need Node.js 20 or newer and pnpm (`corepack enable pnpm`). Until the SDK is published as a package, you develop inside a checkout of the Mini repository, where `@mini/sdk`, `@mini/kit` and `@mini/types` are workspace packages. You also need a `mini` binary: build one with `scripts/build.sh` as described in the repository's `docs/dev/SETUP.md`, or use one you were given.
