// The line under "Needs changes" while it is written (Labs: the Reader's `labsReviewMarks`). Held by the review panel, which stays
// while another revision opens; on its own so that the panel does not load the rest of looks/ for it.
export interface LineDraft { text: string; /** What it said to begin with. */ was: string; /** The revision it was begun for. */ rev: number }
export const lineUnsent = (d: LineDraft | null | undefined): boolean => !!d?.text.trim() && d.text !== d.was;
