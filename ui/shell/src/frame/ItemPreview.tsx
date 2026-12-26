// What a person sees of an item of another app before opening it (docs/design/item-links.md): its app's picture, its name, what it is,
// how it stands and a few plain things, all as its own app says them now. Used by "Linked items" and by the picker.
import { AppIcon, Pill } from "@mini/kit";
import type { ItemState, LinkedRow } from "@mini/types/linkedItem";
import { api } from "../api/client";
import { appById } from "../state/store";
import "./itemPicker.css";

export const itemIcon = (app: string, size = 18) => <AppIcon src={appById.value.has(app) ? api.iconUrl(app) : ""} size={size} fallback="box" />;
export const aboutItem = (r: LinkedRow): string => [`${r.kind ?? "Item"} in ${r.appName}`, r.detail].filter(Boolean).join(" · ");
export const StatePill = ({ state }: { state: ItemState }) => <Pill kind={state.tone ?? "neutral"}>{state.label}</Pill>;

export function ItemFacts({ item }: { item: LinkedRow }) {
  return item.facts?.length ? <dl class="item-facts">{item.facts.map((f) => <div key={f.label}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}</dl> : null;
}

/** The whole card, for the item under the keyboard or the pointer in the picker. */
export function ItemPreview({ item }: { item: LinkedRow }) {
  return (
    <div class="item-preview">
      <div class="item-preview-head">
        <span class="item-preview-icon">{itemIcon(item.app, 28)}</span>
        <div class="item-preview-name"><strong>{item.title}</strong><span>{`${item.kind ?? "Item"} in ${item.appName}`}</span></div>
        {item.state && <StatePill state={item.state} />}
      </div>
      {item.detail && <p class="item-preview-detail">{item.detail}</p>}
      <ItemFacts item={item} />
    </div>
  );
}
