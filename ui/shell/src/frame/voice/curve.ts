// The fold's motion curve: a critically damped spring (no overshoot), sampled for Web Animations keyframes. The same maths lives in
// sdk/js/src/island.ts (`criticallyDamped`), which the app uses to follow the shell's clock; a test keeps them equal.

/** Step response of a critically damped spring, 0 at u = 0 and exactly 1 at u = 1. `k` = time constants per duration. */
export function criticallyDamped(u: number, k = 7.5): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  const g = (x: number) => 1 - (1 + k * x) * Math.exp(-k * x);
  return g(u) / g(1);
}

/** `n + 1` evenly spaced samples of the curve (linear between them is within a pixel on any screen). */
export function sampleCurve(n = 28, k = 7.5): { offset: number; value: number }[] {
  return Array.from({ length: n + 1 }, (_, i) => ({ offset: i / n, value: criticallyDamped(i / n, k) }));
}
