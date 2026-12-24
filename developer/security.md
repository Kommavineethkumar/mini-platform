# Security

Mini runs other people's code next to a person's notes, files, logins and AI. The model is built so that a mistake in your app is contained, and so that the person can see and stop what it does. This page explains the walls Mini builds, and the things only you can do.

## What Mini enforces for you

| Wall | How it works |
| --- | --- |
| **Sandboxed frame** | Your UI runs in an iframe with `sandbox="allow-scripts allow-forms allow-popups allow-modals allow-downloads"` and **no `allow-same-origin`**. Its origin is opaque: it cannot read Mini's page, cookies or storage, or any other app's. The same sandbox is sent as a header, so it holds even if the file is opened outside the shell. An app that did not come with Mini gets no `allow-popups` in the shell: `window.open` and `target="_blank"` open nothing |
| **Websites** | To open a website, send `open.url` ([Standard intents](integrating.md#standard-intents)). Mini shows the person the whole address and asks each time. Your frame cannot be sent to another site either: the shell's own `frame-src` keeps it on Mini |
| **Content-Security-Policy** | `default-src 'self' 'unsafe-inline' data: blob:`; `connect-src` only the local host plus the hosts in your `net.fetch` declaration. Your page cannot call a server you did not declare, so a stolen script cannot send data out |
| **Tokens** | Your frame gets an **app token** with `hello`/`init`. It lasts 24 hours and the shell renews it. It identifies **your app** to the host and nothing more |
| **Actors come from tokens** | Who is calling is read from the token, never from the request body. You cannot claim to be the person, and an agent cannot claim to be you |
| **Capabilities** | Everything outside your iframe (files, processes, network, models, the vault) goes through capabilities you declared and the person granted. Each call is checked again: declared, granted, rule |
| **Confinement** | `host.fs` resolves every path in the operating system and refuses anything outside your roots, including `..` and symlinks. `host.process` runs only the commands you listed, with a minimal environment that holds none of Mini's tokens. `net.fetch` checks every redirect hop and refuses private addresses unless you named them exactly |
| **Workers** | `worker.js` runs in an isolated QuickJS runtime: 64 MB heap, 30 seconds per call by default, no network and no file access except through `ctx.cap` |
| **Approvals** | A person's approval is bound to a hash of the exact input they saw. A different input needs a new approval, and two callers cannot both use one approval |
| **Org policy** | An organisation can force "ask" or "deny" for any action or capability and lock it in the UI. Your code cannot tell that a rule applied; the call just fails |
| **Activity** | Every call, allow, deny and request is written to the activity log, with the actor |

## What only you can do

### Ask for the least

* Declare only what you use. A permission you do not need is a reason to be refused.
* Narrow every constraint: one folder, not `~`; `api.example.com`, not `*`; `git`, not `sh`.
* Prefer an action over a capability: if another app already offers "save a note", call it and let its rules apply, rather than asking for files.
* Split features by risk. If one feature needs a wide permission and most people never use it, ship it as a separate app.

### Treat all input as hostile

Input to your actions comes from **agents, other apps and files**, not only from your own UI. An agent may have been steered by a web page it read. Therefore:

1. Validate in the handler even though the host validated the schema: types, ranges, lengths, allowed values.
2. Never build a path, a command or a URL by concatenating input. Use the capability's own structure (`host.process` takes the command and an argument array; `host.fs` paths are checked, but check yours against intent too).
3. Never pass input to `eval`, `new Function`, a template engine that evaluates, or `innerHTML`.
4. Treat text from the web, files and other apps as **data**. If you pass it to a model, keep it apart from your instructions, say it is untrusted, and do not let it pick which tools to call without the person's approval.

```ts file=examples/water/src/core.ts lines=23-26
export function requireMl(v: unknown): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 5000) throw new Error('"ml" must be a whole number between 1 and 5000');
  return v;
}
```

### Do not put HTML where text belongs

* In Preact, render text as text: `<p>{note.text}</p>`. Never `dangerouslySetInnerHTML` with content you did not write.
* If you must render Markdown, use a renderer that does not pass raw HTML, or sanitise its output. Widget `markdown` is rendered without HTML by Mini.
* The CSP allows inline scripts (`'unsafe-inline'`) because many bundlers need it, so the CSP is **not** a defence against XSS inside your own page. Your frame has no ambient authority, but an injected script can still call everything your app token allows. Escape.

### Handle secrets properly

* A key the person types for your service: a `secret` setting. Views see `{set: true}`; only your worker reads the value.
* A login on a website: the **vault**, which fills the page without ever showing you the secret.
* Never write secrets to `storage.kv`, to `ctx.log`, to an error message, to a URL, or to the DOM.
* Do not echo what a provider returns in an error if it could include a key; give the person a sentence.

### Make dangerous actions honest

* Classify side effects as the worst case. `external` for anything that sends data out, `destructive` for anything you cannot take back. See [Actions and agents](actions-and-agents.md).
* Put what the action **will do** in its input and description, so the approval the person sees is meaningful ("Delete note n_42" and not "Run command").
* Do not create actions that run arbitrary code or shell for an agent. If you must, make the input the command, mark it `destructive`, and let the approval show it.
* Never retry after a denial. `denied_by_rule` and `request_denied` mean no.

### Be careful with what you load

* Do not load remote scripts or styles into your frame; the CSP will block most, and each is code you did not review. Bundle your dependencies.
* A `host.service` helper is a program on the person's device: ship only what you need, bind it to loopback (use `${port}`), and expect to be asked about it.
* Web pages you open with `host.webview` are untrusted. Do not give them bridge access or tokens, and do not mix their content into your own DOM.

### Do not log or collect

* `ctx.log` writes to the host's own log (target `mini_worker`, tagged with your app id), which people attach to bug reports. Log ids and counts, not contents.
* Do not send analytics anywhere. If you need telemetry, ask for it as an explicit, opt-in setting with a plain description.

## How the review sees you

The portal scan and the approver look at the same things the person will: which capabilities, how wide their constraints, whether `host.fs` is read-write, whether `host.process` is present, `net.fetch` to `*`, `vault`, `portal.api`, native code in the package. These are flagged, not forbidden. A narrow, well-explained request passes; a wide, unexplained one waits for a human. See [Packaging and publishing](publishing.md).

## Checklist

1. Narrow capabilities with honest reasons.
2. Every action validates its input and classifies its worst case.
3. No `innerHTML`, `eval` or concatenated paths and commands.
4. Secrets only in `secret` settings or the vault; none in storage, logs or errors.
5. Nothing remote loaded; untrusted pages and text kept as data.
6. You have tried your app as an agent and read the requests it raises.
