import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { UpdateReview } from "../src/frame/UpdateReview";

type Row = { id: string; label: string; accepted: boolean };
type Review = { reviewId: string; app: { id: string; name: string; version: string }; rows: Row[] };
const h = vi.hoisted(() => ({
  current: { value: undefined as { appId: string; review: Review } | undefined },
  forbidden: vi.fn(() => { throw new Error("Review fixture cannot perform operations"); }),
}));

vi.mock("../src/state/updates", () => ({ updateReview: h.current, finishUpdateReview: h.forbidden }));
vi.mock("../src/state/store", () => ({ appById: { value: new Map() }, contexts: {}, toast: h.forbidden }));
vi.mock("../src/pages/common/touchMap", () => ({ keepCurrentText: h.forbidden }));
vi.mock("../src/pages/library/logic", () => ({ reviewLines: (review: Review) => review.rows }));
vi.mock("../src/pages/library/InstallFlow", () => ({
  useReviewConfirmation: () => ({ busy: false, stale: false, confirm: h.forbidden }),
  ReviewDialog: ({review, lines, onChange}: {review: Review; lines: Row[]; onChange: (rows: Row[]) => void}) => (
    <section aria-label="Fixture review">
      <h2>{review.app.name} {review.app.version}</h2>
      {lines.map(line => (
        <label key={line.id}>{line.label}<input type="checkbox" checked={line.accepted}
          onChange={() => onChange(lines.map(r => r.id === line.id ? {...r, accepted: !r.accepted} : r))} /></label>
      ))}
    </section>
  ),
}));

const div = document.createElement("div");
afterEach(() => { act(() => render(null, div)); div.remove(); h.current.value = undefined; });
const make = (id: string, name: string, version: string, row: Row) => ({appId: id, review: {reviewId: id, app: {id,name,version}, rows: [row]}});
const view = () => ({ heading: div.querySelector("h2")?.textContent, label: div.querySelector("label")?.textContent, accepted: div.querySelector("input")?.checked });
const renderReview = (model: ReturnType<typeof make> | undefined) => {
  h.current.value = model;
  act(() => render(<UpdateReview />, div));
};
it("keeps fictional update review rows with their own review identity", () => {
  document.body.append(div);
  const a = make("a", "Fixture A", "1.1", {id:"one",label:"First item",accepted:false});
  const b = make("b", "Fixture B", "2.4", {id:"two",label:"Second item",accepted:false});
  renderReview(a);
  expect(view()).toEqual({heading:"Fixture A 1.1",label:"First item",accepted:false});
  const input = div.querySelector("input");
  if (!input) throw Error("Fixture input missing");
  act(() => input.click());
  renderReview({...a,review:{...a.review}});
  expect(view()).toEqual({heading:"Fixture A 1.1",label:"First item",accepted:true});
  renderReview(b);
  expect(h.forbidden).not.toHaveBeenCalled();
  expect(view()).toEqual({heading:"Fixture B 2.4",label:"Second item",accepted:false});
});
