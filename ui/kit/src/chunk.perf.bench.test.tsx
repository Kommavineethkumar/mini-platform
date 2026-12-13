// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Table } from "./index";

interface Row {
  id: string;
  title: string;
  who: string;
  status: string;
}

const ROWS: Row[] = Array.from({ length: 2000 }, (_, i) => ({
  id: `row_${i}`,
  title: `Action event number ${i} performed in workspace`,
  who: i % 2 === 0 ? "Agent" : "You",
  status: i % 5 === 0 ? "Denied" : "Allowed",
}));

const COLUMNS = [
  { key: "id", title: "ID", width: 90, render: (r: Row) => r.id },
  { key: "who", title: "Who", width: 120, render: (r: Row) => r.who },
  { key: "title", title: "What", render: (r: Row) => r.title },
  { key: "status", title: "Result", width: 100, render: (r: Row) => r.status },
];

type IoCb = (entries: { isIntersecting: boolean; target: Element }[]) => void;

class MockIntersectionObserver {
  static instances: MockIntersectionObserver[] = [];
  cb: IoCb;
  observed = new Set<Element>();
  constructor(cb: IoCb) {
    this.cb = cb;
    MockIntersectionObserver.instances.push(this);
  }
  observe(el: Element) { this.observed.add(el); }
  unobserve(el: Element) { this.observed.delete(el); }
  disconnect() { this.observed.clear(); }
  triggerAll(isIntersecting = true) {
    const entries = [...this.observed].map((target) => ({ isIntersecting, target }));
    if (entries.length) this.cb(entries);
  }
}

let root: HTMLElement;
beforeEach(() => {
  MockIntersectionObserver.instances = [];
  vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  vi.unstubAllGlobals();
});

describe("Wave 5 Table automatic scroll-ahead chunking guard", () => {
  it("mounts only the first 60 rows of a 2000-row Table and expands automatically on scroll intersection", () => {
    const t0 = performance.now();
    act(() => {
      render(<Table columns={COLUMNS} rows={ROWS} rowKey={(r) => r.id} />, root);
    });
    const ms = performance.now() - t0;
    const trCount = root.querySelectorAll("tbody tr").length;
    console.log(`[WAVE5 GUARD kit/Table 2000 rows] mountMs=${ms.toFixed(2)} trCount=${trCount}`);
    // Guard: never mount all 2000 rows in one stop-the-world DOM commit.
    expect(trCount).toBe(60);
    expect(root.querySelector("[data-auto-chunk-sentinel]")).not.toBeNull();

    // Simulate user scrolling near the lookahead sentinel (no click required).
    act(() => {
      for (const io of MockIntersectionObserver.instances) io.triggerAll(true);
    });
    expect(root.querySelectorAll("tbody tr").length).toBe(120);
  });

  it("invokes onEndReached automatically when approaching the end of cursor-paginated rows", () => {
    const onEndReached = vi.fn();
    act(() => {
      render(
        <Table
          columns={COLUMNS}
          rows={ROWS.slice(0, 60)}
          rowKey={(r) => r.id}
          hasMore
          onEndReached={onEndReached}
        />,
        root,
      );
    });
    expect(root.querySelector("[data-auto-chunk-sentinel]")).not.toBeNull();
    act(() => {
      for (const io of MockIntersectionObserver.instances) io.triggerAll(true);
    });
    expect(onEndReached).toHaveBeenCalledTimes(1);
  });

  it("ensures a deep-linked selected row past row 60 is immediately visible", () => {
    act(() => {
      render(
        <Table
          columns={COLUMNS}
          rows={ROWS.slice(0, 200)}
          rowKey={(r) => r.id}
          onRowClick={vi.fn()}
          selected={(r) => r.id === "row_85"}
        />,
        root,
      );
    });
    expect(root.querySelectorAll("tbody tr").length).toBeGreaterThanOrEqual(86);
    expect(root.querySelector("tbody tr.sel")).not.toBeNull();
  });
});
