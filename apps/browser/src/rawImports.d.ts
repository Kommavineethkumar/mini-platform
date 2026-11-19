// Vite `?raw` imports: a file's text as a string (the layout editor's page script, `@mini/sdk/layout-edit.iife`).
declare module "*?raw" {
  const text: string;
  export default text;
}
