# School management system

10 classes, 10 students in each, one teacher per class. Attendance, subjects, marks, student reports, lessons, online homework and quizzes (LMS).

## Run it

You need [Node.js](https://nodejs.org) 20.12 or newer and [PostgreSQL](https://www.postgresql.org/download/) 13 or newer.

On Windows, double-click `START.bat` and answer the questions. That is all.

To do it by hand instead:

1. Open a terminal in the `backend` folder.
2. Copy `.env.example` to `.env`. Windows: `copy .env.example .env`. Mac or Linux: `cp .env.example .env`.
3. Open `.env`. Enter your PostgreSQL password and choose the principal, teacher and student passwords.
4. Run these commands:

   ```
   npm install
   npm run setup
   npm start
   ```

5. Open http://localhost:3000

| Sign in as | Password |
|---|---|
| Principal | `ADMIN_PASSWORD` from `.env` |
| Teacher (then choose your class) | `TEACHER_PASSWORD` from `.env` |
| Student (then enter roll number, 100 to 199) | `STUDENT_PASSWORD` from `.env` |

All teachers start with the same password, and so do all students. Change each one before real use:
a teacher sets a student's password on the class Attendance page, the principal sets a teacher's on the Teachers page.
The student and teacher names are samples. Sign in as principal and use "Edit names".

Roll numbers: Class 1 has 100 to 109, Class 2 has 110 to 119, and so on. Class 10 has 190 to 199.

## Folders

- `frontend` - the web pages
- `backend` - the Node.js server and API
- `database` - the PostgreSQL tables and sample names
- `frontend-preview.html` - the pages with sample data, opens without a server
- `ARCHITECTURE.md` - how the system fits together
- `PROMPT.md` - the project prompt

## Good to know

- Editing a name keeps that roll number's old attendance. The system does not yet handle a student leaving and a new one taking the place.
- Before putting it on the internet, run it behind https and set `COOKIE_SECURE=true`.
