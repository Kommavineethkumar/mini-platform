// The Reader shows one notice at a time. orderNotices puts the waiting ones in the order they matter; App draws the
// first and offers the rest behind a quiet "N more" link.

/** alert: an error with Retry or Dismiss. taken: the workspace folder's access was taken back. copy: Save a copy is
 *  being prepared, with Cancel. changed: the open PDF was replaced by another program, with a way to see it as it is now. another: the marks here were made on another PDF, with the choice to put them away. partial: the reading view could prepare only part of the text. */
export type NoticeKind = "alert" | "taken" | "copy" | "changed" | "another" | "partial";

/** Which notices are waiting right now. */
export interface NoticeState {
  alert: boolean;
  taken: boolean;
  copy: boolean;
  changed: boolean;
  another?: boolean;
  partial: boolean;
}

const ORDER: readonly NoticeKind[] = ["alert", "taken", "copy", "changed", "another", "partial"];

/** The waiting notices, most important first. Pure: the same state always gives the same list. */
export function orderNotices(state: NoticeState): NoticeKind[] {
  return ORDER.filter((kind) => state[kind]);
}
