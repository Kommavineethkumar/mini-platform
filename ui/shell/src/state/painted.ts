/**
 * False for an element that is laid out but draws nothing: hidden, or under an ancestor at opacity 0. Its box is still a
 * real one, so whatever is drawn at that box shows up alone, over what the person is really looking at. An app that is
 * kept alive but not shown keeps its last place that way (frame/layer/layer.css), and the Island app's frame is laid out
 * unseen while it measures itself (IslandHost's probe box).
 */
export function painted(el: Element): boolean {
  if (getComputedStyle(el).visibility === "hidden") return false;
  for (let n: Element | null = el; n; n = n.parentElement) if (getComputedStyle(n).opacity === "0") return false;
  return true;
}
