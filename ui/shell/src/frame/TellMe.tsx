// "Tell me what is new" for the item a discussion or a pane's faces are about (state/itemYours.ts). One button that stays down while it
// is on; it is on by itself once the person wrote a comment or was handed the item, and a press ends that too.
import { Button } from "@mini/kit";
import { itemIsYours, tellMe } from "../state/itemDiscussions";
import type { DiscussedItem } from "../state/itemDiscussionsLogic";

export function TellMe({ item }: { item: Pick<DiscussedItem, "scope" | "appId" | "key"> }) {
  const on = itemIsYours(item);
  return <Button size="sm" kind="ghost" icon="bell" pressed={on} title="What is new here comes first on your home page and in Discussions. Only you see this choice." onClick={() => tellMe(item, !on)}>Tell me what is new</Button>;
}
