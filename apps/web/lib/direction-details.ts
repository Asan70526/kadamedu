import type { Locale } from './i18n';

/**
 * Parent-facing detail for each direction page: what the child gains, how a lesson goes and the
 * questions parents ask most. Deliberately free of numbers the center has not confirmed
 * (lesson length, group size, schedule): those are settled with the manager.
 */
export interface DirectionDetail {
  /** One line that sells the direction to a parent. */
  hook: string;
  /** Who it suits — shown as chips. */
  goodFor: string[];
  /** What the child will be able to do. */
  outcomes: Array<{ title: string; text: string }>;
  /** How a typical lesson goes, in order. */
  lesson: string[];
  faq: Array<{ question: string; answer: string }>;
}

type Details = Record<string, DirectionDetail>;

const RU: Details = {
  'mentalnaya-arifmetika': {
    hook: 'Считает в уме быстрее калькулятора — и становится внимательнее на уроках.',
    goodFor: ['Отвлекается на уроках', 'Трудно даётся математика', 'Хотим развить память'],
    outcomes: [
      { title: 'Быстрый устный счёт', text: 'Складывает и вычитает многозначные числа в уме, без пальцев и черновика.' },
      { title: 'Концентрация', text: 'Дольше удерживает внимание на задаче и меньше отвлекается.' },
      { title: 'Память', text: 'Запоминает больше с первого раза — это помогает и в других предметах.' },
      { title: 'Уверенность', text: 'Видит свой прогресс на каждом занятии и перестаёт бояться математики.' },
    ],
    lesson: ['Разминка для пальцев и внимания', 'Новый приём на абакусе', 'Счёт в уме: от простого к сложному', 'Игра на скорость и итог занятия'],
    faq: [
      { question: 'С какого возраста можно начинать?', answer: 'С 5 лет. Главное — чтобы ребёнок знал цифры. Группу подберём по возрасту и уровню.' },
      { question: 'Не будет ли путаницы со школьной математикой?', answer: 'Нет. Ментальная арифметика тренирует счёт и внимание, а школьные правила остаются прежними — дети просто считают быстрее.' },
      { question: 'Нужно ли покупать абакус?', answer: 'Уточните у менеджера при записи — он расскажет, что нужно к первому занятию.' },
    ],
  },
  informatika: {
    hook: 'Компьютер — инструмент, а не только игры: учимся работать с ним уверенно и безопасно.',
    goodFor: ['Скоро школьная информатика', 'Сидит в телефоне, но не умеет работать на ПК', 'Нужна база для программирования'],
    outcomes: [
      { title: 'Уверенный пользователь ПК', text: 'Понимает, как устроен компьютер, быстро печатает, работает с файлами и папками.' },
      { title: 'Документы и презентации', text: 'Сам оформляет текст и делает презентацию для школьного доклада.' },
      { title: 'Безопасный интернет', text: 'Ищет информацию, отличает обман и знает, что нельзя рассказывать о себе в сети.' },
      { title: 'Готовность к школе', text: 'Спокойно встречает школьную информатику и может перейти в программирование.' },
    ],
    lesson: ['Короткая разминка: слепая печать', 'Новая тема на понятном примере', 'Практика: каждый делает своё задание на ПК', 'Мини-проект и разбор ошибок'],
    faq: [
      { question: 'Нужен ли свой ноутбук?', answer: 'Уточните у менеджера при записи — он подскажет, что взять на занятие.' },
      { question: 'Чем это отличается от программирования?', answer: 'Информатика — это база: работа с компьютером, документами и интернетом. Программирование — следующий шаг, когда ребёнок пишет свои проекты.' },
      { question: 'Ребёнок совсем ничего не умеет — подойдёт?', answer: 'Да, стартовый модуль рассчитан на детей без опыта.' },
    ],
  },
  'angliyskiy-yazyk': {
    hook: 'Не зубрит правила, а говорит: английский, который ребёнок использует.',
    goodFor: ['Есть ваучер OQU', 'Не успевает по английскому в школе', 'Хотим разговорный язык'],
    outcomes: [
      { title: 'Разговорная речь', text: 'Не боится говорить, отвечает на вопросы и рассказывает о себе.' },
      { title: 'Понимание на слух', text: 'Понимает речь учителя, песни и мультфильмы на английском.' },
      { title: 'Словарный запас', text: 'Новые слова закрепляются через игры и диалоги, а не через зубрёжку.' },
      { title: 'Оценки в школе', text: 'Увереннее чувствует себя на уроках английского.' },
    ],
    lesson: ['Приветствие и разговор на английском', 'Новые слова через игру', 'Диалоги в парах', 'Повторение и задание на дом'],
    faq: [
      { question: 'Обучение бесплатное по ваучеру OQU?', answer: 'Да, английский входит в направления, где принимается ваучер OQU. Без ваучера — 20 000 ₸ в месяц.' },
      { question: 'Как понять уровень ребёнка?', answer: 'Перед стартом определим уровень и подберём группу, где ребёнку будет комфортно.' },
      { question: 'В группе дети одного возраста?', answer: 'Да, группы собираем по возрасту и уровню языка.' },
    ],
  },
  'podgotovka-k-shkole': {
    hook: 'В первый класс — без слёз: ребёнок читает, считает и умеет учиться.',
    goodFor: ['Идём в 1 класс', 'Хотим научиться читать', 'Нужна привычка к урокам'],
    outcomes: [
      { title: 'Чтение', text: 'Знает буквы, складывает слоги и читает простые тексты.' },
      { title: 'Счёт', text: 'Считает в пределах первого десятка и решает простые задачи.' },
      { title: 'Письмо', text: 'Правильно держит ручку и готовит руку к прописям.' },
      { title: 'Учебные навыки', text: 'Слушает учителя, выполняет задания и спокойно сидит на уроке.' },
    ],
    lesson: ['Разминка и настрой на урок', 'Буквы и чтение', 'Счёт и логика', 'Подготовка руки к письму'],
    faq: [
      { question: 'С какого возраста?', answer: 'Для детей 5–7 лет, которые готовятся к первому классу.' },
      { question: 'Ребёнок не сидит на месте — справится?', answer: 'Занятия чередуют задания и подвижные паузы, так детям легче привыкнуть к формату урока.' },
      { question: 'Когда лучше начать?', answer: 'Чем раньше до школы, тем спокойнее. Менеджер подскажет ближайшую группу.' },
    ],
  },
  programmirovanie: {
    hook: 'Не просто играет, а создаёт свои игры и проекты.',
    goodFor: ['Есть ваучер OQU', 'Любит компьютерные игры', 'Интересуется, как всё устроено'],
    outcomes: [
      { title: 'Логика и алгоритмы', text: 'Разбивает задачу на шаги и находит ошибки в своём решении.' },
      { title: 'Свои проекты', text: 'Создаёт игры и анимации в визуальной среде, а потом и в коде.' },
      { title: 'Самостоятельность', text: 'Ищет решение сам, а не ждёт подсказки.' },
      { title: 'Шаг к профессии', text: 'Получает базу, с которой можно идти дальше — в серьёзные языки программирования.' },
    ],
    lesson: ['Показываем, что будем создавать', 'Новая идея на простом примере', 'Каждый собирает свой проект', 'Показ проектов и разбор'],
    faq: [
      { question: 'Обучение бесплатное по ваучеру OQU?', answer: 'Да, программирование входит в направления, где принимается ваучер OQU. Без ваучера — 20 000 ₸ в месяц.' },
      { question: 'Нужен ли опыт?', answer: 'Нет. Начинаем с визуальных сред, где программу собирают из блоков.' },
      { question: 'Не будет ли это просто игрой в компьютер?', answer: 'Нет. Ребёнок не играет в чужие игры, а создаёт свои — это совсем другая работа головой.' },
    ],
  },
  shahmaty: {
    hook: 'Учится думать на несколько ходов вперёд — за доской и в жизни.',
    goodFor: ['Импульсивный, торопится', 'Хотим развить логику', 'Любит соревноваться'],
    outcomes: [
      { title: 'Стратегическое мышление', text: 'Продумывает ходы заранее и предвидит последствия.' },
      { title: 'Усидчивость', text: 'Дольше сосредотачивается и доводит дело до конца.' },
      { title: 'Умение проигрывать', text: 'Спокойно относится к ошибкам и учится на них.' },
      { title: 'Логика', text: 'Это помогает в математике и любых задачах, где нужно подумать.' },
    ],
    lesson: ['Разбор задачи дня', 'Новый приём или дебют', 'Партии в парах', 'Разбор ошибок вместе с тренером'],
    faq: [
      { question: 'Ребёнок не умеет играть — подойдёт?', answer: 'Да, группа для начинающих начинает с правил и ходов фигур.' },
      { question: 'Будут ли турниры?', answer: 'Уточните у менеджера — он расскажет, как проходят соревнования внутри группы.' },
      { question: 'С какого возраста?', answer: 'С 6 лет. Группу подберём по возрасту и уровню игры.' },
    ],
  },
};

const KK: Details = {
  'mentalnaya-arifmetika': {
    hook: 'Ойша калькулятордан жылдам санайды — сабақта зейіні де артады.',
    goodFor: ['Сабақта алаңдайды', 'Математика қиын', 'Есте сақтауды дамытқымыз келеді'],
    outcomes: [
      { title: 'Жылдам ауызша санау', text: 'Көп таңбалы сандарды саусақсыз, ойша қосып-азайтады.' },
      { title: 'Зейін', text: 'Тапсырмаға ұзағырақ назар аударады.' },
      { title: 'Есте сақтау', text: 'Бірден көбірек есте сақтайды — бұл басқа пәндерге де көмектеседі.' },
      { title: 'Сенімділік', text: 'Әр сабақта өз жетістігін көріп, математикадан қорықпайды.' },
    ],
    lesson: ['Саусақ пен зейінге жаттығу', 'Абакуста жаңа тәсіл', 'Ойша санау: оңайдан қиынға', 'Жылдамдыққа ойын және қорытынды'],
    faq: [
      { question: 'Нешеден бастауға болады?', answer: '5 жастан. Бала сандарды білсе болғаны. Топты жасы мен деңгейіне қарай таңдаймыз.' },
      { question: 'Абакус сатып алу керек пе?', answer: 'Жазылу кезінде менеджерден нақтылаңыз — алғашқы сабаққа не керегін айтады.' },
    ],
  },
  informatika: {
    hook: 'Компьютер — тек ойын емес, құрал: онымен сенімді әрі қауіпсіз жұмыс істеуді үйренеміз.',
    goodFor: ['Жақында мектепте информатика', 'Телефонды біледі, ДК-ны білмейді', 'Бағдарламалауға негіз керек'],
    outcomes: [
      { title: 'Сенімді ДК қолданушысы', text: 'Компьютер құрылымын түсінеді, жылдам теріп, файлдармен жұмыс істейді.' },
      { title: 'Құжаттар мен презентация', text: 'Мәтінді өзі рәсімдеп, баяндамаға презентация жасайды.' },
      { title: 'Қауіпсіз интернет', text: 'Ақпарат іздейді, алаяқтықты ажыратады.' },
      { title: 'Мектепке дайындық', text: 'Мектеп информатикасына дайын, бағдарламалауға өте алады.' },
    ],
    lesson: ['Қысқа жаттығу: соқыр теру', 'Жаңа тақырып түсінікті мысалмен', 'Практика: әркім өз тапсырмасын орындайды', 'Шағын жоба және қателерді талдау'],
    faq: [
      { question: 'Өз ноутбугі керек пе?', answer: 'Жазылу кезінде менеджерден нақтылаңыз.' },
      { question: 'Бала ештеңе білмесе ше?', answer: 'Бастапқы модуль тәжірибесі жоқ балаларға арналған.' },
    ],
  },
  'angliyskiy-yazyk': {
    hook: 'Ережені жаттамайды, сөйлейді: бала қолданатын ағылшын тілі.',
    goodFor: ['OQU ваучері бар', 'Мектепте ағылшын қиын', 'Сөйлеу тілі керек'],
    outcomes: [
      { title: 'Сөйлеу', text: 'Сөйлеуден қорықпайды, өзі туралы айтады.' },
      { title: 'Тыңдап түсіну', text: 'Мұғалімнің сөзін, ән мен мультфильмдерді түсінеді.' },
      { title: 'Сөздік қор', text: 'Жаңа сөздер ойын мен диалог арқылы бекиді.' },
      { title: 'Мектептегі баға', text: 'Ағылшын сабағында өзін сенімді сезінеді.' },
    ],
    lesson: ['Ағылшынша амандасу және әңгіме', 'Жаңа сөздер ойын арқылы', 'Жұппен диалог', 'Қайталау және үй тапсырмасы'],
    faq: [
      { question: 'OQU ваучерімен тегін бе?', answer: 'Иә, ағылшын тілі OQU ваучері қабылданатын бағыттарға кіреді. Ваучерсіз — айына 20 000 ₸.' },
      { question: 'Баланың деңгейін қалай білеміз?', answer: 'Бастамас бұрын деңгейін анықтап, ыңғайлы топ таңдаймыз.' },
    ],
  },
  'podgotovka-k-shkole': {
    hook: 'Бірінші сыныпқа көз жассыз: бала оқиды, санайды және оқуды біледі.',
    goodFor: ['1-сыныпқа барамыз', 'Оқуды үйренгіміз келеді', 'Сабаққа дағды керек'],
    outcomes: [
      { title: 'Оқу', text: 'Әріптерді біледі, буын құрап, қарапайым мәтін оқиды.' },
      { title: 'Санау', text: 'Онға дейін санап, қарапайым есеп шығарады.' },
      { title: 'Жазу', text: 'Қаламды дұрыс ұстап, қолын жазуға дайындайды.' },
      { title: 'Оқу дағдылары', text: 'Мұғалімді тыңдап, тапсырманы орындайды.' },
    ],
    lesson: ['Жаттығу және сабаққа дайындық', 'Әріптер және оқу', 'Санау және логика', 'Қолды жазуға дайындау'],
    faq: [
      { question: 'Нешеден?', answer: 'Бірінші сыныпқа дайындалып жүрген 5–7 жастағы балаларға.' },
      { question: 'Қашан бастаған дұрыс?', answer: 'Мектепке дейін неғұрлым ерте болса, соғұрлым жақсы. Менеджер жақын топты айтады.' },
    ],
  },
  programmirovanie: {
    hook: 'Тек ойнамайды — өз ойындары мен жобаларын жасайды.',
    goodFor: ['OQU ваучері бар', 'Компьютер ойындарын жақсы көреді', 'Бәрі қалай жасалғанына қызығады'],
    outcomes: [
      { title: 'Логика және алгоритм', text: 'Тапсырманы қадамдарға бөліп, қатесін өзі табады.' },
      { title: 'Өз жобалары', text: 'Визуалды ортада, кейін кодта ойын мен анимация жасайды.' },
      { title: 'Дербестік', text: 'Шешімді өзі іздейді.' },
      { title: 'Мамандыққа қадам', text: 'Күрделі тілдерге өтуге негіз алады.' },
    ],
    lesson: ['Не жасайтынымызды көрсетеміз', 'Жаңа идея қарапайым мысалмен', 'Әркім өз жобасын жасайды', 'Жобаларды көрсету және талдау'],
    faq: [
      { question: 'OQU ваучерімен тегін бе?', answer: 'Иә, бағдарламалау OQU ваучері қабылданатын бағыттарға кіреді. Ваучерсіз — айына 20 000 ₸.' },
      { question: 'Тәжірибе керек пе?', answer: 'Жоқ. Бағдарлама блоктардан құрастырылатын визуалды ортадан бастаймыз.' },
    ],
  },
  shahmaty: {
    hook: 'Бірнеше жүріс алға ойлауды үйренеді — тақтада да, өмірде де.',
    goodFor: ['Асығыс, ұстамсыз', 'Логиканы дамытқымыз келеді', 'Жарысқанды жақсы көреді'],
    outcomes: [
      { title: 'Стратегиялық ойлау', text: 'Жүрістерді алдын ала ойлайды.' },
      { title: 'Табандылық', text: 'Ұзағырақ зейін қойып, ісін аяқтайды.' },
      { title: 'Жеңіле білу', text: 'Қатеге сабырмен қарап, одан үйренеді.' },
      { title: 'Логика', text: 'Математикаға және кез келген есепке көмектеседі.' },
    ],
    lesson: ['Күн есебін талдау', 'Жаңа тәсіл немесе дебют', 'Жұппен ойын', 'Жаттықтырушымен қателерді талдау'],
    faq: [
      { question: 'Бала ойнай алмаса ше?', answer: 'Бастаушылар тобы ережелер мен фигуралардың жүрісінен басталады.' },
      { question: 'Нешеден?', answer: '6 жастан. Топты жасы мен деңгейіне қарай таңдаймыз.' },
    ],
  },
};

const EN: Details = {
  'mentalnaya-arifmetika': {
    hook: 'Adds up faster than a calculator — and pays more attention in class.',
    goodFor: ['Gets distracted in class', 'Struggles with maths', 'We want a better memory'],
    outcomes: [
      { title: 'Fast mental maths', text: 'Adds and subtracts multi-digit numbers in their head, no fingers or notes.' },
      { title: 'Focus', text: 'Stays on a task longer and gets distracted less.' },
      { title: 'Memory', text: 'Remembers more the first time, which helps in every subject.' },
      { title: 'Confidence', text: 'Sees progress every lesson and stops fearing maths.' },
    ],
    lesson: ['Warm-up for fingers and attention', 'A new abacus technique', 'Mental counting, simple to hard', 'Speed game and wrap-up'],
    faq: [
      { question: 'What age can we start?', answer: 'From 5. The child just needs to know the digits. We match the group to age and level.' },
      { question: 'Do we need to buy an abacus?', answer: 'Ask the manager when you sign up — they will tell you what to bring.' },
    ],
  },
  informatika: {
    hook: 'A computer is a tool, not just games: we learn to use it confidently and safely.',
    goodFor: ['School IT is coming', 'Good with a phone, not a PC', 'A base for coding'],
    outcomes: [
      { title: 'Confident PC user', text: 'Understands the computer, types fast, works with files and folders.' },
      { title: 'Documents and slides', text: 'Formats text and builds a presentation for a school report.' },
      { title: 'Safe internet', text: 'Finds information, spots scams and keeps personal data private.' },
      { title: 'Ready for school', text: 'Meets school IT calmly and can move on to coding.' },
    ],
    lesson: ['Quick touch-typing warm-up', 'A new topic on a clear example', 'Hands-on: everyone does their own task', 'Mini-project and review'],
    faq: [
      { question: 'Do we need our own laptop?', answer: 'Ask the manager when you sign up.' },
      { question: 'My child knows nothing yet — is that fine?', answer: 'Yes, the starter module is built for complete beginners.' },
    ],
  },
  'angliyskiy-yazyk': {
    hook: 'Speaks instead of memorising rules: English your child actually uses.',
    goodFor: ['We have an OQU voucher', 'Behind in school English', 'We want speaking skills'],
    outcomes: [
      { title: 'Speaking', text: 'Is not afraid to speak and can talk about themselves.' },
      { title: 'Listening', text: 'Understands the teacher, songs and cartoons in English.' },
      { title: 'Vocabulary', text: 'New words stick through games and dialogue, not drilling.' },
      { title: 'School grades', text: 'Feels more confident in English lessons.' },
    ],
    lesson: ['Greeting and small talk in English', 'New words through play', 'Dialogues in pairs', 'Review and homework'],
    faq: [
      { question: 'Is it free with an OQU voucher?', answer: 'Yes, English accepts the OQU voucher. Without one it is 20,000 ₸ a month.' },
      { question: 'How do you know my child’s level?', answer: 'We check the level before the start and choose a comfortable group.' },
    ],
  },
  'podgotovka-k-shkole': {
    hook: 'Into first grade without tears: reads, counts and knows how to learn.',
    goodFor: ['Starting 1st grade', 'Want to learn to read', 'Need a study habit'],
    outcomes: [
      { title: 'Reading', text: 'Knows the letters, builds syllables and reads simple texts.' },
      { title: 'Counting', text: 'Counts to ten and solves simple problems.' },
      { title: 'Writing', text: 'Holds a pen correctly and gets the hand ready for writing.' },
      { title: 'Study skills', text: 'Listens to the teacher and completes tasks.' },
    ],
    lesson: ['Warm-up and focus', 'Letters and reading', 'Counting and logic', 'Getting the hand ready to write'],
    faq: [
      { question: 'What age?', answer: 'Children aged 5–7 getting ready for first grade.' },
      { question: 'When is best to start?', answer: 'The earlier before school, the calmer. The manager will suggest the nearest group.' },
    ],
  },
  programmirovanie: {
    hook: 'Not just playing games — building their own games and projects.',
    goodFor: ['We have an OQU voucher', 'Loves video games', 'Curious how things work'],
    outcomes: [
      { title: 'Logic and algorithms', text: 'Breaks a task into steps and finds bugs on their own.' },
      { title: 'Own projects', text: 'Builds games and animations in visual tools, then in code.' },
      { title: 'Independence', text: 'Looks for the answer instead of waiting for a hint.' },
      { title: 'A step to a career', text: 'Gets a base for moving on to real programming languages.' },
    ],
    lesson: ['Show what we will build', 'A new idea on a simple example', 'Everyone builds their own project', 'Project demo and review'],
    faq: [
      { question: 'Is it free with an OQU voucher?', answer: 'Yes, programming accepts the OQU voucher. Without one it is 20,000 ₸ a month.' },
      { question: 'Is experience needed?', answer: 'No. We start with visual tools where programs are built from blocks.' },
    ],
  },
  shahmaty: {
    hook: 'Learns to think several moves ahead — on the board and in life.',
    goodFor: ['Impulsive, rushes', 'Want stronger logic', 'Loves to compete'],
    outcomes: [
      { title: 'Strategic thinking', text: 'Plans moves ahead and sees consequences.' },
      { title: 'Patience', text: 'Focuses longer and finishes what they start.' },
      { title: 'Losing well', text: 'Takes mistakes calmly and learns from them.' },
      { title: 'Logic', text: 'Helps in maths and any problem that needs thinking.' },
    ],
    lesson: ['Puzzle of the day', 'A new technique or opening', 'Games in pairs', 'Review with the coach'],
    faq: [
      { question: 'My child can’t play yet — is that fine?', answer: 'Yes, the beginners’ group starts with the rules and piece moves.' },
      { question: 'What age?', answer: 'From 6. We match the group to age and level.' },
    ],
  },
};

const BY_LOCALE: Record<Locale, Details> = { ru: RU, kk: KK, en: EN };

export function getDirectionDetail(slug: string, locale: Locale): DirectionDetail | null {
  return BY_LOCALE[locale]?.[slug] ?? RU[slug] ?? null;
}

export const DIRECTION_UI: Record<
  Locale,
  {
    outcomesTitle: string;
    lessonTitle: string;
    goodForTitle: string;
    faqTitle: string;
    startTitle: string;
    startSteps: Array<{ title: string; text: string }>;
    cta: string;
    ctaSecondary: string;
    ctaBandTitle: string;
    ctaBandText: string;
    groupsTitle: string;
    step: string;
  }
> = {
  ru: {
    outcomesTitle: 'Что получит ребёнок',
    lessonTitle: 'Как проходит занятие',
    goodForTitle: 'Подойдёт, если',
    faqTitle: 'Частые вопросы родителей',
    startTitle: 'Как начать',
    startSteps: [
      { title: 'Оставьте заявку', text: 'Займёт минуту — имя, телефон и возраст ребёнка.' },
      { title: 'Менеджер перезвонит', text: 'Ответит на вопросы и подберёт группу и филиал.' },
      { title: 'Первое занятие', text: 'Ребёнок знакомится с педагогом и группой.' },
    ],
    cta: 'Записаться на занятие',
    ctaSecondary: 'Написать в WhatsApp',
    ctaBandTitle: 'Остались вопросы?',
    ctaBandText: 'Напишите нам — менеджер ответит и поможет выбрать группу.',
    groupsTitle: 'Группы',
    step: 'Шаг',
  },
  kk: {
    outcomesTitle: 'Бала не алады',
    lessonTitle: 'Сабақ қалай өтеді',
    goodForTitle: 'Сізге сай, егер',
    faqTitle: 'Ата-аналардың жиі сұрақтары',
    startTitle: 'Қалай бастау керек',
    startSteps: [
      { title: 'Өтінім қалдырыңыз', text: 'Бір минут: аты, телефоны және баланың жасы.' },
      { title: 'Менеджер хабарласады', text: 'Сұрақтарға жауап беріп, топ пен филиалды таңдайды.' },
      { title: 'Алғашқы сабақ', text: 'Бала педагогпен және топпен танысады.' },
    ],
    cta: 'Сабаққа жазылу',
    ctaSecondary: 'WhatsApp-қа жазу',
    ctaBandTitle: 'Сұрақтар қалды ма?',
    ctaBandText: 'Бізге жазыңыз — менеджер жауап беріп, топ таңдауға көмектеседі.',
    groupsTitle: 'Топтар',
    step: 'Қадам',
  },
  en: {
    outcomesTitle: 'What your child gains',
    lessonTitle: 'How a lesson goes',
    goodForTitle: 'A good fit if',
    faqTitle: 'Parents often ask',
    startTitle: 'How to start',
    startSteps: [
      { title: 'Leave a request', text: 'Takes a minute: name, phone and child’s age.' },
      { title: 'The manager calls', text: 'Answers questions and picks a group and branch.' },
      { title: 'First lesson', text: 'Your child meets the teacher and the group.' },
    ],
    cta: 'Book a lesson',
    ctaSecondary: 'Message on WhatsApp',
    ctaBandTitle: 'Still have questions?',
    ctaBandText: 'Message us — the manager will answer and help choose a group.',
    groupsTitle: 'Groups',
    step: 'Step',
  },
};
