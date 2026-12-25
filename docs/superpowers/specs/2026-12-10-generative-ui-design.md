# Generative UI in Mini: design

> Since Dec 25, 2026 a surface can also be drawn while the model writes it, behind a switch of its own: [agent-live-drawing](../../design/agent-live-drawing.md). The check before anything can be pressed is the one described here.

Date: 2026-12-10. Status: approved to build unattended (the owner opted out of review gates).

## Intent

Let Mini's agent show real, interactive interface instead of only text, let a person get a small app
from a sentence, and let Mini propose apps and interface improvements. The references were A2UI
(a2ui.org), Vercel Labs' UI SDK (ui-sdk.dev) and Google's Stitch Rapid.

## What the references turned out to be

- **A2UI v1.0** (Apache 2.0): the agent sends JSON messages (`createSurface`, `updateComponents`,
  `updateDataModel`, `deleteSurface`) naming components from a catalog the host owns. Components are a
  flat list linked by id, values bind to a per-surface data model with `{"@path": "/pointer"}`, and the
  person's interaction comes back as an `action` message. No code crosses the boundary.
- **UI SDK**: not generative UI. A headless component library whose bridge lets an agent read and
  operate a UI that already exists. Four weeks old, beta, daily releases.
- **Stitch Rapid**: prompt to a clickable multi-screen wireframe in seconds, assembled from pre-built
  blocks, with tap-to-vary. Known only from secondary sources; the page did not load for us.

## Goals

1. The built-in agent can show an interactive surface in the conversation and receive what the person
   did with it.
2. The agent can turn a request into a Builder draft that the person installs with the existing review.
3. Builder offers a Rapid mode: one sentence, several variants at once, tap to choose.
4. Mini suggests apps to build, and Builder proposes improvements to a draft's interface.

## Non-goals

- Running A2UI's official renderers. The shell is Preact with one other runtime dependency, and the
  binary has about 200 KB of headroom under its 25 MiB budget.
- Adopting UI SDK. It would mean rebuilding `@mini/kit` on a four-week-old beta.
- A2UI's function calls (`@call`, `callRendererFunction`, `callAgentFunction`), catalog mixing and the
  A2A/MCP transport extensions. Later work.
- Surfaces from external harnesses (Claude Code, Codex, ACP, Pi). Their reducers drop unknown update
  types today; that is a host change and is left for a follow-up.
- Model-written app code. Generated apps stay block-based.

## Anti-goals

- The agent never installs, publishes or approves an app (DECISIONS D31 stands).
- Usage counters never leave the device or reach a model (`crates/mini-host/src/usage.rs`). Suggestions
  are computed locally by plain rules.
- No HTML, CSS or script from a model is ever rendered. Unknown components are rejected, not guessed.

## Approaches considered

1. **Embed A2UI's React or Lit renderer.** Fastest to a demo, but brings a second UI framework into a
   Preact shell, would not look like Mini, and does not fit the binary budget. Rejected.
2. **Extend `WidgetData`.** Already "data, not frames", but it is a closed set of eight read-only
   shapes with no layout, inputs or data binding. Growing it into a UI language would reinvent A2UI
   with a private format. Rejected.
3. **A2UI's wire format with a Mini-owned catalog and a Preact renderer over `@mini/kit`.** Chosen.
   Surfaces look native, the size cost is our own small renderer, and agents and tools that already
   speak A2UI can target Mini later.

## Design

### 1. `@mini/genui` (new workspace package, `ui/genui`)

- **Core, no DOM.** Message types for the A2UI v1.0 subset above; a surface store that applies
  messages; RFC 6901 pointer get and set; `@path` resolution; validation against the catalog with
  hard limits (component count, nesting depth, string and data-model size). Invalid input yields a
  list of plain-language errors the agent can act on, never a partial render.
- **Catalog.** One catalog, id `mini:catalog/basic/v1`, defined as data: layout (Column, Row, Card,
  Divider), content (Text, Heading, Badge, Metric, Progress, Table, List), input (Button, TextField,
  Select, Checkbox, Switch). Each entry maps to an existing kit component. `catalogPrompt()` produces
  the instructions given to the model from the same data, so the prompt cannot drift from the renderer.
- **Renderer.** A Preact `<Surface>` that draws a surface with kit components, binds inputs two-way to
  the data model locally, and calls `onAction` with an A2UI `action` message. No images or links to
  remote hosts.

### 2. Agent: `show_ui`

- A loop-owned tool, `show_ui`, in `apps/agent`, next to `ask_user`. Input: a title, components, an
  optional data model, and `wait`.
- The conversation shows the surface as a step. With `wait: true` the tool resolves when the person
  triggers an action and returns the action name, its context and the data model. With `wait: false`
  it resolves at once and a later action arrives as the person's next message.
- Validation errors are returned to the model as the tool result so it can correct itself.
- Labs switch `labsGenUi`, off by default, in the same way as the existing Labs features. The tool and
  its prompt text are absent when the switch is off.

### 3. On-the-fly apps: `builder.draft.create.v1`

- A Builder action that makes a draft from a sentence, or from a name plus blocks, using the path
  "Draft with Agent" already uses (`planFromPrompt`, `applyPlan`). It returns the draft id and what was
  and was not understood.
- Every app action is already an agent tool, so the agent can call it. Installing stays the person's
  click through the existing review, which is skipped by the host only for auto-granted capabilities.

### 4. Builder Rapid

- Labs switch `labsRapid`, off by default. One sentence produces several variants immediately from the
  local planner over different blueprints and layout presets, shown side by side in the existing
  sandboxed preview. Tapping one makes it the draft; "more like this" produces neighbours of it.
- No model call is needed for the first result, which is what makes it fast. The existing agent ask
  remains available to refine the chosen variant.

### 5. Suggestions and improvements

- **Apps to build.** The suggestion model gains an app-level suggestion computed on the device from
  the existing usage counters, shown on the Dashboard shelf, opening Builder with a sentence filled in.
  Same daily limits and dismissal rules as widget suggestions.
- **Interface improvements.** Builder gains a pure rule set over a draft (for example no primary
  action, a form with no submit, too many blocks on one page, unlabelled metric), each with a reason
  and a one-tap fix, shown beside the existing readiness list.

## Left to the builder

File layout inside each package, exact prop names in the catalog where the kit already has a
convention, the number of Rapid variants, and the precise rule list for improvements. Each must be
covered by tests, and typecheck, lint and tests must pass before anything is called done.
