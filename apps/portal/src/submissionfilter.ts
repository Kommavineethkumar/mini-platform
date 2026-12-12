// The status chips over "My submissions" (BLD-14): All, Pending, Sent back (rejected), Approved, each with its count.
export type SubmissionFilter = "all" | "pending" | "rejected" | "approved";

export const SUBMISSION_FILTERS: { value: SubmissionFilter; label: string }[] = [
  { value: "all", label: "All" }, { value: "pending", label: "Pending" }, { value: "rejected", label: "Sent back" }, { value: "approved", label: "Approved" },
];

export function submissionCounts(rows: { status: string }[]): Record<SubmissionFilter, number> {
  const n = (s: string) => rows.filter((r) => r.status === s).length;
  return { all: rows.length, pending: n("pending"), rejected: n("rejected"), approved: n("approved") };
}

export function filterSubmissions<T extends { status: string }>(rows: T[], f: SubmissionFilter): T[] {
  return f === "all" ? rows : rows.filter((r) => r.status === f);
}
