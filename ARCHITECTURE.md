# System architecture

```
 Principal login     Teacher login      Student login
 (all 10 classes)    (own class only)   (own work only)
        |                  |                  |
        +------------------+------------------+
                    |
                    v
   Front end: HTML, CSS, JavaScript      frontend/
                    |  JSON requests, session cookie
                    v
   Backend: Node.js API                  backend/server.js
   checks login -> checks role and class -> checks data
                    |  SQL
                    v
   PostgreSQL                            database/schema.sql
```

## Who can do what

| Action | Principal | Teacher |
|---|---|---|
| See classes | All 10 | Own class |
| Mark student attendance | All classes | Own class |
| Mark teacher attendance | All teachers, any past day | Own, today only |
| Enter and see marks, student reports | All classes | Own class |
| Homework list | All classes | Own class |
| Add or remove subjects | All classes | Own class |
| Edit names, set teacher passwords | Yes | No |

| Add lessons and quizzes, check homework answers | All classes | Own class |
| Set student passwords | All classes | Own class |

Students can read lessons, send homework answers, take each quiz once, and see their own marks and attendance.
They cannot open any staff page or address. The right quiz answers are sent only after the student finishes.

If the principal has marked a teacher for the day, the teacher cannot change it.

## Database tables

| Table | Holds | Rule kept by the database |
|---|---|---|
| classes | Class 1 to 10 | Only ids 1 to 10 |
| teachers | Name, class | One teacher per class |
| students | Name, class, roll number | Roll numbers 100 to 199, ten for each class |
| users, sessions | Logins, hashed passwords | A teacher or student login belongs to one person |
| student_attendance, teacher_attendance | Status per day | One entry per person per day |
| subjects | Subjects of a class | No repeated subject in a class |
| exams | Unit test (25), Half yearly (100), Annual (100) | Maximum marks above 0 |
| marks | Score per student, subject and exam | Student and subject must be in the same class |
| lessons, lesson_done | Notes and links, who finished | Subject must be in the same class |
| homework_answers | Answer, remark, checked | One answer per student for each homework |
| homework_files | Photo or PDF, up to 5 MB | One file for each answer |
| quizzes, quiz_results | Questions, scores | One try per student for each quiz |
| homework | Subject, task, given and due dates | Due date not before given date |

```
classes 1--1 teachers 1--1 users
classes 1--10 students 1--n student_attendance
teachers 1--n teacher_attendance
classes 1--n subjects 1--n homework
students + subjects + exams = marks
```

## API

| Method and address | Purpose |
|---|---|
| POST /api/login, /api/logout; GET /api/me | Sign in and out, current user |
| PUT /api/password | Change own password |
| GET /api/day | All classes on one day (principal) |
| PUT /api/teachers/attendance | Mark teachers (principal) |
| PUT /api/my-attendance | Teacher marks own attendance today |
| GET /api/teachers/month | Teacher month sheet |
| GET, PUT /api/classes/:id/attendance | One class on one day |
| GET /api/classes/:id/month | Class month sheet |
| GET, PUT /api/classes/:id/marks | Marks |
| GET, POST, PUT, DELETE /api/classes/:id/homework | Homework list |
| GET, POST, DELETE /api/classes/:id/subjects | Subjects |
| PUT /api/classes/:id/students, /api/teachers | Edit names (principal) |
| PUT /api/classes/:id/teacher-password | Set a teacher's password (principal) |
| GET, POST, PUT, DELETE /api/classes/:id/lessons | Lessons |
| GET, PUT /api/classes/:id/homework/:id/answers | See and check homework answers |
| GET, POST, DELETE /api/classes/:id/quizzes | Quizzes and scores |
| PUT /api/classes/:id/student-password | Set a student's password |
| GET /api/my/learning, /api/my/month | Student: all own work, own attendance |
| PUT /api/my/lessons/:id, /api/my/homework/:id | Student: finish a lesson, send an answer |
| POST /api/my/quizzes/:id | Student: finish a quiz |
| GET /api/my/homework/:id/file, /api/classes/:id/homework/:id/files/:student | Open a homework photo or PDF |
