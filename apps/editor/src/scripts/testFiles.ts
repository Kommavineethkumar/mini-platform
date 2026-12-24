// Whether a file may hold tests, by its name alone: the reader of tests (testRuns.ts) loads with the first such file.
const JS = /\.[mc]?[jt]sx?$/;
/** "cart.test.ts", "cart.spec.js": what every runner takes for tests. */
export const PLAINLY_JS = /\.(?:test|spec)\.[mc]?[jt]sx?$/;
export const mayHoldTests = (path: string): boolean =>
  PLAINLY_JS.test(path) || (JS.test(path) && !path.endsWith(".d.ts") && /(?:^|\/)(?:tests?|specs?|__tests__|e2e)\//.test(path)) || /(?:^|\/)(?:test_[^/]*|[^/]*_test)\.py$/.test(path) || /_test\.go$/.test(path) || path.endsWith(".rs");
