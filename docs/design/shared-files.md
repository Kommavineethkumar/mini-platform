# Shared files

Files, Labs switch `labsShelf` ("Labs: Shared files"), off by default. Code: `apps/files/src/shelf/`.

## What a person can do

- In a team workspace or project: a file's More menu has **Share with \<workspace\>…**. The dialog shows the name, the size, an optional
  one-line why, and who will see it. **Share file** puts a copy there. The file on disk stays, and later edits are not shared.
- The folder's More menu has **Shared files** (with "2 new" or the count). A search in Files says when shared files match too.
- One shared file shows its preview, who shared it and why, and comments. **Save a copy** puts it in the open folder under a free
  name, with Undo. The sharer gets **Update shared copy** once their own file differs. The sharer, and an owner or admin (a manager in
  a project), get **Stop sharing…**, which asks first.
- Marks: "New" for what arrived since the last look, and "Updated since you saved a copy".
- View params: `{ shelf: true }` opens the list; `{ share: "<path in the workspace>" }` opens the dialog for that file and waits for
  the person's press. Neither ever shares by itself.

Personal workspaces have no teammates, so none of it is there. People who can only look see the list, previews and comments, and can
save a copy.

## Data

| Room | Entries |
| --- | --- |
| `shelf` | one per share: `id, name, size, why?, by {id, name}, at, updatedAt, version, sha256, pieces, copy` |
| `shelf-copy-<copy>` | one version's bytes: `p0000…`, each `{ d: <up to 30,000 base64 characters> }` |
| `shelf-talk-<id>` | one per comment: `id, text, by, at` |

Each version has a room of its own. A 2 MB file is 2.8 MB as base64 and a room holds 4 MB, so an old and a new version do not fit in one.

- **Share:** bytes first, each piece confirmed by the portal, then the entry in `shelf`.
- **Update:** the new version's bytes, then the entry at its exact revision (`writeNow`), then the old bytes go.
- **Stop:** the entry goes first, then the bytes and the comments.
- **Half-finished work:** the room's name is noted on the device before the first byte is sent, and cleared when Files next opens the
  list online. What could not be sent is dropped, so nothing goes out later on its own. If the answer to the last step is lost, both
  versions stay until the list shows which one is in use.
- **Opening:** size, piece count and SHA-256 must match, or the copy is not shown and cannot be saved.

The device keeps, in the app's own storage per workspace: which shares were seen, which version was saved, which local file is behind
each of the person's own shares, and which rooms still need clearing.

## Limits

2 MB a file; 200 characters of why; 2,000 characters a comment and 1,000 comments a file; up to 2,000 files on the list.

## Privacy and trust

- Nothing about a file goes into a room before **Share file** is pressed. The folder is never sent, and the path behind a share stays in
  this device's storage.
- Refused, also when another app asks: paths `policy.ts` blocks, anything hidden or inside a hidden folder, Trash, links to other files,
  and names that usually hold keys (`id_rsa`, `*.p12`, `credentials.json`, …). This goes by name and cannot recognise a secret in an
  ordinary file.
- Everything out of a room is checked first: a plain file name with no path or text-turning characters, the limits above, no unknown
  fields. A row whose `by` is not the account that wrote it is left out.
- Text is drawn as text. Pictures are drawn through `<img>`. In a shared Markdown page, links to files and pictures lead nowhere, since
  they would point into the reader's own folder.
- Mini's local cache of a shared file's bytes is removed after it is opened, so looking leaves no copy behind. The list and the comments
  stay cached, as in every shared room.

## Known gaps

- The hash shows damage and mismatched pieces. It does not prove who wrote the bytes: anyone who can edit the workspace could write a new
  entry with a matching hash under their own name.
- A display name is what the sharer's device said; the account id is what is checked.
- If the sharer's device never opens Files again after a half-finished share, those bytes stay in the workspace, unlisted.
- Another device of the same person does not know which local file is behind a share, so it offers no update.
- Saving uses the host's `create` directly instead of `files.create.v1`: an action's input stops at 2 MB and base64 is a third larger.
  Both refuse to replace a file.
- No folders, no versions to go back to, no notice outside Files when something is shared.
