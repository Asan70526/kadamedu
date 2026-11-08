-- Demo / catalogue seed. Import AFTER schema.sql.
-- Staff passwords are created by `php artisan db:seed` so hashes stay compatible with Laravel.

SET NAMES utf8mb4;

INSERT INTO site_settings (id, org_name) VALUES ('singleton', 'KADAMEDU')
  ON DUPLICATE KEY UPDATE org_name = VALUES(org_name);

INSERT INTO site_setting_translations (site_settings_id, locale, tagline, description, work_hours) VALUES
  ('singleton', 'ru', 'Образовательный центр для детей и подростков', 'KADAMEDU — образовательная организация, где дети учатся думать, создавать и уверенно применять знания.', ''),
  ('singleton', 'kk', 'Балалар мен жасөспірімдерге арналған білім беру орталығы', 'KADAMEDU — балалар ойлауды, жасауды және білімді сенімді қолдануды үйренетін білім беру орталығы.', ''),
  ('singleton', 'en', 'Education centre for children and teens', 'KADAMEDU is an education centre where children learn to think, create and apply knowledge with confidence.', '')
ON DUPLICATE KEY UPDATE tagline = VALUES(tagline), description = VALUES(description);

INSERT INTO branches (id, slug, is_active, sort_order) VALUES
  ('b1000000-0000-4000-8000-000000000001', 'branch-1', 1, 1),
  ('b1000000-0000-4000-8000-000000000002', 'branch-2', 1, 2)
ON DUPLICATE KEY UPDATE slug = VALUES(slug);

INSERT INTO branch_translations (branch_id, locale, name) VALUES
  ('b1000000-0000-4000-8000-000000000001', 'ru', 'Филиал №1'),
  ('b1000000-0000-4000-8000-000000000001', 'kk', '№1 филиал'),
  ('b1000000-0000-4000-8000-000000000001', 'en', 'Branch #1'),
  ('b1000000-0000-4000-8000-000000000002', 'ru', 'Филиал №2'),
  ('b1000000-0000-4000-8000-000000000002', 'kk', '№2 филиал'),
  ('b1000000-0000-4000-8000-000000000002', 'en', 'Branch #2')
ON DUPLICATE KEY UPDATE name = VALUES(name);

INSERT INTO courses (id, slug, age_from, age_to, icon, is_active, sort_order) VALUES
  ('c1000000-0000-4000-8000-000000000001', 'mentalnaya-arifmetika', 5, 12, 'calculator', 1, 1),
  ('c1000000-0000-4000-8000-000000000002', 'robototehnika', 7, 15, 'bot', 1, 2),
  ('c1000000-0000-4000-8000-000000000003', 'angliyskiy-yazyk', 6, 17, 'languages', 1, 3),
  ('c1000000-0000-4000-8000-000000000004', 'podgotovka-k-shkole', 5, 7, 'book-open', 1, 4),
  ('c1000000-0000-4000-8000-000000000005', 'programmirovanie', 8, 16, 'code', 1, 5),
  ('c1000000-0000-4000-8000-000000000006', 'shahmaty', 6, 16, 'crown', 1, 6)
ON DUPLICATE KEY UPDATE slug = VALUES(slug);

INSERT INTO course_translations (course_id, locale, title, short_description, description) VALUES
  ('c1000000-0000-4000-8000-000000000001', 'ru', 'Ментальная арифметика', 'Развитие счёта, концентрации и памяти через работу со счётами и логические задачи.', 'Занятия построены на постепенном переходе от счётов к устному счёту.'),
  ('c1000000-0000-4000-8000-000000000001', 'kk', 'Ментальды арифметика', 'Санау, зейін және есте сақтауды абакус пен логикалық есептер арқылы дамыту.', 'Сабақтар абакустан ауызша санауға біртіндеп көшуге құрылған.'),
  ('c1000000-0000-4000-8000-000000000001', 'en', 'Mental arithmetic', 'Counting, focus and memory through abacus work and logic tasks.', 'Classes move gradually from the abacus to mental calculation.'),
  ('c1000000-0000-4000-8000-000000000002', 'ru', 'Робототехника', 'Конструирование и программирование роботов: от механики до первых алгоритмов.', 'Практические занятия, где ребёнок собирает модели и программирует поведение робота.'),
  ('c1000000-0000-4000-8000-000000000002', 'kk', 'Робототехника', 'Роботтарды құрастыру және бағдарламалау: механикадан алғашқы алгоритмдерге дейін.', 'Бала модель құрастырып, роботтың әрекетін бағдарламалайды.'),
  ('c1000000-0000-4000-8000-000000000002', 'en', 'Robotics', 'Building and programming robots: from mechanics to first algorithms.', 'Hands-on classes where a child assembles models and programmes robot behaviour.'),
  ('c1000000-0000-4000-8000-000000000003', 'ru', 'Английский язык', 'Разговорный английский в небольших группах с упором на практику.', 'Программа строится вокруг живого общения, игр и проектных заданий.'),
  ('c1000000-0000-4000-8000-000000000003', 'kk', 'Ағылшын тілі', 'Шағын топтарда сөйлеу практикасына баса назар аударылған ағылшын тілі.', 'Бағдарлама тірі қарым-қатынас, ойындар және жобалық тапсырмаларға құрылған.'),
  ('c1000000-0000-4000-8000-000000000003', 'en', 'English', 'Spoken English in small groups with a focus on practice.', 'The programme is built around live communication, games and project tasks.'),
  ('c1000000-0000-4000-8000-000000000004', 'ru', 'Подготовка к школе', 'Чтение, письмо, счёт и навыки учебной самостоятельности для будущих первоклассников.', 'Курс помогает мягко адаптироваться к школьному формату.'),
  ('c1000000-0000-4000-8000-000000000004', 'kk', 'Мектепке дайындық', 'Болашақ бірінші сынып оқушыларына оқу, жазу, санау және өз бетінше оқу дағдылары.', 'Курс мектеп форматына жұмсақ бейімделуге көмектеседі.'),
  ('c1000000-0000-4000-8000-000000000004', 'en', 'School preparation', 'Reading, writing, counting and study skills for future first-graders.', 'The course helps children adapt to a school format.'),
  ('c1000000-0000-4000-8000-000000000005', 'ru', 'Программирование', 'Первые шаги в коде через визуальные среды и небольшие проекты.', 'Дети создают игры и анимации, постепенно переходя от блочного программирования к текстовому.'),
  ('c1000000-0000-4000-8000-000000000005', 'kk', 'Бағдарламалау', 'Визуалды орталар мен шағын жобалар арқылы кодтауға алғашқы қадамдар.', 'Балалар ойындар мен анимациялар жасайды.'),
  ('c1000000-0000-4000-8000-000000000005', 'en', 'Programming', 'First steps in code through visual environments and small projects.', 'Children create games and animations, moving from block-based to text programming.'),
  ('c1000000-0000-4000-8000-000000000006', 'ru', 'Шахматы', 'Логика, стратегическое мышление и умение принимать решения.', 'Занятия сочетают теорию, разбор партий и игровую практику.'),
  ('c1000000-0000-4000-8000-000000000006', 'kk', 'Шахмат', 'Логика, стратегиялық ойлау және шешім қабылдау дағдысы.', 'Сабақтар теория, партияларды талдау және ойын практикасын ұштастырады.'),
  ('c1000000-0000-4000-8000-000000000006', 'en', 'Chess', 'Logic, strategic thinking and decision-making.', 'Classes combine theory, game analysis and practice.')
ON DUPLICATE KEY UPDATE title = VALUES(title);

INSERT INTO ai_settings (id, enabled, provider, system_prompt_ru, system_prompt_kk, system_prompt_en, handoff_keywords) VALUES
  ('singleton', 0, 'openai',
   'Ты — вежливый администратор образовательного центра KADAMEDU. Отвечай только фактами из базы знаний. Если данных нет — верни [[HANDOFF]].',
   'Сен — KADAMEDU білім беру орталығының сыпайы әкімшісісің. Тек білім қорындағы деректерді пайдалан. Дерек болмаса — [[HANDOFF]] қайтар.',
   'You are a polite administrator of the KADAMEDU education centre. Answer only with facts from the knowledge base. If data is missing, return [[HANDOFF]].',
   JSON_ARRAY('менеджер','человек','оператор','manager','human'))
ON DUPLICATE KEY UPDATE provider = VALUES(provider);

INSERT INTO automation_rules (id, `key`, name, description, `trigger`, is_enabled) VALUES
  ('a1000000-0000-4000-8000-000000000001', 'SITE_LEAD_CREATE_CARD', 'Заявка с сайта → карточка в CRM', 'Создаёт клиента и сделку, назначает менеджера и уведомляет его', 'lead.created', 1),
  ('a1000000-0000-4000-8000-000000000002', 'MESSENGER_MESSAGE_UPSERT_CLIENT', 'Сообщение → клиент и диалог', 'Находит или создаёт клиента по номеру телефона, открывает диалог', 'message.inbound', 1),
  ('a1000000-0000-4000-8000-000000000003', 'NEW_CONVERSATION_AI_GREETING', 'Приветствие нового диалога', 'ИИ отправляет приветствие, если включён автоматический режим', 'conversation.created', 1),
  ('a1000000-0000-4000-8000-000000000004', 'AI_QUALIFY_LEAD', 'Квалификация клиента ИИ', 'ИИ уточняет возраст ребёнка, направление и филиал', 'message.inbound', 1),
  ('a1000000-0000-4000-8000-000000000005', 'AI_HANDOFF_WHEN_READY', 'Передача менеджеру', 'ИИ передаёт диалог, когда клиент готов записаться или задаёт вопрос вне базы знаний', 'ai.handoff', 1),
  ('a1000000-0000-4000-8000-000000000006', 'MANAGER_TAKEOVER_DISABLES_AI', 'Менеджер принял диалог', 'Отключает автоответы ИИ в диалоге до повторного включения', 'conversation.assigned', 1),
  ('a1000000-0000-4000-8000-000000000007', 'LEAD_ENROLLED_STATUS_SYNC', 'Запись клиента → статус сделки', 'Переводит сделку в «Успешная запись» и создаёт карточку ученика', 'appointment.completed', 1),
  ('a1000000-0000-4000-8000-000000000008', 'NO_REPLY_FOLLOW_UP', 'Напоминание без ответа', 'Отправляет согласованное напоминание, если клиент не ответил', 'conversation.no_reply', 1)
ON DUPLICATE KEY UPDATE name = VALUES(name);
