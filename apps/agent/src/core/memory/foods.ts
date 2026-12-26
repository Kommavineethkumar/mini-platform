// What the person said they do not eat, beside a message about food. "Plan our dinners" and "I am allergic to peanuts" share no word,
// so a search by words alone would leave the one note out that matters most. Nothing is read into a note: it is only shown.
import type { MemoryItem } from "./types";

/** At most this many come along. */
export const FOOD_NOTES = 5;

const ABOUT_FOOD = /\b(?:meals?|dinners?|supper|lunch(?:es)?|breakfasts?|brunch|cook(?:s|ing|book)?|recipes?|dish(?:es)?|food|eat(?:ing|s)?|snacks?|groceries|grocery|shopping list|menus?|restaurants?|takeaway|takeout|bak(?:e|ing)|cater(?:er|ing)|picnic|barbecue|bbq)\b/i;
const NOT_EATEN = /\ballerg(?:y|ic|ies)\b|\b(?:in|non-?)toleran(?:t|ce)\b|\bc(?:o)?eliac\b|\b(?:do(?:es)?|can|may|must|will|should)(?:\s?n[o']t|n['’]t|not)\s+(?:\w+\s)?eat\b|\bcan(?:not|['’]?t)\s+(?:\w+\s)?eat\b|\b(?:never eats?|vegan|vegetarian|pescatarian|halal|kosher|jain)\b/i;
/** A dislike, of food or of something else: after what cannot be eaten, so that it never takes its place. */
const DISLIKED = /\b(?:dislikes?|do(?:es)?(?:\s?n[o']t|n['’]t)\s+like|hates?|avoids?|no longer eats?)\b/i;

export const aboutFood = (text: string): boolean => ABOUT_FOOD.test(text);
const rank = (i: MemoryItem): number => (i.status !== "active" || i.type === "episode" ? 0 : NOT_EATEN.test(i.text) ? 2 : DISLIKED.test(i.text) ? 1 : 0);
/** The active notes to show with a message about food: what cannot be eaten, then dislikes, the newest first. */
export const foodNotes = (text: string, items: readonly MemoryItem[]): MemoryItem[] =>
  aboutFood(text) ? items.filter((i) => rank(i) > 0).sort((a, b) => rank(b) - rank(a) || b.updatedAt - a.updatedAt).slice(0, FOOD_NOTES) : [];
