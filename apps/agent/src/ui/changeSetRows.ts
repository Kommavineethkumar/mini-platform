// AGT-20: the words of the change set table (ChangeSetCard). Pure, so the summary and each row's Change cell are tested
// without rendering. A change set only creates and edits files (`ProposedWrite`: full new text, or text added to the
// end); it never moves or deletes one, so those are the only two verbs here.
import type { ChangeSetFile } from "../core/change-set";

type Counted = Pick<ChangeSetFile, "existed">;

const files = (n: number) => `${n} ${n === 1 ? "file" : "files"}`;

/** One line for the whole set, the verb first: "Edit 3 files", "Create 1 file", "Create 1 file and edit 2 files". */
export function changeSetSummary(set: readonly Counted[]): string {
  const created = set.filter((f) => !f.existed).length;
  const edited = set.length - created;
  if (!set.length) return "No files to write";
  if (!edited) return `Create ${files(created)}`;
  if (!created) return `Edit ${files(edited)}`;
  return `Create ${files(created)} and edit ${files(edited)}`;
}

/** A row's Change cell: what is done to the file and the line counts, "Create +12" or "Edit +4 −4". */
export function changeCell(f: Pick<ChangeSetFile, "existed" | "diff">): string {
  return f.existed ? `Edit +${f.diff.additions} −${f.diff.deletions}` : `Create +${f.diff.additions}`;
}
