import { Skeleton } from "@mini/kit";
const WIDTHS = ["82%", "64%", "90%", "71%", "58%", "86%"];
/** The shape of the list while it is read, so nothing jumps when it comes. */
export const RowSkeletons = ({ n = 6 }: { n?: number }) => (
  <div class="skels" role="status" aria-label="Loading">
    {WIDTHS.slice(0, n).map((w) => <div class="row" key={w}><div class="row-side"><Skeleton width={30} height={8} /></div><div class="row-main"><Skeleton width={w} height={14} /><Skeleton width="96%" height={8} /></div></div>)}
  </div>
);
export const ArticleSkeleton = () => (
  <div class="art-skel" role="status" aria-label="Loading the article">
    {["100%", "94%", "98%", "61%"].map((w) => <Skeleton key={w} width={w} height={11} />)}
    <span />
    {["97%", "100%", "88%", "34%"].map((w) => <Skeleton key={w} width={w} height={11} />)}
  </div>
);
