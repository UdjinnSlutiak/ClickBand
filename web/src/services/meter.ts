/**
 * Meter analysis: turns a time signature into an accent pattern.
 *
 * A bar is divided into groups of 2 or 3 pulses. The first pulse of the bar is
 * the downbeat (STRONG), the first pulse of every later group is a secondary
 * accent (MEDIUM), everything else is WEAK. This is what makes 5/4 feel like
 * 3+2 rather than five identical clicks.
 *
 * Note that grouping is a function of the NUMERATOR only. 5/4 and 5/8 share the
 * same accent pattern; the denominator names the pulse's note value, which is a
 * tempo concern, not an accent one.
 */

export const enum Accent {
  Weak = 0,
  Medium = 1,
  Strong = 2
}

export type AccentLevel = Accent.Weak | Accent.Medium | Accent.Strong;

/**
 * Conventional groupings. These are notation conventions rather than arithmetic,
 * so the common ones are stated explicitly instead of derived:
 *  - 4 is 2+2 (the familiar secondary accent on beat 3), not one group of four.
 *  - 6/9/12 are compound: groups of three.
 *  - 7 defaults to 2+2+3, the most common of its three usual groupings.
 *  - 5 defaults to 3+2.
 */
const CONVENTIONAL_GROUPINGS: Record<number, readonly number[]> = {
  1: [1],
  2: [2],
  3: [3],
  4: [2, 2],
  5: [3, 2],
  6: [3, 3],
  7: [2, 2, 3],
  8: [3, 3, 2],
  9: [3, 3, 3],
  10: [3, 3, 2, 2],
  11: [3, 3, 3, 2],
  12: [3, 3, 3, 3]
};

/**
 * Fallback for bars longer than the conventional table: take as many threes as
 * leave an even remainder, then fill with twos (13 → 3+3+3+2+2).
 */
function deriveGrouping(pulses: number): number[] {
  for (let threes = Math.floor(pulses / 3); threes >= 0; threes -= 1) {
    const remainder = pulses - threes * 3;
    if (remainder % 2 === 0) {
      return [...Array<number>(threes).fill(3), ...Array<number>(remainder / 2).fill(2)];
    }
  }
  return Array<number>(pulses).fill(1);
}

/** Pulses per group, e.g. 7 → [2, 2, 3]. */
export function groupingFor(numerator: number): number[] {
  if (!Number.isFinite(numerator) || numerator < 1) {
    return [1];
  }
  const pulses = Math.floor(numerator);
  const conventional = CONVENTIONAL_GROUPINGS[pulses];
  return conventional ? [...conventional] : deriveGrouping(pulses);
}

/** One accent level per pulse in the bar, e.g. 5 → [S, w, w, M, w]. */
export function accentPatternFor(numerator: number): AccentLevel[] {
  const pattern: AccentLevel[] = [];
  groupingFor(numerator).forEach((size, groupIndex) => {
    pattern.push(groupIndex === 0 ? Accent.Strong : Accent.Medium);
    for (let pulse = 1; pulse < size; pulse += 1) {
      pattern.push(Accent.Weak);
    }
  });
  return pattern;
}

/** Numerator and denominator, defaulting to 4/4 on anything unparseable. */
export function parseSignature(signature?: string): [number, number] {
  const [rawNumerator, rawDenominator] = (signature ?? '4/4').split('/');
  const numerator = Number.parseInt(rawNumerator, 10);
  const denominator = Number.parseInt(rawDenominator, 10);
  return [
    Number.isFinite(numerator) && numerator > 0 ? numerator : 4,
    Number.isFinite(denominator) && denominator > 0 ? denominator : 4
  ];
}

/** Human-readable grouping, e.g. "3 + 2". */
export function groupingLabel(numerator: number): string {
  return groupingFor(numerator).join(' + ');
}
