/** Ranges the tempo and time-signature reels turn through, shared by every screen. */

export const TEMPO_MIN = 40;
export const TEMPO_MAX = 240;

/** One slot per BPM, so the reel steps in whole beats. */
export const TEMPO_VALUES = Array.from(
  { length: TEMPO_MAX - TEMPO_MIN + 1 },
  (_, i) => TEMPO_MIN + i
);

/** Beats per bar, and the note value that gets the beat. */
export const NUMERATORS = Array.from({ length: 12 }, (_, i) => i + 1);
export const DENOMINATORS = [1, 2, 4, 8, 16];
