// Vite `?raw` imports: the blueprint templates are plain text files next to this code.
declare module "*?raw" {
  const text: string;
  export default text;
}
