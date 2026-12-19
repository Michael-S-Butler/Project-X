-- Project X MVP schema. Test users only: not HIPAA grade hosting (see spec).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE employers (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL,
  join_code     text NOT NULL UNIQUE,          -- patients type this to link their employer plan
  access_hash   text NOT NULL,                 -- scrypt hash of the dashboard access code
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE practices (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL,
  join_code     text NOT NULL UNIQUE,          -- patients type this to share compliance with the practice
  access_hash   text NOT NULL,                 -- scrypt hash of the console access code
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE patients (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash               text NOT NULL UNIQUE,  -- sha256 of the app's bearer token
  first_name               text NOT NULL,
  phone                    text,                  -- E.164; needed for the phone channel and for practice follow up
  timezone                 text NOT NULL,
  reminder_time            time NOT NULL DEFAULT '10:00',
  channel                  text NOT NULL CHECK (channel IN ('app', 'phone')),
  employer_id              uuid REFERENCES employers(id),
  practice_id              uuid REFERENCES practices(id),
  consent_version          text NOT NULL,
  consented_at             timestamptz NOT NULL,
  consent_voice            boolean NOT NULL,      -- voice recording and transcription
  consent_practice_share   boolean NOT NULL,      -- individual compliance shared with the practice
  consent_employer_aggregate boolean NOT NULL,    -- de-identified aggregate shared with the employer
  push_token               text,
  is_synthetic             boolean NOT NULL DEFAULT false,  -- demo cohort rows, never real people
  withdrawn_at             timestamptz,
  created_at               timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE cases (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id       uuid NOT NULL UNIQUE REFERENCES patients(id) ON DELETE CASCADE,
  procedure        text NOT NULL,
  procedure_other  text,
  region           text NOT NULL,
  level_from       text,
  level_to         text,
  level_count      int,
  extent           text NOT NULL DEFAULT 'unknown',     -- total / partial
  technique        text NOT NULL DEFAULT 'unknown',     -- open / minimally invasive
  approach         text NOT NULL DEFAULT 'unknown',
  surgeon_name     text,
  surgeon_npi      text,
  facility         text,
  hardware         text,                                -- implant system or manufacturer, null if none
  surgery_date     date NOT NULL,
  enrolled_on      date NOT NULL,
  -- Claims matching through the employer's TPA is out of MVP scope; an admin can verify by hand.
  verification     text NOT NULL DEFAULT 'unverified' CHECK (verification IN ('unverified', 'verified', 'non_concordant')),
  milestones_na    text[] NOT NULL DEFAULT '{}',
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE checkins (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id           uuid NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  key               text NOT NULL,
  kind              text NOT NULL CHECK (kind IN ('enrollment', 'daily', 'weekly', 'monthly')),
  label             text NOT NULL,
  scheduled_date    date NOT NULL,
  post_op_day       int NOT NULL,
  promis            boolean NOT NULL,
  satisfaction      boolean NOT NULL,
  completed_at      timestamptz,
  channel           text CHECK (channel IN ('app', 'phone')),
  input_mode        text CHECK (input_mode IN ('voice', 'text', 'mixed')),
  responses         jsonb,          -- [{questionId, prompt, text, inputMode}]
  answers           jsonb,          -- CheckinAnswers, confirmed by the patient
  extraction_method text,           -- claude / rules / direct
  promis_raw        int,
  call_attempts     int NOT NULL DEFAULT 0,
  last_call_at      timestamptz,
  UNIQUE (case_id, key)
);
CREATE INDEX checkins_case_date ON checkins (case_id, scheduled_date);
CREATE INDEX checkins_open_phone ON checkins (scheduled_date) WHERE completed_at IS NULL;

CREATE TABLE milestones (
  case_id      uuid NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  type         text NOT NULL CHECK (type IN ('pain_meds_stopped', 'independent_adl', 'return_to_work', 'return_to_driving')),
  achieved_on  date NOT NULL,
  post_op_day  int NOT NULL,
  checkin_id   uuid REFERENCES checkins(id) ON DELETE SET NULL,
  PRIMARY KEY (case_id, type)
);

CREATE TABLE activity (
  case_id   uuid NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  day       date NOT NULL,
  steps     int NOT NULL CHECK (steps >= 0 AND steps < 200000),
  source    text NOT NULL,
  PRIMARY KEY (case_id, day, source)
);

CREATE TABLE audio_clips (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id  uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  checkin_id  uuid REFERENCES checkins(id) ON DELETE CASCADE,
  question_id text NOT NULL,
  mime_type   text NOT NULL,
  transcript  text,
  provider    text,
  created_at  timestamptz NOT NULL DEFAULT now()
  -- Audio bytes are not stored after transcription in the MVP.
);

CREATE TABLE practice_followups (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  practice_id uuid NOT NULL REFERENCES practices(id) ON DELETE CASCADE,
  patient_id  uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  note        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_log (
  id         bigserial PRIMARY KEY,
  actor      text NOT NULL,        -- patient:<id>, practice:<id>, employer:<id>, admin, system
  action     text NOT NULL,
  detail     jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
