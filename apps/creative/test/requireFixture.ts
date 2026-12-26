/** Fail where a test's required fixture is missing, before using or acting on it. */
export function requireFixture<T>(value: T | null | undefined, description: string): T {
  if (value === null || value === undefined) throw new Error(`Missing test fixture: ${description}`);
  return value;
}
