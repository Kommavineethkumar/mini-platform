import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync(new URL("./portal.css", import.meta.url), "utf8");

it("sizes Portal buttons to the vision with named properties, not bare literals", () => {
  expect(css).toMatch(/--pt-btn-radius:\s*9px/);
  expect(css).toMatch(/--pt-btn-weight:\s*var\(--fw-medium\)/);
  const rule = css.match(/\.portal-page \.btn:not\(\.sm, \.lg, \.mini-linkbtn\)\s*\{([^}]*)\}/)?.[1] ?? "";
  expect(rule).toContain("min-height: var(--hit-lg)");
  expect(rule).toContain("border: var(--bw) solid var(--hair2)");
  expect(rule).toContain("border-radius: var(--c-btn-r, var(--pt-btn-radius))");
  expect(rule).toContain("font-weight: var(--pt-btn-weight)");
});

it("marks the chosen card and the open page with the neutral wash and ink, not with the accent", () => {
  const card = css.match(/\.portal-cardbtn\[aria-current="true"\], [^{]*\{([^}]*)\}/)?.[1] ?? "";
  expect(card).toContain("var(--sel)");
  expect(card).not.toContain("--accent");
  expect(css.match(/\.portal-shell > nav \.row\[aria-current="page"\] \{([^}]*)\}/)?.[1]).toContain("--accent-text: var(--ink)");
});

it("keeps primary and danger buttons borderless-looking", () => {
  expect(css).toMatch(/\.portal-page \.btn\.primary:not\(\.sm\):not\(\.lg\)[^{]*\{\s*border-color:\s*transparent/);
});

it("declares the four-step Portal type scale and its helper classes", () => {
  // On :root, not .portal-page, so dialogs and menus rendered outside the page read the same steps.
  const page = css.match(/:root\s*\{([^}]*--pt-fs-sm:[^}]*)\}/)?.[1] ?? "";
  for (const name of ["--pt-fs-sm", "--pt-fs-body", "--pt-fs-lead", "--pt-fs-title"]) expect(page).toContain(name);
  expect(css).toMatch(/\.pt-meta\s*\{[^}]*font-size:\s*var\(--pt-fs-sm\)[^}]*color:\s*var\(--muted\)/);
  expect(css).toMatch(/\.pt-lead\s*\{[^}]*font-size:\s*var\(--pt-fs-lead\)/);
  expect(css).not.toMatch(/font-size:\s*\d+\.5px/);
});

it("draws table heads in sentence case, not uppercase mono", () => {
  const th = css.match(/\.portal-page \.tbl th\s*\{([^}]*)\}/)?.[1] ?? "";
  expect(th).toContain("font-size: var(--pt-fs-sm)");
  expect(th).toContain("text-transform: none");
  expect(th).not.toContain("var(--mono)");
});

it("never draws a card inside a card", () => {
  const inner = css.match(/\.portal-page \.card \.card\s*\{([^}]*)\}/)?.[1] ?? "";
  expect(inner).toContain("box-shadow: none");
  expect(inner).toContain("background: transparent");
  expect(css).toMatch(/\.portal-page \.card \.card \+ \.card\s*\{\s*margin-top:\s*var\(--sp-3\)/);
});

it("gives every count one neutral pill style, never a solid accent fill", () => {
  const pill = css.match(/\.pt-count, \.portal-navtabs-count, \.portal-drill-badge\s*\{([^}]*)\}/)?.[1] ?? "";
  expect(pill).toContain("border-radius: var(--r-pill)");
  expect(pill).toContain("background: var(--fill2)");
  for (const sel of [".portal-navtabs-count", ".portal-drill-badge"]) {
    const own = css.match(new RegExp(`\\${sel}\\s*\\{([^}]*)\\}`))?.[1] ?? "";
    expect(own).not.toMatch(/background:\s*var\(--accent/);
  }
});

it("wraps long Mail subjects without clipping the thread reader", () => {
  const messages = readFileSync(new URL("./sections/messages.css", import.meta.url), "utf8");
  const subject = messages.match(/\.msg-subject\s*\{([^}]*)\}/)?.[1] ?? "";
  expect(subject).toContain("overflow-wrap: anywhere");
  expect(subject).not.toMatch(/white-space:\s*nowrap|text-overflow:\s*ellipsis/);
});

it("keeps the narrow message field full width when send feedback appears", () => {
  const messages = readFileSync(new URL("./sections/messages.css", import.meta.url), "utf8");
  const row = messages.match(/\.msg-root\[data-narrow\] \.msg-compose-row\s*\{([^}]*)\}/)?.[1] ?? "";
  const actions = messages.match(/\.msg-root\[data-narrow\] \.msg-compose-actions\s*\{([^}]*)\}/)?.[1] ?? "";
  expect(row).toContain("flex-direction: column");
  expect(row).toContain("align-items: stretch");
  expect(actions).toContain("justify-content: flex-end");
});

it("keeps the complete canonical address readable in the Mail members sheet", () => {
  const messages = readFileSync(new URL("./sections/messages.css", import.meta.url), "utf8");
  const address = messages.match(/^\.msg-members code\s*\{([^}]*)\}/m)?.[1] ?? "";
  expect(address).toContain("white-space: normal");
  expect(address).toContain("overflow-wrap: anywhere");
});

it("wraps exact destinations in the compact outside-organisation Mail cue", () => {
  const messages = readFileSync(new URL("./sections/messages.css", import.meta.url), "utf8");
  expect(messages).toMatch(/^\.msg-outside-compact\s*\{[^}]*overflow-wrap:\s*anywhere;/m);
});

it("keeps the thread mention picker and its existing identity labels within the composer", () => {
  const messages = readFileSync(new URL("./sections/messages.css", import.meta.url), "utf8");
  const popup = messages.match(/^\.msg-input > \.msg-people\s*\{([^}]*)\}/m)?.[1] ?? "";
  const address = messages.match(/^\.msg-input > \.msg-people > li > \.muted\s*\{([^}]*)\}/m)?.[1] ?? "";
  expect(popup).toContain("box-sizing: border-box");
  expect(popup).toContain("min-width: min(200px, 100%)");
  expect(address).toContain("overflow-wrap: anywhere");
});

it("wraps only a confirmed message history location when the reader is narrow", () => {
  const messages = readFileSync(new URL("./sections/messages.css", import.meta.url), "utf8");
  const location = messages.match(/^\.msg-thread-title > \.muted\.ell\[title\]\s*\{([^}]*)\}/m)?.[1] ?? "";
  expect(location).toContain("white-space: normal");
  expect(location).toContain("overflow-wrap: anywhere");
});

it("shows the words under a progress bar, and draws no field inside a field", () => {
  const worded = css.match(/\.portal-meter:has\(> div\)\s*\{([^}]*)\}/)?.[1] ?? "";
  expect(worded).toContain("height: auto");
  expect(worded).toContain("overflow: visible");
  const inner = css.match(/\.portal-shell :is\(\.msg-chips, \.net-search\) input, \.portal-shell #invite-emails\s*\{([^}]*)\}/)?.[1] ?? "";
  expect(inner).toContain("box-shadow: none");
});

it("lines up what sits side by side on Home and Overview", () => {
  expect(css).toMatch(/\.portal-home-columns > section > :first-child \{ min-height: var\(--hit-sm\)/);
  // Four counts in a narrow pane are two and two, not three and one.
  const admin = readFileSync(new URL("./sections/admin.css", import.meta.url), "utf8");
  expect(admin).toMatch(/@container \(max-width: 560px\) \{ \.adm-stats \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
});

it("sizes text on every page from the four steps: only a figure has a size of its own", () => {
  const dir = new URL("./sections/", import.meta.url);
  const own = readdirSync(dir).filter((f) => f.endsWith(".tsx")).flatMap((f) => [...readFileSync(new URL(f, dir), "utf8").matchAll(/textPx\(([\d.]+)\)/g)].map((m) => `${f} ${m[1]}`));
  expect(own).toEqual(["Gateway.tsx 26", "Gateway.tsx 18"]);
});

it("gives the list of approvals the whole page while nothing stands beside it, even with an empty box there", () => {
  const admin = readFileSync(new URL("./sections/admin.css", import.meta.url), "utf8");
  expect(admin).toContain(".adm-queue:not(:has(> .adm-queue-main > :not(:empty))) > .adm-queue-main { display: none; }");
});
