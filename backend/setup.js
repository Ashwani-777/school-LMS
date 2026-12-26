// Creates the database, the tables, and the first data.
// Safe to run again: it never overwrites existing data.
const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');
const { hashPassword } = require('./passwords');

const DB_DIR = path.join(__dirname, '..', 'database');
const CLASS_NAMES = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth', 'Tenth'];

async function createDatabase(name) {
  const client = new Client({ database: 'postgres' });
  await client.connect();
  try {
    const found = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (found.rows.length === 0) {
      await client.query(`CREATE DATABASE "${name.replace(/"/g, '""')}"`);
      console.log(`Created database ${name}`);
    }
  } finally {
    await client.end();
  }
}

function firstPassword(key) {
  const value = process.env[key];
  if (!value || value.length < 8) throw new Error(`Set ${key} in .env (at least 8 characters)`);
  return value;
}

// Logins student100 to student199, by roll number
async function addStudentLogins(client) {
  const password = firstPassword('STUDENT_PASSWORD');
  const students = await client.query('SELECT id, roll_no FROM students');
  for (const s of students.rows) {
    await client.query(
      "INSERT INTO users (username, password_hash, role, student_id) VALUES ($1, $2, 'student', $3)",
      [`student${s.roll_no}`, await hashPassword(password), s.id]
    );
  }
}

async function addFirstData(client) {
  const ADMIN_PASSWORD = firstPassword('ADMIN_PASSWORD');
  const TEACHER_PASSWORD = firstPassword('TEACHER_PASSWORD');
  const names = JSON.parse(fs.readFileSync(path.join(DB_DIR, 'sample-names.json'), 'utf8'));

  await client.query(
    "INSERT INTO users (username, password_hash, role) VALUES ('principal', $1, 'admin')",
    [await hashPassword(ADMIN_PASSWORD)]
  );
  for (let c = 1; c <= 10; c++) {
    await client.query('INSERT INTO classes (id, name) VALUES ($1, $2)', [c, CLASS_NAMES[c - 1]]);
    const teacher = await client.query(
      'INSERT INTO teachers (class_id, name) VALUES ($1, $2) RETURNING id',
      [c, names.teachers[c - 1]]
    );
    await client.query(
      "INSERT INTO users (username, password_hash, role, teacher_id) VALUES ($1, $2, 'teacher', $3)",
      [`teacher${c}`, await hashPassword(TEACHER_PASSWORD), teacher.rows[0].id]
    );
    for (let r = 1; r <= 10; r++) {
      await client.query(
        'INSERT INTO students (class_id, roll_no, name) VALUES ($1, $2, $3)',
        [c, 99 + (c - 1) * 10 + r, names.students[c - 1][r - 1]]
      );
    }
  }
}

// Subjects for each class and the three exams
async function addSubjects(client) {
  const data = JSON.parse(fs.readFileSync(path.join(DB_DIR, 'subjects.json'), 'utf8'));
  for (const [i, [name, max]] of data.exams.entries()) {
    await client.query('INSERT INTO exams (id, name, max_marks) VALUES ($1, $2, $3)', [i + 1, name, max]);
  }
  for (const [classId, list] of Object.entries(data.subjects)) {
    for (const name of list) {
      await client.query('INSERT INTO subjects (class_id, name) VALUES ($1, $2)', [classId, name]);
    }
  }
}

async function main() {
  const name = process.env.PGDATABASE || 'school_attendance';
  await createDatabase(name);
  const client = new Client({ database: name });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query(fs.readFileSync(path.join(DB_DIR, 'schema.sql'), 'utf8'));
    const users = await client.query('SELECT 1 FROM users LIMIT 1');
    if (users.rows.length === 0) {
      await addFirstData(client);
      console.log('Added 10 classes, 10 teachers and 100 students (sample names).');
    } else {
      console.log('Your existing data is kept.');
    }
    const exams = await client.query('SELECT 1 FROM exams LIMIT 1');
    if (exams.rows.length === 0) {
      await addSubjects(client);
      console.log('Added the subjects for each class and 3 exams.');
    }
    const logins = await client.query("SELECT 1 FROM users WHERE role = 'student' LIMIT 1");
    if (logins.rows.length === 0) {
      await addStudentLogins(client);
      console.log('Added a login for each student.');
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error('Setup failed:', err.message || err.code || err);
  process.exit(1);
});
