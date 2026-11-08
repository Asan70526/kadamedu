/**
 * Idempotent seed.
 * Creates settings, two empty branch shells, course catalogue, FAQ,
 * automation rules and staff accounts. No prices, addresses or people
 * are invented — real data is filled in from CRM.
 */
import { PrismaClient, Role, AiMode } from '@prisma/client';
import { hash } from '@node-rs/argon2';
import {
  AUTOMATION_KEYS,
  AUTOMATION_RULE_META,
  slugify,
} from '@kadamedu/shared';

const prisma = new PrismaClient();

async function seedUsers() {
  const accounts = [
    {
      email: process.env.SEED_ADMIN_EMAIL,
      password: process.env.SEED_ADMIN_PASSWORD,
      name: 'Администратор',
      role: Role.ADMIN,
    },
    {
      email: process.env.SEED_MANAGER_EMAIL,
      password: process.env.SEED_MANAGER_PASSWORD,
      name: 'Менеджер',
      role: Role.MANAGER,
    },
    {
      email: process.env.SEED_SUPERVISOR_EMAIL,
      password: process.env.SEED_SUPERVISOR_PASSWORD,
      name: 'Супервайзер',
      role: Role.SUPERVISOR,
    },
  ];

  for (const account of accounts) {
    if (!account.email || !account.password) {
      throw new Error(
        `Не заданы SEED_*_EMAIL / SEED_*_PASSWORD для роли ${account.role}. Заполните .env`,
      );
    }
    if (account.password.length < 10) {
      throw new Error(`Пароль для ${account.email} должен быть не короче 10 символов`);
    }

    const passwordHash = await hash(account.password);
    await prisma.user.upsert({
      where: { email: account.email },
      update: {
        name: account.name,
        role: account.role,
        isActive: true,
        passwordHash,
      },
      create: {
        email: account.email,
        name: account.name,
        role: account.role,
        passwordHash,
        isActive: true,
      },
    });
    console.log(`  ✓ ${account.role}: ${account.email}`);
  }
}

async function seedSettings() {
  await prisma.siteSettings.upsert({
    where: { id: 'singleton' },
    update: {},
    create: {
      id: 'singleton',
      orgName: 'KADAMEDU',
      tagline: 'Образовательный центр для детей и подростков',
      description:
        'KADAMEDU — образовательная организация, где дети учатся думать, создавать и уверенно применять знания. Направления, преподаватели и условия обучения публикуются после заполнения в CRM.',
      phone: '',
      email: '',
      workHours: '',
    },
  });

  await prisma.aISettings.upsert({
    where: { id: 'singleton' },
    update: {},
    create: {
      id: 'singleton',
      enabled: false,
      provider: 'openai',
      baseUrl: '',
      model: '',
      temperature: 0.3,
      defaultMode: AiMode.SUGGEST,
      systemPromptRu: [
        'Ты — вежливый администратор образовательного центра KADAMEDU.',
        'Отвечай только на русском или казахском языке, в зависимости от языка клиента.',
        'Используй ТОЛЬКО факты из предоставленной базы знаний и данных CRM.',
        'Никогда не выдумывай цены, расписание, адреса, условия обучения и наличие мест.',
        'Если данных нет — сообщи, что уточнишь у менеджера, и инициируй передачу диалога.',
        'Собери: имя родителя, имя и возраст ребёнка, интересующее направление, филиал.',
        'Не давай медицинских, юридических или финансовых советов.',
      ].join(' '),
      systemPromptKk: [
        'Сен — KADAMEDU білім беру орталығының сыпайы әкімшісісің.',
        'Клиенттің тіліне қарай қазақ немесе орыс тілінде жауап бер.',
        'Тек білім қорындағы және CRM-дегі деректерді пайдалан.',
        'Бағаны, кестені, мекенжайды, оқу шарттарын және бос орындарды ешқашан ойлап таппа.',
        'Дерек болмаса — менеджерден нақтылайтыныңды айт және диалогты менеджерге бер.',
      ].join(' '),
      workingHoursStart: '09:00',
      workingHoursEnd: '20:00',
      handoffKeywords: ['менеджер', 'человек', 'оператор', 'менеджерге', 'адам'],
      maxAutoMessages: 20,
    },
  });

  console.log('  ✓ site settings & AI settings');
}

async function seedAutomation() {
  for (const key of AUTOMATION_KEYS) {
    const meta = AUTOMATION_RULE_META[key];
    await prisma.automationRule.upsert({
      where: { key },
      update: { name: meta.name, description: meta.description, trigger: meta.trigger },
      create: {
        key,
        name: meta.name,
        description: meta.description,
        trigger: meta.trigger,
        isEnabled: true,
      },
    });
  }
  console.log(`  ✓ automation rules: ${AUTOMATION_KEYS.length}`);
}

async function seedBranches() {
  const branches = [
    {
      name: 'Филиал №1',
      slug: 'branch-1',
      sortOrder: 1,
    },
    {
      name: 'Филиал №2',
      slug: 'branch-2',
      sortOrder: 2,
    },
  ];

  for (const branch of branches) {
    await prisma.branch.upsert({
      where: { slug: branch.slug },
      update: {},
      create: {
        ...branch,
        city: '',
        address: '',
        phone: '',
        workHours: '',
        photos: [],
        isActive: true,
      },
    });
  }
  console.log('  ✓ branches: 2 (fill address/phone in CRM)');
}

const COURSES = [
  {
    title: 'Ментальная арифметика',
    shortDescription:
      'Развитие счёта, концентрации и памяти через работу со счётами и логические задачи.',
    description:
      'Занятия построены на постепенном переходе от счётов к устному счёту. Дети тренируют внимание, память и скорость обработки информации. Точные возрастные группы и расписание уточняются в филиале.',
    ageFrom: 5,
    ageTo: 12,
    icon: 'calculator',
  },
  {
    title: 'Робототехника',
    shortDescription:
      'Конструирование и программирование роботов: от механики до первых алгоритмов.',
    description:
      'Практические занятия, где ребёнок собирает модели, учится работать в команде и программирует поведение робота. Направление знакомит с инженерией и основами алгоритмического мышления.',
    ageFrom: 7,
    ageTo: 15,
    icon: 'bot',
  },
  {
    title: 'Английский язык',
    shortDescription:
      'Разговорный английский в небольших группах с упором на практику.',
    description:
      'Программа строится вокруг живого общения, игр и проектных заданий. Уровень и группа подбираются после короткого тестирования.',
    ageFrom: 6,
    ageTo: 17,
    icon: 'languages',
  },
  {
    title: 'Подготовка к школе',
    shortDescription:
      'Чтение, письмо, счёт и навыки учебной самостоятельности для будущих первоклассников.',
    description:
      'Курс помогает мягко адаптироваться к школьному формату: ребёнок учится слушать задание, доводить его до конца и работать в группе.',
    ageFrom: 5,
    ageTo: 7,
    icon: 'book-open',
  },
  {
    title: 'Программирование',
    shortDescription:
      'Первые шаги в коде через визуальные среды и небольшие проекты.',
    description:
      'Дети создают игры и анимации, постепенно переходя от блочного программирования к текстовому. Основной результат — умение разбивать задачу на шаги и проверять решение.',
    ageFrom: 8,
    ageTo: 16,
    icon: 'code',
  },
  {
    title: 'Шахматы',
    shortDescription:
      'Логика, стратегическое мышление и умение принимать решения.',
    description:
      'Занятия сочетают теорию, разбор партий и игровую практику. Подходят как новичкам, так и детям с начальным опытом.',
    ageFrom: 6,
    ageTo: 16,
    icon: 'crown',
  },
];

const PROGRAMS = [
  {
    courseSlug: 'mentalnaya-arifmetika',
    title: 'Ментальная арифметика — базовый уровень',
    description:
      'Первая ступень: знакомство со счётами, простые операции, тренировка внимания. Продолжительность и расписание согласуются с филиалом.',
    format: 'Групповые занятия',
  },
  {
    courseSlug: 'robototehnika',
    title: 'Робототехника — стартовый модуль',
    description:
      'Сборка базовых моделей и первые программы. Подходит детям без подготовки.',
    format: 'Групповые занятия',
  },
  {
    courseSlug: 'angliyskiy-yazyk',
    title: 'Английский язык — общий курс',
    description:
      'Развитие разговорных навыков, аудирования и грамматики. Группа формируется по уровню.',
    format: 'Групповые занятия',
  },
  {
    courseSlug: 'podgotovka-k-shkole',
    title: 'Подготовка к школе — годовой курс',
    description:
      'Комплексная подготовка: чтение, письмо, счёт, внимание и учебные навыки.',
    format: 'Групповые занятия',
  },
  {
    courseSlug: 'programmirovanie',
    title: 'Программирование — первый год',
    description:
      'Визуальное программирование, основы логики и первые собственные проекты.',
    format: 'Групповые занятия',
  },
  {
    courseSlug: 'shahmaty',
    title: 'Шахматы — начинающие',
    description:
      'Правила, базовые тактики и игровая практика под руководством тренера.',
    format: 'Групповые занятия',
  },
];

async function seedContent() {
  for (let i = 0; i < COURSES.length; i += 1) {
    const course = COURSES[i]!;
    const slug = slugify(course.title);
    await prisma.course.upsert({
      where: { slug },
      update: {
        title: course.title,
        shortDescription: course.shortDescription,
        description: course.description,
        ageFrom: course.ageFrom,
        ageTo: course.ageTo,
        icon: course.icon,
      },
      create: {
        title: course.title,
        slug,
        shortDescription: course.shortDescription,
        description: course.description,
        ageFrom: course.ageFrom,
        ageTo: course.ageTo,
        icon: course.icon,
        isActive: true,
        sortOrder: i + 1,
      },
    });
  }

  for (let i = 0; i < PROGRAMS.length; i += 1) {
    const program = PROGRAMS[i]!;
    const course = await prisma.course.findUnique({ where: { slug: program.courseSlug } });
    if (!course) continue;
    const slug = slugify(program.title);
    await prisma.program.upsert({
      where: { slug },
      update: {
        title: program.title,
        description: program.description,
        format: program.format,
        courseId: course.id,
      },
      create: {
        title: program.title,
        slug,
        courseId: course.id,
        description: program.description,
        format: program.format,
        isActive: true,
        sortOrder: i + 1,
      },
    });
  }

  const faqCount = await prisma.faq.count();
  if (faqCount === 0) {
    await prisma.faq.createMany({
      data: [
        {
          question: 'Как записаться на пробное занятие?',
          answer:
            'Оставьте заявку на сайте или напишите нам в мессенджер. Менеджер свяжется с вами, уточнит возраст ребёнка и подберёт подходящую группу.',
          category: 'Запись',
          sortOrder: 1,
        },
        {
          question: 'С какого возраста можно начать обучение?',
          answer:
            'Возраст зависит от направления: для одних программ занятия начинаются с 5 лет, для других — с 7–8. Актуальные возрастные группы указаны в карточке направления.',
          category: 'Обучение',
          sortOrder: 2,
        },
        {
          question: 'Сколько стоит обучение?',
          answer:
            'Стоимость зависит от направления, филиала и формата занятий. Точную цену менеджер сообщит после консультации — мы не публикуем устаревшие тарифы.',
          category: 'Оплата',
          sortOrder: 3,
        },
        {
          question: 'Можно ли заниматься онлайн?',
          answer:
            'Формат зависит от конкретной программы. Уточните у менеджера, доступен ли онлайн-формат для выбранного направления.',
          category: 'Формат',
          sortOrder: 4,
        },
        {
          question: 'Где находятся филиалы?',
          answer:
            'Адреса, телефоны и график работы указаны в разделе «Филиалы». Мы намеренно не публикуем неподтверждённые данные — актуальную информацию подтверждает менеджер.',
          category: 'Филиалы',
          sortOrder: 5,
        },
        {
          question: 'Что нужно взять на первое занятие?',
          answer:
            'Удобную одежду, сменную обувь и хорошее настроение. Если для направления нужны специальные материалы, менеджер предупредит заранее.',
          category: 'Обучение',
          sortOrder: 6,
        },
      ],
    });
  }

  console.log(`  ✓ courses: ${COURSES.length}, programs: ${PROGRAMS.length}, FAQ: ${faqCount === 0 ? 6 : faqCount}`);
}

async function main() {
  console.log('KADAMEDU seed');
  await seedSettings();
  await seedAutomation();
  await seedBranches();
  await seedContent();
  await seedUsers();
  console.log('Готово. Данные филиалов, преподавателей и отзывов заполняются в CRM.');
}

main()
  .catch((error) => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
