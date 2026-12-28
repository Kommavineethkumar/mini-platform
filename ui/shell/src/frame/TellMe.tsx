// "Tell me what is new" for the item a discussion or a pane's faces are about (state/itemYours.ts). One button that stays down while it
// is on; it is on by itself once the person wrote a comment or was handed the item, and a press ends that too. On a shared record of an
// app made with Mini it also brings what teammates change to the inbox (state/recordFollows.ts), which only a press begins.
import { Button } from "@mini/kit";
import { itemIsYours, tellMe } from "../state/itemDiscussions";
import type { DiscussedItem } from "../state/itemDiscussionsLogic";
import { follow, followable, followed } from "../state/recordFollows";

/** The same in a menu, where a row says what it does. */
export const followWords = (on: boolean): string => (on ? "Stop telling me what is new" : "Tell me what is new");

export function TellMe({ item }: { item: Pick<DiscussedItem, "scope" | "appId" | "key"> & { title?: string } }) {
  if (followable(item)) return <Button size="sm" icon="bell" pressed={followed(item)} title="What teammates change and say here comes to your inbox. Only you see this choice." onClick={() => { void follow(item, !followed(item)); }}>Tell me what is new</Button>;
  const on = itemIsYours(item);
  return <Button size="sm" icon="bell" pressed={on} title="What is new here comes first on your home page and in Discussions. Only you see this choice." onClick={() => tellMe(item, !on)}>Tell me what is new</Button>;
}
