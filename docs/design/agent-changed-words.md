# Changed words in the Agent's diffs

A unified diff says which lines changed. A one-word fix still paints the whole old line red and the whole new line
green, so the eye has to compare the two lines itself. Now, inside each changed line, the words that actually changed
get a stronger wash of the line's own colour (removed words are also struck through), so a one-word fix reads as one word.

Idea taken from affectUI's inline diff (word-level prose edits). No code or art was copied.

- `apps/agent/src/ui/wordDiff.ts`: a run of removed lines followed by a run of added lines is paired in order; each pair
  is compared word by word (longest common subsequence over words, spaces and marks).
- A pair that shares less than 40% of its characters is a rewrite and keeps the plain whole-line colour.
- Lines over 400 tokens are left whole.
- The marks are `<mark class="diff-word">`; the line's text is unchanged, so Copy, comments and masking work as before.
- Forced colours use the system Mark colours.
- On by default as polish. No setting.
