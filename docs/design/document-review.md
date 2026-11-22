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

## Verified

`crates/mini-portal/tests/document_review.rs` covers sharing, a hash mismatch, a passage that is not on the page, a stale revision, a guest
who cannot revise, a revised copy with the results page moved and the appendix removed (`moved [1]`, `not_found`, anchors unchanged), a
reply citing rev 1, a path in the file name, a non-PDF, unknown fields, a secret, the stored snapshot's exact keys, a viewer without
access (`404` everywhere, the snapshot included), a PDF without a text layer (no passage, page note `unknown`) and a revoked revision
(`readable: false`, `409 revision_unavailable`). `apps/reader/test/review.test.ts` runs real pdf.js on generated PDFs, including a
moved-pages revision and a scan. `test/review-panel.test.tsx` renders the panel (a passage comment after focus moves, a scan's fallback, sharing that waits for the text).
`apps/portal/src/docReview.test.ts` covers the Reader hand-off, the missing-Reader fallback and the Shared view of a revision.

## Not done

* No OCR. A scan takes page notes only, and moved pages in a scan cannot be followed.
* No live push of new notes. The panel reloads after your own writes, and the Portal app reloads when you open a review.
* No end-to-end run on two hosts and no real-browser test of the panel (`test:browser`); the panel is tested in happy-dom with a fake
  client (`test/review-panel.test.tsx`), and "missing Reader" only with a fake intent sender.
* In page view a link lands on the page; the passage is not painted on the canvas (the reading view scrolls to its block, as Find does).
* A selection made in page view comes from pdf.js's text layer; when it does not match the reading model's text for that page (running
  heads removed, hyphens rejoined) the note becomes a page note, and the panel says so.
* PDFs over 256 KB cannot be shared for review.
