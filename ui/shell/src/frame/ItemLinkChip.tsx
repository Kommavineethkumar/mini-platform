// A link to a shared item inside a message, drawn as the item it leads to instead of its address. The name comes from this computer
// and never from the link; pressing it opens the link like any other (state/openUrl.ts), which says why when it does not open here.
import { Icon } from "@mini/kit";
import { appWords } from "@mini/types/itemDiscussion";
import { itemLinkWords, type ItemLink } from "@mini/types/itemLink";
import { titleOfLink } from "../state/itemLinks";
import { openLink } from "../state/openUrl";
import { appById } from "../state/store";

export function ItemLinkChip({ link, raw }: { link: ItemLink; raw: string }) {
  const { words, label } = itemLinkWords(titleOfLink(link), appById.value.get(link.app)?.manifest.name ?? appWords(link.app), link.key);
  return <button type="button" class="idisc-item" aria-label={label} onClick={() => { openLink(raw); }}><Icon name="link" size={13} /><span class="idisc-cut">{words}</span></button>;
}
