# Reviewing a versioned PDF together (Prompt 32)

Status: built. Date: 2026-11-22. Routes: [PORTAL_API.md § Document reviews](../PORTAL_API.md). Code: `crates/mini-portal/src/service/document_review.rs`,
`apps/reader/src/review.ts` + `ReviewPanel.tsx`, `apps/portal/src/docReview.ts` + `sections/DocumentReviews.tsx`.

## Goal

A teammate shares one PDF they chose into a project. Another teammate comments on a passage or a page of the copy they saw. When the
author uploads a revised copy, with pages moved or removed, nobody's note silently moves. The author's answer can cite the exact
revision and passage the reviewer saw, and nothing else from the author's device leaves it.

## What it reuses, and what is new

| Piece | Reused from |
| --- | --- |
| A revision's bytes and page text | **Project snapshots** (Prompt 10/21): a new kind `document`, org visibility, project-scoped, opened by id only. Expiry, revocation, retention policy, audit and the project's access checks are the snapshot's own. |
| "Tied to what you saw" | Release records (Prompt 60) and decision records (Prompt 38): a write quotes the version **and its hash** (`409 version_mismatch`); a newer base is `409 stale_revision`. |
| Old work shown, not rewritten | Decision records' `readable: false` evidence and Prompt 24's current vs historical chain: a note keeps its revision; an unreadable revision stays listed. |
| Teammate review as its own record | Prompt 14 (a person reviews, the work stays as sent) and Browser's evidence review (a review points at an immutable entry and never edits it). |
| Reader's citation | `reader.cite.v1`'s `[Title, p. 12] “quote”`, extended with the revision: `[Title, rev 1, p. 2] “quote”`. |
| Hand-off between apps | Files' "Open in Reader" (`handOffPdf`): a named intent (`open.review`), "unavailable" means show a fallback. |
| Store layout | Prompt 59's own store trait (`store/doc_review.rs`, `sqlite/p32_doc_review.rs`) beside `Tx`. |

New: three append-only tables (reviews, revisions, notes) and the `onLatest` report. A project move (Prompt 37) leaves a review whole on
the source: its revisions are not offered as artifacts and the exclusion list names them.

## Decisions

* **The server matches text, the client cuts it.** Reader sends each page's text, collapsed to single spaces, with the bytes. A selection
  becomes a quote cut from that same text, plus up to 32 characters either side. The server only collapses whitespace and checks
  `contains`. No case folding or Unicode folding is ported to Rust, so both sides agree by construction.
* **Notes never move.** On each read the view reports each note against the latest revision. For a passage: the pages that hold it, with
  context used to break ties (`same_page`, `moved`, `not_found`). For a page note: the pages whose text hash equals the anchored page's.
  A page with no text layer cannot be told apart from another, so the answer is `unknown` (`no_text_layer`), not a guess.
* **The server does not parse PDFs.** It checks the `%PDF-` header, the size (256 KB, so base64 plus text fits a 512 KB snapshot) and the
  hash it records. It trusts the client's page text, which is the same text Reader shows and the agent reads. Reader refuses to open
  fetched bytes whose SHA-256 differs from the recorded one.
* **Only the chosen file leaves.** The upload carries a base name (any path is refused), the bytes and the page text. Unknown fields are
  refused, title, name, page text and comments are scanned for secrets, and Reader's share step lists exactly that before sending. No
  link token is ever made for a revision, so only people who can see the project can open it.
* **Reader stays optional and independent.** It declares `portal.api` (install review) and works as before without it. A review link is
  `{review: {reviewId, revision, page, quote?}}` on the `open.review` intent or in view params, never a file path. Without Reader, the
  Portal app shows the revision's page text with the passage marked. The same text is the in-Reader fallback when a passage cannot be
  marked exactly.

## Live reviews (`apps/reader/src/live/`)

While a review is open in Reader, a teammate's comment or reply shows by itself, the panel says who else is reading and on what
page, and you can follow one of them. There is no switch: it is the review doing what people expect of it.

**The Portal stays the only store and the only judge.** Reader joins a shared room (`mini.collab`) for the review. The room has
no entries. Each window's presence carries three numbers, `live: { rev, page, wrote }`: the revision and page it shows, and how
many comments or replies it has sent since it opened the review. When a teammate's `wrote` goes up, or their revision is one this
window does not know, Reader asks the Portal again over the same fenced, uncached read as *Refresh comments*. Being in the room
shows nothing of the review: no title, file name, text or note goes into it, and a 401, 403 or 404 from the Portal hides the
comments and leaves the room. The panel says what others see: "Teammates reading this see your name and page."

**Which room, and when.** The name is `review-` and the first 40 hex digits of the SHA-256 of the review's id, so it always fits
`COLLAB_ROOM_NAME` and does not spell the id out. A room belongs to the project in front, while a review belongs to the project it was shared
in. So Reader joins only when the two are the same: the account, organisation, workspace and project of the review (as
the Portal returned them) and of the room scope. In another project, in the whole workspace, in a personal workspace, in a Mini
with no rooms, or when a room cannot open, nothing is joined and the review works as before, and the open panel looks for new comments
every half minute while it is on screen (`ALONE_MS`). A switch of workspace closes the room.

**Asking politely** (`refetch.ts`). Words that come together make one read, spread over 0.6 s so that ten readers do not ask at
once; reads are at least 4 s apart; a hidden window asks nothing, and once on return; so does one whose connection came back.
Words that bring nothing new are listened to less and less, down to one read a minute, so a broken or hostile client cannot make
everyone's Reader hammer the Portal. Nothing is polled. An answer that arrives after the review changed here is thrown away and asked for again.

**Nothing under your hands moves.** A fresh review waits while a send, the opening of an earlier revision or an input method is
under way. Drafts and replies live beside the review, not in it, so they stay. The field in use, or else the first note in view, keeps its
height on screen when rows come in above it, and focus is never moved.

**New.** What others added since you opened the review has a dot and the word "New" until it has been on screen for a moment in a
window you are using. *Show N new* goes to the first. Arrivals are said in one sentence ("2 new comments from Asha and Ravi.").
This is kept in memory only: what was there when you opened the review is never marked.

**Following.** *Follow* keeps this window on that person's page until you scroll, turn a page, go anywhere else, press Escape or
choose *Stop* in the strip over the pages. It is one way: nothing is sent to them, not even that you follow. On
another revision they have no page here, so Reader says which one they are on and waits. Presence counts one row a person; with two
windows, the one that moved last. Values from the room are checked: whole numbers in range, names as plain text.

## The review as an item of the team (`apps/reader/src/live/useSharedReview.ts`)

While a review is open, Reader names it to Mini (`mini.shared.show`, the review's id and title), so Mini shows who has it open and offers
its discussion and *Hand to a teammate*. The title is seen by everyone in the project in front, so it is named only when that project
is the review's own, in the context and in the rooms' scope: they may all read the review already. Otherwise the name is taken
back or never given: a PDF of the person's own, a review opened from another project or a whole workspace, a review the
Portal has refused since, while presenting, and on closing it. The name goes before the next paint.

**One place for each kind of talk.** A comment in the review is about a passage or a page of one revision; the Portal has none for the
document as a whole. So that is what Mini's discussion is for, and the panel says so: *Discuss the whole document* under the comment form,
with how many messages there are and how many are new. It shows only while Mini has a discussion for the review.

**Coming back.** A key from Mini is a teammate's word. One that is not 1 to 80 letters, digits, `_` or `-` is not looked up. Any other is
asked of the Portal as this person, and the newest revision opens as from a review link, also when Reader was started by it. The review
already in front stays as it is, with what is being written. Gone or not theirs: one line, and the open PDF stays.

## Review notes on the page (Labs, `labsReviewMarks`, `apps/reader/src/reviewMarks/`)

Off by default. While a review is open, each passage with a comment on the revision shown is underlined (dotted, never covered), with
a numbered marker in the page's right margin; the same in the reading view, where the marker stands before the paragraph. Numbers
follow reading order through the whole revision, so they can shift when a comment comes in above. The panel shows the same number by each comment.

* Choosing a marker, or clicking the underlined words, opens the panel at that comment and puts the focus there. Choosing a comment
  goes to its page and shows its mark with a solid line and a filled marker.
* Comments on the same passage share a mark, with a count ("2×3").
* A mark is drawn only where the words are on the page exactly once: in the revision's page text, and again in the text layer of the page as
  drawn. Otherwise the marker stands at the top of the page with no line, as for a comment on the whole page. No guess is shown.
* The lines are measured from the text layer, as Find's marks are, so they follow zoom and turning. In the reading view a block whose
  words cannot be underlined (code, a table, or while Find or a term marks the same text) has a line down its side.
* Markers are buttons, in the order of the text, named by number, author and passage. There is no key of their own.

With the same switch, whoever shared a review can ask teammates to look at it, and everyone sees who has: [review-looks.md](review-looks.md).
A comment can also become a task on the project's board: [review-tasks.md](review-tasks.md).

## Verified

`crates/mini-portal/tests/document_review.rs` covers sharing, a hash mismatch, a passage that is not on the page, a stale revision, a guest
who cannot revise, a revised copy with the results page moved and the appendix removed (`moved [1]`, `not_found`, anchors unchanged), a
reply citing rev 1, a path in the file name, a non-PDF, unknown fields, a secret, the stored snapshot's exact keys, a viewer without
access (`404` everywhere, the snapshot included), a PDF without a text layer (no passage, page note `unknown`) and a revoked revision
(`readable: false`, `409 revision_unavailable`). `apps/reader/test/review.test.ts` runs real pdf.js on generated PDFs, including a
moved-pages revision and a scan. `test/review-panel.test.tsx` renders the panel (a passage comment after focus moves, a scan's fallback, sharing that waits for the text).
Live reviews: `test/live-people.test.ts` and `test/live-refetch.test.ts` cover what a presence may say, what is new and when Reader asks
again; `test/live-review.ui.test.tsx` runs the app with teammates in a fake room (a comment arriving over a half-written one, hidden, offline,
refused, read-only, another project, a workspace switch, hostile presence, following and each way it stops); `test/live-panel.test.tsx`
covers the panel keeping still and New going. `test/review-marks.test.ts` and `test/review-marks.ui.test.tsx` cover the marks: order, sharing, words
not found, from mark to comment and back in both views, and hostile text. The page scroller is a stand-in there, so the scroll to a mark in a
real window is not covered.
`test/shared-review.ui.test.tsx` covers naming the review (its own project only, presenting, refused, another PDF, a switch) and a teammate's link.
`apps/portal/src/docReview.test.ts` covers the Reader hand-off, the missing-Reader fallback and the Shared view of a revision.

## Not done

* No OCR. A scan takes page notes only, and moved pages in a scan cannot be followed.
* The Portal does not push. A comment written in the Portal app itself, or in a Reader too old for live reviews, shows when the open
  panel next looks by itself (within two minutes, `WITH_ROOM` in `live/useLiveReview.ts`), or with *Refresh comments*; and the Portal app reloads when you open a review.
* No end-to-end run on two hosts and no real-browser test of the panel (`test:browser`); the panel is tested in happy-dom with a fake
  client (`test/review-panel.test.tsx`), and "missing Reader" only with a fake intent sender.
* In page view a link lands on the page; its passage is marked there only with *Review notes on the page* (Labs) on. The reading view
  scrolls to its block, as Find does.
* Marks are for notes written on the revision shown. A note from another revision is in the panel's list, with where it stands now.
* A selection made in page view comes from pdf.js's text layer; when it does not match the reading model's text for that page (running
  heads removed, hyphens rejoined) the note becomes a page note, and the panel says so.
* PDFs over 256 KB cannot be shared for review. The Portal sets that (`MAX_PDF_BYTES`, `MAX_CONTENT_BYTES`), so Reader cannot raise it; it says so,
  with the size, before anything is filled in ([review-looks.md](review-looks.md), "The 256 KB limit").
