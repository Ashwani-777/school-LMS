-- School management database (PostgreSQL 13 or newer)
-- "npm run setup" in the backend folder runs this file for you.

-- Exactly ten classes can exist: ids 1 to 10.
CREATE TABLE IF NOT EXISTS classes (
  id    smallint PRIMARY KEY CHECK (id BETWEEN 1 AND 10),
  name  text NOT NULL UNIQUE
);

-- UNIQUE on class_id means one teacher per class.
CREATE TABLE IF NOT EXISTS teachers (
  id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  class_id  smallint NOT NULL UNIQUE REFERENCES classes (id),
  name      text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80)
);

-- Roll numbers start at 100: Class 1 has 100-109, Class 2 has 110-119, up to 199 in Class 10.
-- That range also means at most ten students per class.
CREATE TABLE IF NOT EXISTS students (
  id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  class_id  smallint NOT NULL REFERENCES classes (id),
  roll_no   smallint NOT NULL,
  name      text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
  UNIQUE (class_id, roll_no)
);

-- Older versions used roll numbers 1 to 10. This moves them to the new numbers once.
ALTER TABLE students DROP CONSTRAINT IF EXISTS students_roll_no_check;
ALTER TABLE students DROP CONSTRAINT IF EXISTS students_roll_range;
UPDATE students SET roll_no = 99 + (class_id - 1) * 10 + roll_no WHERE roll_no <= 10;
ALTER TABLE students ADD CONSTRAINT students_roll_range
  CHECK (roll_no BETWEEN 100 + (class_id - 1) * 10 AND 109 + (class_id - 1) * 10);

-- People who can sign in. A teacher account is tied to one teacher.
CREATE TABLE IF NOT EXISTS users (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username       text NOT NULL UNIQUE,
  password_hash  text NOT NULL,
  role           text NOT NULL CHECK (role IN ('admin', 'teacher')),
  teacher_id     integer UNIQUE REFERENCES teachers (id),
  CHECK ((role = 'teacher') = (teacher_id IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  text PRIMARY KEY,
  user_id     integer NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at  timestamptz NOT NULL
);

-- One row per person per day. Saving the same day again updates the row.
CREATE TABLE IF NOT EXISTS student_attendance (
  student_id  integer NOT NULL REFERENCES students (id),
  day         date NOT NULL,
  status      text NOT NULL CHECK (status IN ('present', 'absent', 'late', 'leave')),
  marked_by   integer NOT NULL REFERENCES users (id),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (student_id, day)
);

CREATE TABLE IF NOT EXISTS teacher_attendance (
  teacher_id  integer NOT NULL REFERENCES teachers (id),
  day         date NOT NULL,
  status      text NOT NULL CHECK (status IN ('present', 'absent', 'late', 'leave')),
  marked_by   integer NOT NULL REFERENCES users (id),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (teacher_id, day)
);

CREATE INDEX IF NOT EXISTS student_attendance_day ON student_attendance (day);
CREATE INDEX IF NOT EXISTS teacher_attendance_day ON teacher_attendance (day);

-- ---------- Subjects, marks and homework ----------

-- Each class has its own subjects.
CREATE TABLE IF NOT EXISTS subjects (
  id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  class_id  smallint NOT NULL REFERENCES classes (id),
  name      text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 60),
  UNIQUE (class_id, name),
  UNIQUE (id, class_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS students_id_class ON students (id, class_id);

-- Exams are the same for the whole school.
CREATE TABLE IF NOT EXISTS exams (
  id         smallint PRIMARY KEY,
  name       text NOT NULL UNIQUE,
  max_marks  smallint NOT NULL CHECK (max_marks > 0)
);

-- The two class_id links make sure a student only gets marks in subjects of their own class.
CREATE TABLE IF NOT EXISTS marks (
  student_id  integer NOT NULL,
  subject_id  integer NOT NULL,
  class_id    smallint NOT NULL,
  exam_id     smallint NOT NULL REFERENCES exams (id),
  score       numeric(5,1) NOT NULL CHECK (score >= 0),
  marked_by   integer NOT NULL REFERENCES users (id),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (student_id, subject_id, exam_id),
  FOREIGN KEY (student_id, class_id) REFERENCES students (id, class_id),
  FOREIGN KEY (subject_id, class_id) REFERENCES subjects (id, class_id)
);

CREATE TABLE IF NOT EXISTS homework (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  class_id    smallint NOT NULL,
  subject_id  integer NOT NULL,
  title       text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 120),
  details     text NOT NULL DEFAULT '' CHECK (length(details) <= 1000),
  given_on    date NOT NULL,
  due_on      date NOT NULL,
  created_by  integer NOT NULL REFERENCES users (id),
  CHECK (due_on >= given_on),
  FOREIGN KEY (subject_id, class_id) REFERENCES subjects (id, class_id)
);
CREATE INDEX IF NOT EXISTS homework_class ON homework (class_id, due_on);

-- ---------- Learning: student logins, lessons, homework answers, quizzes ----------

ALTER TABLE users ADD COLUMN IF NOT EXISTS student_id integer UNIQUE REFERENCES students (id);
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_check;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_matches;
ALTER TABLE users ADD CONSTRAINT users_role_matches CHECK (
  role IN ('admin', 'teacher', 'student')
  AND (role = 'teacher') = (teacher_id IS NOT NULL)
  AND (role = 'student') = (student_id IS NOT NULL)
);

-- Student usernames follow the roll number: student100 to student199
UPDATE users u SET username = 'student' || s.roll_no FROM students s
  WHERE s.id = u.student_id AND u.username <> 'student' || s.roll_no;

CREATE TABLE IF NOT EXISTS lessons (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  class_id    smallint NOT NULL,
  subject_id  integer NOT NULL,
  title       text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 120),
  body        text NOT NULL DEFAULT '' CHECK (length(body) <= 10000),
  link        text NOT NULL DEFAULT '' CHECK (link = '' OR link ~ '^https?://'),
  created_by  integer NOT NULL REFERENCES users (id),
  FOREIGN KEY (subject_id, class_id) REFERENCES subjects (id, class_id)
);

CREATE TABLE IF NOT EXISTS lesson_done (
  lesson_id   integer NOT NULL REFERENCES lessons (id) ON DELETE CASCADE,
  student_id  integer NOT NULL REFERENCES students (id),
  PRIMARY KEY (lesson_id, student_id)
);

-- One answer per student. "checked" locks the answer.
CREATE TABLE IF NOT EXISTS homework_answers (
  homework_id  integer NOT NULL REFERENCES homework (id) ON DELETE CASCADE,
  student_id   integer NOT NULL REFERENCES students (id),
  answer       text NOT NULL CHECK (length(trim(answer)) BETWEEN 1 AND 5000),
  sent_on      date NOT NULL,
  checked      boolean NOT NULL DEFAULT false,
  remark       text NOT NULL DEFAULT '' CHECK (length(remark) <= 500),
  PRIMARY KEY (homework_id, student_id)
);

-- questions: [{ "text": "...", "options": ["..."], "correct": 0 }]
CREATE TABLE IF NOT EXISTS quizzes (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  class_id    smallint NOT NULL,
  subject_id  integer NOT NULL,
  title       text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 120),
  questions   jsonb NOT NULL,
  created_by  integer NOT NULL REFERENCES users (id),
  FOREIGN KEY (subject_id, class_id) REFERENCES subjects (id, class_id)
);

-- One try per student for each quiz.
CREATE TABLE IF NOT EXISTS quiz_results (
  quiz_id     integer NOT NULL REFERENCES quizzes (id) ON DELETE CASCADE,
  student_id  integer NOT NULL REFERENCES students (id),
  answers     jsonb NOT NULL,
  score       smallint NOT NULL,
  PRIMARY KEY (quiz_id, student_id)
);

-- One photo or PDF with each homework answer. An answer can be text, a file, or both.
ALTER TABLE homework_answers DROP CONSTRAINT IF EXISTS homework_answers_answer_check;
ALTER TABLE homework_answers ADD CONSTRAINT homework_answers_answer_check CHECK (length(answer) <= 5000);

CREATE TABLE IF NOT EXISTS homework_files (
  homework_id  integer NOT NULL,
  student_id   integer NOT NULL,
  name         text NOT NULL,
  type         text NOT NULL CHECK (type IN ('image/jpeg', 'image/png', 'application/pdf')),
  data         bytea NOT NULL CHECK (length(data) <= 5242880),
  PRIMARY KEY (homework_id, student_id),
  FOREIGN KEY (homework_id, student_id) REFERENCES homework_answers (homework_id, student_id) ON DELETE CASCADE
);
