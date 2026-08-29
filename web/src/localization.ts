import { computed, ref } from 'vue';

export type Locale = 'en' | 'uk';

const LOCALE_STORAGE_KEY = 'clickband-locale';

const EN_MESSAGES = {
  'app.tagline': 'Synchronised metronome works',
  'locale.label': 'Language',
  'locale.switchTo': 'Switch to {language}',
  'locale.enLabel': 'English',
  'locale.ukLabel': 'Українська',
  'createRoom.eyebrow': 'Create a room',
  'createRoom.title': 'Start a new session',
  'createRoom.tempoLabel': 'Tempo',
  'createRoom.timeSignatureLabel': 'Time signature',
  'createRoom.submit': 'Create room',
  'joinRoom.eyebrow': 'Join room',
  'joinRoom.title': 'Connect to an invite',
  'joinRoom.roomIdLabel': 'Room ID',
  'joinRoom.roomIdPlaceholder': 'e.g. 12ab34cd',
  'joinRoom.submit': 'Join room',
  'metronome.eyebrow': 'Room',
  'metronome.tempoLabel': 'Tempo',
  'metronome.bpmLabel': 'BPM',
  'metronome.applyChanges': 'Apply changes',
  'metronome.timeSignatureLabel': 'Time signature',
  'metronome.beatsPerBar': 'Beats per bar',
  'metronome.beatUnit': 'Beat unit',
  'metronome.beatLabel': 'Beat {count}',
  'metronome.stateStopped': 'At rest',
  'metronome.start': 'Start',
  'metronome.stop': 'Stop',
  'metronome.soundEnabled': 'Sound enabled',
  'metronome.enableSound': 'Enable sound',
  'metronome.vibrationEnabled': 'Vibration enabled',
  'metronome.enableVibration': 'Enable vibration',
  'metronome.shareRoom': 'Share room',
  'metronome.changeInstrument': 'Change instrument',
  'metronome.leaveRoom': 'Leave room',
  'metronome.emptyState': 'Join or create a room to control the metronome.',
  'metronome.noRoom': 'No room',
  'theme.light': 'Light theme',
  'theme.dark': 'Dark theme',
  'presets.eyebrow': 'Presets',
  'presets.empty': 'Preset {index} — empty',
  'presets.filled': 'Preset {index} — {tempo} BPM, {signature}',
  'presets.holdHint': 'Press an empty knob, dial it in, then approve; hold a stored one to edit or clear',
  'presets.edit': 'Edit preset',
  'presets.clear': 'Clear preset',
  'presets.storeInto': 'Store into preset {index}',
  'participants.eyebrow': 'Participants',
  'participants.joined': 'Joined {time}',
  'participants.empty': 'No one else is here yet.',
  'participants.fallbackInstrument': 'Musician',
  'instrument.bass': 'Bass Guitar',
  'instrument.acoustic': 'Acoustic Guitar',
  'instrument.electric': 'Electric Guitar',
  'instrument.drums': 'Drums',
  'instrument.piano': 'Piano',
  'instrument.synth': 'Synthesizer',
  'instrument.vocal': 'Vocal',
  'instrument.other': 'Other',
  'instrumentModal.eyebrow': 'Who is playing?',
  'instrumentModal.title': 'Select your instrument',
  'instrumentModal.hint': 'This helps other participants know your role.',
  'share.success': 'Invite link copied to clipboard.',
  'share.error': 'Unable to copy link. Copy manually from the address bar.',
  'errors.createRoom': 'Unable to create room.',
  'errors.joinRoom': 'Failed to join room. Check the ID and try again.',
  'audio.enablePrompt': 'Sound requires a user gesture. Tap "Enable sound" to allow audio playback.',
  'vibration.unsupported':
    'This browser cannot vibrate. Safari has no Vibration API, and iOS does not let a web page trigger haptics on a timer, so iPhone and iPad cannot buzz the beat. Chrome or Firefox on Android can.',
  'syncStatus.idle': 'Idle',
  'syncStatus.connecting': 'Connecting…',
  'syncStatus.connected': 'Synced',
  'syncStatus.reconnecting': 'Reconnecting…',
  'syncStatus.disconnected': 'Disconnected',
  'syncStatus.drift': 'drift {value} ms',
  'syncStatus.accuracy': 'accuracy ±{value} ms',
  'syncStatus.driftShort': 'Δ{value} ms',
  'syncStatus.accuracyShort': '±{value} ms'
} as const;

export type TranslationKey = keyof typeof EN_MESSAGES;

type TranslationMap = Record<Locale, Record<TranslationKey, string>>;

const TRANSLATIONS: TranslationMap = {
  en: EN_MESSAGES,
  uk: {
    'app.tagline': 'Синхронний метрономний цех',
    'locale.label': 'Мова',
    'locale.switchTo': 'Перемкнути на {language}',
    'locale.enLabel': 'Англійська',
    'locale.ukLabel': 'Українська',
    'createRoom.eyebrow': 'Створити кімнату',
    'createRoom.title': 'Почати нову сесію',
    'createRoom.tempoLabel': 'Темп',
    'createRoom.timeSignatureLabel': 'Розмір',
    'createRoom.submit': 'Створити',
    'joinRoom.eyebrow': 'Приєднатися',
    'joinRoom.title': 'Підключитися за запрошенням',
    'joinRoom.roomIdLabel': 'ID кімнати',
    'joinRoom.roomIdPlaceholder': 'наприклад, 12ab34cd',
    'joinRoom.submit': 'Увійти',
    'metronome.eyebrow': 'Кімната',
    'metronome.tempoLabel': 'Темп',
    'metronome.bpmLabel': 'BPM',
    'metronome.applyChanges': 'Застосувати зміни',
    'metronome.timeSignatureLabel': 'Розмір',
    'metronome.beatsPerBar': 'Долей у такті',
    'metronome.beatUnit': 'Тривалість долі',
    'metronome.beatLabel': 'Доля {count}',
    'metronome.stateStopped': 'Зупинено',
    'metronome.start': 'Старт',
    'metronome.stop': 'Стоп',
    'metronome.soundEnabled': 'Звук увімкнено',
    'metronome.enableSound': 'Увімкнути звук',
    'metronome.vibrationEnabled': 'Вібрацію увімкнено',
    'metronome.enableVibration': 'Увімкнути вібрацію',
    'metronome.shareRoom': 'Поділитися кімнатою',
    'metronome.changeInstrument': 'Змінити інструмент',
    'metronome.leaveRoom': 'Вийти',
    'metronome.emptyState': 'Приєднайтеся або створіть кімнату, щоб керувати метрономом.',
    'metronome.noRoom': 'Немає кімнати',
    'theme.light': 'Світла тема',
    'theme.dark': 'Темна тема',
    'presets.eyebrow': 'Пресети',
    'presets.empty': 'Пресет {index} — порожній',
    'presets.filled': 'Пресет {index} — {tempo} BPM, {signature}',
    'presets.holdHint': 'Натисни порожню ручку, набери значення й підтверди; утримуй заповнену, щоб змінити чи очистити',
    'presets.edit': 'Змінити пресет',
    'presets.clear': 'Очистити пресет',
    'presets.storeInto': 'Зберегти в пресет {index}',
    'participants.eyebrow': 'Учасники',
    'participants.joined': 'Приєднався {time}',
    'participants.empty': 'Поки що ви тут самі.',
    'participants.fallbackInstrument': 'Музикант',
    'instrument.bass': 'Бас-гітара',
    'instrument.acoustic': 'Акустична гітара',
    'instrument.electric': 'Електрогітара',
    'instrument.drums': 'Барабани',
    'instrument.piano': 'Фортепіано',
    'instrument.synth': 'Синтезатор',
    'instrument.vocal': 'Вокал',
    'instrument.other': 'Інше',
    'instrumentModal.eyebrow': 'Хто грає?',
    'instrumentModal.title': 'Оберіть свій інструмент',
    'instrumentModal.hint': 'Це допоможе іншим учасникам знати вашу роль.',
    'share.success': 'Посилання на запрошення скопійовано.',
    'share.error': 'Не вдалося скопіювати. Скопіюйте вручну з адресного рядка.',
    'errors.createRoom': 'Не вдалося створити кімнату.',
    'errors.joinRoom': 'Не вдалося приєднатися. Перевірте ID і спробуйте ще раз.',
    'audio.enablePrompt': 'Звук вимагає взаємодії. Натисніть «Увімкнути звук», щоб дозволити відтворення.',
    'vibration.unsupported':
      'Цей браузер не вміє вібрувати. Safari не має Vibration API, а iOS не дозволяє вебсторінці вмикати вібрацію за таймером, тому iPhone та iPad не відтворять біт вібрацією. Це можуть Chrome або Firefox на Android.',
    'syncStatus.idle': 'Очікування',
    'syncStatus.connecting': 'Підключення…',
    'syncStatus.connected': 'З`єднано',
    'syncStatus.reconnecting': 'Повторне підключення…',
    'syncStatus.disconnected': 'Відключено',
    'syncStatus.drift': 'дрифт {value} мс',
    'syncStatus.accuracy': 'точність ±{value} мс',
    'syncStatus.driftShort': 'Δ{value} мс',
    'syncStatus.accuracyShort': '±{value} мс'
  }
};

/** Cycle order of the flag button; first entry is the default. */
export const localeOptions = [
  { value: 'en' as Locale, label: EN_MESSAGES['locale.enLabel'], flag: 'circle-flags:us' },
  { value: 'uk' as Locale, label: EN_MESSAGES['locale.ukLabel'], flag: 'circle-flags:ua' }
];

/** Instrument names live under `instrument.<id>` so they can be localized by id. */
export function instrumentNameKey(id: string): TranslationKey {
  return `instrument.${id}` as TranslationKey;
}

const currentLocale = ref<Locale>(resolveStoredLocale());

export function useLocalization() {
  const locale = computed<Locale>({
    get: () => currentLocale.value,
    set: (value) => setLocale(value)
  });

  function setLocale(value: Locale) {
    if (currentLocale.value === value) return;
    currentLocale.value = value;
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, value);
    }
  }

  function t(key: TranslationKey, vars?: Record<string, string | number>) {
    const message = TRANSLATIONS[currentLocale.value]?.[key] ?? EN_MESSAGES[key] ?? key;
    if (!vars) {
      return message;
    }
    return message.replace(/\{(\w+)\}/g, (_, token) =>
      Object.prototype.hasOwnProperty.call(vars, token) ? String(vars[token]) : `{${token}}`
    );
  }

  return {
    locale,
    localeOptions,
    setLocale,
    t
  };
}

function resolveStoredLocale(): Locale {
  if (typeof window === 'undefined') {
    return 'en';
  }
  const stored = window.localStorage.getItem(LOCALE_STORAGE_KEY);
  return stored === 'uk' ? 'uk' : 'en';
}
