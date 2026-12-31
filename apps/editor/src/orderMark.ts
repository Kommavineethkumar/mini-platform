// The mark some Windows programs put first in a text file (a byte order mark, U+FEFF). It counts only as the very first
// character: a line written above it, or the first line moved down, left it in the middle of the text, where a compiler or a
// spreadsheet reads it as a strange letter. So it stays first, whatever is typed, pasted or moved there.
import { EditorState, type Extension, type Text } from "@codemirror/state";

const MARK = "\ufeff";
const first = (doc: Text): boolean => doc.sliceString(0, 1) === MARK;

export const orderMark: Extension = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !first(tr.startState.doc) || first(tr.newDoc)) return tr;
  const at = tr.newDoc.toString().indexOf(MARK);
  // Typed or pasted over the whole text: the file stays the kind it was. Deleted on its own, or gone from the disk: it goes.
  if (at < 0 && !tr.isUserEvent("input")) return tr;
  return [tr, { changes: [{ from: 0, insert: MARK }, ...(at < 0 ? [] : [{ from: at, to: at + 1 }])], sequential: true }];
});
