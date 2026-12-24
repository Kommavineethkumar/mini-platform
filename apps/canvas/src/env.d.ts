// The Agent's code, which Canvas's tests read, starts a worker that Vite bundles in.
declare module "*?worker&inline" {
  const Start: new (options?: { name?: string }) => Worker;
  export default Start;
}
