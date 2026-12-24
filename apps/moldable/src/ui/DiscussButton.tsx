import { Badge, Button } from "@mini/kit";
import type { Discussion } from "./useShared";

/** Opens Mini's own discussion of what is on show. */
export function DiscussButton({ talk }: { talk: Discussion | undefined }) {
  if (!talk) return null;
  const { count } = talk;
  return <Button icon="chat" label={count ? `Discuss, ${count} ${count === 1 ? "message" : "messages"}` : undefined} onClick={talk.open}>Discuss{count > 0 && <Badge>{count}</Badge>}</Button>;
}
