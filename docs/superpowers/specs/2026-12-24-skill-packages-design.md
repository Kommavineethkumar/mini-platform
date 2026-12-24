# Add a skill from a package

Date: 2026-12-24. Status: built. Follows `2026-12-23-add-a-skill-from-a-file-design.md`, which left packages out.

## What a person gets

Drop a `.skill` or `.zip` on the Agent's message box or on the Skills sheet, or pick it with **Add a skill**. Mini shows what
the skill says, to read and change, and **Save skill** adds it, exactly as for a `SKILL.md`. When the package holds several
skills, Mini lists them and the person picks one to read; **Back** returns to the list.

## Choices

| Question | Choice | Why |
| --- | --- | --- |
| A separate way to install a package? | No. It ends in the same review and the same save. | One place where a skill is read before it is kept. |
| The other files in it | Not added, and the review says so. | Mini skills are instructions only (CONTRACT § 3.9); a dropped folder already works this way. |
| Several skills | A list with a name and a description each. One is read and saved at a time. A skill that cannot be added says why and has no button. | Each skill is read by a person before it is saved. Saving all at once would skip that. |
| Which reader? | The Agent's own one for Word, Excel and PowerPoint files, moved to `core/zipRead.ts` and used by both. | It already treated a file as hostile. No new dependency, and no second reader in the app. |
| What is unpacked? | Only `SKILL.md` entries, in memory. Nothing is written to disk. | A package can come from anyone. A path in it then has nothing to act on. |
| Sizes | 10 MB for the package, 2,000 files, 40 skills, 64 KB for each skill. The 64 KB is counted on the bytes as they come out, and the packed bytes are fed 4 KB at a time. | A zip bomb lies about its size, and an engine may unpack all it is given at once. |
| Names with `..`, an absolute path, a drive, a backslash or a control character | The whole package is refused. | A sound package has none, so the rest is not to be trusted either. A few old Windows tools do write backslashes; unpacking the package and dropping the folder still works. |
| `__MACOSX`, hidden files, links, skills more than 8 folders deep, a package inside a package | Never looked at. | None of them is a skill the person meant. |
| Password, unknown packing, damage | Refused with the reason. A skill's size and checksum must match its text. | A half-read skill must not look like a whole one. |

The window unpacks with the platform's `DecompressionStream("deflate-raw")`: Safari 16.4 (macOS 13.3), WebView2 103, and every
WebKitGTK Mini supports (2.42). On macOS 13.0 to 13.2 it is missing; a package stored without compression is still read, and for
any other Mini says to unpack it and drop the folder.

## Left out

- The other files of a skill (scripts, templates). Mini's skills cannot use them.
- Adding every skill of a package in one press.
