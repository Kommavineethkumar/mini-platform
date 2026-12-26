# Take a chat with you

A chat, a part of it or one answer becomes something to keep or pass on, from one window.

## Where it is

* The chat's **More** menu, "Export this chat…", and the same row in the menu of a chat in the list ("Export…").
* An answer's menu, "Save as a picture or file…". It starts with that answer and what was asked for it, as a picture.
* The command palette, "Export this chat…".

## What a person does there

What goes is on the left, how it will look on the right. The preview is the document itself, so what is seen is what leaves.

* **Kind of file:** web page, PDF (through the print window), picture (PNG, several in a ZIP when long), Markdown, plain text.
* **Style:** Clean, Letter, Bubbles, Night, for the web page, the paper and the picture.
* **Messages:** the whole chat, from one message to another, or ticked ones.
* **Include:** sources, what the agent did, names of attached files, times. A row is there only when the messages have it.
* **Private details:** what looks like a password, key, card number, address, phone number or home folder is counted and shown by its
  start. Secrets are left out until the person says otherwise, and then a red banner says they will be in it. Own words can be hidden too.
* **Ways out:** save, copy with formatting, keep in Files, save to Notes, send to another app, and the team window when the chat can be shared.

## Rules

* **Nothing new reaches the internet.** There is no link, no upload and no new permission. Sharing with a team stays in its own window.
* **One document, every form.** `core/takeout/document.ts` decides what is in it. The page, the paper, the picture, Markdown, text and the
  copy are written from that, after hiding, so nothing can be left out of one and slip into another. That holds for the data a page carries too.
* **Step details never go.** Steps go by name only, never what they sent or got back. Private facts that memory added were never part of the words.
* **A web page runs nothing.** Its own rule (`Content-Security-Policy`) allows no scripts, no pictures from elsewhere and no forms.
* **What is remembered** is the kind of file, the style and the ticks under Include. Never a name, a word to hide or a choice about private details.
* **The picture is drawn by hand** on a canvas (`ui/takeout/picture.ts`). Safari refuses to save a canvas that a web page was drawn into.

## Back into Mini

"Bring in chats" reads a web page or a Markdown file saved here, beside the exports of other apps. A web page carries its messages as data,
so it comes back as it was. Markdown is read by its headings.

## Files

`apps/agent/src/core/takeout/` (what is in it, hiding, page, styles, reading back), `apps/agent/src/ui/takeout/` (window, picture, paper, ways out),
tests in `apps/agent/test/takeout.test.ts` and `apps/agent/test/takeout-ui.test.tsx`.
