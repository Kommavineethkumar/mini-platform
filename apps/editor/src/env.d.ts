/** A script bundled into this one and started beside the window (pattern/run.ts). */
declare module "*?worker&inline" {
  const Script: new () => Worker;
  export default Script;
}
