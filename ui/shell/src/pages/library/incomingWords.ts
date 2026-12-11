// Flow LIB-06, Install started elsewhere (portal.html#flow=LIB-06): the review the host raises for `mini app install` run in a
// terminal (or an install another Mini window started) says so in its heading, with what is installed, from where and for whom,
// rather than the Library's own "Review install". Pure, so it is unit-tested. The host's review does not say which program
// asked, so the words name both places it can come from.

export interface ElsewhereReview {
  name: string;
  version?: string;
  /** The review's `source` kind as the host sends it: "file", "catalog", or nothing. */
  source?: unknown;
  updating: boolean;
  /** Who it installs for, as the dialog's footer says it ("you", "Atlas"). */
  where: string;
}

const FROM: Record<string, string> = { file: "from a file", catalog: "from the catalog", bytes: "from a file" };

export function elsewhereHeading(r: ElsewhereReview): { title: string; sub: string } {
  const what = `${r.name}${r.version ? ` ${r.version}` : ""}`;
  const from = typeof r.source === "string" ? FROM[r.source] : undefined;
  const parts = [what, ...(from ? [from] : []), `${r.updating ? "stays installed for" : "for"} ${r.where}`];
  return {
    title: `${r.updating ? "Update" : "Install"} request from outside this window`,
    sub: `${parts.join(" · ")}. The mini command line or another Mini window asked; nothing changes until you accept.`,
  };
}
