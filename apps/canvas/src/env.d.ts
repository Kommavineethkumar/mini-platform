// The agent's scripts run in a worker that is built into the file (Vite's ?worker&inline). Canvas's tests read
// the agent's own code, so its type check meets that import too.
declare module "*?worker&inline" {
  const Start: new (options?: { name?: string }) => Worker;
  export default Start;
}
