/**
 * What the tuner can tune.
 *
 * Strings are written in scientific pitch notation and turned into frequencies against the
 * current concert pitch, so nothing here has to change when A4 is recalibrated. Order is
 * always lowest-sounding course first, which is how a tuner's string row reads left to right.
 *
 * Tunings whose name is a proper noun — Drop D, DADGAD, Open G — keep that name in every
 * language. The generic ones carry a translation key instead.
 */
import type { TranslationKey } from '@/localization';

export interface Tuning {
  id: string;
  /** English name, used as-is when there is nothing to translate. */
  label: string;
  /** Set for names that are words rather than titles, e.g. "Standard". */
  labelKey?: TranslationKey;
  /** Lowest course first. */
  strings: string[];
}

export interface TunerInstrument {
  id: string;
  labelKey: TranslationKey;
  icon: string;
  tunings: Tuning[];
}

export const TUNER_INSTRUMENTS: TunerInstrument[] = [
  {
    id: 'guitar',
    labelKey: 'tuner.instrument.guitar',
    icon: 'mdi:guitar-acoustic',
    tunings: [
      { id: 'standard', label: 'Standard', labelKey: 'tuning.standard', strings: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'] },
      { id: 'half-step-down', label: 'Half-step down', labelKey: 'tuning.halfStepDown', strings: ['Eb2', 'Ab2', 'Db3', 'Gb3', 'Bb3', 'Eb4'] },
      { id: 'whole-step-down', label: 'Whole-step down', labelKey: 'tuning.wholeStepDown', strings: ['D2', 'G2', 'C3', 'F3', 'A3', 'D4'] },
      { id: 'drop-d', label: 'Drop D', strings: ['D2', 'A2', 'D3', 'G3', 'B3', 'E4'] },
      { id: 'double-drop-d', label: 'Double drop D', labelKey: 'tuning.doubleDropD', strings: ['D2', 'A2', 'D3', 'G3', 'B3', 'D4'] },
      { id: 'drop-c', label: 'Drop C', strings: ['C2', 'G2', 'C3', 'F3', 'A3', 'D4'] },
      { id: 'drop-b', label: 'Drop B', strings: ['B1', 'F#2', 'B2', 'E3', 'G#3', 'C#4'] },
      { id: 'drop-a', label: 'Drop A', strings: ['A1', 'E2', 'A2', 'D3', 'F#3', 'B3'] },
      { id: 'open-d', label: 'Open D', strings: ['D2', 'A2', 'D3', 'F#3', 'A3', 'D4'] },
      { id: 'open-d-minor', label: 'Open D minor', labelKey: 'tuning.openDMinor', strings: ['D2', 'A2', 'D3', 'F3', 'A3', 'D4'] },
      { id: 'open-g', label: 'Open G', strings: ['D2', 'G2', 'D3', 'G3', 'B3', 'D4'] },
      { id: 'open-e', label: 'Open E', strings: ['E2', 'B2', 'E3', 'G#3', 'B3', 'E4'] },
      { id: 'open-a', label: 'Open A', strings: ['E2', 'A2', 'E3', 'A3', 'C#4', 'E4'] },
      { id: 'open-c', label: 'Open C', strings: ['C2', 'G2', 'C3', 'G3', 'C4', 'E4'] },
      { id: 'dadgad', label: 'DADGAD', strings: ['D2', 'A2', 'D3', 'G3', 'A3', 'D4'] },
      { id: 'new-standard', label: 'New standard', labelKey: 'tuning.newStandard', strings: ['C2', 'G2', 'D3', 'A3', 'E4', 'G4'] }
    ]
  },
  {
    id: 'guitar7',
    labelKey: 'tuner.instrument.guitar7',
    icon: 'mdi:guitar-electric',
    tunings: [
      { id: 'standard', label: 'Standard', labelKey: 'tuning.standard', strings: ['B1', 'E2', 'A2', 'D3', 'G3', 'B3', 'E4'] },
      { id: 'drop-a', label: 'Drop A', strings: ['A1', 'E2', 'A2', 'D3', 'G3', 'B3', 'E4'] },
      { id: 'half-step-down', label: 'Half-step down', labelKey: 'tuning.halfStepDown', strings: ['Bb1', 'Eb2', 'Ab2', 'Db3', 'Gb3', 'Bb3', 'Eb4'] }
    ]
  },
  {
    id: 'guitar12',
    labelKey: 'tuner.instrument.guitar12',
    icon: 'mdi:guitar-acoustic',
    tunings: [
      {
        id: 'standard',
        label: 'Standard',
        labelKey: 'tuning.standard',
        strings: ['E2', 'E3', 'A2', 'A3', 'D3', 'D4', 'G3', 'G4', 'B3', 'B3', 'E4', 'E4']
      }
    ]
  },
  {
    id: 'bass',
    labelKey: 'tuner.instrument.bass',
    icon: 'mdi:music-clef-bass',
    tunings: [
      { id: 'standard', label: 'Standard', labelKey: 'tuning.standard', strings: ['E1', 'A1', 'D2', 'G2'] },
      { id: 'drop-d', label: 'Drop D', strings: ['D1', 'A1', 'D2', 'G2'] },
      { id: 'half-step-down', label: 'Half-step down', labelKey: 'tuning.halfStepDown', strings: ['Eb1', 'Ab1', 'Db2', 'Gb2'] },
      { id: 'whole-step-down', label: 'Whole-step down', labelKey: 'tuning.wholeStepDown', strings: ['D1', 'G1', 'C2', 'F2'] },
      { id: 'tenor', label: 'Tenor', labelKey: 'tuning.tenor', strings: ['A1', 'D2', 'G2', 'C3'] }
    ]
  },
  {
    id: 'bass5',
    labelKey: 'tuner.instrument.bass5',
    icon: 'mdi:music-clef-bass',
    tunings: [
      { id: 'standard', label: 'Standard', labelKey: 'tuning.standard', strings: ['B0', 'E1', 'A1', 'D2', 'G2'] },
      { id: 'tenor', label: 'Tenor', labelKey: 'tuning.tenor', strings: ['E1', 'A1', 'D2', 'G2', 'C3'] },
      { id: 'drop-a', label: 'Drop A', strings: ['A0', 'E1', 'A1', 'D2', 'G2'] }
    ]
  },
  {
    id: 'bass6',
    labelKey: 'tuner.instrument.bass6',
    icon: 'mdi:music-clef-bass',
    tunings: [
      { id: 'standard', label: 'Standard', labelKey: 'tuning.standard', strings: ['B0', 'E1', 'A1', 'D2', 'G2', 'C3'] }
    ]
  },
  {
    id: 'ukulele',
    labelKey: 'tuner.instrument.ukulele',
    icon: 'mdi:guitar-acoustic',
    tunings: [
      { id: 'standard', label: 'Standard', labelKey: 'tuning.standard', strings: ['G4', 'C4', 'E4', 'A4'] },
      { id: 'low-g', label: 'Low G', labelKey: 'tuning.lowG', strings: ['G3', 'C4', 'E4', 'A4'] },
      { id: 'baritone', label: 'Baritone', labelKey: 'tuning.baritone', strings: ['D3', 'G3', 'B3', 'E4'] },
      { id: 'd-tuning', label: 'D tuning', labelKey: 'tuning.dTuning', strings: ['A4', 'D4', 'F#4', 'B4'] }
    ]
  },
  {
    id: 'mandolin',
    labelKey: 'tuner.instrument.mandolin',
    icon: 'mdi:guitar-acoustic',
    tunings: [
      { id: 'standard', label: 'Standard', labelKey: 'tuning.standard', strings: ['G3', 'D4', 'A4', 'E5'] },
      { id: 'open-g', label: 'Open G', strings: ['G3', 'D4', 'G4', 'D5'] }
    ]
  },
  {
    id: 'banjo',
    labelKey: 'tuner.instrument.banjo',
    icon: 'mdi:banjo',
    tunings: [
      { id: 'open-g', label: 'Open G', strings: ['G4', 'D3', 'G3', 'B3', 'D4'] },
      { id: 'double-c', label: 'Double C', strings: ['G4', 'C3', 'G3', 'C4', 'D4'] },
      { id: 'drop-c', label: 'Drop C', strings: ['G4', 'C3', 'G3', 'B3', 'D4'] },
      { id: 'open-d', label: 'Open D', strings: ['F#4', 'D3', 'F#3', 'A3', 'D4'] }
    ]
  },
  {
    id: 'violin',
    labelKey: 'tuner.instrument.violin',
    icon: 'mdi:violin',
    tunings: [{ id: 'standard', label: 'Standard', labelKey: 'tuning.standard', strings: ['G3', 'D4', 'A4', 'E5'] }]
  },
  {
    id: 'viola',
    labelKey: 'tuner.instrument.viola',
    icon: 'mdi:violin',
    tunings: [{ id: 'standard', label: 'Standard', labelKey: 'tuning.standard', strings: ['C3', 'G3', 'D4', 'A4'] }]
  },
  {
    id: 'cello',
    labelKey: 'tuner.instrument.cello',
    icon: 'mdi:violin',
    tunings: [{ id: 'standard', label: 'Standard', labelKey: 'tuning.standard', strings: ['C2', 'G2', 'D3', 'A3'] }]
  }
];

/** Concert-pitch calibration, the range every hardware tuner offers. */
export const A4_VALUES = Array.from({ length: 52 }, (_, i) => 415 + i);
