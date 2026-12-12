# Flow player (`flowplayer.js`)

Load order on every page: `flows-data.js`, `hub.js`, `flowplayer.js`, then the page script. Link `flowplayer.css` after `hub.css`.

**Rule:** mount the player in `section#flows` with the heading "Every flow on this page" (`<section class="concept" id="flows">`), `page: '<thispage>.html'`.

## API (`window.hub.flows`)
- `mount(container, { page, renderers, title? })` - `page` is e.g. `'start.html'` or `null` for all pages.
- `list(page)` - flows for a page from `MINI_FLOWS`.
- `classify(flows, renderers)` / `coverage(page)` - `{ total, custom, partial, generic, ids: {ID: 'custom'|'partial'|'generic'} }`.
- `genericScreen(ctx)` - the built-in screen; wrap or reuse it.

`renderers` keys are a flow ID (`'ONB-01'`) or an area prefix (`'ONB'`, `'APP-NOTES'`); exact ID wins, then the longest prefix. Values are `render(ctx)` or `{ render(ctx), partial: true }`. Unmatched flows use the generic screen.

`render(ctx)` returns an HTML string or a Node for the current step. `ctx`: `flow, index, total, step, steps, state` (persists across steps, reset on restart)`, next(), back(), go(i), open(flowId), after(fn), root, page`. `after(fn)` runs `fn(rootEl)` right after the screen is inserted. Escape any text you interpolate.

Delegated attributes inside screens: `data-flow-next`, `data-flow-back`, `data-flow-go="n"` (0-based), `data-flow-open="ID"`. Use real `<button>`s; other elements get `role=button` and `tabindex=0`.

Keys: with the stage focused, ←/→ move between steps. The player ignores a key a screen widget already handled, so a widget that uses the arrow keys must call `preventDefault()`. Focus inside a screen is moved to the stage when a step re-renders under it.

Deep links: `#flow=ONB-03&step=2`. Walked flows are stored in localStorage `mini-hub-walked`.

## Example
```js
hub.flows.mount(document.getElementById('flows-mount'), { page: 'start.html', renderers: {
  'ONB-03': ctx => {
    const s = ctx.state;
    if (ctx.index === 0) return `<div class="pad"><h3>Welcome</h3><button class="btn primary" data-flow-next>Start</button></div>`;
    if (ctx.index === 1) {
      ctx.after(root => {
        const inp = root.querySelector('input');
        inp.value = s.name || 'Personal';
        inp.addEventListener('input', () => { s.name = inp.value; });
      });
      return `<div class="pad"><input aria-label="Workspace name"><button class="btn primary" data-flow-next>Quick start</button></div>`;
    }
    if (ctx.index === 2) {
      ctx.after(root => root.querySelector('.tog').addEventListener('click', e => {
        s.model = !s.model; e.currentTarget.setAttribute('aria-pressed', String(s.model));
      }));
      return `<div class="pad"><button class="btn tog" aria-pressed="${!!s.model}">Connect model</button><button class="btn primary" data-flow-next>Open Dashboard</button></div>`;
    }
    return hub.flows.genericScreen(ctx); // fall back for remaining steps
  }
}});
```
Reuse the fallback with `hub.flows.genericScreen(ctx)`. Mark a renderer `{ render, partial: true }` when only some steps are designed.
