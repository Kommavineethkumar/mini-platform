# Add a skill from a file

Date: 2026-12-23. Status: built. Idea 27 of the Mini agent list ("Drag and drop skill").

## What a person gets

Drop a skill file, or the folder it is in, on the Agent's message box or on the Skills sheet, or press **Add a skill** there.
Mini shows what the skill says. **Save skill** adds it; `/name` works at once and Try sits at the top of the list.

## Choices

| Question | Choice | Why |
| --- | --- | --- |
| Can a dropped skill run at once? | No. It is read by the person first and saved on their press. | A skill is lasting text the model follows, and a file can come from anyone. The repeat-task offer already works this way (`2026-12-11-repeat-task-skill-suggestion-design.md`, Design 4). |
| Where does the review show? | In the Skills sheet, wherever the file was dropped. | One review screen, and the new skill is then in the list below it with Try. |
| What counts as a skill? | `SKILL.md`, or Markdown whose header has a `name`. | Any other Markdown is somebody's document. It is refused in words, never guessed into a skill. |
| A name already in use | The person's own skill: asked, then replaced. Any other: choose another name. | `skills.write` never overwrites on `save`; `update` is the one path that rewrites, and only the person's own. |
| Other files in the folder, other header lines | Not taken, and the review says so. | Mini skills are instructions only (CONTRACT § 3.9). `allowed-tools` in a file grants nothing. |
| Long skills | Up to 60,000 characters, the most the Agent reads. The editor now takes a skill that was already longer than 1,500. | Without it an added skill could never be changed in Mini. |

The checks are the ones a typed skill gets: a password or key, or text that reads like a planted instruction, is refused.
Nothing in the host or its contract changed.

## Left out

- `.skill` and `.zip` packages were left out here. They were added on 2026-12-24: `2026-12-24-skill-packages-design.md`.
- Saving in an organisation's workspace or over a remote session: the host refuses both, and the message says where to do it.
