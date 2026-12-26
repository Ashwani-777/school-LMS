# Project prompt

Build an online school management system: attendance, subjects, marks and homework.

**School structure**
- 10 classes: Class 1 to Class 10.
- Exactly 10 students in each class (100 students), with roll numbers from 100: Class 1 has 100-109, Class 2 has 110-119, up to Class 10 with 190-199.
- Exactly one teacher for each class (10 teachers).

**Users**
- Principal (admin): marks teacher attendance, sees and corrects every class, edits names, sets teacher passwords.
- Class teacher: marks attendance only for their own class and sees their own attendance record.

**Attendance**
- Status for each person each day: Present, Absent, Late or Leave.
- A class is saved only when all 10 students are marked.
- Past dates can be corrected. Future dates cannot be marked.
- Month sheet for every class and for teachers, with percentage, Excel (CSV) download and print.

**Subjects, marks and homework**
- Every class has its own list of subjects.
- Three exams: Unit test (25), Half yearly (100), Annual (100). Marks for every student in every subject.
- A report for each student, with totals and percentages.
- A homework list for each class: subject, task, details and due date.
- A teacher can mark their own attendance for today. The principal can correct it.

**Learning (LMS)**
- Student login: roll number and password. A student sees only their own class and own work.
- Lessons: teacher adds notes and links, student marks them as finished.
- Online homework: student writes an answer or sends a photo or PDF, teacher checks it and adds a remark.
- Quizzes: teacher writes multiple-choice questions, the system marks them. One try for each student.
- Student home page with progress and a to-do list, own marks and own attendance.

**Technology**
- Front end: HTML, CSS and JavaScript, working on phone and computer.
- Backend: Node.js REST API with login sessions and hashed passwords.
- Database: PostgreSQL. The limits (10 classes, 10 students per class, one teacher per class) must be enforced by the database.

**Build order**
1. Front-end pages: sign in, all classes, one class, month sheet, teachers.
2. PostgreSQL tables.
3. Backend API connected to PostgreSQL.
4. Connect the front end to the backend and test it.
