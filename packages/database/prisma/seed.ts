/**
 * Idempotent seed.
 * Creates settings, two empty branch shells, course catalogue, FAQ,
 * automation rules and staff accounts. No prices, addresses or people
 * are invented — real data is filled in from CRM.
 */
import { PrismaClient, Role, AiMode, Language } from '@prisma/client';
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
    update: {
      phone: '+7 771 358 2846',
      whatsapp: '+77713582846',
      telegram: '+77713582846',
      instagram: 'seakrg.kz',
      workHours: 'Пн–Сб 09:00–20:00',
    },
    create: {
      id: 'singleton',
      orgName: 'KADAMEDU',
      tagline: 'Образовательный центр для детей и подростков',
      description:
        'KADAMEDU — образовательная организация, где дети учатся думать, создавать и уверенно применять знания. Направления, преподаватели и условия обучения публикуются после заполнения в CRM.',
      phone: '+7 771 358 2846',
      email: '',
      whatsapp: '+77713582846',
      telegram: '+77713582846',
      instagram: 'seakrg.kz',
      workHours: 'Пн–Сб 09:00–20:00',
    },
  });

  await prisma.aISettings.upsert({
    where: { id: 'singleton' },
    update: {
      enabled: true,
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-6-luna',
      defaultMode: AiMode.AUTO,
      maxAutoMessages: 40,
      dailyRequestCap: 800,
    },
    create: {
      id: 'singleton',
      enabled: true,
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-6-luna',
      temperature: 0.3,
      defaultMode: AiMode.AUTO,
      systemPromptRu: [
        'Ты — AI-менеджер образовательного центра KADAMEDU (ИП КАДАМ, Караганда).',
        'Веди диалог с родителем: возраст ребёнка, направление, филиал, платное или ваучер OQU.',
        'Ваучер/OQU — НЕ направляй на оплату и не проси реквизиты.',
        'Обещание оплатить ≠ зачисление. Не ставь ENROLLED.',
        'Только факты из базы знаний. Нет данных — передай менеджеру ([[HANDOFF]]).',
      ].join(' '),
      systemPromptKk: [
        'Сен — KADAMEDU (ЖК КАДАМ) AI-менеджерісің.',
        'Жасын, бағытты, филиалды, ақылы/ваучерді нақтыла.',
        'Ваучер таңдалса төлемге жіберме.',
        'Төлем уәдесі — әлі тіркеу емес.',
        'Тек білім қоры. Дерек жоқ — [[HANDOFF]].',
      ].join(' '),
      workingHoursStart: '09:00',
      workingHoursEnd: '20:00',
      handoffKeywords: ['менеджер', 'человек', 'оператор', 'менеджерге', 'адам'],
      maxAutoMessages: 40,
      dailyRequestCap: 800,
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
  const phone = '+7 771 358 2846';
  const whatsapp = '+77713582846';
  const branches = [
    {
      name: 'Kadam English — Степной-4',
      slug: 'stepnoy-4',
      sortOrder: 1,
      city: 'Караганда',
      address: 'микрорайон Степной-4, 20',
      phone,
      whatsapp,
      workHours: 'Пн–Сб 09:00–20:00',
    },
    {
      name: 'CyberKids English Academy — Карбышева 15',
      slug: 'karbysheva-15',
      sortOrder: 2,
      city: 'Караганда',
      address: 'улица Карбышева, 15, н.п. 2',
      phone,
      whatsapp,
      workHours: 'Пн–Сб 09:00–20:00',
    },
  ];

  for (const branch of branches) {
    await prisma.branch.upsert({
      where: { slug: branch.slug },
      update: {
        name: branch.name,
        city: branch.city,
        address: branch.address,
        phone: branch.phone,
        whatsapp: branch.whatsapp,
        workHours: branch.workHours,
        isActive: true,
        sortOrder: branch.sortOrder,
      },
      create: {
        ...branch,
        photos: [],
        isActive: true,
      },
    });
  }

  await prisma.branch.updateMany({
    where: { slug: { notIn: branches.map((b) => b.slug) }, isActive: true },
    data: { isActive: false },
  });

  console.log('  ✓ branches: Степной-4 + Карбышева');
}

async function seedKnowledge() {
  const ru = [
    {
      category: 'филиалы',
      question: 'Где находятся филиалы KADAMEDU?',
      answer:
        'Два адреса ИП КАДАМ в Караганде: 1) микрорайон Степной-4, 20; 2) улица Карбышева, 15, н.п. 2. Подскажем ближайший филиал после уточнения района проживания.',
      sortOrder: 1,
    },
    {
      category: 'ваучер',
      question: 'Как оформить государственный ваучер OQU?',
      answer:
        '1) Откройте https://oqu-qosymsha.edu.kz/ru/krg 2) Войдите в кабинет родителя 3) Подайте заявление на очередь/ваучер 4) Дождитесь очереди в «Мои заявки» 5) Заключите электронный договор с организацией ИП КАДАМ. AI не подаёт заявку за родителя и не гарантирует одобрение. При ваучере не нужна предоплата в CRM.',
      sortOrder: 2,
    },
    {
      category: 'ваучер',
      question: 'Ребёнок уже в другой организации на ваучере — как перевести в ИП КАДАМ?',
      answer:
        'Нужно завершить/расторгнуть договор с текущей организацией на портале OQU и заключить новый электронный договор с ИП КАДАМ. Точные кнопки в кабинете могут обновляться — при затруднении передаём менеджеру. Деньги за ваучер родителю в кассу центра не переводятся.',
      sortOrder: 3,
    },
    {
      category: 'оплата',
      question: 'Платное обучение или ваучер — в чём разница?',
      answer:
        'Платное: после консультации ожидаем подтверждённую оплату, затем зачисление менеджером. Ваучер: обучение по госзаказу OQU после оформления на портале и договора с ИП КАДАМ — без направления на кассовую оплату. Обещание «оплачу позже» ещё не зачисление.',
      sortOrder: 4,
    },
    {
      category: 'оплата',
      question: 'Сколько стоит обучение?',
      answer:
        'Стоимость зависит от направления, возраста, филиала и формата. Актуальный прайс сообщает менеджер после короткой консультации. AI не публикует устаревшие суммы и не подтверждает оплату по словам родителя.',
      sortOrder: 5,
    },
    {
      category: 'направления',
      question: 'Какие направления есть?',
      answer:
        'Ментальная арифметика, робототехника, английский язык, подготовка к школе, программирование, шахматы. Группу и расписание подбираем после возраста ребёнка и выбранного филиала.',
      sortOrder: 6,
    },
    {
      category: 'возраст',
      question: 'С какого возраста принимают детей?',
      answer:
        'Обычно от 4–5 лет в зависимости от направления (подготовка к школе и ментальная арифметика — раньше, программирование — позже). Уточните возраст ребёнка — подскажем подходящие программы.',
      sortOrder: 7,
    },
    {
      category: 'расписание',
      question: 'Какое расписание занятий?',
      answer:
        'Расписание групп зависит от филиала и набора. После возраста и направления предложим ближайшие слоты или передадим менеджеру для точной записи на пробное/постоянное занятие.',
      sortOrder: 8,
    },
    {
      category: 'запись',
      question: 'Что нужно для записи ребёнка?',
      answer:
        'Имя родителя, телефон, имя и возраст ребёнка, интересующее направление, филиал, формат (платное или ваучер). Для ваучера — готовность оформить договор с ИП КАДАМ на портале OQU.',
      sortOrder: 9,
    },
  ];

  const kk = [
    {
      category: 'филиалдар',
      question: 'KADAMEDU филиалдары қайда?',
      answer:
        'Қарағандыдағы ЖК КАДАМ екі мекенжайы: 1) Степной-4 шағын ауданы, 20; 2) Карбышев көшесі, 15, н.п. 2. Ауданыңызды айтсаңыз — жақын филиалды ұсынамыз.',
      sortOrder: 1,
    },
    {
      category: 'ваучер',
      question: 'OQU ваучерін қалай рәсімдеуге болады?',
      answer:
        '1) https://oqu-qosymsha.edu.kz порталы 2) ата-ана кабинеті 3) кезек/ваучер өтініші 4) «Менің өтініштерім» 5) ЖК КАДАМ-мен электронды шарт. AI өтінішті сіздің орныңызға бермейді. Ваучерде кассалық төлем қажет емес.',
      sortOrder: 2,
    },
    {
      category: 'бағыттар',
      question: 'Қандай бағыттар бар?',
      answer:
        'Ментал арифметика, робототехника, ағылшын тілі, мектепке дайындық, бағдарламалау, шахмат. Баланың жасын айтыңыз — топ пен кестені нақтылаймыз.',
      sortOrder: 3,
    },
    {
      category: 'төлем',
      question: 'Ақылы оқу мен ваучер айырмашылығы?',
      answer:
        'Ақылы: кеңестен кейін расталған төлем, содан кейін менеджер тіркейді. Ваучер: OQU порталы мен ЖК КАДАМ шарты — төлем реквизиттеріне жіберілмейді. «Кейін төлеймін» — әлі тіркеу емес.',
      sortOrder: 4,
    },
  ];

  async function upsertMany(entries: typeof ru, language: Language) {
    for (const entry of entries) {
      const existing = await prisma.knowledgeBaseEntry.findFirst({
        where: { language, question: entry.question },
      });
      if (existing) {
        await prisma.knowledgeBaseEntry.update({
          where: { id: existing.id },
          data: { ...entry, isActive: true },
        });
      } else {
        await prisma.knowledgeBaseEntry.create({
          data: { ...entry, language, isActive: true },
        });
      }
    }
  }

  await upsertMany(ru, Language.RU);
  await upsertMany(kk, Language.KK);
  console.log(`  ✓ knowledge base: ${ru.length} RU + ${kk.length} KK entries`);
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
  await seedKnowledge();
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
