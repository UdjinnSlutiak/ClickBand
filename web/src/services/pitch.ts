/**
 * Note arithmetic for the tuner.
 *
 * Everything is expressed against MIDI numbers, so a change of concert pitch (A4) moves every
 * target at once and no table of frequencies ever has to be maintained by hand.
 */

/** Concert pitch the whole system falls back to. */
export const DEFAULT_A4 = 440;

/** Semitone offsets of the natural letters within an octave, from C. */
const LETTER_SEMITONES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Chromatic spelling used when nothing but a frequency is known. */
const SHARP_SPELLING = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export interface NoteLabel {
  /** Natural letter, on its own so it can be set large. */
  letter: string;
  /** Typographic accidental, empty for a natural. */
  accidental: '' | '♯' | '♭';
  octave: number;
}

/**
 * Scientific pitch notation to a MIDI number: `E2` → 40, `Eb2` → 39, `F#3` → 54.
 * Accepts both ASCII (`#`, `b`) and typographic (`♯`, `♭`) accidentals.
 */
export function noteToMidi(note: string): number {
  const match = /^([A-Ga-g])([#♯b♭]?)(-?\d+)$/.exec(note.trim());
  if (!match) {
    throw new Error(`Not a note name: ${note}`);
  }
  const [, letter, accidental, octave] = match;
  const base = LETTER_SEMITONES[letter.toUpperCase()];
  const shift = accidental === '#' || accidental === '♯' ? 1 : accidental ? -1 : 0;
  return (Number.parseInt(octave, 10) + 1) * 12 + base + shift;
}

/** Splits a written note into the parts the gauge sets in different sizes. */
export function parseNoteLabel(note: string): NoteLabel {
  const match = /^([A-Ga-g])([#♯b♭]?)(-?\d+)$/.exec(note.trim());
  if (!match) {
    return { letter: note, accidental: '', octave: 0 };
  }
  const [, letter, accidental, octave] = match;
  return {
    letter: letter.toUpperCase(),
    accidental: accidental === '#' || accidental === '♯' ? '♯' : accidental ? '♭' : '',
    octave: Number.parseInt(octave, 10)
  };
}

/** How the chromatic mode spells a MIDI number, sharps throughout. */
export function midiToNote(midi: number): string {
  const rounded = Math.round(midi);
  const octave = Math.floor(rounded / 12) - 1;
  return `${SHARP_SPELLING[((rounded % 12) + 12) % 12]}${octave}`;
}

export function midiToFrequency(midi: number, a4: number = DEFAULT_A4): number {
  return a4 * Math.pow(2, (midi - 69) / 12);
}

/** Fractional MIDI number of a frequency — the whole part is the note, the rest is the error. */
export function frequencyToMidi(frequency: number, a4: number = DEFAULT_A4): number {
  return 69 + 12 * Math.log2(frequency / a4);
}

/** Signed interval in cents; positive means `frequency` is sharp of `reference`. */
export function centsBetween(frequency: number, reference: number): number {
  return 1200 * Math.log2(frequency / reference);
}

/** Frequency of a written note, e.g. `noteFrequency('E2')` → 82.41 Hz at A4 = 440. */
export function noteFrequency(note: string, a4: number = DEFAULT_A4): number {
  return midiToFrequency(noteToMidi(note), a4);
}

/** The chromatic note a frequency is closest to, and by how far it misses it. */
export function nearestNote(frequency: number, a4: number = DEFAULT_A4): { note: string; cents: number } {
  const midi = Math.round(frequencyToMidi(frequency, a4));
  return { note: midiToNote(midi), cents: centsBetween(frequency, midiToFrequency(midi, a4)) };
}
