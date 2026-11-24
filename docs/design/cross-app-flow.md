# Cross-app flow: Browser page to Agent to Editor (Prompt 3)

One flow, proved on the real `mini` binary by `tools/e2e/cross-app.e2e.mjs`, and the rule that private state never travels in it.

## Steps

| # | Step | App that owns it | What crosses |
|---|------|------------------|--------------|
| 1 | The person opens a page in a tab and chooses "Ask the Agent about this page" (page menu or the Browser's "…" menu) | Browser (`apps/browser/src/integrations.ts` `sharePageAction`) | nothing yet; the page is read only now, only for this action, and never for a private tab |
| 2 | The Browser sends the `ask.agent` intent (CONTRACT § 3.8) | Browser, delivered by the host (`crates/mini-host/src/intents.rs`) | the payload below |
| 3 | The shell's intent chooser lists the installed apps whose manifest handles `ask.agent`; the person picks one, or "Always use this" | Shell (`ui/shell/src/frame/IntentChooser.tsx`) | the choice only; the shell never sees more than the sender's data it is asked to deliver |
| 4 | The Agent opens with the prompt filled in and the page as a labelled attachment; nothing is sent until the person sends | Agent (`apps/agent/src/core/launch.ts` `parseLaunch`) | prompt, attachments |
| 5 | The person sends. The page text goes to the model as data marked untrusted | Agent | the attachment text, framed as untrusted data |
| 6 | The model asks to write a file. The write waits in Requests until the person allows it | Host permission system (`editor.write.v1`) | the path and content, to the person, for approval |
| 7 | The person opens the result in the Editor from the run's step ("Open <path> in Editor") | Agent (`apps/agent/src/ui/common.tsx` `openInEditor`), Editor (`dev.mini.editor`) | `{ path, line?, column? }` |
| 8 | The Editor shows the file's text | Editor | nothing |

A proposed change reviewed in the Editor before it is applied is a separate hand-off (`editor.open.v1` with `review`, `sendReviewToEditor`); `tools/e2e/change-set.e2e.mjs` (XA-02) proves it, including deny.

## Payload fields

**Browser to Agent** (`ask.agent`): `prompt` (string); `attachments[]`, each `{ kind: "page", title, url, text }`. `text` is the page's visible text up to 4000 characters, or the person's selection. Nothing else: no profile, engine, cookie, history, tab id or webview id.

**What the Agent keeps** (`Launch`): `prefill`, `attachments[]` (`kind`, `label`, `text`, `url`, `excerpt`), `send`, `source`; `mode` and `recipe` only when valid. Any other field of the hand-off is dropped.

**Agent to Editor** (open): `{ app: "dev.mini.editor", view: "main", params: { path, line?, column? } }`.

**Browser to Editor** (selected text): `params.draft = { text, title, sourceUrl }`.

**Browser research packet** (to a Portal project): `type`, `version`, `title`, `revision`, `entries[]` of `{ url, title, note?, excerpt? ... }`; private pages are left out and only named in a left-out list by site.

## Private state

- A private tab is never handed to another app. `sharePageAction` refuses before it reads the page (`Private pages are not shared with other apps.`). Research packets already left private tabs out (`buildPacket`, reason `private`).
- The tests build the payloads with the real functions and check exact key lists and the absence of marker strings: `apps/browser/src/integrations.private.test.ts` and `apps/agent/test/launch.test.ts` ("private launch state"). Each was shown to fail when a leak was added: the private-tab guard removed (7 failed), an extra `profile` field in the attachment (1 failed), the packet's private check removed (1 failed), `parseLaunch` returning its input fields (2 failed), a `conversation` field in the Editor open (1 failed).
- Fixed in fix round 1: `shareData` and `teamShare` return nothing for a private tab, "Share page…" is disabled, the Reader's ask and the drag payload (`tabDrag.ts`) refuse a private tab; tests in `core/share.test.ts` and `core/tabDrag.private.test.ts`.
- Not driven end to end: a private tab has no engine in the preview shell (`apps/browser/src/pages.ts:115`), so `cross-app.e2e.mjs` cannot open one; those guards are proved by unit tests only (open-items.md).

## What the script drives, and what stood in

Real: the Mini shell in Chrome, the Browser, the intent chooser, the Agent, Requests, the host's permission check, the file on disk, the Editor. Stood in: the model. A local OpenAI-compatible server (the same one `change-set.e2e.mjs` uses) answers with a `editor.write.v1` call and then a text; nothing else is faked.
