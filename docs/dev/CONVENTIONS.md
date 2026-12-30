# Conventions

The rules we hold ourselves to. Most of them exist because breaking them once cost us something; where a rule is enforced by a tool, the tool is named.

## Code style

### Rust

* **Format and lint with the toolchain defaults:** `cargo fmt` (no custom `rustfmt.toml`) and `cargo clippy -p <crate>`. Fix warnings in the code you touch.
* **Edition 2021**, one version for every crate through `[workspace.package]`. Dependencies come from `[workspace.dependencies]`; add a new one to your crate's `Cargo.toml` only, and justify it in your pull request. Lightweight matters: see [budgets](#performance-budgets).
* **Errors are values, typed.** Functions return `MiniResult<T>` (`Result<T, MiniError>`). Build errors with `MiniError::new(ErrorCode::X, "plain sentence")`, `MiniError::invalid(...)` or `MiniError::forbidden(...)`, and attach structured data with `.with_detail(json!({ ... }))`. No `unwrap()` or `expect()` on anything that depends on input, the disk or the network; in tests they are fine.
* **No I/O in `mini-contract`.** Shared types and traits only. Anything with a side effect belongs in a crate that owns it.
* **Capabilities implement the `Capability` trait** from `mini-contract` (providers live in `mini-caps`) and receive a `CapCall`; the host does the declaration and grant checks before and around them.
* **Blocking work stays off the async runtime:** use `spawn_blocking` (as `portal.rs` does for `ureq`).
* **Release profile** is `opt-level = "s"`, thin LTO, stripped, `panic = "abort"`: do not rely on unwinding.
* **Comments say why**, not what. Keep a short `//!` header on each module naming what it owns and where the spec is (`docs/CONTRACT.md` § x).

### TypeScript and Preact

* **`strict` TypeScript**, ES2022, `moduleResolution: Bundler`, `jsxImportSource: preact` (see `tsconfig.base.json`). No `any` in exported types; narrow `unknown` at the boundary.
* **Preact function components** and hooks; the shell uses `@preact/signals` for state. No class components, no other UI libraries.
* **Shared types come from `@mini/types`** (the mirror of `mini-contract`). Do not re-declare a contract type in an app or the shell; if it is missing, file a change request.
* **Pure logic in modules with no imports** (an app's `core.ts`), so it can be bundled into `worker.js` and unit-tested without the host.
* **File names:** components `PascalCase.tsx`, modules `camelCase.ts`. Two files whose names differ only by case are a bug on macOS and Windows; `node tools/check-case.mjs` (run by `pnpm build`) enforces it.
* **Workers** are one file with no `import` at run time (the Vite preset bundles them) and no browser or Node globals.
* **Keep dependencies small.** Add to your own `package.json` only (`pnpm --filter <pkg> add <dep>`) and say why.
* **An app's widgets move with the app.** A change that alters what an app shows (its data, its views, its storage, what is private) updates its `widgets[]`, the previews and the widget data action, and their tests, in the same change; the tests check every preview and every widget output with `checkWidgetData` from `@mini/sdk` (what each app offers today: `docs/design/widget-audit.md`).
* **A day is asked for with `DateField`, `Field type="date"` or `DateInput`** from the kit, never with a raw `<input type="date">`: the browser writes that one in the order of the computer's language, so 3/4 typed in India on an American computer was kept as the 4th of March. The kit's box follows "Where you are"; its value is `YYYY-MM-DD` either way.

### Hover, selection and drop states (kit `tokens.css`)

* **Hover and selection are neutral.** Use `--hover`, `--sel`, `--press` and `--fill2`, which are alpha washes of ink, not of the accent. A selected row is `--sel` with ink text, never a left bar or a hardcoded colour. A control whose resting ink is `--muted` lifts to `--ink` on hover (`.ib.mini-ib`, the segmented control, tabs). A control has one hover rule; do not add a second one that wins by specificity.
* **A drop is accent-derived.** For "a drop lands here" use `--a-drop-rest` (a place that can take the drag, 6%), `--a-drop` (the target under the pointer, 14%) and `--a-drop-edge` (its dashed border, 90%). They are mixed from `--sys-accent`, so they follow the accent. `ui/kit/src/dropTokens.test.ts` holds the 14% fill to the tint accent text is verified on and measures the edge at 3:1 (WCAG 1.4.11) over the ground, raised and side surfaces for every accent, light and dark.
* **The accent is set on the root only** (`:root` and `.dark`), so these tokens resolve there. Do not set `--sys-accent` on a descendant element: `dropTokens.test.ts` fails if it is. If that is ever needed, register the tokens with `@property` first.

### JSON and the wire

* **camelCase** field names in all JSON (`sideEffect`, `lastActiveAt`, `refreshSec`). Rust structs use `#[serde(rename_all = "camelCase")]`.
* **Times** are unix milliseconds. **Ids** are prefixed strings (`req_`, `inv_`, `n_`...).
* **Additive changes only** to the contract: new optional fields, new ops. A removed or renamed field is a new version.

## Error codes

Every failure a client can see is a `MiniError` with a code from `docs/CONTRACT.md` § 8. The code is for programs; the **message is for people**.

| Code | HTTP | Use it when |
| --- | --- | --- |
| `unauthenticated` | 401 | The token is missing, wrong or expired |
| `forbidden` | 403 | This actor may not do this (wrong caller, path outside roots, someone else's resource) |
| `capability_not_declared` | 403 | The manifest does not list the capability |
| `capability_not_granted` | 403 | It is declared, but the person declined or revoked it |
| `denied_by_rule` | 403 | A rule, org policy or agent mode said no. The message says which |
| `request_denied` | 403 | A person denied a request |
| `not_found` | 404 | The thing does not exist (or is not visible to this caller) |
| `invalid_input` | 400 | The input is wrong; name the field |
| `request_expired`, `timeout` | 504 | Nobody decided in time, or the work took too long. Not 408: Chrome sends such a request again by itself, a POST too |
| `conflict` | 409 | The state forbids it (id taken, over a limit); put the reason in `detail.reason` |
| `unsupported_role` | 422 | The host cannot do this in this role (headless without a window) |
| `upstream_error` | 502 | A provider, the portal or a site failed |
| `worker_error`, `internal` | 500 | A worker threw, or a bug. `internal` is logged as a warning |

Rules:

1. **Pick the narrowest true code.** `forbidden` is not a default; `invalid_input` is not a catch-all.
2. **Write the message as a sentence to a person**, in the same voice as the UI (see [Words](#copy-and-ux-writing)): what happened and, if there is one, what to do. "Add a model in Settings > Models first." not "model provider is None".
3. **Never put a secret, a token or file contents in a message or `detail`.**
4. **Put machine-readable reasons in `detail`** (`{ "reason": "app_id_taken", "existing": ... }`) rather than parsing messages.
5. **A wrong request is never a fault of the app.** A plain `throw new Error("…")` in a worker reaches the caller as
   `worker_error`, which the agent reads as "this app is broken", so it gives up or tries the same again. Say which it is:
   `Object.assign(new Error("…"), { code: "invalid_input" })`, `not_found`, `conflict` or, for a no that must hold, `forbidden`.
   An unknown code counts as none. Name the field and what it takes ("energy must be one of Low, Medium, High"), and for an id
   that was not found, nothing more: the agent is told where to look it up. `tools/e2e/action-errors.e2e.mjs` calls every action
   wrongly in about ten seconds and fails on a `worker_error`.
6. **A new code is a contract change:** `mini-contract`, `sdk/types`, `docs/CONTRACT.md` § 8 and the SDK's `errors.ts` together, through the integrator.

## Security rules

Mini runs other people's code next to a person's data. These are not optional.

**Tokens.**

* Tokens are **random 32-byte values** and are **stored hashed** wherever they persist (`docs/AGENTS.md`); a token you can read back from a database is a bug.
* **The actor comes from the token, never from the body or a header the caller controls.** The one header that changes the actor, `x-mini-as-agent`, is honoured only on the CLI token (`mini call --as-agent`) and makes the caller an external agent, which is a downgrade, never an upgrade.
* App tokens last **24 hours** and are renewed by the shell about an hour before expiry, by the clock on the wall: a timer stands still while the computer sleeps (`ui/shell/src/frame/frameToken.ts`). Do not lengthen them; do not log them.
* `runtime.json` is mode `0600`. Tokens are never in a URL except where a protocol forces it (a WebSocket upgrade's `?token=`), and then the host strips it before forwarding.
* **Never log a token, a secret, a cookie or the contents of a person's files.** Log ids, counts and codes.

**CSP and sandbox.**

* App UIs run in an iframe with `sandbox="allow-scripts allow-forms allow-popups allow-modals allow-downloads"` and **never** `allow-same-origin`. The same sandbox is sent as a header on app assets. The shell leaves `allow-popups` out for an app that did not come with Mini (`frameSandbox`), so its websites go through `open.url`, which asks, and gives it no `fullscreen`
  (`frameAllow`), so it can't draw over Mini's own bars.
* A link that leaves Mini is `<a href target="_blank" rel="noopener noreferrer">`: a web link opens in the system browser, and
  `mailto:`, `tel:` and `sms:` in the app the system keeps for them (`validate_contact_url` in `crates/mini-desktop/src/ops.rs`: no
  attachments, no dial codes, not from another computer's shell). `@mini/types/newWindowLinks` opens it with `window.open` on a real
  press, in every app frame and the shell, because on macOS the window's navigation rule cancels it as a plain link.
* The app CSP is `default-src 'self' 'unsafe-inline' data: blob:` with `connect-src` limited to the host and the app's declared `net.fetch` hosts. Widening it (`frame-src`, new hosts) needs a reason in the pull request and a line in `docs/HOST_API.md`.
* Responses from helper services always carry `Content-Security-Policy: sandbox`, `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`, so a helper's HTML never runs with the host's origin.
* The shell validates **every** bridge message (source window, `mini: 1`, field types and lengths) and silently drops what is invalid. A new message type adds its validation and a test in `bridgeMsg.test.ts` first.
* The desktop drops IPC messages that lack the per-launch nonce, which only the shell's main frame knows. Shell code posts only through `window.ipc.postMessage` in that frame, never through a copy of the handler taken in a subframe (its messages carry no nonce and are dropped). Details and test status: `crates/mini-desktop/README.md`, "Shell to desktop IPC".

**Capabilities and confinement.**

* A capability call is checked **again** at the capability: declared, granted, rule. Never trust that the caller was checked earlier.
* **Paths are confined** by the OS (resolve, then compare with the roots); `..` and symlinks must not escape. **Hosts** for `net.fetch` are checked on every redirect hop; private and loopback addresses need an exact entry.
* **Validate every input.** Apps may not pass undeclared `url`, `href`, `path`, `cwd`, `domain` or `host` keys; agents may only pass keys the schema declares.
* **Secrets never reach apps or models:** the vault fills credentials into native pages and injects provider keys inside `model` calls.

**Actors and approvals.**

* Classify side effects honestly (`none`, `local`, `external`, `destructive`); the dispatcher's defaults depend on it.
* An approval is bound to a hash of the exact input and is compare-and-set, so two callers cannot both use one approval. Do not add a way around that.
* Deny rules always apply, even to the person. Org rules are locked in the UI.
* Every allow, deny and request is written to the **activity log** with the actor.

**Reviews.** Any change to dispatch, grants, capabilities, the bridge, the CSP or token handling needs a test in `crates/mini-host/tests/security.rs` (or the shell's `bridgeMsg.test.ts`) for the case that must be **refused**.

## Copy and UX writing

The words are part of the product. The same rules apply to UI text, errors, empty states and docs.

1. **Plain, short, calm.** Say what happened and what to do. No jargon in front of people, no codes, no stack traces, no "Oops", no exclamation marks, no emoji in the interface.
2. **Sentence case** for everything: titles, buttons, menu items, column headers ("Add item", not "Add Item").
3. **Buttons are verbs naming the result:** "Delete list", "Save note", "Allow once". Never "OK", "Yes", "Submit" or "Click here".
4. **Say who and what.** Requests name the app, the action and the input ("Notes wants to delete note n_42"), because the person is deciding on exactly that.
5. **Empty states** say what is missing and offer the next step ("No items yet. Add your first one.").
6. **Errors** say what happened and, when possible, how to fix it ("Add a model in Settings > Models first."). Never blame the person.
7. **Destructive actions** name the thing and what will be lost, and the confirm button repeats the verb in the danger style.
8. **Numbers and time** use tabular figures (`.num`) and relative time for recent things ("2 min ago").
9. **Names:** Mini, mini app (lower case), the host, the shell, the portal, Workspace (Personal or Team, never "local" or "organisation workspace"), Project. "Library" is where apps are found; "Requests" is where decisions wait; "Activity" is the log.
10. **Simple first.** Show one clear next step and keep the rest one press away; the budgets, patterns and the words to retire are in [SIMPLE_FIRST](SIMPLE_FIRST.md).
11. **No hidden agent.** When an AI or an agent acts, the UI says so (the `agent` colour and label) and the activity log names the actor.

Visual rules (tokens only, never raw colours; real `<button>`, `<input>` and `<label>`; `aria-label` on icon buttons; visible focus; Reduce Motion respected; light and dark) are in `ui/kit/src/tokens.css` and are checked by `tools/ui-audit.mjs`. App authors get the same rules in `developer/ui-guidelines.md`.

## Performance budgets

Mini is a small native app. These are targets we measure, and a change that breaks one needs a reason.

| Budget | Target | Where it is measured |
| --- | --- | --- |
| Binary size | ≤ 25 MB (headless release is about 14 MB today) | `docs/PARITY.md` § F3, release build |
| Host idle memory | ≤ 40 MB RSS, excluding webviews | PARITY § F4 (about 12 to 17 MB today) |
| Idle CPU | about 0; ≤ 1% | PARITY § F2 |
| Startup to ready | ≤ 1,000 ms | PARITY § F1 (about 43 ms to the first API answer, headless) |
| Extra browser tab | ≤ 60 MB footprint | PARITY § F5 |
| Package size | ≤ 50 MB; the unpacked limit is 200 MB | the pack tool and the portal scan |
| Worker call | 30 s default, up to 10 min per action; 64 MB heap | CONTRACT § 6 |

Habits that keep us inside them:

* **No Node in production and no Electron.** The UI is static files embedded in the binary.
* **Prefer small crates;** check what a dependency pulls in (`cargo tree -p <crate>`) before adding it.
* **Do not poll.** Use the event stream (`GET /api/v1/events`); where polling is unavoidable, back off and stop when the view is hidden.
* **Hidden frames stay quiet:** stop timers and animation on `visibility {visible: false}`. Frames are never re-parented, because that reloads them (`tools/frames-check.mjs` asserts it).
* **One iframe per view, not per widget.** Widgets are data drawn by the Dashboard.
* **Animate only opacity and transform,** with the kit's duration and easing tokens (120, 150, 280, 400 ms).
* **Measure before you optimise.** Attach the numbers (`frames-check`, `ui-audit`, a timing) to a performance pull request.
