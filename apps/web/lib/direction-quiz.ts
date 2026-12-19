/**
 * Client-side direction matcher. Scores only existing course slugs.
 * Answers are not persisted and must not collect child PII.
 */

export type QuizOption = {
  id: string;
  label: Record<'ru' | 'kk' | 'en', string>;
  weights: Record<string, number>;
};

export type QuizQuestion = {
  id: string;
  prompt: Record<'ru' | 'kk' | 'en', string>;
  options: QuizOption[];
};

export const DIRECTION_QUIZ: QuizQuestion[] = [
  {
    id: 'age',
    prompt: {
      ru: 'Сколько лет ребёнку?',
      kk: 'Баланың жасы қанша?',
      en: 'How old is the child?',
    },
    options: [
      {
        id: '5-7',
        label: { ru: '5–7 лет', kk: '5–7 жас', en: '5–7 years' },
        weights: {
          'podgotovka-k-shkole': 4,
          'mentalnaya-arifmetika': 3,
          'angliyskiy-yazyk': 2,
          shahmaty: 1,
        },
      },
      {
        id: '8-12',
        label: { ru: '8–12 лет', kk: '8–12 жас', en: '8–12 years' },
        weights: {
          'mentalnaya-arifmetika': 3,
          'angliyskiy-yazyk': 3,
          programmirovanie: 2,
          informatika: 2,
          shahmaty: 2,
        },
      },
      {
        id: '13-17',
        label: { ru: '13–17 лет', kk: '13–17 жас', en: '13–17 years' },
        weights: {
          programmirovanie: 4,
          'angliyskiy-yazyk': 3,
          informatika: 2,
          shahmaty: 1,
        },
      },
    ],
  },
  {
    id: 'interest',
    prompt: {
      ru: 'Что больше интересует ребёнка?',
      kk: 'Баланы не қызықтырады?',
      en: 'What interests the child most?',
    },
    options: [
      {
        id: 'numbers',
        label: { ru: 'Счёт и концентрация', kk: 'Санау және зейін', en: 'Counting and focus' },
        weights: { 'mentalnaya-arifmetika': 5, shahmaty: 1 },
      },
      {
        id: 'language',
        label: { ru: 'Язык и общение', kk: 'Тіл және қарым-қатынас', en: 'Language and speaking' },
        weights: { 'angliyskiy-yazyk': 5 },
      },
      {
        id: 'digital',
        label: { ru: 'Компьютер и технологии', kk: 'Компьютер және технология', en: 'Computers and tech' },
        weights: { informatika: 4, programmirovanie: 4 },
      },
      {
        id: 'logic',
        label: { ru: 'Логика и стратегии', kk: 'Логика және стратегия', en: 'Logic and strategy' },
        weights: { shahmaty: 5, programmirovanie: 2 },
      },
      {
        id: 'school',
        label: { ru: 'Подготовка к школе', kk: 'Мектепке дайындық', en: 'School readiness' },
        weights: { 'podgotovka-k-shkole': 5, 'mentalnaya-arifmetika': 1 },
      },
    ],
  },
  {
    id: 'skills',
    prompt: {
      ru: 'Какой навык хочется развить в первую очередь?',
      kk: 'Қандай дағдыны бірінші дамытқыңыз келеді?',
      en: 'Which skill should come first?',
    },
    options: [
      {
        id: 'memory',
        label: { ru: 'Память и внимание', kk: 'Жад пен зейін', en: 'Memory and attention' },
        weights: { 'mentalnaya-arifmetika': 4, shahmaty: 2 },
      },
      {
        id: 'speech',
        label: { ru: 'Разговорный английский', kk: 'Сөйлеу ағылшын тілі', en: 'Spoken English' },
        weights: { 'angliyskiy-yazyk': 5 },
      },
      {
        id: 'code',
        label: { ru: 'Создание проектов и код', kk: 'Жобалар мен код', en: 'Projects and code' },
        weights: { programmirovanie: 5, informatika: 2 },
      },
      {
        id: 'literacy',
        label: { ru: 'Чтение, письмо, счёт', kk: 'Оқу, жазу, санау', en: 'Reading, writing, maths' },
        weights: { 'podgotovka-k-shkole': 5 },
      },
      {
        id: 'pc',
        label: { ru: 'Уверенная работа за ПК', kk: 'ПК-мен сенімді жұмыс', en: 'Confident PC skills' },
        weights: { informatika: 5, programmirovanie: 1 },
      },
    ],
  },
  {
    id: 'format',
    prompt: {
      ru: 'Какой формат ближе?',
      kk: 'Қандай формат қолайлы?',
      en: 'Which format fits better?',
    },
    options: [
      {
        id: 'practice',
        label: { ru: 'Практика и игры', kk: 'Тәжірибе және ойын', en: 'Practice and games' },
        weights: {
          'angliyskiy-yazyk': 2,
          shahmaty: 2,
          programmirovanie: 2,
          'mentalnaya-arifmetika': 1,
        },
      },
      {
        id: 'projects',
        label: { ru: 'Свои мини-проекты', kk: 'Өз мини-жобалары', en: 'Own mini-projects' },
        weights: { programmirovanie: 4, informatika: 2 },
      },
      {
        id: 'foundation',
        label: { ru: 'База для школы', kk: 'Мектепке база', en: 'School foundation' },
        weights: { 'podgotovka-k-shkole': 4, 'mentalnaya-arifmetika': 2 },
      },
    ],
  },
  {
    id: 'experience',
    prompt: {
      ru: 'Есть ли опыт по выбранной теме?',
      kk: 'Таңдалған тақырыпта тәжірибе бар ма?',
      en: 'Is there prior experience in the topic?',
    },
    options: [
      {
        id: 'none',
        label: { ru: 'Почти нет', kk: 'Жоқтың қасы', en: 'Almost none' },
        weights: {
          informatika: 2,
          'podgotovka-k-shkole': 2,
          'angliyskiy-yazyk': 1,
          'mentalnaya-arifmetika': 1,
        },
      },
      {
        id: 'some',
        label: { ru: 'Немного пробовали', kk: 'Аздап байқап көрген', en: 'Tried a little' },
        weights: {
          'angliyskiy-yazyk': 2,
          programmirovanie: 2,
          shahmaty: 2,
          'mentalnaya-arifmetika': 1,
        },
      },
      {
        id: 'active',
        label: { ru: 'Уже занимаются', kk: 'Қазір оқып жүр', en: 'Already studying' },
        weights: {
          programmirovanie: 2,
          'angliyskiy-yazyk': 2,
          shahmaty: 2,
        },
      },
    ],
  },
  {
    id: 'branch',
    prompt: {
      ru: 'Какой филиал удобнее?',
      kk: 'Қай филиал ыңғайлы?',
      en: 'Which branch is more convenient?',
    },
    options: [
      {
        id: 'stepnoy',
        label: { ru: 'Степной-4', kk: 'Степной-4', en: 'Stepnoy-4' },
        weights: {},
      },
      {
        id: 'karbysheva',
        label: { ru: 'Карбышева', kk: 'Карбышева', en: 'Karbysheva' },
        weights: {},
      },
      {
        id: 'any',
        label: { ru: 'Пока не важно', kk: 'Әзірге маңызды емес', en: 'Not important yet' },
        weights: {},
      },
    ],
  },
];

export function scoreQuizAnswers(
  answers: Record<string, string>,
  availableSlugs: string[],
): Array<{ slug: string; score: number }> {
  const scores = new Map<string, number>();
  for (const slug of availableSlugs) scores.set(slug, 0);

  for (const question of DIRECTION_QUIZ) {
    const optionId = answers[question.id];
    if (!optionId) continue;
    const option = question.options.find((item) => item.id === optionId);
    if (!option) continue;
    for (const [slug, weight] of Object.entries(option.weights)) {
      if (!scores.has(slug)) continue;
      scores.set(slug, (scores.get(slug) ?? 0) + weight);
    }
  }

  return [...scores.entries()]
    .map(([slug, score]) => ({ slug, score }))
    .sort((a, b) => b.score - a.score)
    .filter((item) => item.score > 0)
    .slice(0, 3);
}
