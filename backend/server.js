// Serves the website and the attendance API.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Pool } = require('pg');
const { hashPassword, checkPassword } = require('./passwords');

const PORT = Number(process.env.PORT || 3000);
const TIMEZONE = process.env.SCHOOL_TIMEZONE || 'Asia/Kolkata';
const SECURE = process.env.COOKIE_SECURE === 'true' ? '; Secure' : '';
const SESSION_HOURS = 12;
const STATUSES = ['present', 'absent', 'late', 'leave'];

const pool = new Pool({ database: process.env.PGDATABASE || 'school_attendance' });
pool.on('error', (err) => console.error('Database connection lost:', err.message));

/* ---------- helpers ---------- */

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const rows = async (sql, params) => (await pool.query(sql, params)).rows;
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');
// en-CA formats dates as YYYY-MM-DD
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE }).format(new Date());

function validDate(value) {
  const ok = /^\d{4}-\d{2}-\d{2}$/.test(value || '');
  const date = ok ? new Date(`${value}T00:00:00Z`) : null;
  if (!ok || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value || value < '2000-01-01') {
    throw new HttpError(400, 'Choose a valid date.');
  }
  return value;
}

function markableDate(value) {
  validDate(value);
  if (value > today()) throw new HttpError(400, 'Attendance cannot be marked for a future date.');
  return value;
}

function validMonth(value) {
  validDate(`${value}-01`);
  return `${value}-01`;
}

function validMarks(marks) {
  const ok =
    Array.isArray(marks) &&
    marks.length > 0 &&
    marks.length <= 10 &&
    marks.every((m) => m && Number.isInteger(m.id) && STATUSES.includes(m.status)) &&
    new Set(marks.map((m) => m.id)).size === marks.length;
  if (!ok) throw new HttpError(400, 'The attendance marks are not valid.');
  return marks;
}

function validPeople(people) {
  if (!Array.isArray(people) || people.length === 0 || people.length > 10) {
    throw new HttpError(400, 'The list of names is not valid.');
  }
  return people.map((p) => {
    const name = p && typeof p.name === 'string' ? p.name.trim() : '';
    if (!p || !Number.isInteger(p.id) || !name || name.length > 80) {
      throw new HttpError(400, 'Every name needs 1 to 80 characters.');
    }
    return { id: p.id, name };
  });
}

function validPassword(value) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 200) {
    throw new HttpError(400, 'Use a password with at least 8 characters.');
  }
  return value;
}

function adminOnly(user) {
  if (user.role !== 'admin') throw new HttpError(403, 'Only the principal can do this.');
}

function classAccess(user, id) {
  if (user.role === 'student') throw new HttpError(403, 'Only teachers can do this.');
  const classId = Number(id);
  if (classId < 1 || classId > 10) throw new HttpError(404, 'That class does not exist.');
  if (user.role !== 'admin' && user.class_id !== classId) {
    throw new HttpError(403, 'You can only open your own class.');
  }
  return classId;
}

/* ---------- sign in ---------- */

const failures = new Map(); // slows down password guessing
const MAX_FAILURES = 10;
const FAILURE_WINDOW = 15 * 60 * 1000;
setInterval(() => {
  for (const [key, f] of failures) if (Date.now() - f.since > FAILURE_WINDOW) failures.delete(key);
}, 60 * 1000).unref();

function sessionToken(req) {
  const match = /(?:^|;\s*)session=([a-f0-9]{64})/.exec(req.headers.cookie || '');
  return match ? match[1] : null;
}

async function currentUser(req) {
  const token = sessionToken(req);
  if (!token) return null;
  const found = await rows(
    `SELECT u.id, u.username, u.role, u.teacher_id, u.student_id,
            coalesce(t.class_id, st.class_id) AS class_id, coalesce(t.name, st.name) AS person_name
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN teachers t ON t.id = u.teacher_id
       LEFT JOIN students st ON st.id = u.student_id
      WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [sha256(token)]
  );
  return found[0] || null;
}

const publicUser = (u) => ({
  role: u.role,
  name: u.person_name || 'Principal',
  classId: u.class_id || null,
  today: today(),
});

async function login({ req, res, body }) {
  const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const key = `${req.socket.remoteAddress}|${username.slice(0, 80)}`;
  let failed = failures.get(key);
  if (failed && Date.now() - failed.since > FAILURE_WINDOW) failed = null;
  if (failed && failed.count >= MAX_FAILURES) {
    throw new HttpError(429, 'Too many wrong passwords. Try again in 15 minutes.');
  }
  const found = await rows(
    `SELECT u.id, u.role, u.password_hash,
            coalesce(t.class_id, st.class_id) AS class_id, coalesce(t.name, st.name) AS person_name
       FROM users u
       LEFT JOIN teachers t ON t.id = u.teacher_id
       LEFT JOIN students st ON st.id = u.student_id
      WHERE u.username = $1`,
    [username]
  );
  const user = found[0];
  if (!user || password.length > 200 || !(await checkPassword(password, user.password_hash))) {
    failures.set(key, { count: (failed ? failed.count : 0) + 1, since: failed ? failed.since : Date.now() });
    throw new HttpError(401, 'Wrong username or password.');
  }
  failures.delete(key);
  const token = crypto.randomBytes(32).toString('hex');
  await rows('DELETE FROM sessions WHERE expires_at < now()');
  await rows(
    'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(hours => $3::int))',
    [sha256(token), user.id, SESSION_HOURS]
  );
  res.setHeader('Set-Cookie', `session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_HOURS * 3600}${SECURE}`);
  return publicUser(user);
}

async function logout({ req, res }) {
  const token = sessionToken(req);
  if (token) await rows('DELETE FROM sessions WHERE token_hash = $1', [sha256(token)]);
  res.setHeader('Set-Cookie', `session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${SECURE}`);
  return { ok: true };
}

async function changeOwnPassword({ user, body }) {
  const next = validPassword(body.next);
  const [account] = await rows('SELECT password_hash FROM users WHERE id = $1', [user.id]);
  const current = typeof body.current === 'string' ? body.current.slice(0, 200) : '';
  if (!(await checkPassword(current, account.password_hash))) {
    throw new HttpError(400, 'The current password is wrong.');
  }
  await rows('UPDATE users SET password_hash = $1 WHERE id = $2', [await hashPassword(next), user.id]);
  return { ok: true };
}

/* ---------- attendance ---------- */

// Principal: all ten classes on one day
async function daySummary({ user, query }) {
  adminOnly(user);
  const date = validDate(query.get('date'));
  return rows(
    `SELECT c.id, c.name, t.id AS teacher_id, t.name AS teacher_name, ta.status AS teacher_status,
            count(sa.status)::int AS marked,
            (count(*) FILTER (WHERE sa.status = 'present'))::int AS present,
            (count(*) FILTER (WHERE sa.status = 'absent'))::int AS absent,
            (count(*) FILTER (WHERE sa.status = 'late'))::int AS late,
            (count(*) FILTER (WHERE sa.status = 'leave'))::int AS leave
       FROM classes c
       JOIN teachers t ON t.class_id = c.id
       LEFT JOIN teacher_attendance ta ON ta.teacher_id = t.id AND ta.day = $1::date
       LEFT JOIN students s ON s.class_id = c.id
       LEFT JOIN student_attendance sa ON sa.student_id = s.id AND sa.day = $1::date
      GROUP BY c.id, t.id, ta.status
      ORDER BY c.id`,
    [date]
  );
}

async function saveTeacherMarks({ user, body }) {
  adminOnly(user);
  const date = markableDate(body.date);
  const marks = validMarks(body.marks);
  await rows(
    `INSERT INTO teacher_attendance (teacher_id, day, status, marked_by)
     SELECT t.id, $1::date, m.status, $3::int
       FROM jsonb_to_recordset($2::jsonb) AS m(id int, status text)
       JOIN teachers t ON t.id = m.id
     ON CONFLICT (teacher_id, day) DO UPDATE
       SET status = EXCLUDED.status, marked_by = EXCLUDED.marked_by, updated_at = now()`,
    [date, JSON.stringify(marks), user.id]
  );
  return { ok: true };
}

async function classDay({ user, params, query }) {
  const classId = classAccess(user, params[0]);
  const date = validDate(query.get('date'));
  const [info] = await rows(
    'SELECT c.id, c.name, t.name AS teacher_name FROM classes c JOIN teachers t ON t.class_id = c.id WHERE c.id = $1',
    [classId]
  );
  const students = await rows(
    `SELECT s.id, s.roll_no, s.name, sa.status
       FROM students s
       LEFT JOIN student_attendance sa ON sa.student_id = s.id AND sa.day = $2::date
      WHERE s.class_id = $1 ORDER BY s.roll_no`,
    [classId, date]
  );
  return { ...info, students };
}

async function saveClassDay({ user, params, body }) {
  const classId = classAccess(user, params[0]);
  const date = markableDate(body.date);
  const marks = validMarks(body.marks);
  const students = await rows('SELECT id FROM students WHERE class_id = $1', [classId]);
  const ids = new Set(marks.map((m) => m.id));
  if (students.length !== marks.length || !students.every((s) => ids.has(s.id))) {
    throw new HttpError(400, 'Mark every student in the class before saving.');
  }
  await rows(
    `INSERT INTO student_attendance (student_id, day, status, marked_by)
     SELECT m.id, $1::date, m.status, $3::int
       FROM jsonb_to_recordset($2::jsonb) AS m(id int, status text)
     ON CONFLICT (student_id, day) DO UPDATE
       SET status = EXCLUDED.status, marked_by = EXCLUDED.marked_by, updated_at = now()`,
    [date, JSON.stringify(marks), user.id]
  );
  return { ok: true };
}

// "marks" comes back as { "1": "present", "2": "absent", ... } keyed by day of the month
async function classMonth({ user, params, query }) {
  const classId = classAccess(user, params[0]);
  const first = validMonth(query.get('month'));
  return rows(
    `SELECT s.id, s.roll_no AS number, s.name,
            coalesce(json_object_agg(extract(day FROM a.day)::int, a.status)
                     FILTER (WHERE a.day IS NOT NULL), '{}') AS marks
       FROM students s
       LEFT JOIN student_attendance a ON a.student_id = s.id
             AND a.day >= $2::date AND a.day < $2::date + interval '1 month'
      WHERE s.class_id = $1
      GROUP BY s.id ORDER BY s.roll_no`,
    [classId, first]
  );
}

// Principal sees all teachers, a teacher sees only their own line
async function teachersMonth({ user, query }) {
  const first = validMonth(query.get('month'));
  return rows(
    `SELECT t.id, t.class_id AS number, t.name,
            coalesce(json_object_agg(extract(day FROM a.day)::int, a.status)
                     FILTER (WHERE a.day IS NOT NULL), '{}') AS marks
       FROM teachers t
       LEFT JOIN teacher_attendance a ON a.teacher_id = t.id
             AND a.day >= $1::date AND a.day < $1::date + interval '1 month'
      WHERE $2::int IS NULL OR t.id = $2::int
      GROUP BY t.id ORDER BY t.class_id`,
    [first, user.role === 'admin' ? null : user.teacher_id]
  );
}

// A teacher marks their own attendance for today. The principal's mark always wins.
async function saveMyAttendance({ user, body }) {
  if (user.role !== 'teacher') throw new HttpError(403, 'Only teachers mark their own attendance.');
  if (!STATUSES.includes(body.status)) throw new HttpError(400, 'Choose present, absent, late or leave.');
  const saved = await rows(
    `INSERT INTO teacher_attendance (teacher_id, day, status, marked_by) VALUES ($1, $2::date, $3, $4)
     ON CONFLICT (teacher_id, day) DO UPDATE SET status = EXCLUDED.status, updated_at = now()
       WHERE teacher_attendance.marked_by = EXCLUDED.marked_by
     RETURNING teacher_id`,
    [user.teacher_id, today(), body.status, user.id]
  );
  if (!saved.length) throw new HttpError(409, 'The principal has already marked you for today. Ask the principal to change it.');
  return { ok: true };
}

/* ---------- subjects, marks and homework ---------- */

const classSubjects = (classId) => rows('SELECT id, name FROM subjects WHERE class_id = $1 ORDER BY id', [classId]);

function validText(value, max, message) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > max) throw new HttpError(400, message);
  return text;
}

async function listSubjects({ user, params }) {
  return classSubjects(classAccess(user, params[0]));
}

async function addSubject({ user, params, body }) {
  const classId = classAccess(user, params[0]);
  const name = validText(body.name, 60, 'Enter a subject name of up to 60 characters.');
  if ((await classSubjects(classId)).length >= 12) throw new HttpError(400, 'A class can have up to 12 subjects.');
  const added = await rows(
    'INSERT INTO subjects (class_id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id, name', [classId, name]);
  if (!added.length) throw new HttpError(409, 'This class already has that subject.');
  return added[0];
}

async function removeSubject({ user, params }) {
  const classId = classAccess(user, params[0]);
  try {
    await rows('DELETE FROM subjects WHERE id = $1 AND class_id = $2', [Number(params[1]), classId]);
  } catch (err) {
    if (err.code === '23503') throw new HttpError(409, 'This subject is in use, so it cannot be removed.');
    throw err;
  }
  return { ok: true };
}

// Everything the marks page and the student report need
async function classMarks({ user, params }) {
  const classId = classAccess(user, params[0]);
  const [exams, subjects, students, marks] = await Promise.all([
    rows('SELECT id, name, max_marks FROM exams ORDER BY id'),
    classSubjects(classId),
    rows('SELECT id, roll_no, name FROM students WHERE class_id = $1 ORDER BY roll_no', [classId]),
    rows('SELECT student_id, subject_id, exam_id, score::float8 AS score FROM marks WHERE class_id = $1', [classId]),
  ]);
  return { exams, subjects, students, marks };
}

async function saveClassMarks({ user, params, body }) {
  const classId = classAccess(user, params[0]);
  const { exams, subjects, students } = await classMarks({ user, params });
  const exam = exams.find((e) => e.id === body.examId);
  if (!exam) throw new HttpError(400, 'Choose an exam.');
  const list = Array.isArray(body.marks) ? body.marks : [];
  const studentIds = new Set(students.map((s) => s.id));
  const subjectIds = new Set(subjects.map((s) => s.id));
  const seen = new Set();
  for (const m of list) {
    const key = m && `${m.student_id}|${m.subject_id}`;
    if (!m || !studentIds.has(m.student_id) || !subjectIds.has(m.subject_id) || seen.has(key)) {
      throw new HttpError(400, 'The marks do not match this class. Reload the page and try again.');
    }
    seen.add(key);
    const ok = m.score === null || (typeof m.score === 'number' && m.score >= 0 && m.score <= exam.max_marks);
    if (!ok) throw new HttpError(400, `Marks must be between 0 and ${exam.max_marks}.`);
  }
  if (!list.length) throw new HttpError(400, 'There are no marks to save.');
  // An empty box removes the mark
  await rows(
    `WITH input AS (
       SELECT * FROM jsonb_to_recordset($1::jsonb) AS m(student_id int, subject_id int, score numeric)
     ), cleared AS (
       DELETE FROM marks USING input i
        WHERE marks.student_id = i.student_id AND marks.subject_id = i.subject_id
          AND marks.exam_id = $2::smallint AND i.score IS NULL
     )
     INSERT INTO marks (student_id, subject_id, class_id, exam_id, score, marked_by)
     SELECT student_id, subject_id, $3::smallint, $2::smallint, score, $4::int FROM input WHERE score IS NOT NULL
     ON CONFLICT (student_id, subject_id, exam_id) DO UPDATE
       SET score = EXCLUDED.score, marked_by = EXCLUDED.marked_by, updated_at = now()`,
    [JSON.stringify(list), exam.id, classId, user.id]
  );
  return { ok: true };
}

async function listHomework({ user, params }) {
  const classId = classAccess(user, params[0]);
  const homework = await rows(
    `SELECT h.id, h.subject_id, s.name AS subject, h.title, h.details, h.given_on::text, h.due_on::text,
            (SELECT count(*)::int FROM homework_answers a WHERE a.homework_id = h.id) AS sent,
            (SELECT count(*)::int FROM homework_answers a WHERE a.homework_id = h.id AND a.checked) AS checked
       FROM homework h JOIN subjects s ON s.id = h.subject_id
      WHERE h.class_id = $1 ORDER BY h.due_on DESC, h.id DESC LIMIT 200`,
    [classId]
  );
  return { subjects: await classSubjects(classId), homework };
}

async function saveHomework({ user, params, body }) {
  const classId = classAccess(user, params[0]);
  const title = validText(body.title, 120, 'Enter the homework in up to 120 characters.');
  const details = typeof body.details === 'string' ? body.details.trim() : '';
  if (details.length > 1000) throw new HttpError(400, 'Keep the details under 1000 characters.');
  const due = validDate(body.due_on);
  if (!(await classSubjects(classId)).some((s) => s.id === body.subject_id)) {
    throw new HttpError(400, 'Choose a subject of this class.');
  }
  if (params[1]) {
    const changed = await rows(
      `UPDATE homework SET subject_id = $3, title = $4, details = $5, due_on = $6::date
        WHERE id = $1 AND class_id = $2 AND given_on <= $6::date RETURNING id`,
      [Number(params[1]), classId, body.subject_id, title, details, due]
    );
    if (!changed.length) throw new HttpError(400, 'The due date cannot be before the day the homework was given.');
  } else {
    if (due < today()) throw new HttpError(400, 'The due date cannot be in the past.');
    await rows(
      `INSERT INTO homework (class_id, subject_id, title, details, given_on, due_on, created_by)
       VALUES ($1, $2, $3, $4, $5::date, $6::date, $7)`,
      [classId, body.subject_id, title, details, today(), due, user.id]
    );
  }
  return { ok: true };
}

async function removeHomework({ user, params }) {
  await rows('DELETE FROM homework WHERE id = $1 AND class_id = $2', [Number(params[1]), classAccess(user, params[0])]);
  return { ok: true };
}

/* ---------- lessons, homework answers and quizzes (staff) ---------- */

async function checkSubject(classId, id) {
  if (!(await classSubjects(classId)).some((s) => s.id === id)) throw new HttpError(400, 'Choose a subject of this class.');
  return id;
}

function validLink(value) {
  const link = typeof value === 'string' ? value.trim() : '';
  if (!link) return '';
  let ok = link.length <= 500;
  try {
    ok = ok && ['http:', 'https:'].includes(new URL(link).protocol) && /^https?:\/\//.test(link);
  } catch {
    ok = false;
  }
  if (!ok) throw new HttpError(400, 'The link must start with https:// or http://');
  return link;
}

async function listLessons({ user, params }) {
  const classId = classAccess(user, params[0]);
  const lessons = await rows(
    `SELECT l.id, l.subject_id, s.name AS subject, l.title, l.body, l.link,
            (SELECT count(*)::int FROM lesson_done d WHERE d.lesson_id = l.id) AS finished
       FROM lessons l JOIN subjects s ON s.id = l.subject_id WHERE l.class_id = $1 ORDER BY l.id DESC`,
    [classId]
  );
  return { subjects: await classSubjects(classId), lessons };
}

async function saveLesson({ user, params, body }) {
  const classId = classAccess(user, params[0]);
  const title = validText(body.title, 120, 'Enter a lesson title of up to 120 characters.');
  const text = typeof body.body === 'string' ? body.body.trim() : '';
  if (text.length > 10000) throw new HttpError(400, 'Keep the lesson under 10,000 characters.');
  const link = validLink(body.link);
  if (!text && !link) throw new HttpError(400, 'Add some notes or a link.');
  const subject = await checkSubject(classId, body.subject_id);
  if (params[1]) {
    await rows('UPDATE lessons SET subject_id = $3, title = $4, body = $5, link = $6 WHERE id = $1 AND class_id = $2',
      [Number(params[1]), classId, subject, title, text, link]);
  } else {
    await rows('INSERT INTO lessons (class_id, subject_id, title, body, link, created_by) VALUES ($1, $2, $3, $4, $5, $6)',
      [classId, subject, title, text, link, user.id]);
  }
  return { ok: true };
}

async function removeLesson({ user, params }) {
  await rows('DELETE FROM lessons WHERE id = $1 AND class_id = $2', [Number(params[1]), classAccess(user, params[0])]);
  return { ok: true };
}

async function homeworkAnswers({ user, params }) {
  const classId = classAccess(user, params[0]);
  const [homework] = await rows(
    'SELECT h.id, h.title, h.due_on::text, s.name AS subject FROM homework h JOIN subjects s ON s.id = h.subject_id WHERE h.id = $1 AND h.class_id = $2',
    [Number(params[1]), classId]
  );
  if (!homework) throw new HttpError(404, 'That homework was removed.');
  const students = await rows(
    `SELECT s.id, s.roll_no, s.name, a.answer, a.sent_on::text, a.checked, a.remark, f.name AS file_name, f.type AS file_type
       FROM students s LEFT JOIN homework_answers a ON a.student_id = s.id AND a.homework_id = $1
       LEFT JOIN homework_files f ON f.student_id = s.id AND f.homework_id = $1
      WHERE s.class_id = $2 ORDER BY s.roll_no`,
    [homework.id, classId]
  );
  return { ...homework, students };
}

async function checkAnswer({ user, params, body }) {
  const classId = classAccess(user, params[0]);
  const remark = typeof body.remark === 'string' ? body.remark.trim() : '';
  if (remark.length > 500) throw new HttpError(400, 'Keep the remark under 500 characters.');
  if (!Number.isInteger(body.student_id)) throw new HttpError(400, 'Choose a student.');
  const changed = await rows(
    `UPDATE homework_answers a SET checked = true, remark = $4 FROM homework h
      WHERE h.id = a.homework_id AND h.id = $1 AND h.class_id = $2 AND a.student_id = $3 RETURNING a.student_id`,
    [Number(params[1]), classId, body.student_id, remark]
  );
  if (!changed.length) throw new HttpError(404, 'This student has not sent an answer.');
  return { ok: true };
}

async function listQuizzes({ user, params }) {
  const classId = classAccess(user, params[0]);
  const [subjects, quizzes, results] = await Promise.all([
    classSubjects(classId),
    rows('SELECT q.id, q.title, q.questions, s.name AS subject FROM quizzes q JOIN subjects s ON s.id = q.subject_id WHERE q.class_id = $1 ORDER BY q.id DESC', [classId]),
    rows(`SELECT r.quiz_id, r.score, s.roll_no, s.name FROM quiz_results r JOIN students s ON s.id = r.student_id
           WHERE s.class_id = $1 ORDER BY s.roll_no`, [classId]),
  ]);
  return { subjects, quizzes, results };
}

async function addQuiz({ user, params, body }) {
  const classId = classAccess(user, params[0]);
  const title = validText(body.title, 120, 'Enter a quiz title of up to 120 characters.');
  if (!Array.isArray(body.questions) || !body.questions.length || body.questions.length > 20) {
    throw new HttpError(400, 'A quiz needs 1 to 20 questions.');
  }
  const questions = body.questions.map((q) => {
    if (!q || !Array.isArray(q.options) || q.options.length !== 4 || ![0, 1, 2, 3].includes(q.correct)) {
      throw new HttpError(400, 'Every question needs 4 answers, with the right one chosen.');
    }
    return {
      text: validText(q.text, 300, 'Every question needs text of up to 300 characters.'),
      options: q.options.map((o) => validText(o, 150, 'Every answer needs text of up to 150 characters.')),
      correct: q.correct,
    };
  });
  await rows('INSERT INTO quizzes (class_id, subject_id, title, questions, created_by) VALUES ($1, $2, $3, $4::jsonb, $5)',
    [classId, await checkSubject(classId, body.subject_id), title, JSON.stringify(questions), user.id]);
  return { ok: true };
}

async function removeQuiz({ user, params }) {
  await rows('DELETE FROM quizzes WHERE id = $1 AND class_id = $2', [Number(params[1]), classAccess(user, params[0])]);
  return { ok: true };
}

async function resetStudentPassword({ user, params, body }) {
  const classId = classAccess(user, params[0]);
  if (!Number.isInteger(body.student_id)) throw new HttpError(400, 'Choose a student.');
  const hash = await hashPassword(validPassword(body.next));
  const changed = await rows(
    'UPDATE users u SET password_hash = $1 FROM students s WHERE s.id = u.student_id AND s.id = $2 AND s.class_id = $3 RETURNING u.id',
    [hash, body.student_id, classId]
  );
  if (!changed.length) throw new HttpError(404, 'That student is not in this class.');
  await rows('DELETE FROM sessions WHERE user_id = $1', [changed[0].id]);
  return { ok: true };
}

/* ---------- student pages: only their own class and their own work ---------- */

async function myLearning({ user }) {
  const own = [user.class_id, user.student_id];
  const [subjects, lessons, homework, quizzes, exams, marks] = await Promise.all([
    classSubjects(user.class_id),
    rows(`SELECT l.id, s.name AS subject, l.title, l.body, l.link, d.student_id IS NOT NULL AS done
            FROM lessons l JOIN subjects s ON s.id = l.subject_id
            LEFT JOIN lesson_done d ON d.lesson_id = l.id AND d.student_id = $2
           WHERE l.class_id = $1 ORDER BY l.id DESC`, own),
    rows(`SELECT h.id, s.name AS subject, h.title, h.details, h.due_on::text, a.answer, a.sent_on::text,
                 coalesce(a.checked, false) AS checked, coalesce(a.remark, '') AS remark, f.name AS file_name, f.type AS file_type
            FROM homework h JOIN subjects s ON s.id = h.subject_id
            LEFT JOIN homework_answers a ON a.homework_id = h.id AND a.student_id = $2
            LEFT JOIN homework_files f ON f.homework_id = h.id AND f.student_id = $2
           WHERE h.class_id = $1 ORDER BY h.due_on DESC, h.id DESC LIMIT 200`, own),
    rows(`SELECT q.id, s.name AS subject, q.title, q.questions, r.answers, r.score
            FROM quizzes q JOIN subjects s ON s.id = q.subject_id
            LEFT JOIN quiz_results r ON r.quiz_id = q.id AND r.student_id = $2
           WHERE q.class_id = $1 ORDER BY q.id DESC`, own),
    rows('SELECT id, name, max_marks FROM exams ORDER BY id'),
    rows('SELECT subject_id, exam_id, score::float8 AS score FROM marks WHERE class_id = $1 AND student_id = $2', own),
  ]);
  // The right answers are sent only after the student has finished the quiz
  for (const q of quizzes) {
    if (q.answers === null) q.questions = q.questions.map(({ text, options }) => ({ text, options }));
  }
  return { subjects, lessons, homework, quizzes, exams, marks };
}

async function myMonth({ user, query }) {
  return rows(
    `SELECT s.id, s.roll_no AS number, s.name,
            coalesce(json_object_agg(extract(day FROM a.day)::int, a.status) FILTER (WHERE a.day IS NOT NULL), '{}') AS marks
       FROM students s LEFT JOIN student_attendance a ON a.student_id = s.id
             AND a.day >= $2::date AND a.day < $2::date + interval '1 month'
      WHERE s.id = $1 GROUP BY s.id`,
    [user.student_id, validMonth(query.get('month'))]
  );
}

async function finishLesson({ user, params, body }) {
  if (body.done === false) {
    await rows('DELETE FROM lesson_done WHERE lesson_id = $1 AND student_id = $2', [Number(params[0]), user.student_id]);
  } else {
    await rows(`INSERT INTO lesson_done (lesson_id, student_id) SELECT id, $2::int FROM lessons WHERE id = $1 AND class_id = $3
                ON CONFLICT DO NOTHING`, [Number(params[0]), user.student_id, user.class_id]);
  }
  return { ok: true };
}

const MAX_FILE = 5 * 1024 * 1024;

// The type comes from the file's first bytes, not from what the browser says
function readFile(file) {
  const data = typeof file.data === 'string' ? Buffer.from(file.data, 'base64') : Buffer.alloc(0);
  const start = data.subarray(0, 8).toString('latin1');
  const type = start.startsWith('\xff\xd8\xff') ? 'image/jpeg' : start === '\x89PNG\r\n\x1a\n' ? 'image/png'
    : start.startsWith('%PDF-') ? 'application/pdf' : null;
  if (!type) throw new HttpError(400, 'Send a JPG or PNG photo, or a PDF.');
  if (data.length > MAX_FILE) throw new HttpError(413, 'The file is larger than 5 MB. Choose a smaller one.');
  const name = (typeof file.name === 'string' ? file.name : '').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 100) || 'homework';
  return { name, type, data: data.toString('base64') };
}

async function sendAnswer({ user, params, body }) {
  const id = Number(params[0]);
  const answer = typeof body.answer === 'string' ? body.answer.trim() : '';
  if (answer.length > 5000) throw new HttpError(400, 'Keep the answer under 5000 characters.');
  const file = body.file ? readFile(body.file) : null;
  const remove = !file && body.remove_file === true;
  if (!answer && !file) {
    const kept = remove ? [] : await rows('SELECT 1 FROM homework_files WHERE homework_id = $1 AND student_id = $2', [id, user.student_id]);
    if (!kept.length) throw new HttpError(400, 'Write an answer or add a photo or PDF.');
  }
  const saved = await rows(
    `WITH saved AS (
       INSERT INTO homework_answers (homework_id, student_id, answer, sent_on)
       SELECT id, $2::int, $3::text, $4::date FROM homework WHERE id = $1::int AND class_id = $5::smallint
       ON CONFLICT (homework_id, student_id) DO UPDATE SET answer = EXCLUDED.answer, sent_on = EXCLUDED.sent_on
         WHERE NOT homework_answers.checked RETURNING homework_id, student_id
     ), removed AS (
       DELETE FROM homework_files f USING saved s
        WHERE $6::boolean AND f.homework_id = s.homework_id AND f.student_id = s.student_id
     ), added AS (
       INSERT INTO homework_files (homework_id, student_id, name, type, data)
       SELECT homework_id, student_id, $7::text, $8::text, decode($9::text, 'base64') FROM saved WHERE $7::text IS NOT NULL
       ON CONFLICT (homework_id, student_id) DO UPDATE SET name = EXCLUDED.name, type = EXCLUDED.type, data = EXCLUDED.data
     )
     SELECT homework_id FROM saved`,
    [id, user.student_id, answer, today(), user.class_id, remove, file && file.name, file && file.type, file && file.data]
  );
  if (!saved.length) throw new HttpError(409, 'This homework is already checked or was removed.');
  return { ok: true };
}

async function answerFile(homeworkId, studentId, classId) {
  const [file] = await rows(
    `SELECT f.name, f.type, encode(f.data, 'base64') AS data FROM homework_files f JOIN homework h ON h.id = f.homework_id
      WHERE f.homework_id = $1 AND f.student_id = $2 AND h.class_id = $3`,
    [homeworkId, studentId, classId]
  );
  if (!file) throw new HttpError(404, 'That file was removed.');
  return { file };
}
const myFile = ({ user, params }) => answerFile(Number(params[0]), user.student_id, user.class_id);
const studentFile = ({ user, params }) => answerFile(Number(params[1]), Number(params[2]), classAccess(user, params[0]));

async function finishQuiz({ user, params, body }) {
  const [quiz] = await rows('SELECT id, questions FROM quizzes WHERE id = $1 AND class_id = $2', [Number(params[0]), user.class_id]);
  if (!quiz) throw new HttpError(404, 'That quiz was removed.');
  const { answers } = body;
  if (!Array.isArray(answers) || answers.length !== quiz.questions.length || !answers.every((a) => [0, 1, 2, 3].includes(a))) {
    throw new HttpError(400, 'Answer every question before you finish.');
  }
  const score = quiz.questions.filter((q, i) => q.correct === answers[i]).length;
  const saved = await rows(
    'INSERT INTO quiz_results (quiz_id, student_id, answers, score) VALUES ($1, $2, $3::jsonb, $4) ON CONFLICT DO NOTHING RETURNING score',
    [quiz.id, user.student_id, JSON.stringify(answers), score]
  );
  if (!saved.length) throw new HttpError(409, 'You have already finished this quiz.');
  return { score };
}

/* ---------- names and accounts (principal) ---------- */

async function renameStudents({ user, params, body }) {
  adminOnly(user);
  const classId = classAccess(user, params[0]);
  await rows(
    `UPDATE students s SET name = p.name
       FROM jsonb_to_recordset($2::jsonb) AS p(id int, name text)
      WHERE s.id = p.id AND s.class_id = $1`,
    [classId, JSON.stringify(validPeople(body.people))]
  );
  return { ok: true };
}

async function renameTeachers({ user, body }) {
  adminOnly(user);
  await rows(
    `UPDATE teachers t SET name = p.name
       FROM jsonb_to_recordset($1::jsonb) AS p(id int, name text) WHERE t.id = p.id`,
    [JSON.stringify(validPeople(body.people))]
  );
  return { ok: true };
}

async function resetTeacherPassword({ user, params, body }) {
  adminOnly(user);
  const hash = await hashPassword(validPassword(body.next));
  const changed = await rows(
    'UPDATE users u SET password_hash = $1 FROM teachers t WHERE t.id = u.teacher_id AND t.class_id = $2 RETURNING u.id',
    [hash, classAccess(user, params[0])]
  );
  if (!changed.length) throw new HttpError(404, 'That teacher does not exist.');
  await rows('DELETE FROM sessions WHERE user_id = $1', [changed[0].id]);
  return { ok: true };
}

/* ---------- routing ---------- */

const routes = [
  ['POST', /^\/api\/login$/, login, 'public'],
  ['POST', /^\/api\/logout$/, logout, 'public'],
  ['GET', /^\/api\/me$/, async ({ user }) => publicUser(user), 'everyone'],
  ['PUT', /^\/api\/password$/, changeOwnPassword, 'everyone'],
  ['GET', /^\/api\/day$/, daySummary],
  ['PUT', /^\/api\/teachers\/attendance$/, saveTeacherMarks],
  ['GET', /^\/api\/teachers\/month$/, teachersMonth],
  ['PUT', /^\/api\/teachers$/, renameTeachers],
  ['PUT', /^\/api\/classes\/(\d{1,2})\/teacher-password$/, resetTeacherPassword],
  ['GET', /^\/api\/classes\/(\d{1,2})\/attendance$/, classDay],
  ['PUT', /^\/api\/classes\/(\d{1,2})\/attendance$/, saveClassDay],
  ['GET', /^\/api\/classes\/(\d{1,2})\/month$/, classMonth],
  ['PUT', /^\/api\/classes\/(\d{1,2})\/students$/, renameStudents],
  ['PUT', /^\/api\/my-attendance$/, saveMyAttendance],
  ['GET', /^\/api\/my\/learning$/, myLearning, 'student'],
  ['GET', /^\/api\/my\/month$/, myMonth, 'student'],
  ['PUT', /^\/api\/my\/lessons\/(\d{1,9})$/, finishLesson, 'student'],
  ['PUT', /^\/api\/my\/homework\/(\d{1,9})$/, sendAnswer, 'student'],
  ['GET', /^\/api\/my\/homework\/(\d{1,9})\/file$/, myFile, 'student'],
  ['GET', /^\/api\/classes\/(\d{1,2})\/homework\/(\d{1,9})\/files\/(\d{1,9})$/, studentFile],
  ['POST', /^\/api\/my\/quizzes\/(\d{1,9})$/, finishQuiz, 'student'],
  ['GET', /^\/api\/classes\/(\d{1,2})\/lessons$/, listLessons],
  ['POST', /^\/api\/classes\/(\d{1,2})\/lessons$/, saveLesson],
  ['PUT', /^\/api\/classes\/(\d{1,2})\/lessons\/(\d{1,9})$/, saveLesson],
  ['DELETE', /^\/api\/classes\/(\d{1,2})\/lessons\/(\d{1,9})$/, removeLesson],
  ['GET', /^\/api\/classes\/(\d{1,2})\/homework\/(\d{1,9})\/answers$/, homeworkAnswers],
  ['PUT', /^\/api\/classes\/(\d{1,2})\/homework\/(\d{1,9})\/answers$/, checkAnswer],
  ['GET', /^\/api\/classes\/(\d{1,2})\/quizzes$/, listQuizzes],
  ['POST', /^\/api\/classes\/(\d{1,2})\/quizzes$/, addQuiz],
  ['DELETE', /^\/api\/classes\/(\d{1,2})\/quizzes\/(\d{1,9})$/, removeQuiz],
  ['PUT', /^\/api\/classes\/(\d{1,2})\/student-password$/, resetStudentPassword],
  ['GET', /^\/api\/classes\/(\d{1,2})\/subjects$/, listSubjects],
  ['POST', /^\/api\/classes\/(\d{1,2})\/subjects$/, addSubject],
  ['DELETE', /^\/api\/classes\/(\d{1,2})\/subjects\/(\d{1,9})$/, removeSubject],
  ['GET', /^\/api\/classes\/(\d{1,2})\/marks$/, classMarks],
  ['PUT', /^\/api\/classes\/(\d{1,2})\/marks$/, saveClassMarks],
  ['GET', /^\/api\/classes\/(\d{1,2})\/homework$/, listHomework],
  ['POST', /^\/api\/classes\/(\d{1,2})\/homework$/, saveHomework],
  ['PUT', /^\/api\/classes\/(\d{1,2})\/homework\/(\d{1,9})$/, saveHomework],
  ['DELETE', /^\/api\/classes\/(\d{1,2})\/homework\/(\d{1,9})$/, removeHomework],
];

const FRONTEND = path.join(__dirname, '..', 'frontend');
const FILES = {
  '/': ['index.html', 'text/html'],
  '/style.css': ['style.css', 'text/css'],
  '/app.js': ['app.js', 'text/javascript'],
};

async function readJson(req, limit) {
  if (!/^application\/json\b/.test(req.headers['content-type'] || '')) {
    throw new HttpError(415, 'Send the data as JSON.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'Too much data was sent.');
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body && typeof body === 'object') return body;
  } catch {}
  throw new HttpError(400, 'The data is not valid JSON.');
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function handleApi(req, res, url) {
  const matches = routes.filter((r) => r[1].test(url.pathname));
  if (!matches.length) throw new HttpError(404, 'Not found.');
  const route = matches.find((r) => r[0] === req.method);
  if (!route) throw new HttpError(405, 'Method not allowed.');
  const [method, pattern, handler, access] = route;
  const user = access === 'public' ? null : await currentUser(req);
  if (!user && access !== 'public') throw new HttpError(401, 'Sign in to continue.');
  // Every address is for staff unless the route says otherwise
  if (user && access !== 'everyone' && (user.role === 'student') !== (access === 'student')) {
    throw new HttpError(403, access === 'student' ? 'This page is for students.' : 'Only teachers can do this.');
  }
  const body = method === 'GET' ? null : await readJson(req, handler === sendAnswer ? MAX_FILE * 1.4 : 50000);
  const params = pattern.exec(url.pathname).slice(1);
  const result = await handler({ req, res, user, body, params, query: url.searchParams });
  if (!result.file) return sendJson(res, 200, result);
  res.writeHead(200, {
    'Content-Type': result.file.type,
    'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(result.file.name)}`,
    'Cache-Control': 'private, no-store',
  });
  res.end(Buffer.from(result.file.data, 'base64'));
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:");
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    const file = FILES[url.pathname];
    if (!file || req.method !== 'GET') throw new HttpError(404, 'Not found.');
    const content = await fs.promises.readFile(path.join(FRONTEND, file[0]));
    res.writeHead(200, { 'Content-Type': `${file[1]}; charset=utf-8`, 'Cache-Control': 'no-cache' });
    res.end(content);
  } catch (err) {
    if (!err.status) console.error(err);
    if (res.headersSent) return res.end();
    sendJson(res, err.status || 500, { error: err.status ? err.message : 'The server had a problem. Try again.' });
  }
});

server.on('error', (err) => {
  console.error(err.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. The site may already be running.` : err.message);
  process.exit(1);
});
server.listen(PORT, () => console.log(`Open http://localhost:${PORT}`));
