# Layout editor, phase 3: websites in the Mini browser

Status: the Browser side is built and tested (`apps/browser/src/siteLayout.ts`, `siteLayoutRelay.ts`, `siteLayoutLive.ts`). It does nothing in the real app until the shell adds the messages below.

## Two facts that shape everything

1. **The Browser cannot read the store.** `GET /api/v1/settings` is shell-only (`need_sc`), and the shell sends a frame only `apps[appId]`. So `sites` has to come from the shell, and "Revert this site" has to be a request to the shell.
2. **A page's edits must not travel as the Browser's own `layoutEdit.*`.** `frameLink.ts` files every frame's `change`/`changes` under `apps[ctx.appId]`, so a website's edits would be saved as edits to the Browser's chrome. Page traffic uses its own envelope, `layoutEdit.page`.

## Route: the Browser's existing page-script path

The Browser app already runs scripts in its native pages and reads the answers through `host.webview` `eval` (`pages.ts evalIn`: reader, icons, agent actions). Phase 3 uses that path and nothing else. There is no new capability and no host or desktop change. A native page cannot post to an app, so traffic from the page comes back in the answer to each call. While an edit session lasts, the Browser also sends a drain call: every 120 ms while the person works, every 600 ms after 10 empty drains, and the session ends after 8 failed calls in a row. These are the person's own calls, not an agent's: `eval` is `SideEffect::External`, but `caps.rs` gates and logs only agent actors, so a drain costs one capability round trip.

`eval` runs in the page's **main world**. The desktop's isolated automation world (`WKContentWorld` "mini-automation", WebKitGTK and CDP worlds) would hide the runtime from the page's own scripts, but apps cannot run arbitrary code there. Opening it up for this would widen the capability, which is out of scope. It is the proper follow-up (see Security).

### Site key (one definition: `siteKey`)

The key is the host name in lower case, with any trailing dot dropped, plus a non-default port. Only http and https pages get one. IPv6 literals get none, because the frozen key rule cannot hold them. Examples: `https://Example.com:443/x` gives `example.com`, and `http://localhost:3000` gives `localhost:3000`. The same rule runs inside the page on `location`, and a test checks that both give the same key. The shell must make keys with this same function.

## APPLY (built)

- **What applies.** The shell sends `layoutEdit.sites {sites, enabled?, workspaces?}` to the Browser frame. The Browser re-validates it with `parseStore`, keeps only `auto:` regions, and applies `appliesTo` with its own workspace.
- **Which tabs.** Ordinary tabs only. Private tabs carry no personalisation, and agent tabs see the site as it is.
- **When the sheet is written.** On `navigated`, `loaded` and `title` events, which covers commits, finished loads and SPA navigations (pushState keeps the document and the sheet). It is written again for every page whenever `sites` changes. A page with nothing to apply and nothing applied costs no call.
- **How it is written.** `applyScript(key, css)` first checks `location` against the key and does nothing if the page has already moved to another site. It writes one `<style id="mini-layout-edit">`. If the page's CSP refuses inline styles, the style ends up with no rules, and the script uses a constructed sheet in `adoptedStyleSheets` instead (checked in Chrome against `style-src 'self'`).
- **Limitation.** Edits apply after the page commits, not at document start, so a slow page can show its own layout for a moment first. Applying at document start would need a user script, which is a desktop change.
- **Page menu.** When the site has saved edits, it shows "Page layout: N edits on <site>" and "Revert This Site's Layout". The revert item posts `layoutEdit.siteRevert {site}`.

## EDIT (relay built; not wired)

The shell sends `layoutEdit.page {msg: LayoutEditToApp}` to the Browser frame. On `enter`, the Browser takes the active ordinary tab and removes the saved sheet. It then boots the runtime IIFE (`sdk/js/dist/layout-edit.iife.js`) in the page, with `send` filling a queue held in a closure. It hands each message to the runtime and drains the queue. Every message coming back is validated by `parsePageMessage`, which mirrors the shell's `parseLayoutEditMessage` and is stricter:

- only `auto:` ids are accepted;
- hiding `auto:html` or `auto:body` is refused (a guard against blanking a site by mistake, not a security property: `auto:html>body` names the same element);
- of the shell's keys, only Escape is forwarded. Undo and redo act on the whole draft, Delete hides whatever is selected (even a shell region), Enter confirms a scope, `Mod+Shift+E` starts edit mode and `Mod+Shift+L` toggles the Look panel, so a page must not be able to send them (the page build of the runtime does not even forward `Mod+Shift+L`). The toolbar buttons still do all of these;
- `ready` comes from the relay itself, not from the page;
- `owner` is the site key, never the page's own claim.

Validated messages go to the shell as `layoutEdit.page {site, msg}`. The session ends, with `selected null`, as soon as either the page's `location` or the Browser's own record of the tab's URL leaves the site, or the page reloads or closes. On `exit`, the runtime is destroyed and the saved sheet goes back.

### Keeping the page visible (chosen design)

While Pane scope is on a Browser pane, the shell does **not** hold `occlude("layout-edit")`:

- it docks the inspector beside the pane;
- it keeps the toolbar in the top band, outside the page's rectangle;
- it dims the other panes with HTML;
- a pop-up that must cover the page (the save dialog) takes occlusion while it is open, and the page goes still under it, which is fine.

This needs a shell change only. **Trade-off:** native pages in *other* panes stay live and are not dimmed, because they draw above the shell's HTML. Two alternatives were rejected for this pass:

- a per-view exemption in `crates/mini-desktop/src/occlusion.rs` (`occlude {except: [viewId]}`), which would let every other pane go still but is a desktop protocol change;
- editing on a snapshot, which has no live DOM and so no hit-testing.

Entire Mini and Area scopes keep occlusion, and pages stay unedited, shown dimmed like an app that does not answer.

## Proposed messages (outside the frozen `LayoutEditToApp`/`FromApp`; for the lead)

| Direction | Message | Meaning |
|---|---|---|
| shell → Browser | `layoutEdit.sites {sites, enabled?, workspaces?}` | What applies to websites. Sent on `hello`, on change, and on `layoutEdit.sitesWanted`. |
| Browser → shell | `layoutEdit.sitesWanted` | Sent once at start. |
| Browser → shell | `layoutEdit.siteRevert {site}` | Remove `sites[site]` from the saved store and persist it. |
| shell → Browser | `layoutEdit.page {msg}` | One `LayoutEditToApp` message for the active page. |
| Browser → shell | `layoutEdit.page {site, msg}` | The shell validates `msg` with `parseLayoutEditMessage` and `site` with the key rule. It files changes under `draft.store.sites[site]` and selections under owner `site`. Accepted only from the first-party Browser app's frame. |

## Security

- **Page → host channel.** The only channel is the answer to an eval the Browser itself issued, on a view it owns. The page can do nothing to the host beyond what it can already do as a web page. The injected code holds no token and no Mini API.
- **Forged messages.** The runtime and the page's scripts share one JavaScript world, so **the Browser cannot tell the runtime's messages from the page's**. The nonce in the slot name only prevents accidents. A test page finds the slot by watching `Object.defineProperty` and wraps the drain function. The defence is therefore authority plus validation, not authentication:
  - the site an edit is filed under comes from the Browser's record of the tab's URL, never from the page;
  - every message is validated and clamped as above.
  
  So a hostile page can at most propose clamped `auto:` edits to its own site's draft, which the person still has to save. While a session is on, it can also send Escape, which clears the selection or asks to exit. It cannot start edit mode, undo or hide anything outside its own site, touch the shell or apps, or affect another site. An isolated world would close this gap.
- **Selector injection.** `auto:` bodies are limited to `[A-Za-z0-9_\-.#:()> ]` (`isAutoRegion`), so they contain no braces, quotes, `;`, `,`, `@`, `/` or backslashes. The CSS is built only from sanitised model values, and the CSS and key reach the page only as JSON literals (U+2028/2029 escaped). Tests try `{}`, `;`, `\`, `"]`, `/*`, `,body` and `@import`.
- **Origin confusion.** The key is checked inside the page before every write and on every answer, and the session ends on any mismatch. Because of the frozen key rule, `http://x` and `https://x` share edits. That is harmless for CSS, but a network attacker on `http://x` could forge draft edits during a session on that page.
- **Fingerprinting.** A page can see `#mini-layout-edit` or the adopted sheet, and so learn that the person customised it. This is one reason private tabs get nothing.

## Needed from others

- **Shell.** The messages above. Keying `layoutEdit.page` traffic to `sites[site]`. The occlusion rule for Browser-pane scope. "Revert this site" in Settings, if wanted.
- **SDK / runtime.**
  - Ship the IIFE to the Browser build, for example an export `"./layout-edit.iife": "./dist/layout-edit.iife.js"` plus a build step, and call `setRuntimeSource`. Until then `enter` fails cleanly.
  - Under a strict CSP (`style-src 'self'`) the runtime's `<style>` sheets are refused. The overlay host ends up `position: static` with no shadow rules, and the draft sheet does not apply (measured in Chrome). Fall back to `adoptedStyleSheets` on the document and the shadow root.
  - Optionally ignore untrusted (`!isTrusted`) pointer and key events, so a page cannot drive the overlay with synthetic events.
  - The shell could accept undo, redo and Delete from a page only when the selection belongs to that page. Then the Browser can forward them.

## Verified

- vitest: `siteLayout.test.ts`, `siteLayoutRelay.test.ts` and `siteLayoutLive.test.ts`. They cover keys, gating, injection, hostile messages, navigation races, the URL from page events, the exit order (the saved sheet goes back only after the runtime is gone), idle back-off and ending on a dead page.
- In system Chrome via playwright-core, with the desktop's eval wrapper reproduced:
  - apply, SPA navigation and removal;
  - the race guard;
  - the CSP fallback;
  - the real runtime IIFE: enter, click to select an `auto:` region, overrides, exit and clean-up;
  - a hostile page;
  - ending the session on navigation.
- The Chrome test file is outside the repo: `/private/tmp/claude-502/-Users-vineeth-14679-Documents-Vinny-projects-mini-platform/04de4242-d868-49d5-aaad-878740bfc2bb/scratchpad/e2e/site.e2e.test.mjs`.
- **Not run:** the live native webview (WKWebView, WebKitGTK, WebView2) and WebKit at all, because no Playwright WebKit build is cached. The real desktop app was not driven either: with the shell messages missing, nothing in it would trigger this code.
