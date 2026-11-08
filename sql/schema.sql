-- KADAMEDU MySQL 8.0 / MariaDB 10.6+ schema for phpMyAdmin import.
-- Charset: utf8mb4. One database for the public site and CRM.

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

CREATE TABLE IF NOT EXISTS users (
  id CHAR(36) NOT NULL,
  email VARCHAR(190) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  name VARCHAR(190) NOT NULL,
  phone VARCHAR(40) NULL,
  role ENUM('ADMIN','MANAGER','SUPERVISOR') NOT NULL DEFAULT 'MANAGER',
  branch_id CHAR(36) NULL,
  avatar_url VARCHAR(500) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  last_login_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY users_email_unique (email),
  KEY users_role_active_idx (role, is_active),
  KEY users_branch_id_idx (branch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id CHAR(36) NOT NULL,
  user_id CHAR(36) NOT NULL,
  token_hash VARCHAR(128) NOT NULL,
  expires_at DATETIME NOT NULL,
  revoked_at DATETIME NULL,
  replaced_by_id CHAR(36) NULL,
  user_agent VARCHAR(500) NULL,
  ip VARCHAR(64) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY refresh_tokens_hash_unique (token_hash),
  KEY refresh_tokens_user_expires_idx (user_id, expires_at),
  CONSTRAINT refresh_tokens_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS site_settings (
  id VARCHAR(32) NOT NULL DEFAULT 'singleton',
  org_name VARCHAR(190) NOT NULL DEFAULT 'KADAMEDU',
  phone VARCHAR(40) NOT NULL DEFAULT '',
  email VARCHAR(190) NOT NULL DEFAULT '',
  whatsapp VARCHAR(80) NOT NULL DEFAULT '',
  instagram VARCHAR(190) NOT NULL DEFAULT '',
  telegram VARCHAR(190) NOT NULL DEFAULT '',
  legal_address VARCHAR(500) NOT NULL DEFAULT '',
  bin VARCHAR(32) NOT NULL DEFAULT '',
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  updated_by_id CHAR(36) NULL,
  PRIMARY KEY (id),
  CONSTRAINT site_settings_user_fk FOREIGN KEY (updated_by_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS site_setting_translations (
  site_settings_id VARCHAR(32) NOT NULL,
  locale ENUM('ru','kk','en') NOT NULL,
  tagline VARCHAR(255) NOT NULL DEFAULT '',
  description TEXT NOT NULL,
  work_hours VARCHAR(255) NOT NULL DEFAULT '',
  PRIMARY KEY (site_settings_id, locale),
  CONSTRAINT site_setting_translations_fk FOREIGN KEY (site_settings_id) REFERENCES site_settings (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS branches (
  id CHAR(36) NOT NULL,
  slug VARCHAR(160) NOT NULL,
  phone VARCHAR(40) NOT NULL DEFAULT '',
  email VARCHAR(190) NOT NULL DEFAULT '',
  whatsapp VARCHAR(80) NOT NULL DEFAULT '',
  map_embed_url VARCHAR(1000) NULL,
  route_url VARCHAR(1000) NULL,
  lat DECIMAL(10,7) NULL,
  lng DECIMAL(10,7) NULL,
  photos JSON NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  sort_order INT NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY branches_slug_unique (slug),
  KEY branches_active_sort_idx (is_active, sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS branch_translations (
  branch_id CHAR(36) NOT NULL,
  locale ENUM('ru','kk','en') NOT NULL,
  name VARCHAR(190) NOT NULL,
  city VARCHAR(190) NOT NULL DEFAULT '',
  address VARCHAR(500) NOT NULL DEFAULT '',
  work_hours VARCHAR(255) NOT NULL DEFAULT '',
  PRIMARY KEY (branch_id, locale),
  CONSTRAINT branch_translations_fk FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE users
  ADD CONSTRAINT users_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS courses (
  id CHAR(36) NOT NULL,
  slug VARCHAR(160) NOT NULL,
  age_from INT NULL,
  age_to INT NULL,
  icon VARCHAR(64) NULL,
  cover_image VARCHAR(500) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  sort_order INT NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY courses_slug_unique (slug),
  KEY courses_active_sort_idx (is_active, sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS course_translations (
  course_id CHAR(36) NOT NULL,
  locale ENUM('ru','kk','en') NOT NULL,
  title VARCHAR(255) NOT NULL,
  short_description TEXT NOT NULL,
  description TEXT NOT NULL,
  PRIMARY KEY (course_id, locale),
  CONSTRAINT course_translations_fk FOREIGN KEY (course_id) REFERENCES courses (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS programs (
  id CHAR(36) NOT NULL,
  slug VARCHAR(160) NOT NULL,
  course_id CHAR(36) NOT NULL,
  duration_months INT NULL,
  lessons_per_week INT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  sort_order INT NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY programs_slug_unique (slug),
  KEY programs_course_active_idx (course_id, is_active),
  CONSTRAINT programs_course_fk FOREIGN KEY (course_id) REFERENCES courses (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS program_translations (
  program_id CHAR(36) NOT NULL,
  locale ENUM('ru','kk','en') NOT NULL,
  title VARCHAR(255) NOT NULL,
  description TEXT NOT NULL,
  format VARCHAR(190) NOT NULL DEFAULT '',
  price_note VARCHAR(255) NOT NULL DEFAULT '',
  PRIMARY KEY (program_id, locale),
  CONSTRAINT program_translations_fk FOREIGN KEY (program_id) REFERENCES programs (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS teachers (
  id CHAR(36) NOT NULL,
  photo VARCHAR(500) NULL,
  experience_years INT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  sort_order INT NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY teachers_active_sort_idx (is_active, sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS teacher_translations (
  teacher_id CHAR(36) NOT NULL,
  locale ENUM('ru','kk','en') NOT NULL,
  name VARCHAR(190) NOT NULL,
  bio TEXT NOT NULL,
  specialization VARCHAR(255) NOT NULL DEFAULT '',
  PRIMARY KEY (teacher_id, locale),
  CONSTRAINT teacher_translations_fk FOREIGN KEY (teacher_id) REFERENCES teachers (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS course_teacher (
  course_id CHAR(36) NOT NULL,
  teacher_id CHAR(36) NOT NULL,
  PRIMARY KEY (course_id, teacher_id),
  CONSTRAINT course_teacher_course_fk FOREIGN KEY (course_id) REFERENCES courses (id) ON DELETE CASCADE,
  CONSTRAINT course_teacher_teacher_fk FOREIGN KEY (teacher_id) REFERENCES teachers (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS testimonials (
  id CHAR(36) NOT NULL,
  rating TINYINT NOT NULL DEFAULT 5,
  branch_id CHAR(36) NULL,
  is_published TINYINT(1) NOT NULL DEFAULT 0,
  sort_order INT NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY testimonials_published_idx (is_published, sort_order),
  CONSTRAINT testimonials_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS testimonial_translations (
  testimonial_id CHAR(36) NOT NULL,
  locale ENUM('ru','kk','en') NOT NULL,
  author_name VARCHAR(190) NOT NULL,
  child_name VARCHAR(190) NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  PRIMARY KEY (testimonial_id, locale),
  CONSTRAINT testimonial_translations_fk FOREIGN KEY (testimonial_id) REFERENCES testimonials (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS faqs (
  id CHAR(36) NOT NULL,
  is_published TINYINT(1) NOT NULL DEFAULT 1,
  sort_order INT NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY faqs_published_idx (is_published, sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS faq_translations (
  faq_id CHAR(36) NOT NULL,
  locale ENUM('ru','kk','en') NOT NULL,
  question VARCHAR(500) NOT NULL,
  answer TEXT NOT NULL,
  category VARCHAR(120) NOT NULL DEFAULT '',
  PRIMARY KEY (faq_id, locale),
  CONSTRAINT faq_translations_fk FOREIGN KEY (faq_id) REFERENCES faqs (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS clients (
  id CHAR(36) NOT NULL,
  parent_name VARCHAR(190) NOT NULL,
  phone VARCHAR(40) NOT NULL,
  phone_normalized VARCHAR(32) NOT NULL,
  email VARCHAR(190) NULL,
  language ENUM('RU','KK','EN') NOT NULL DEFAULT 'RU',
  source ENUM('SITE','WHATSAPP','INSTAGRAM','TELEGRAM','MANUAL','REFERRAL') NOT NULL DEFAULT 'SITE',
  branch_id CHAR(36) NULL,
  manager_id CHAR(36) NULL,
  notes TEXT NOT NULL,
  tags JSON NULL,
  avatar_url VARCHAR(500) NULL,
  last_seen_at DATETIME NULL,
  consent_at DATETIME NULL,
  last_contact_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY clients_phone_normalized_unique (phone_normalized),
  KEY clients_branch_idx (branch_id),
  KEY clients_manager_idx (manager_id),
  KEY clients_created_idx (created_at),
  CONSTRAINT clients_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE SET NULL,
  CONSTRAINT clients_manager_fk FOREIGN KEY (manager_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS children (
  id CHAR(36) NOT NULL,
  client_id CHAR(36) NOT NULL,
  name VARCHAR(190) NOT NULL,
  birth_date DATE NULL,
  age INT NULL,
  notes TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY children_client_idx (client_id),
  CONSTRAINT children_client_fk FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS leads (
  id CHAR(36) NOT NULL,
  number INT NOT NULL AUTO_INCREMENT,
  client_id CHAR(36) NOT NULL,
  child_id CHAR(36) NULL,
  branch_id CHAR(36) NULL,
  course_id CHAR(36) NULL,
  program_id CHAR(36) NULL,
  manager_id CHAR(36) NULL,
  parent_name VARCHAR(190) NOT NULL,
  phone VARCHAR(40) NOT NULL,
  child_name VARCHAR(190) NOT NULL,
  child_age INT NULL,
  comment TEXT NOT NULL,
  source ENUM('SITE','WHATSAPP','INSTAGRAM','TELEGRAM','MANUAL','REFERRAL') NOT NULL DEFAULT 'SITE',
  status ENUM('NEW','FIRST_CONTACT','CONSULTATION','TRIAL_BOOKED','TRIAL_COMPLETED','AWAITING_PAYMENT','ENROLLED','REJECTED') NOT NULL DEFAULT 'NEW',
  kanban_position DOUBLE NOT NULL DEFAULT 0,
  lost_reason VARCHAR(500) NULL,
  next_action_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  closed_at DATETIME NULL,
  PRIMARY KEY (id),
  UNIQUE KEY leads_number_unique (number),
  KEY leads_status_pos_idx (status, kanban_position),
  KEY leads_manager_status_idx (manager_id, status),
  KEY leads_branch_idx (branch_id),
  KEY leads_course_idx (course_id),
  KEY leads_created_idx (created_at),
  CONSTRAINT leads_client_fk FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE RESTRICT,
  CONSTRAINT leads_child_fk FOREIGN KEY (child_id) REFERENCES children (id) ON DELETE SET NULL,
  CONSTRAINT leads_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE SET NULL,
  CONSTRAINT leads_course_fk FOREIGN KEY (course_id) REFERENCES courses (id) ON DELETE SET NULL,
  CONSTRAINT leads_program_fk FOREIGN KEY (program_id) REFERENCES programs (id) ON DELETE SET NULL,
  CONSTRAINT leads_manager_fk FOREIGN KEY (manager_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS lead_stage_history (
  id CHAR(36) NOT NULL,
  lead_id CHAR(36) NOT NULL,
  from_status ENUM('NEW','FIRST_CONTACT','CONSULTATION','TRIAL_BOOKED','TRIAL_COMPLETED','AWAITING_PAYMENT','ENROLLED','REJECTED') NULL,
  to_status ENUM('NEW','FIRST_CONTACT','CONSULTATION','TRIAL_BOOKED','TRIAL_COMPLETED','AWAITING_PAYMENT','ENROLLED','REJECTED') NOT NULL,
  changed_by_id CHAR(36) NULL,
  note VARCHAR(500) NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY lead_stage_history_lead_idx (lead_id, created_at),
  CONSTRAINT lead_stage_history_lead_fk FOREIGN KEY (lead_id) REFERENCES leads (id) ON DELETE CASCADE,
  CONSTRAINT lead_stage_history_user_fk FOREIGN KEY (changed_by_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS students (
  id CHAR(36) NOT NULL,
  client_id CHAR(36) NOT NULL,
  child_id CHAR(36) NOT NULL,
  course_id CHAR(36) NULL,
  branch_id CHAR(36) NULL,
  manager_id CHAR(36) NULL,
  status ENUM('ACTIVE','PAUSED','GRADUATED','LEFT') NOT NULL DEFAULT 'ACTIVE',
  monthly_fee DECIMAL(12,2) NULL,
  enrolled_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  notes TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY students_branch_status_idx (branch_id, status),
  KEY students_child_idx (child_id),
  CONSTRAINT students_client_fk FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE RESTRICT,
  CONSTRAINT students_child_fk FOREIGN KEY (child_id) REFERENCES children (id) ON DELETE RESTRICT,
  CONSTRAINT students_course_fk FOREIGN KEY (course_id) REFERENCES courses (id) ON DELETE SET NULL,
  CONSTRAINT students_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE SET NULL,
  CONSTRAINT students_manager_fk FOREIGN KEY (manager_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS channels (
  id CHAR(36) NOT NULL,
  type ENUM('WHATSAPP','INSTAGRAM','TELEGRAM') NOT NULL,
  name VARCHAR(190) NOT NULL,
  provider VARCHAR(64) NOT NULL DEFAULT 'wazzup',
  external_channel_id VARCHAR(190) NULL,
  status ENUM('DISCONNECTED','CONNECTED','ERROR') NOT NULL DEFAULT 'DISCONNECTED',
  status_message VARCHAR(500) NULL,
  credentials_encrypted TEXT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY channels_provider_external_unique (provider, external_channel_id),
  KEY channels_type_active_idx (type, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS conversations (
  id CHAR(36) NOT NULL,
  channel_id CHAR(36) NOT NULL,
  external_chat_id VARCHAR(190) NOT NULL,
  client_id CHAR(36) NULL,
  lead_id CHAR(36) NULL,
  assigned_user_id CHAR(36) NULL,
  status ENUM('OPEN','PENDING','CLOSED') NOT NULL DEFAULT 'OPEN',
  ai_mode ENUM('AUTO','SUGGEST','MANUAL') NOT NULL DEFAULT 'SUGGEST',
  ai_enabled TINYINT(1) NOT NULL DEFAULT 1,
  subject VARCHAR(255) NULL,
  unread_count INT NOT NULL DEFAULT 0,
  last_message_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_inbound_at DATETIME NULL,
  closed_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY conversations_channel_chat_unique (channel_id, external_chat_id),
  KEY conversations_last_message_idx (last_message_at),
  KEY conversations_assignee_status_idx (assigned_user_id, status),
  KEY conversations_client_idx (client_id),
  CONSTRAINT conversations_channel_fk FOREIGN KEY (channel_id) REFERENCES channels (id) ON DELETE CASCADE,
  CONSTRAINT conversations_client_fk FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE SET NULL,
  CONSTRAINT conversations_lead_fk FOREIGN KEY (lead_id) REFERENCES leads (id) ON DELETE SET NULL,
  CONSTRAINT conversations_user_fk FOREIGN KEY (assigned_user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS messages (
  id CHAR(36) NOT NULL,
  conversation_id CHAR(36) NOT NULL,
  channel_id CHAR(36) NOT NULL,
  direction ENUM('INBOUND','OUTBOUND') NOT NULL,
  type ENUM('TEXT','IMAGE','VIDEO','DOCUMENT','AUDIO','STICKER','LOCATION','SYSTEM') NOT NULL DEFAULT 'TEXT',
  text TEXT NOT NULL,
  attachments JSON NULL,
  meta JSON NULL,
  external_id VARCHAR(190) NULL,
  status ENUM('PENDING','SENT','DELIVERED','READ','FAILED') NOT NULL DEFAULT 'PENDING',
  error VARCHAR(1000) NULL,
  is_internal_note TINYINT(1) NOT NULL DEFAULT 0,
  sender_user_id CHAR(36) NULL,
  ai_generated TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  sent_at DATETIME NULL,
  PRIMARY KEY (id),
  UNIQUE KEY messages_channel_external_unique (channel_id, external_id),
  KEY messages_conversation_created_idx (conversation_id, created_at),
  KEY messages_created_idx (created_at),
  CONSTRAINT messages_conversation_fk FOREIGN KEY (conversation_id) REFERENCES conversations (id) ON DELETE CASCADE,
  CONSTRAINT messages_channel_fk FOREIGN KEY (channel_id) REFERENCES channels (id) ON DELETE CASCADE,
  CONSTRAINT messages_sender_fk FOREIGN KEY (sender_user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ai_suggestions (
  id CHAR(36) NOT NULL,
  conversation_id CHAR(36) NOT NULL,
  source_message_id CHAR(36) NULL,
  proposed_text TEXT NOT NULL,
  language ENUM('RU','KK','EN') NOT NULL DEFAULT 'RU',
  model VARCHAR(120) NULL,
  confidence DOUBLE NULL,
  status ENUM('PENDING','APPROVED','REJECTED') NOT NULL DEFAULT 'PENDING',
  reviewed_by_id CHAR(36) NULL,
  reviewed_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ai_suggestions_conversation_status_idx (conversation_id, status),
  CONSTRAINT ai_suggestions_conversation_fk FOREIGN KEY (conversation_id) REFERENCES conversations (id) ON DELETE CASCADE,
  CONSTRAINT ai_suggestions_message_fk FOREIGN KEY (source_message_id) REFERENCES messages (id) ON DELETE SET NULL,
  CONSTRAINT ai_suggestions_user_fk FOREIGN KEY (reviewed_by_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS knowledge_base (
  id CHAR(36) NOT NULL,
  category VARCHAR(120) NOT NULL,
  language ENUM('RU','KK','EN') NOT NULL DEFAULT 'RU',
  course_id CHAR(36) NULL,
  branch_id CHAR(36) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  sort_order INT NOT NULL DEFAULT 0,
  updated_by_id CHAR(36) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY knowledge_language_active_idx (language, is_active),
  KEY knowledge_category_idx (category),
  CONSTRAINT knowledge_course_fk FOREIGN KEY (course_id) REFERENCES courses (id) ON DELETE SET NULL,
  CONSTRAINT knowledge_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE SET NULL,
  CONSTRAINT knowledge_user_fk FOREIGN KEY (updated_by_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS knowledge_base_translations (
  knowledge_id CHAR(36) NOT NULL,
  locale ENUM('ru','kk','en') NOT NULL,
  question VARCHAR(500) NOT NULL,
  answer TEXT NOT NULL,
  PRIMARY KEY (knowledge_id, locale),
  CONSTRAINT knowledge_translations_fk FOREIGN KEY (knowledge_id) REFERENCES knowledge_base (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ai_settings (
  id VARCHAR(32) NOT NULL DEFAULT 'singleton',
  enabled TINYINT(1) NOT NULL DEFAULT 0,
  provider VARCHAR(64) NOT NULL DEFAULT 'openai',
  base_url VARCHAR(500) NOT NULL DEFAULT '',
  model VARCHAR(190) NOT NULL DEFAULT '',
  temperature DOUBLE NOT NULL DEFAULT 0.3,
  system_prompt_ru TEXT NOT NULL,
  system_prompt_kk TEXT NOT NULL,
  system_prompt_en TEXT NOT NULL,
  default_mode ENUM('AUTO','SUGGEST','MANUAL') NOT NULL DEFAULT 'SUGGEST',
  working_hours_start VARCHAR(8) NOT NULL DEFAULT '09:00',
  working_hours_end VARCHAR(8) NOT NULL DEFAULT '20:00',
  handoff_keywords JSON NULL,
  max_auto_messages INT NOT NULL DEFAULT 20,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS automation_rules (
  id CHAR(36) NOT NULL,
  `key` VARCHAR(80) NOT NULL,
  name VARCHAR(190) NOT NULL,
  description TEXT NOT NULL,
  `trigger` VARCHAR(80) NOT NULL DEFAULT '',
  is_enabled TINYINT(1) NOT NULL DEFAULT 1,
  config JSON NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY automation_rules_key_unique (`key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS appointments (
  id CHAR(36) NOT NULL,
  client_id CHAR(36) NULL,
  child_id CHAR(36) NULL,
  lead_id CHAR(36) NULL,
  student_id CHAR(36) NULL,
  course_id CHAR(36) NULL,
  branch_id CHAR(36) NULL,
  manager_id CHAR(36) NULL,
  type ENUM('TRIAL','REGULAR','CONSULTATION') NOT NULL DEFAULT 'TRIAL',
  status ENUM('SCHEDULED','CONFIRMED','COMPLETED','CANCELLED','NO_SHOW') NOT NULL DEFAULT 'SCHEDULED',
  title VARCHAR(255) NOT NULL DEFAULT '',
  starts_at DATETIME NOT NULL,
  ends_at DATETIME NOT NULL,
  notes TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY appointments_starts_idx (starts_at),
  KEY appointments_branch_starts_idx (branch_id, starts_at),
  KEY appointments_status_idx (status),
  CONSTRAINT appointments_client_fk FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE SET NULL,
  CONSTRAINT appointments_child_fk FOREIGN KEY (child_id) REFERENCES children (id) ON DELETE SET NULL,
  CONSTRAINT appointments_lead_fk FOREIGN KEY (lead_id) REFERENCES leads (id) ON DELETE SET NULL,
  CONSTRAINT appointments_student_fk FOREIGN KEY (student_id) REFERENCES students (id) ON DELETE SET NULL,
  CONSTRAINT appointments_course_fk FOREIGN KEY (course_id) REFERENCES courses (id) ON DELETE SET NULL,
  CONSTRAINT appointments_branch_fk FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE SET NULL,
  CONSTRAINT appointments_manager_fk FOREIGN KEY (manager_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS activities (
  id CHAR(36) NOT NULL,
  type VARCHAR(80) NOT NULL,
  entity VARCHAR(80) NOT NULL,
  entity_id CHAR(36) NOT NULL,
  actor_id CHAR(36) NULL,
  lead_id CHAR(36) NULL,
  client_id CHAR(36) NULL,
  conversation_id CHAR(36) NULL,
  message TEXT NOT NULL,
  meta JSON NULL,
  ip VARCHAR(64) NULL,
  user_agent VARCHAR(500) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY activities_entity_idx (entity, entity_id, created_at),
  KEY activities_created_idx (created_at),
  KEY activities_lead_idx (lead_id, created_at),
  KEY activities_client_idx (client_id, created_at),
  KEY activities_conversation_idx (conversation_id, created_at),
  CONSTRAINT activities_actor_fk FOREIGN KEY (actor_id) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT activities_lead_fk FOREIGN KEY (lead_id) REFERENCES leads (id) ON DELETE SET NULL,
  CONSTRAINT activities_client_fk FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE SET NULL,
  CONSTRAINT activities_conversation_fk FOREIGN KEY (conversation_id) REFERENCES conversations (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS notifications (
  id CHAR(36) NOT NULL,
  user_id CHAR(36) NOT NULL,
  type VARCHAR(80) NOT NULL,
  title VARCHAR(255) NOT NULL,
  body TEXT NOT NULL,
  entity VARCHAR(80) NULL,
  entity_id CHAR(36) NULL,
  is_read TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY notifications_user_read_idx (user_id, is_read, created_at),
  CONSTRAINT notifications_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS webhook_events (
  id CHAR(36) NOT NULL,
  provider VARCHAR(64) NOT NULL,
  external_id VARCHAR(190) NOT NULL,
  payload JSON NOT NULL,
  processed_at DATETIME NULL,
  error TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY webhook_events_provider_external_unique (provider, external_id),
  KEY webhook_events_created_idx (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS jobs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  queue VARCHAR(255) NOT NULL,
  payload LONGTEXT NOT NULL,
  attempts TINYINT UNSIGNED NOT NULL,
  reserved_at INT UNSIGNED NULL,
  available_at INT UNSIGNED NOT NULL,
  created_at INT UNSIGNED NOT NULL,
  PRIMARY KEY (id),
  KEY jobs_queue_index (queue)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS job_batches (
  id VARCHAR(255) NOT NULL,
  name VARCHAR(255) NOT NULL,
  total_jobs INT NOT NULL,
  pending_jobs INT NOT NULL,
  failed_jobs INT NOT NULL,
  failed_job_ids LONGTEXT NOT NULL,
  options MEDIUMTEXT NULL,
  cancelled_at INT NULL,
  created_at INT NOT NULL,
  finished_at INT NULL,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS failed_jobs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  uuid VARCHAR(255) NOT NULL,
  connection TEXT NOT NULL,
  queue TEXT NOT NULL,
  payload LONGTEXT NOT NULL,
  exception LONGTEXT NOT NULL,
  failed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY failed_jobs_uuid_unique (uuid)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS cache (
  `key` VARCHAR(255) NOT NULL,
  value MEDIUMTEXT NOT NULL,
  expiration INT NOT NULL,
  PRIMARY KEY (`key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS cache_locks (
  `key` VARCHAR(255) NOT NULL,
  owner VARCHAR(255) NOT NULL,
  expiration INT NOT NULL,
  PRIMARY KEY (`key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sessions (
  id VARCHAR(255) NOT NULL,
  user_id CHAR(36) NULL,
  ip_address VARCHAR(45) NULL,
  user_agent TEXT NULL,
  payload LONGTEXT NOT NULL,
  last_activity INT NOT NULL,
  PRIMARY KEY (id),
  KEY sessions_user_id_index (user_id),
  KEY sessions_last_activity_index (last_activity)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;
