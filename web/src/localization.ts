import { computed, ref } from 'vue';

export type Locale = 'en' | 'uk';

const LOCALE_STORAGE_KEY = 'clickband-locale';

const EN_MESSAGES = {
  'mode.label': 'Site mode',
  'mode.metronome': 'Metronome',
  'mode.tuner': 'Tuner',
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
  'tuner.eyebrow': 'Tuner',
  'tuner.chromaticTitle': 'Chromatic',
  'tuner.chromaticHint': 'Any note, measured against the nearest semitone.',
  'tuner.waiting': 'Listening…',
  'tuner.hz': '{value} Hz',
  'tuner.level': 'Input level',
  'tuner.gaugeLabel': '{note}, {cents} cents',
  'tuner.selectString': 'Lock onto {note} — {hz} Hz',
  'tuner.instrument': 'Instrument',
  'tuner.tuning': 'Tuning',
  'tuner.reference': 'Reference',
  'tuner.referenceUnit': 'Hz A4',
  'tuner.startListening': 'Open the microphone',
  'tuner.stopListening': 'Close the microphone',
  'tuner.autoDetect': 'Auto: whichever string you play is the one measured',
  'tuner.backToAuto': 'Back to automatic string detection',
  'tuner.chromaticOn': 'Chromatic mode on',
  'tuner.chromaticOff': 'Switch to chromatic mode',
  'tuner.playReference': 'Sound the target note',
  'tuner.micDenied':
    'No microphone reached the tuner. Allow microphone access for this site, then open it again.',
  'tuner.unsupported': 'This browser cannot open a microphone for the tuner.',
  'tuner.metronomeHint':
    'The metronome is clicking into the microphone. Headphones or vibration will steady the reading.',
  'tuner.instrument.guitar': 'Guitar',
  'tuner.instrument.guitar7': '7-string guitar',
  'tuner.instrument.guitar12': '12-string guitar',
  'tuner.instrument.bass': 'Bass',
  'tuner.instrument.bass5': '5-string bass',
  'tuner.instrument.bass6': '6-string bass',
  'tuner.instrument.ukulele': 'Ukulele',
  'tuner.instrument.mandolin': 'Mandolin',
  'tuner.instrument.banjo': 'Banjo',
  'tuner.instrument.violin': 'Violin',
  'tuner.instrument.viola': 'Viola',
  'tuner.instrument.cello': 'Cello',
  'tuning.standard': 'Standard',
  'tuning.halfStepDown': 'Half-step down',
  'tuning.wholeStepDown': 'Whole-step down',
  'tuning.doubleDropD': 'Double drop D',
  'tuning.openDMinor': 'Open D minor',
  'tuning.newStandard': 'New standard',
  'tuning.tenor': 'Tenor',
  'tuning.lowG': 'Low G',
  'tuning.baritone': 'Baritone',
  'tuning.dTuning': 'D tuning',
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
  'audio.enablePrompt': 'Sound is on, but the browser is waiting for a tap. Tap anywhere to hear the metronome.',
  'stream.start': 'Choose an audio input and stream it to the room',
  'stream.stop': 'Stop streaming',
  'stream.busy': '{name} is streaming',
  'stream.busyUnknown': 'Another device is streaming',
  'inputModal.eyebrow': 'Audio source',
  'inputModal.title': 'What should the room hear?',
  'inputModal.hint':
    'Every input your system exposes is listed — a built-in microphone, an audio interface, or a mixer connected over USB. Pick the one carrying the band.',
  'inputModal.empty': 'No audio inputs were found on this device.',
  'inputModal.defaultDevice': 'System default input',
  'inputModal.unnamedDevice': 'Unnamed input',
  'inputModal.cancel': 'Cancel',
  'stream.from': 'Live from {name}',
  'stream.latency': '{ms} ms behind',
  'stream.pathLocal': 'Local network',
  'stream.pathRouted': 'Routed',
  'stream.unsupported': 'This browser cannot capture or stream audio.',
  'stream.captureDenied':
    'No audio input was available. Allow microphone access, then choose the mixer or interface as the input device.',
  'stream.slotTaken': 'Somebody else is already streaming into this room.',
  'stream.playbackBlocked': 'Tap anywhere to start playing the room stream.',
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
    'mode.label': 'Режим сайта',
    'mode.metronome': 'Метроном',
    'mode.tuner': 'Тюнер',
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
    'tuner.eyebrow': 'Тюнер',
    'tuner.chromaticTitle': 'Хроматичний',
    'tuner.chromaticHint': 'Будь-яка нота — вимірюється до найближчого півтону.',
    'tuner.waiting': 'Слухаю…',
    'tuner.hz': '{value} Гц',
    'tuner.level': 'Рівень сигналу',
    'tuner.gaugeLabel': '{note}, {cents} центів',
    'tuner.selectString': 'Зафіксувати {note} — {hz} Гц',
    'tuner.instrument': 'Інструмент',
    'tuner.tuning': 'Стрій',
    'tuner.reference': 'Еталон',
    'tuner.referenceUnit': 'Гц A4',
    'tuner.startListening': 'Увімкнути мікрофон',
    'tuner.stopListening': 'Вимкнути мікрофон',
    'tuner.autoDetect': 'Авто: вимірюється та струна, яку ви зіграли',
    'tuner.backToAuto': 'Повернутися до автовизначення струни',
    'tuner.chromaticOn': 'Хроматичний режим увімкнено',
    'tuner.chromaticOff': 'Перейти в хроматичний режим',
    'tuner.playReference': 'Відтворити еталонну ноту',
    'tuner.micDenied':
      'Тюнер не отримав мікрофон. Дозвольте доступ до мікрофона для цього сайта і відкрийте його знову.',
    'tuner.unsupported': 'Цей браузер не може відкрити мікрофон для тюнера.',
    'tuner.metronomeHint':
      'Метроном клацає в мікрофон. Навушники або вібрація зроблять показання стабільнішими.',
    'tuner.instrument.guitar': 'Гітара',
    'tuner.instrument.guitar7': '7-струнна гітара',
    'tuner.instrument.guitar12': '12-струнна гітара',
    'tuner.instrument.bass': 'Бас-гітара',
    'tuner.instrument.bass5': '5-струнний бас',
    'tuner.instrument.bass6': '6-струнний бас',
    'tuner.instrument.ukulele': 'Укулеле',
    'tuner.instrument.mandolin': 'Мандоліна',
    'tuner.instrument.banjo': 'Банджо',
    'tuner.instrument.violin': 'Скрипка',
    'tuner.instrument.viola': 'Альт',
    'tuner.instrument.cello': 'Віолончель',
    'tuning.standard': 'Стандартний',
    'tuning.halfStepDown': 'На півтону нижче',
    'tuning.wholeStepDown': 'На тон нижче',
    'tuning.doubleDropD': 'Подвійний drop D',
    'tuning.openDMinor': 'Open D мінор',
    'tuning.newStandard': 'Новий стандартний',
    'tuning.tenor': 'Теноровий',
    'tuning.lowG': 'Low G',
    'tuning.baritone': 'Баритон',
    'tuning.dTuning': 'Стрій D',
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
    'audio.enablePrompt': 'Звук увімкнено, але браузер чекає на дотик. Торкніться будь-де, щоб почути метроном.',
    'stream.start': 'Транслювати аудіовхід цього пристрою в кімнату',
    'stream.stop': 'Зупинити трансляцію',
    'stream.busy': '{name} веде трансляцію',
    'stream.busyUnknown': 'Інший пристрій веде трансляцію',
    'inputModal.eyebrow': 'Джерело звуку',
    'inputModal.title': 'Що має чути кімната?',
    'inputModal.hint':
      'Показані всі входи, які бачить система — вбудований мікрофон, аудіоінтерфейс або мікшер, під’єднаний через USB. Оберіть той, яким іде гурт.',
    'inputModal.empty': 'На цьому пристрої не знайдено аудіовходів.',
    'inputModal.defaultDevice': 'Типовий вхід системи',
    'inputModal.unnamedDevice': 'Вхід без назви',
    'inputModal.cancel': 'Скасувати',
    'stream.from': 'Живий звук від {name}',
    'stream.latency': 'затримка {ms} мс',
    'stream.pathLocal': 'Локальна мережа',
    'stream.pathRouted': 'Через маршрутизатор',
    'stream.unsupported': 'Цей браузер не вміє захоплювати та транслювати звук.',
    'stream.captureDenied':
      'Аудіовхід недоступний. Дозвольте доступ до мікрофона й оберіть мікшер як вхідний пристрій.',
    'stream.slotTaken': 'Хтось інший уже транслює в цю кімнату.',
    'stream.playbackBlocked': 'Торкніться екрана, щоб увімкнути трансляцію.',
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
