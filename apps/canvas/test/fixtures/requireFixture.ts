export function requireFixture<T>(value: T | null | undefined, description: string): T {
  if (value == null) throw new Error(`Missing fixture: ${description}`);
  return value;
}
