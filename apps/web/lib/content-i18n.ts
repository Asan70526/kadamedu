import type { Locale } from './i18n';
import type { Course, FaqItem, Program } from './types';

interface CourseTranslation {
  title: string;
  shortDescription: string;
  description: string;
}

const COURSE_TRANSLATIONS: Record<string, CourseTranslation> = {
  'mentalnaya-arifmetika': {
    title: 'Ментальды арифметика',
    shortDescription:
      'Санау, зейін және есте сақтауды абакус пен логикалық есептер арқылы дамыту.',
    description:
      'Сабақтар абакустан ауызша санауға біртіндеп көшуге құрылған. Бала зейінін, есте сақтауын және ақпаратты өңдеу жылдамдығын жаттықтырады. Нақты жас топтары мен кестені филиалда нақтылаңыз.',
  },
  robototehnika: {
    title: 'Робототехника',
    shortDescription:
      'Роботтарды құрастыру және бағдарламалау: механикадан алғашқы алгоритмдерге дейін.',
    description:
      'Бала модель құрастырып, командада жұмыс істеуді үйренетін және роботтың әрекетін бағдарламалайтын практикалық сабақтар. Бағыт инженерия және алгоритмдік ойлау негіздерімен таныстырады.',
  },
  'angliyskiy-yazyk': {
    title: 'Ағылшын тілі',
    shortDescription:
      'Шағын топтарда сөйлеу практикасына баса назар аударылған ағылшын тілі.',
    description:
      'Бағдарлама тірі қарым-қатынас, ойындар және жобалық тапсырмаларға құрылған. Деңгей мен топ қысқа тестілеуден кейін таңдалады.',
  },
  'podgotovka-k-shkole': {
    title: 'Мектепке дайындық',
    shortDescription:
      'Болашақ бірінші сынып оқушыларына оқу, жазу, санау және өз бетінше оқу дағдылары.',
    description:
      'Курс мектеп форматына жұмсақ бейімделуге көмектеседі: бала тапсырманы тыңдауды, оны аяғына дейін орындауды және топта жұмыс істеуді үйренеді.',
  },
  programmirovanie: {
    title: 'Бағдарламалау',
    shortDescription: 'Визуалды орталар мен шағын жобалар арқылы кодтауға алғашқы қадамдар.',
    description:
      'Балалар ойындар мен анимациялар жасайды, біртіндеп блоктық бағдарламалаудан мәтіндік бағдарламалауға көшеді. Негізгі нәтиже — тапсырманы қадамдарға бөлу және шешімді тексеру дағдысы.',
  },
  shahmaty: {
    title: 'Шахмат',
    shortDescription: 'Логика, стратегиялық ойлау және шешім қабылдау дағдысы.',
    description:
      'Сабақтар теория, партияларды талдау және ойын практикасын ұштастырады. Жаңадан бастаушыларға да, бастапқы тәжірибесі бар балаларға да жарайды.',
  },
};

interface ProgramTranslation {
  title: string;
  description: string;
}

const PROGRAM_TRANSLATIONS: Record<string, ProgramTranslation> = {
  'mentalnaya-arifmetika-bazovyy-uroven': {
    title: 'Ментальды арифметика — базалық деңгей',
    description:
      'Бірінші саты: абакуспен танысу, қарапайым амалдар, зейінді жаттықтыру. Ұзақтығы мен кестесі филиалмен келісіледі.',
  },
  'robototehnika-startovyy-modul': {
    title: 'Робототехника — бастапқы модуль',
    description:
      'Қарапайым модельдерді құрастыру және алғашқы бағдарламалар. Дайындығы жоқ балаларға қолайлы.',
  },
  'angliyskiy-yazyk-obschiy-kurs': {
    title: 'Ағылшын тілі — жалпы курс',
    description:
      'Сөйлеу дағдыларын, тыңдауды және грамматиканы дамыту. Топ деңгей бойынша құрылады.',
  },
  'podgotovka-k-shkole-godovoy-kurs': {
    title: 'Мектепке дайындық — жылдық курс',
    description: 'Кешенді дайындық: оқу, жазу, санау, зейін және оқу дағдылары.',
  },
  'programmirovanie-pervyy-god': {
    title: 'Бағдарламалау — бірінші жыл',
    description: 'Визуалды бағдарламалау, логика негіздері және алғашқы жеке жобалар.',
  },
  'shahmaty-nachinayuschie': {
    title: 'Шахмат — жаңадан бастаушылар',
    description:
      'Ережелер, базалық тактикалар және жаттықтырушы басшылығымен ойын практикасы.',
  },
};

const FAQ_TRANSLATIONS: Record<string, { question: string; answer: string }> = {
  'Как записаться на пробное занятие?': {
    question: 'Танысу сабағына қалай жазылуға болады?',
    answer:
      'Сайтта өтінім қалдырыңыз немесе мессенджерге жазыңыз. Менеджер сізбен хабарласып, баланың жасын нақтылап, қолайлы топты таңдайды.',
  },
  'С какого возраста можно начать обучение?': {
    question: 'Оқуды қанша жастан бастауға болады?',
    answer:
      'Жас бағытқа байланысты: кейбір бағдарламалар 5 жастан, басқалары 7–8 жастан басталады. Өзекті жас топтары бағыт карточкасында көрсетілген.',
  },
  'Сколько стоит обучение?': {
    question: 'Оқу қанша тұрады?',
    answer:
      'Баға бағытқа, филиалға және сабақ форматына байланысты. Нақты бағаны менеджер кеңестен кейін хабарлайды — біз ескірген тарифтерді жарияламаймыз.',
  },
  'Можно ли заниматься онлайн?': {
    question: 'Онлайн оқуға бола ма?',
    answer:
      'Формат нақты бағдарламаға байланысты. Таңдалған бағыт үшін онлайн форматтың қолжетімділігін менеджерден нақтылаңыз.',
  },
  'Где находятся филиалы?': {
    question: 'Филиалдар қайда орналасқан?',
    answer:
      'Мекенжайлар, телефондар және жұмыс кестесі «Филиалдар» бөлімінде көрсетілген. Біз расталмаған деректерді әдейі жарияламаймыз — өзекті ақпаратты менеджер растайды.',
  },
  'Что нужно взять на первое занятие?': {
    question: 'Бірінші сабаққа не алу керек?',
    answer:
      'Ыңғайлы киім, ауыспалы аяқ киім және жақсы көңіл-күй. Егер бағытқа арнайы материалдар қажет болса, менеджер алдын ала ескертеді.',
  },
};

const CATEGORY_TRANSLATIONS: Record<string, string> = {
  Запись: 'Жазылу',
  Обучение: 'Оқу',
  Оплата: 'Төлем',
  Формат: 'Формат',
  Филиалы: 'Филиалдар',
};

const COURSE_TRANSLATIONS_EN: Record<string, CourseTranslation> = {
  'mentalnaya-arifmetika': {
    title: 'Mental arithmetic',
    shortDescription: 'Counting, focus and memory through abacus work and logic tasks.',
    description:
      'Classes move gradually from the abacus to mental calculation. Children train attention, memory and processing speed. Exact age groups and timetable are confirmed at the branch.',
  },
  robototehnika: {
    title: 'Robotics',
    shortDescription: 'Building and programming robots: from mechanics to first algorithms.',
    description:
      'Hands-on classes where a child assembles models, works in a team and programmes robot behaviour. The direction introduces engineering and algorithmic thinking.',
  },
  'angliyskiy-yazyk': {
    title: 'English',
    shortDescription: 'Spoken English in small groups with a focus on practice.',
    description:
      'The programme is built around live communication, games and project tasks. Level and group are chosen after a short placement check.',
  },
  'podgotovka-k-shkole': {
    title: 'School preparation',
    shortDescription: 'Reading, writing, counting and study skills for future first-graders.',
    description:
      'The course helps children adapt to a school format: listening to a task, finishing it and working in a group.',
  },
  programmirovanie: {
    title: 'Programming',
    shortDescription: 'First steps in code through visual environments and small projects.',
    description:
      'Children create games and animations, moving from block-based to text programming. The main outcome is breaking a task into steps and checking the solution.',
  },
  shahmaty: {
    title: 'Chess',
    shortDescription: 'Logic, strategic thinking and decision-making.',
    description:
      'Classes combine theory, game analysis and practice. Suitable for beginners and children with some experience.',
  },
};

const PROGRAM_TRANSLATIONS_EN: Record<string, ProgramTranslation> = {
  'mentalnaya-arifmetika-bazovyy-uroven': {
    title: 'Mental arithmetic — foundation',
    description:
      'First stage: introduction to the abacus, simple operations, attention training. Duration and timetable are agreed with the branch.',
  },
  'robototehnika-startovyy-modul': {
    title: 'Robotics — starter module',
    description: 'Building basic models and first programmes. Suitable for children with no prior experience.',
  },
  'angliyskiy-yazyk-obschiy-kurs': {
    title: 'English — general course',
    description: 'Speaking, listening and grammar. Groups are formed by level.',
  },
  'podgotovka-k-shkole-godovoy-kurs': {
    title: 'School preparation — yearly course',
    description: 'A combined programme: reading, writing, counting, attention and study skills.',
  },
  'programmirovanie-pervyy-god': {
    title: 'Programming — year one',
    description: 'Visual programming, logic basics and first personal projects.',
  },
  'shahmaty-nachinayuschie': {
    title: 'Chess — beginners',
    description: 'Rules, basic tactics and practice under a coach.',
  },
};

const FAQ_TRANSLATIONS_EN: Record<string, { question: string; answer: string }> = {
  'Как записаться на пробное занятие?': {
    question: 'How do I book a trial class?',
    answer:
      'Leave a request on the website or message us. A manager will contact you, confirm the child’s age and suggest a suitable group.',
  },
  'С какого возраста можно начать обучение?': {
    question: 'From what age can a child start?',
    answer:
      'It depends on the direction: some programmes start at 5, others at 7–8. Current age ranges are shown on each direction card.',
  },
  'Сколько стоит обучение?': {
    question: 'How much does it cost?',
    answer:
      'Fees depend on the direction, branch and format. A manager will confirm the current price after a consultation — we do not publish outdated rates.',
  },
  'Можно ли заниматься онлайн?': {
    question: 'Can we study online?',
    answer:
      'The format depends on the programme. Ask a manager whether an online option is available for the chosen direction.',
  },
  'Где находятся филиалы?': {
    question: 'Where are the branches?',
    answer:
      'Addresses, phone numbers and hours are listed in the Branches section. We do not publish unverified data — a manager confirms current details.',
  },
  'Что нужно взять на первое занятие?': {
    question: 'What should we bring to the first class?',
    answer:
      'Comfortable clothes, a change of shoes and a good mood. If a direction needs special materials, a manager will tell you in advance.',
  },
};

const CATEGORY_TRANSLATIONS_EN: Record<string, string> = {
  Запись: 'Enrolment',
  Обучение: 'Learning',
  Оплата: 'Fees',
  Формат: 'Format',
  Филиалы: 'Branches',
};

export function localizeCourse(course: Course, locale: Locale): Course {
  if (locale === 'ru') return course;
  const translation = (locale === 'en' ? COURSE_TRANSLATIONS_EN : COURSE_TRANSLATIONS)[course.slug];
  if (!translation) return course;
  return { ...course, ...translation };
}

export function localizeProgram(program: Program, locale: Locale): Program {
  if (locale === 'ru') return program;
  const translation = (locale === 'en' ? PROGRAM_TRANSLATIONS_EN : PROGRAM_TRANSLATIONS)[program.slug];
  if (!translation) return program;
  return { ...program, ...translation };
}

export function localizeFaq(item: FaqItem, locale: Locale): FaqItem {
  if (locale === 'ru') return item;
  const translation = (locale === 'en' ? FAQ_TRANSLATIONS_EN : FAQ_TRANSLATIONS)[item.question];
  const categoryMap = locale === 'en' ? CATEGORY_TRANSLATIONS_EN : CATEGORY_TRANSLATIONS;
  const category = categoryMap[item.category] ?? item.category;
  return translation ? { ...item, ...translation, category } : { ...item, category };
}

export function localizeBranchName(name: string, locale: Locale): string {
  if (locale === 'ru') return name;
  if (locale === 'en') {
    return name.replace(/^Филиал\s*№\s*/i, 'Branch #').replace(/^Филиал\s+/i, 'Branch ');
  }
  return name.replace(/^Филиал\s*№\s*/i, '№').replace(/^Филиал\s+/i, '') + ' филиал';
}
