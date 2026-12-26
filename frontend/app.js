'use strict';

const STATUS = {
  present: { label: 'Present', short: 'P' },
  absent: { label: 'Absent', short: 'A' },
  late: { label: 'Late', short: 'Lt' },
  leave: { label: 'Leave', short: 'Lv' },
};
const app = document.getElementById('app');
const dialog = document.getElementById('dialog');
const toastBox = document.getElementById('toast');

/* ---------- talking to the backend ---------- */

async function httpApi(method, url, body) {
  let response;
  try {
    response = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('Cannot reach the server. Check that it is running, then try again.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || 'Something went wrong. Try again.');
    error.status = response.status;
    throw error;
  }
  return data;
}
// The preview page supplies window.demoApi; the real site uses the backend.
const api = window.demoApi || httpApi;

/* ---------- state and small helpers ---------- */

let user = null;
let view = {};      // { tab, date, month, mode }
let dirty = false;  // marks changed but not saved
let renderId = 0;

const esc = (text) =>
  String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const $ = (selector, root = app) => root.querySelector(selector);
const $$ = (selector, root = app) => [...root.querySelectorAll(selector)];
const longDate = (d) =>
  new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const monthName = (m) =>
  new Date(`${m}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

let toastTimer;
function toast(message) {
  toastBox.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toastBox.textContent = ''), 4000);
}

function fail(error) {
  if (error.status === 401 && user) {
    user = null;
    dirty = false;
    if (dialog.open) dialog.close();
    showSignIn();
  }
  toast(error.message);
}

// Runs a button's work once at a time and reports any error
async function busy(button, work) {
  button.disabled = true;
  try {
    await work();
  } catch (error) {
    fail(error);
  } finally {
    button.disabled = false;
  }
}

function markButtons(id, name, status) {
  const options = Object.entries(STATUS).map(
    ([key, s]) => `<label class="${key}"><input type="radio" name="m${id}" value="${key}" data-id="${id}"
      ${status === key ? 'checked' : ''}><span>${s.label}</span></label>`
  );
  return `<fieldset class="marks"><legend class="hidden">Attendance for ${esc(name)}</legend>${options.join('')}</fieldset>`;
}

/* ---------- sign in ---------- */

// A school with ten windows, one in each class colour
const CLASS_COLOURS = ['#c2410c', '#96600a', '#4b760e', '#14783a', '#0e6f68', '#0d6d88', '#1d4ed8', '#6a2bd0', '#a21caf', '#be123c'];
const SCHOOL_PICTURE = `<svg viewBox="0 0 800 400" aria-hidden="true">
  <circle cx="660" cy="92" r="46" fill="#ffc53d"/>
  <path d="M0 330 Q200 262 420 312 T800 292 V400 H0Z" fill="#1a3685"/>
  <path d="M400 34V104" stroke="#fff" stroke-width="5"/><path d="M402 36h52l-14 15 14 15h-52z" fill="#ffc53d"/>
  <path d="M308 172 400 100l92 72z" fill="#14213d"/><path d="M322 172h156v188H322z" fill="#fff"/>
  <path d="M116 206h568v-22H116z" fill="#14213d"/><path d="M132 206h190v154H132zM478 206h190v154H478z" fill="#f1e7d2"/>
  <circle cx="400" cy="206" r="21" fill="#fff" stroke="#14213d" stroke-width="6"/><path d="M400 194v12l8 6" stroke="#14213d" stroke-width="4" fill="none"/>
  <path d="M366 360v-74a34 34 0 0 1 68 0v74z" fill="#14213d"/><path d="M400 254v106" stroke="#ffc53d" stroke-width="3"/>
  ${CLASS_COLOURS.map((c, i) => {
    const x = (i < 5 ? 146 : 492) + (i % 5 % 3) * 58 + (i % 5 > 2 ? 29 : 0);
    const y = i % 5 > 2 ? 290 : 224;
    return `<rect x="${x}" y="${y}" width="46" height="48" rx="4" fill="${c}"/><path d="M${x + 23} ${y}v48M${x} ${y + 24}h46" stroke="#fff" stroke-width="3"/>`;
  }).join('')}
  <path d="M0 360h800v40H0z" fill="#14213d"/><path d="M366 360h68l40 40H326z" fill="#ffc53d"/>
  <path d="M66 300h12v60H66zM722 300h12v60h-12z" fill="#7a4a21"/><circle cx="72" cy="276" r="40" fill="#1d8a5f"/><circle cx="728" cy="276" r="40" fill="#1d8a5f"/>
</svg>`;

function showSignIn() {
  renderId++;
  const options = Array.from({ length: 10 }, (_, i) => `<option value="${i + 1}">Class ${i + 1}</option>`).join('');
  app.innerHTML = `<main class="welcome">
      <section class="scene"><div><h1>School register</h1><p>Lessons, homework, quizzes, marks and attendance for Classes 1 to 10</p></div>${SCHOOL_PICTURE}</section>
      <section class="signin"><form><h2>Welcome</h2>
        <fieldset class="roles"><legend>Sign in as</legend>
          <label><input type="radio" name="role" value="admin" checked><span>Principal</span></label>
          <label><input type="radio" name="role" value="teacher"><span>Teacher</span></label>
          <label><input type="radio" name="role" value="student"><span>Student</span></label></fieldset>
        <label class="field" data-teacher hidden>Your class <select name="classId">${options}</select></label>
        <label class="field" data-roll hidden>Your roll number (100 to 199) <input type="text" name="roll" inputmode="numeric" pattern="1[0-9][0-9]" maxlength="3" title="A number from 100 to 199"></label>
        <label class="field">Password <input type="password" name="password" autocomplete="${window.demoApi ? 'off' : 'current-password'}" required></label>
        <label class="show"><input type="checkbox" name="show"> Show password</label>
        ${window.demoApi ? '<p class="sample">Preview password: <b></b></p>' : ''}
        <p class="error" role="alert"></p>
        <button class="button main">Sign in</button>
        ${window.demoApi ? `<div class="demo"><p>Or open a demo account with one click</p>
          <button class="button" type="button" data-demo="principal">Demo principal</button>
          <button class="button" type="button" data-demo="teacher5">Demo teacher, Class 5</button>
          <button class="button" type="button" data-demo="student140">Demo student, roll number 140</button></div>` : ''}
      </form></section></main>`;
  const form = $('form');
  const role = () => $('[name=role]:checked', form).value;
  // Only the preview shows its sample passwords
  $$('[data-demo]').forEach((b) => (b.onclick = () => busy(b, () => signIn({ username: b.dataset.demo, demo: true }))));
  const showSample = () => { if (window.demoApi) $('.sample b').textContent = window.demoPasswords[role()]; };
  showSample();
  form.show.onchange = () => (form.password.type = form.show.checked ? 'text' : 'password');
  $$('[name=role]').forEach((r) => (r.onchange = () => {
    $('[data-teacher]').hidden = role() !== 'teacher';
    $('[data-roll]').hidden = role() !== 'student';
    form.roll.disabled = role() !== 'student';
    form.roll.required = role() === 'student';
    form.password.value = '';
    $('.error', form).textContent = '';
    showSample();
  }));
  form.onsubmit = async (event) => {
    event.preventDefault();
    const button = $('button', form);
    button.disabled = true;
    const classId = Number(form.classId.value);
    const roll = Number(form.roll.value);
    const names = { admin: 'principal', teacher: `teacher${classId}`, student: `student${roll}` };
    try {
      await signIn({ username: names[role()], password: form.password.value });
    } catch (error) {
      $('.error', form).textContent = error.message;
      button.disabled = false;
    }
  };
}

async function signIn(details) {
  user = await api('POST', '/api/login', details);
  start();
}

function start() {
  view = {
    tab: { admin: 'day', student: 'home' }[user.role] || user.classId,
    date: user.today,
    month: user.today.slice(0, 7),
    mode: 'day',
    exam: 1,
    student: null,
    item: null,
  };
  render();
}

/* ---------- page frame ---------- */

function tabList() {
  if (user.role === 'student') {
    return [['home', 'Home'], ['lessons', 'Lessons'], ['homework', 'Homework'], ['quizzes', 'Quizzes'], ['marks', 'My marks'], ['attendance', 'Attendance']];
  }
  if (user.role !== 'admin') return [[user.classId, `Class ${user.classId}`], ['teachers', 'My record']];
  const classes = Array.from({ length: 10 }, (_, i) => [i + 1, `Class ${i + 1}`]);
  return [['day', 'All classes'], ...classes, ['teachers', 'Teachers']];
}

const icon = (path) => `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${path}"/></svg>`;
const TAB_ICONS = {
  home: icon('M8 1 1 7.5h2V15h4v-4h2v4h4V7.5h2z'),
  lessons: icon('M1 2.5c3-1 5-.6 6.4.7v11C6 13 4 12.600 1 13.500zM15 2.500c-3-1-5-.6-6.400.7v11c1.400-1.200 3.400-1.600 6.400-.7z'),
  homework: icon('M11 1l4 4-9 9H2v-4zM9 14h6v1.500H9z'),
  quizzes: icon('M6 1h9v3H6zM6 6.500h9v3H6zM6 12h9v3H6zM1 1h3v3H1zM1 6.500h3v3H1zM1 12h3v3H1z'),
  marks: icon('M1 9h3.500v6H1zM6.200 5h3.600v10H6.200zM11.500 1H15v14h-3.500z'),
  attendance: icon('M2 8.500 6 12.500 14 3.500 12.300 2 6 9.200 3.500 6.900z'),
  day: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1 1h6v6H1zM9 1h6v6H9zM1 9h6v6H1zM9 9h6v6H9z"/></svg>',
  teachers: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="4.5" r="3.5"/><path d="M1 15a7 6 0 0 1 14 0z"/></svg>',
};

const CLASS_PAGES = {
  day: drawClass, month: drawClassMonth, lessons: drawLessons, homework: drawHomework,
  quizzes: drawQuizzes, marks: drawMarks, subjects: drawSubjects,
};
const STUDENT_PAGES = {
  home: drawHome, lessons: drawMyLessons, homework: drawMyHomework,
  quizzes: drawMyQuizzes, marks: drawMyMarks, attendance: drawMyAttendance,
};

async function render() {
  const id = ++renderId;
  dirty = false;
  if (!$('.page')) {
    app.innerHTML = `
      ${window.demoApi ? '<div class="demo-note">Preview with sample data. Changes disappear when you reload.</div>' : ''}
      <header class="top"><strong>School register</strong><span class="me"></span>
        <button class="link" data-do="password">Change password</button>
        <button class="link" data-do="out">Sign out</button></header>
      <div class="open"><nav class="tabs" aria-label="Register sections"></nav><main class="page"></main></div>`;
    $('.me').textContent = user.name;
    $('[data-do=out]').onclick = () => leave(signOut);
    const change = $('[data-do=password]');
    if (change) change.onclick = changePassword;
  }
  $('.tabs').innerHTML = tabList()
    .map(([key, label]) => `<button class="tab" data-tab="${key}" ${key === view.tab ? 'aria-current="page"' : ''}><i aria-hidden="true">${TAB_ICONS[key] || key}</i>${label}</button>`)
    .join('');
  // These give the page its class colour
  $('.page').dataset.tab = user.role === 'student' ? user.classId : view.tab;
  if (user.role === 'student') $('.open').dataset.tab = user.classId;
  $$('.tab').forEach((b) => {
    b.onclick = () => go({ tab: Number(b.dataset.tab) || b.dataset.tab, student: null, item: null });
    // On a phone the tabs scroll sideways, so keep the open one in sight
    if (b.hasAttribute('aria-current')) $('.tabs').scrollLeft = b.offsetLeft - 60;
  });

  const draw = user.role === 'student' ? STUDENT_PAGES[view.tab] : view.tab === 'day' ? drawDay : view.tab === 'teachers' ? drawTeachers : CLASS_PAGES[view.mode];
  try {
    await draw(() => id === renderId);
  } catch (error) {
    if (id !== renderId) return;
    if (error.status !== 401) {
      $('.page').innerHTML = `<p class="error">${esc(error.message)}</p><button class="button">Try again</button>`;
      $('.page button').onclick = render;
    } else fail(error);
  }
}

const go = (change) => leave(() => { Object.assign(view, change); render(); });

// Asks before throwing away unsaved marks
function leave(next) {
  if (!dirty) return next();
  dialog.innerHTML = `<h2>Leave without saving?</h2><p>Your changes on this page are not saved yet.</p>
    <div class="tools"><button class="button main" data-stay>Stay on this page</button><button class="button" data-go>Leave without saving</button></div>`;
  $('[data-stay]', dialog).onclick = () => { dialog.close(); };
  $('[data-go]', dialog).onclick = () => { dialog.close(); dirty = false; next(); };
  dialog.onclose = () => {
    // Put the date box back if the person stayed
    const picker = $('.page input[type=date]');
    if (picker && dirty) picker.value = view.date;
    const exam = $('.page [data-exam]');
    if (exam && dirty) exam.value = view.exam;
  };
  dialog.showModal();
}
window.addEventListener('beforeunload', (event) => { if (dirty) event.preventDefault(); });

async function signOut() {
  try {
    await api('POST', '/api/logout', {});
    user = null;
    showSignIn();
  } catch (error) {
    fail(error);
  }
}

const datePicker = () =>
  `<label class="controls field">Date <input type="date" value="${view.date}" max="${user.today}" required></label>`;
const monthPicker = () =>
  `<label class="controls field">Month <input type="month" value="${view.month}" max="${user.today.slice(0, 7)}" placeholder="YYYY-MM" required></label>`;

function wirePickers() {
  const date = $('.page input[type=date]');
  if (date) date.onchange = () => {
    if (!date.value || date.value > user.today) {
      date.value = view.date;
      return toast('Choose today or an earlier date.');
    }
    go({ date: date.value, month: date.value.slice(0, 7) });
  };
  const month = $('.page input[type=month]');
  if (month) month.onchange = () => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month.value) || month.value > user.today.slice(0, 7)) {
      month.value = view.month;
      return toast('Choose this month or an earlier month.');
    }
    go({ month: month.value });
  };
  $$('.switch button').forEach((b) => (b.onclick = () => go({ mode: b.dataset.mode, student: null, item: null })));
}

const SECTIONS = {
  day: 'Attendance', month: 'Month sheet', lessons: 'Lessons', homework: 'Homework', quizzes: 'Quizzes', marks: 'Marks', subjects: 'Subjects',
};
const classHead = (text, picker = '') => `
  <div class="heading"><div><h1>Class ${view.tab}</h1><p>${text}</p></div>${picker}</div>
  <div class="switch controls">${Object.entries(SECTIONS).map(([key, label]) =>
    `<button data-mode="${key}" aria-pressed="${view.mode === key}">${label}</button>`).join('')}</div>`;

/* ---------- principal: all classes on one day ---------- */

async function drawDay(current) {
  const date = view.date;
  const list = await api('GET', `/api/day?date=${date}`);
  if (!current()) return;
  const missing = () => list.filter((c) => !c.teacher_status);
  // Ten small squares, one for each student
  const dots = (c) => `<span class="dots" aria-hidden="true">${[...Object.keys(STATUS).flatMap((k) => Array(c[k]).fill(k)), ...Array(10 - c.marked).fill('')]
    .map((k) => `<i class="${k}"></i>`).join('')}</span>`;
  const studentText = (c) => {
    if (!c.marked) return 'Students not marked';
    const extra = ['absent', 'late', 'leave'].filter((k) => c[k]).map((k) => `${c[k]} ${k === 'leave' ? 'on leave' : k}`);
    return [`${c.present} present`, ...extra].join(', ');
  };
  $('.page').innerHTML = `
    <div class="heading"><div><h1>All classes</h1><p>${longDate(date)}</p></div>${datePicker()}</div>
    <div class="stats"></div>
    <div class="tools"><h2 class="count">Teachers and their classes</h2><button class="button" data-all>Mark remaining teachers present</button></div>
    <ul class="lines admin-day">${list.map((c) => `
      <li class="line"><span class="no" data-tab="${c.id}" aria-hidden="true">${c.id}</span>
        <div class="who">${esc(c.teacher_name)}<small>Class ${c.id} teacher</small></div>
        ${markButtons(c.teacher_id, c.teacher_name, c.teacher_status)}
        <button class="link" data-class="${c.id}"><span class="hidden">Open Class ${c.id}: </span>${dots(c)}${studentText(c)}</button></li>`).join('')}
    </ul>`;
  const count = () => {
    const students = list.reduce((sum, c) => sum + c.present + c.late, 0);
    const classes = list.filter((c) => c.marked).length;
    const stat = (label, value, max, colour) => `<div class="${colour}"><b>${value}</b> <span>of ${max} ${label}</span>
      <progress value="${value}" max="${max || 1}" aria-label="${label}"></progress></div>`;
    $('.stats').innerHTML = stat('teachers marked', 10 - missing().length, 10, 'leave') + stat('classes marked', classes, 10, 'late')
      + stat('students in school', students, classes * 10, 'present');
    $('[data-all]').disabled = missing().length === 0;
  };
  count();
  wirePickers();
  $$('[data-class]').forEach((b) => (b.onclick = () => go({ tab: Number(b.dataset.class), mode: 'day', student: null, item: null })));

  // Teacher marks save as soon as they are tapped
  const save = async (marks) => {
    await api('PUT', '/api/teachers/attendance', { date, marks });
    marks.forEach((m) => (list.find((c) => c.teacher_id === m.id).teacher_status = m.status));
    if (current()) count();
  };
  const paint = (c) => $$(`[data-id="${c.teacher_id}"]`).forEach((i) => (i.checked = i.value === c.teacher_status));
  $$('.marks input').forEach((input) => (input.onchange = async () => {
    const c = list.find((x) => x.teacher_id === Number(input.dataset.id));
    try {
      await save([{ id: c.teacher_id, status: input.value }]);
      toast(`Saved: ${c.teacher_name}, ${STATUS[input.value].label.toLowerCase()}`);
    } catch (error) {
      if (current()) paint(c);
      fail(error);
    }
  }));
  $('[data-all]').onclick = async (event) => {
    await busy(event.currentTarget, async () => {
      const marks = missing().map((c) => ({ id: c.teacher_id, status: 'present' }));
      await save(marks);
      if (current()) list.forEach(paint);
      toast('Teacher attendance saved');
    });
    if (current()) count();
  };
}

/* ---------- one class, one day ---------- */

async function drawClass(current) {
  const { tab: classId, date } = view;
  const data = await api('GET', `/api/classes/${classId}/attendance?date=${date}`);
  if (!current()) return;
  const marks = new Map(data.students.map((s) => [s.id, s.status]));
  $('.page').innerHTML = `
    ${classHead(`${longDate(date)}. Teacher: ${esc(data.teacher_name)}`, datePicker())}
    <div class="tools"><span class="count" aria-live="polite"></span>
      ${user.role === 'admin' ? '<button class="button" data-names>Edit names</button>' : ''}
      <button class="button" data-reset>Set a student's password</button>
      <button class="button" data-all>Mark remaining present</button>
      <button class="button main" data-save>Save attendance</button></div>
    <ol class="lines">${data.students.map((s) => `
      <li class="line"><span class="no">${s.roll_no}</span><div class="who">${esc(s.name)}</div>${markButtons(s.id, s.name, s.status)}</li>`).join('')}
    </ol>`;
  const refresh = () => {
    const values = [...marks.values()];
    const left = values.filter((v) => !v).length;
    const here = values.filter((v) => v === 'present' || v === 'late').length;
    $('.count').textContent = left
      ? `${left} of 10 still to mark`
      : `${here} of 10 in school${dirty ? ', not saved yet' : ', saved'}`;
    $('[data-all]').disabled = left === 0;
    $('[data-save]').disabled = left > 0 || !dirty;
  };
  refresh();
  wirePickers();
  $$('.marks input').forEach((input) => (input.onchange = () => {
    marks.set(Number(input.dataset.id), input.value);
    dirty = true;
    refresh();
  }));
  $('[data-all]').onclick = () => {
    for (const [id, status] of marks) {
      if (status) continue;
      marks.set(id, 'present');
      $(`[data-id="${id}"][value=present]`).checked = true;
    }
    dirty = true;
    refresh();
  };
  $('[data-save]').onclick = async (event) => {
    const list = [...marks].map(([id, status]) => ({ id, status }));
    const sent = JSON.stringify(list);
    await busy(event.currentTarget, async () => {
      await api('PUT', `/api/classes/${classId}/attendance`, { date, marks: list });
      // Marks changed while saving are still unsaved
      if (current()) dirty = sent !== JSON.stringify([...marks].map(([id, status]) => ({ id, status })));
      toast(`Class ${classId} attendance saved`);
    });
    if (current()) refresh();
  };
  const reset = $('[data-reset]');
  if (reset) reset.onclick = () => passwordDialog("Set a student's password",
    `<label class="field">Student <select name="person">${data.students.map((s) => `<option value="${s.id}">${s.roll_no}. ${esc(s.name)}</option>`).join('')}</select></label>`,
    (form) => api('PUT', `/api/classes/${classId}/student-password`, { student_id: Number(form.person.value), next: form.next.value }));
  const names = $('[data-names]');
  if (names) names.onclick = () => leave(() => {
    renderId++;
    editNames(`Class ${classId} students`, data.students.map((s) => ({ ...s, number: s.roll_no })), `/api/classes/${classId}/students`);
  });
}

/* ---------- month sheets ---------- */

function monthTable(people) {
  const [year, month] = view.month.split('-').map(Number);
  const days = Array.from({ length: new Date(year, month, 0).getDate() }, (_, i) => i + 1);
  const sun = (d) => (new Date(year, month - 1, d).getDay() === 0 ? 'sun' : '');
  return `<div class="sheet" tabindex="0" role="region" aria-label="Attendance for ${monthName(view.month)}"><table>
    <thead><tr><th class="name" scope="col">Name</th><th class="total" scope="col">In school</th>${days.map((d) => `<th scope="col" class="${sun(d)}">${d}</th>`).join('')}</tr></thead>
    <tbody>${people.map((p) => `<tr><th class="name" scope="row">${p.number}. ${esc(p.name)}</th><td class="total">${percent(p)}</td>
      ${days.map((d) => { const s = p.marks[d]; return `<td class="${s || ''} ${sun(d)}">${s ? `<abbr title="${STATUS[s].label}">${STATUS[s].short}</abbr>` : ''}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>
    <div class="key">${Object.entries(STATUS).map(([k, s]) => `<span class="${k}"><b>${s.short}</b> ${s.label}</span>`).join('')}
      <span>In school = present or late, out of days marked</span></div>`;
}

function percent(person) {
  const all = Object.values(person.marks);
  if (!all.length) return '';
  return `${Math.round((all.filter((s) => s === 'present' || s === 'late').length / all.length) * 100)}%`;
}

function downloadCsv(people, name) {
  const [year, month] = view.month.split('-').map(Number);
  const days = Array.from({ length: new Date(year, month, 0).getDate() }, (_, i) => i + 1);
  // A leading quote stops spreadsheets from running a name as a formula
  const cell = (v) => `"${String(v).replace(/^([=+\-@\t])/, "'$1").replace(/"/g, '""')}"`;
  const lines = [['No.', 'Name', ...days, 'In school'], ...people.map((p) => [p.number, p.name, ...days.map((d) => p.marks[d] || ''), percent(p)])];
  const blob = new Blob(['\ufeff' + lines.map((l) => l.map(cell).join(',')).join('\r\n')], { type: 'text/csv' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `${name}-${view.month}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

// The preview page cannot download or print
const sheetTools = () => window.demoApi ? '' : `<button class="button" data-csv>Download for Excel</button><button class="button" data-print>Print</button>`;
function wireSheet(people, name) {
  if (window.demoApi) return;
  $('[data-csv]').onclick = () => downloadCsv(people, name);
  $('[data-print]').onclick = () => window.print();
}

async function drawClassMonth(current) {
  const classId = view.tab;
  const people = await api('GET', `/api/classes/${classId}/month?month=${view.month}`);
  if (!current()) return;
  $('.page').innerHTML = `
    ${classHead(monthName(view.month), monthPicker())}
    <div class="tools">${sheetTools()}</div>${monthTable(people)}`;
  wirePickers();
  wireSheet(people, `class-${classId}`);
}

async function drawTeachers(current) {
  const people = await api('GET', `/api/teachers/month?month=${view.month}`);
  if (!current()) return;
  const admin = user.role === 'admin';
  let todayMark = null;
  if (!admin) {
    const month = user.today.slice(0, 7);
    const mine = view.month === month ? people : await api('GET', `/api/teachers/month?month=${month}`);
    if (!current()) return;
    todayMark = mine[0].marks[Number(user.today.slice(8))];
  }
  $('.page').innerHTML = `
    <div class="heading"><div><h1>${admin ? 'Teachers' : 'My record'}</h1><p>${monthName(view.month)}</p></div>${monthPicker()}</div>
    <div class="tools">${sheetTools()}${admin ? `<button class="button" data-names>Edit names</button>
      <button class="button" data-reset>Set a teacher's password</button>` : ''}</div>
    ${admin ? '' : `<div class="self controls"><h2>Your attendance today</h2>${markButtons(people[0].id, people[0].name, todayMark)}</div>`}
    ${monthTable(people)}`;
  wirePickers();
  wireSheet(people, 'teachers');
  if (!admin) {
    $$('.marks input').forEach((input) => (input.onchange = async () => {
      try {
        await api('PUT', '/api/my-attendance', { status: input.value });
        toast(`Saved: you are marked ${STATUS[input.value].label.toLowerCase()} today`);
      } catch (error) {
        fail(error);
      }
      if (user && current()) render();
    }));
    return;
  }
  $('[data-names]').onclick = () => { renderId++; editNames('Teachers', people, '/api/teachers'); };
  const reset = $('[data-reset]');
  if (reset) reset.onclick = () => resetPassword(people);
}

/* ---------- marks ---------- */

const total = (scores) => scores.filter((s) => s != null).reduce((a, b) => a + b, 0);
// Percentage of the subjects that have marks so far
const scorePercent = (scores, max) => {
  const count = scores.filter((s) => s != null).length;
  return count ? `${Math.round((total(scores) / (count * max)) * 100)}%` : '';
};

// Green from 75%, blue from 33% (pass), red below
const grade = (text) => (text ? `<span class="grade ${parseInt(text, 10) >= 75 ? 'high' : parseInt(text, 10) >= 33 ? 'mid' : 'low'}">${text}</span>` : '');

async function drawMarks(current) {
  const classId = view.tab;
  const data = await api('GET', `/api/classes/${classId}/marks`);
  if (!current()) return;
  const saved = new Map(data.marks.map((m) => [`${m.student_id}|${m.subject_id}|${m.exam_id}`, m.score]));
  const score = (student, subject, exam) => saved.get(`${student}|${subject}|${exam}`) ?? null;
  if (view.student) return drawReport(data, score);
  const exam = data.exams.find((e) => e.id === view.exam);
  $('.page').innerHTML = `${classHead(`${esc(exam.name)}, out of ${exam.max_marks} in each subject`,
      `<label class="controls field">Exam <select data-exam>${data.exams.map((e) => `<option value="${e.id}" ${e === exam ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}</select></label>`)}
    <form><div class="tools"><span class="count">Tap a name to see the student's report</span><button class="button main" disabled>Save marks</button></div>
    <div class="sheet"><table class="scores"><thead><tr><th class="name" scope="col">Student</th>
      ${data.subjects.map((s) => `<th scope="col">${esc(s.name)}</th>`).join('')}<th class="total" scope="col">Total</th><th class="total" scope="col">%</th></tr></thead>
    <tbody>${data.students.map((p) => `<tr data-row="${p.id}"><th class="name" scope="row"><button type="button" class="link" data-student="${p.id}">${p.roll_no}. ${esc(p.name)}</button></th>
      ${data.subjects.map((s) => `<td><input type="number" inputmode="decimal" min="0" max="${exam.max_marks}" step="0.5" data-subject="${s.id}"
        value="${score(p.id, s.id, exam.id) ?? ''}" aria-label="${esc(p.name)}, ${esc(s.name)}"></td>`).join('')}
      <td class="total" data-total></td><td class="total" data-percent></td></tr>`).join('')}</tbody></table></div></form>
    <p class="key"><span class="high"><b>Green</b> 75% or more</span><span class="mid"><b>Blue</b> 33% to 74%</span><span class="low"><b>Red</b> below 33%</span></p>`;
  const form = $('.page form');
  const save = $('.main', form);
  const value = (input) => (input.value === '' ? null : Number(input.value));
  const sum = () => $$('[data-row]').forEach((row) => {
    const scores = $$('input', row).map(value);
    $('[data-total]', row).textContent = scores.some((s) => s != null) ? total(scores) : '';
    $('[data-percent]', row).innerHTML = grade(scorePercent(scores, exam.max_marks));
  });
  sum();
  wirePickers();
  $('[data-exam]').onchange = (event) => go({ exam: Number(event.target.value) });
  $$('[data-student]').forEach((b) => (b.onclick = () => go({ student: Number(b.dataset.student) })));
  form.oninput = () => { dirty = true; save.disabled = false; sum(); };
  form.onsubmit = (event) => {
    event.preventDefault();
    const inputs = $$('input', form);
    const marks = $$('[data-row]').flatMap((row) => $$('input', row).map((i) => (
      { student_id: Number(row.dataset.row), subject_id: Number(i.dataset.subject), score: value(i) })));
    inputs.forEach((i) => (i.disabled = true));
    busy(save, async () => {
      await api('PUT', `/api/classes/${classId}/marks`, { examId: exam.id, marks });
      if (current()) dirty = false;
      toast(`${exam.name} marks saved for Class ${classId}`);
    }).then(() => {
      inputs.forEach((i) => (i.disabled = false));
      save.disabled = !dirty;
    });
  };
}

// One student's marks: subjects down, exams across
function reportTable(data, score) {
  const blank = (v) => (v == null ? '' : v);
  return `<div class="sheet"><table class="scores"><thead><tr><th class="name" scope="col">Subject</th>
      ${data.exams.map((e) => `<th scope="col">${esc(e.name)} (${e.max_marks})</th>`).join('')}</tr></thead>
    <tbody>${data.subjects.map((s) => `<tr><th class="name" scope="row">${esc(s.name)}</th>
      ${data.exams.map((e) => `<td>${blank(score(s.id, e.id))}</td>`).join('')}</tr>`).join('')}
      <tr><th class="name total" scope="row">Total</th>${data.exams.map((e) => {
        const scores = data.subjects.map((s) => score(s.id, e.id));
        return `<td class="total">${scores.some((x) => x != null) ? `${total(scores)} ${grade(scorePercent(scores, e.max_marks))}` : ''}</td>`;
      }).join('')}</tr></tbody></table></div>
    <p class="key">An empty box means the marks are not entered yet. The percentage counts only entered subjects.</p>`;
}

function drawReport(data, score) {
  const student = data.students.find((s) => s.id === view.student);
  $('.page').innerHTML = `${classHead(`Roll number ${student.roll_no}`)}
    <div class="tools"><h2 class="count">${esc(student.name)}</h2><button class="button" data-back>Back to all marks</button>
      ${window.demoApi ? '' : '<button class="button" data-print>Print report</button>'}</div>
    ${reportTable(data, (subject, exam) => score(student.id, subject, exam))}`;
  wirePickers();
  $('[data-back]').onclick = () => go({ student: null });
  const print = $('[data-print]');
  if (print) print.onclick = () => window.print();
}

/* ---------- homework and subjects ---------- */

function confirmRemove(title, text, work) {
  dialog.onclose = null;
  dialog.innerHTML = `<h2>${title}</h2><p>${text}</p><div class="tools">
    <button class="button main" data-yes>Remove</button><button class="button" data-no>Cancel</button></div>`;
  $('[data-no]', dialog).onclick = () => dialog.close();
  $('[data-yes]', dialog).onclick = (event) => busy(event.currentTarget, async () => {
    dialog.close();
    await work();
    render();
  });
  dialog.showModal();
}

async function drawHomework(current) {
  if (view.item) return drawAnswers(current);
  const url = `/api/classes/${view.tab}/homework`;
  const { subjects, homework } = await api('GET', url);
  if (!current()) return;
  const item = (h) => `<li class="line"><div class="who"><span class="subject">${esc(h.subject)}</span><br>${esc(h.title)}
      ${h.details ? `<p>${esc(h.details)}</p>` : ''}<small>Given ${longDate(h.given_on)}. Due ${longDate(h.due_on)}.</small></div>
      <button class="button" data-answers="${h.id}">${h.sent} of 10 answers${h.sent > h.checked ? `, ${h.sent - h.checked} to check` : ''}</button>
      <button class="button" data-edit="${h.id}">Edit</button><button class="button" data-remove="${h.id}">Remove</button></li>`;
  const list = (title, items, empty) => `<h2>${title}</h2>${items.length ? `<ul class="lines tasks">${items.map(item).join('')}</ul>` : `<p class="empty">${empty}</p>`}`;
  const open = homework.filter((h) => h.due_on >= user.today).reverse();
  const past = homework.filter((h) => h.due_on < user.today);
  $('.page').innerHTML = `${classHead('Homework list')}
    <div class="tools"><button class="button main" data-add ${subjects.length ? '' : 'disabled'}>Add homework</button></div>
    ${list('To do', open, 'No homework is due. Add some for the class.')}${past.length ? list('Past', past) : ''}`;
  wirePickers();
  const edit = (h) => {
    dialog.onclose = null;
    dialog.innerHTML = `<h2>${h ? 'Edit homework' : 'Add homework'}</h2><form>
      <label class="field">Subject <select name="subject">${subjects.map((s) => `<option value="${s.id}" ${h && h.subject_id === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
      <label class="field">Homework <input type="text" name="task" maxlength="120" required value="${h ? esc(h.title) : ''}"></label>
      <label class="field">Details (optional) <textarea name="details" rows="3" maxlength="1000">${h ? esc(h.details) : ''}</textarea></label>
      <label class="field">Due date <input type="date" name="due" min="${h ? h.given_on : user.today}" required value="${h ? h.due_on : ''}"></label>
      <p class="error" role="alert"></p>
      <div class="tools"><button class="button main">Save homework</button><button class="button" type="button" data-no>Cancel</button></div></form>`;
    const form = $('form', dialog);
    $('[data-no]', dialog).onclick = () => dialog.close();
    form.onsubmit = async (event) => {
      event.preventDefault();
      const button = $('.main', form);
      button.disabled = true;
      try {
        await api(h ? 'PUT' : 'POST', h ? `${url}/${h.id}` : url, {
          subject_id: Number(form.subject.value), title: form.task.value, details: form.details.value, due_on: form.due.value });
        dialog.close();
        toast('Homework saved');
        render();
      } catch (error) {
        button.disabled = false;
        if (error.status === 401) return fail(error);
        $('.error', form).textContent = error.message;
      }
    };
    dialog.showModal();
  };
  $('[data-add]').onclick = () => edit(null);
  $$('[data-answers]').forEach((b) => (b.onclick = () => go({ item: Number(b.dataset.answers) })));
  const find = (id) => homework.find((h) => h.id === Number(id));
  $$('[data-edit]').forEach((b) => (b.onclick = () => edit(find(b.dataset.edit))));
  $$('[data-remove]').forEach((b) => (b.onclick = () => confirmRemove('Remove this homework?', `${esc(find(b.dataset.remove).title)}. The students' answers are removed too.`,
    async () => { await api('DELETE', `${url}/${b.dataset.remove}`, {}); toast('Homework removed'); })));
}

async function drawSubjects(current) {
  const url = `/api/classes/${view.tab}/subjects`;
  const subjects = await api('GET', url);
  if (!current()) return;
  $('.page').innerHTML = `${classHead(`${subjects.length} subjects`)}
    <form class="tools"><label class="hidden" for="new-subject">New subject</label>
      <input type="text" id="new-subject" maxlength="60" placeholder="New subject" required><button class="button main">Add subject</button></form>
    <ul class="lines tasks">${subjects.map((s) => `<li class="line"><div class="who">${esc(s.name)}</div>
      <button class="button" data-remove="${s.id}">Remove<span class="hidden"> ${esc(s.name)}</span></button></li>`).join('')}</ul>`;
  wirePickers();
  $('.page form').onsubmit = (event) => {
    event.preventDefault();
    busy($('.page .main'), async () => {
      await api('POST', url, { name: $('#new-subject').value });
      toast('Subject added');
      render();
    });
  };
  $$('[data-remove]').forEach((b) => (b.onclick = () => confirmRemove('Remove this subject?', esc(subjects.find((s) => s.id === Number(b.dataset.remove)).name),
    async () => { await api('DELETE', `${url}/${b.dataset.remove}`, {}); toast('Subject removed'); })));
}

/* ---------- lessons (staff) ---------- */

const subjectOptions = (subjects, chosen) =>
  subjects.map((s) => `<option value="${s.id}" ${s.id === chosen ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
const lessonText = (l) => `${l.body ? `<p class="text">${esc(l.body)}</p>` : ''}
  ${l.link ? `<p><a href="${esc(l.link)}" target="_blank" rel="noopener noreferrer">Open the link for this lesson</a><br><small>${esc(l.link)}</small></p>` : ''}`;

async function drawLessons(current) {
  const url = `/api/classes/${view.tab}/lessons`;
  const { subjects, lessons } = await api('GET', url);
  if (!current()) return;
  $('.page').innerHTML = `${classHead(`${lessons.length} lessons`)}
    <div class="tools"><button class="button main" data-add ${subjects.length ? '' : 'disabled'}>Add lesson</button></div>
    ${lessons.length ? `<ul class="lines">${lessons.map((l) => `<li class="line"><div class="who"><span class="subject">${esc(l.subject)}</span>
      <details class="lesson"><summary>${esc(l.title)}</summary>${lessonText(l)}</details><small>${l.finished} of 10 students finished</small></div>
      <button class="button" data-edit="${l.id}">Edit</button><button class="button" data-remove="${l.id}">Remove</button></li>`).join('')}</ul>`
      : '<p class="empty">No lessons yet. Add notes or a video link for the class.</p>'}`;
  wirePickers();
  const find = (id) => lessons.find((l) => l.id === Number(id));
  const edit = (l) => {
    dialog.onclose = null;
    dialog.innerHTML = `<h2>${l ? 'Edit lesson' : 'Add lesson'}</h2><form>
      <label class="field">Subject <select name="subject">${subjectOptions(subjects, l && l.subject_id)}</select></label>
      <label class="field">Title <input type="text" name="heading" maxlength="120" required value="${l ? esc(l.title) : ''}"></label>
      <label class="field">Notes <textarea name="notes" rows="7" maxlength="10000">${l ? esc(l.body) : ''}</textarea></label>
      <label class="field">Video or web link (optional) <input type="text" name="link" maxlength="500" placeholder="https://" value="${l ? esc(l.link) : ''}"></label>
      <p class="error" role="alert"></p>
      <div class="tools"><button class="button main">Save lesson</button><button class="button" type="button" data-no>Cancel</button></div></form>`;
    const form = $('form', dialog);
    $('[data-no]', dialog).onclick = () => dialog.close();
    form.onsubmit = async (event) => {
      event.preventDefault();
      const button = $('.main', form);
      button.disabled = true;
      try {
        await api(l ? 'PUT' : 'POST', l ? `${url}/${l.id}` : url, {
          subject_id: Number(form.subject.value), title: form.heading.value, body: form.notes.value, link: form.link.value });
        dialog.close();
        toast('Lesson saved');
        render();
      } catch (error) {
        button.disabled = false;
        if (error.status === 401) return fail(error);
        $('.error', form).textContent = error.message;
      }
    };
    dialog.showModal();
  };
  $('[data-add]').onclick = () => edit(null);
  $$('[data-edit]').forEach((b) => (b.onclick = () => edit(find(b.dataset.edit))));
  $$('[data-remove]').forEach((b) => (b.onclick = () => confirmRemove('Remove this lesson?', esc(find(b.dataset.remove).title),
    async () => { await api('DELETE', `${url}/${b.dataset.remove}`, {}); toast('Lesson removed'); })));
}

/* ---------- homework files ---------- */

// A photo shows on the page; a PDF opens in a new tab
function fileView(item, url) {
  if (!item.file_name) return '';
  const link = item.file_url || url;
  if (item.file_type === 'application/pdf') {
    return `<p class="file">${item.file_url ? `PDF: ${esc(item.file_name)}` : `<a href="${link}" target="_blank" rel="noopener">Open PDF: ${esc(item.file_name)}</a>`}</p>`;
  }
  const photo = `<img src="${link}" alt="Photo of the homework answer" loading="lazy">`;
  return `<p class="file">${item.file_url ? photo : `<a href="${link}" target="_blank" rel="noopener">${photo}</a>`}</p>`;
}

const readDataUrl = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(new Error('This file could not be read. Choose it again.'));
  reader.readAsDataURL(file);
});

// Makes phone photos smaller, so they send quickly
async function prepareFile(file) {
  let dataUrl;
  if (file.type.startsWith('image/')) {
    let picture;
    try {
      picture = await createImageBitmap(file);
    } catch {
      throw new Error('This photo cannot be opened. Use a JPG or PNG photo.');
    }
    const scale = Math.min(1, 1800 / Math.max(picture.width, picture.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(picture.width * scale));
    canvas.height = Math.max(1, Math.round(picture.height * scale));
    const pen = canvas.getContext('2d');
    pen.fillStyle = '#fff';
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
    dataUrl = canvas.toDataURL('image/jpeg', 0.85);
  } else {
    if (file.size > 5 * 1024 * 1024) throw new Error('The PDF is larger than 5 MB. Choose a smaller one.');
    dataUrl = await readDataUrl(file);
  }
  const name = file.type.startsWith('image/') ? `${file.name.replace(/\.[^.]*$/, '')}.jpg` : file.name;
  return { name, data: dataUrl.slice(dataUrl.indexOf(',') + 1) };
}

/* ---------- homework answers (staff) ---------- */

async function drawAnswers(current) {
  const url = `/api/classes/${view.tab}/homework/${view.item}/answers`;
  const data = await api('GET', url);
  if (!current()) return;
  const state = (s) => (!s.sent_on ? '<span class="state">Not sent</span>'
    : s.checked ? '<span class="state high">Checked</span>' : '<span class="state late">To check</span>');
  $('.page').innerHTML = `${classHead(`${esc(data.subject)} homework, due ${longDate(data.due_on)}`)}
    <div class="tools"><h2 class="count">${esc(data.title)}</h2><button class="button" data-back>Back to homework</button></div>
    <ol class="lines">${data.students.map((s) => `<li class="line"><span class="no">${s.roll_no}</span><div class="who">${esc(s.name)} ${state(s)}
      ${s.sent_on ? `${s.answer ? `<p class="answer text">${esc(s.answer)}</p>` : ''}${fileView(s, `/api/classes/${view.tab}/homework/${view.item}/files/${s.id}`)}<small>Sent ${longDate(s.sent_on)}${s.sent_on > data.due_on ? ', after the due date' : ''}</small>
      <form class="tools after" data-check="${s.id}"><input type="text" maxlength="500" placeholder="Remark for the student (optional)" aria-label="Remark for ${esc(s.name)}" value="${esc(s.remark)}">
        <button class="button main">${s.checked ? 'Update remark' : 'Mark as checked'}</button></form>` : ''}</div></li>`).join('')}</ol>`;
  wirePickers();
  $('[data-back]').onclick = () => go({ item: null });
  $$('[data-check]').forEach((form) => {
    form.oninput = () => (dirty = true);
    form.onsubmit = (event) => {
      event.preventDefault();
      busy($('button', form), async () => {
        await api('PUT', url, { student_id: Number(form.dataset.check), remark: $('input', form).value });
        toast('Homework checked');
        if (current()) render();
      });
    };
  });
}

/* ---------- quizzes (staff) ---------- */

async function drawQuizzes(current) {
  const url = `/api/classes/${view.tab}/quizzes`;
  const { subjects, quizzes, results } = await api('GET', url);
  if (!current()) return;
  if (view.item === 'new') return drawNewQuiz(url, subjects);
  const scores = (q) => results.filter((r) => r.quiz_id === q.id);
  $('.page').innerHTML = `${classHead(`${quizzes.length} quizzes`)}
    <div class="tools"><button class="button main" data-add ${subjects.length ? '' : 'disabled'}>Make a quiz</button></div>
    ${quizzes.length ? `<ul class="lines">${quizzes.map((q) => `<li class="line"><div class="who"><span class="subject">${esc(q.subject)}</span>
      <details class="lesson"><summary>${esc(q.title)}</summary>
        ${scores(q).length ? `<ul>${scores(q).map((r) => `<li>${r.roll_no}. ${esc(r.name)}: ${r.score} of ${q.questions.length}</li>`).join('')}</ul>` : '<p class="text">No student has finished this quiz yet.</p>'}</details>
      <small>${q.questions.length} questions. ${scores(q).length} of 10 students finished. Open to see scores.</small></div>
      <button class="button" data-remove="${q.id}">Remove</button></li>`).join('')}</ul>`
      : '<p class="empty">No quizzes yet. Make one and the system marks it for you.</p>'}`;
  wirePickers();
  $('[data-add]').onclick = () => go({ item: 'new' });
  $$('[data-remove]').forEach((b) => (b.onclick = () => confirmRemove('Remove this quiz?', 'The students\' scores for it are removed too.',
    async () => { await api('DELETE', `${url}/${b.dataset.remove}`, {}); toast('Quiz removed'); })));
}

function drawNewQuiz(url, subjects) {
  $('.page').innerHTML = `${classHead('New quiz')}<form>
    <div class="stack"><label class="field">Subject <select name="subject">${subjectOptions(subjects)}</select></label>
      <label class="field">Quiz title <input type="text" name="heading" maxlength="120" required></label>
      <p>Write 4 answers for each question and select the right one.</p></div>
    <div class="questions"></div>
    <div class="tools"><button class="button" type="button" data-more>Add another question</button>
      <button class="button main">Save quiz</button><button class="button" type="button" data-cancel>Cancel</button></div></form>`;
  wirePickers();
  const form = $('.page form');
  let made = 0;
  const number = () => {
    const all = $$('.question', form);
    all.forEach((q, i) => ($('legend', q).textContent = `Question ${i + 1}`));
    $$('[data-less]', form).forEach((b) => (b.hidden = all.length === 1));
    $('[data-more]').disabled = all.length >= 20;
  };
  const add = () => {
    const id = ++made;
    const box = document.createElement('fieldset');
    box.className = 'question';
    box.innerHTML = `<legend></legend><label class="field">Question <input type="text" data-text maxlength="300" required></label>
      ${[1, 2, 3, 4].map((n) => `<div class="choice"><input type="radio" name="right${id}" value="${n - 1}" required aria-label="Answer ${n} is right">
        <input type="text" data-option maxlength="150" placeholder="Answer ${n}" aria-label="Answer ${n}" required></div>`).join('')}
      <button class="link" type="button" data-less>Remove this question</button>`;
    $('[data-less]', box).onclick = () => { box.remove(); number(); };
    $('.questions').append(box);
    number();
    return box;
  };
  add();
  $('[data-more]').onclick = () => { dirty = true; $('[data-text]', add()).focus(); };
  $('[data-cancel]').onclick = () => go({ item: null });
  form.oninput = () => (dirty = true);
  form.onsubmit = (event) => {
    event.preventDefault();
    const questions = $$('.question', form).map((q) => ({
      text: $('[data-text]', q).value,
      options: $$('[data-option]', q).map((o) => o.value),
      correct: Number($('[type=radio]:checked', q).value),
    }));
    busy($('.main', form), async () => {
      await api('POST', url, { subject_id: Number(form.subject.value), title: form.heading.value, questions });
      toast('Quiz saved. Students can take it now.');
      dirty = false;
      go({ item: null });
    });
  };
}

/* ---------- student pages ---------- */

const studentHead = (title, text, picker = '') =>
  `<div class="heading"><div><h1>${title}</h1><p>${text}</p></div>${picker}</div>`;
const learning = () => api('GET', '/api/my/learning');

async function drawHome(current) {
  const data = await learning();
  if (!current()) return;
  const stat = (value, max, label, colour) => `<div class="${colour}"><b>${value}</b> <span>of ${max} ${label}</span>
    <progress value="${value}" max="${max || 1}" aria-label="${label}"></progress></div>`;
  const count = (list, test) => list.filter(test).length;
  const todo = [
    ...data.homework.filter((h) => !h.sent_on).reverse().map((h) => ({ tab: 'homework', item: h.id, subject: h.subject, title: h.title,
      note: `Homework, ${h.due_on < user.today ? 'was due' : 'due'} ${longDate(h.due_on)}`, action: 'Write answer' })),
    ...data.quizzes.filter((q) => !q.answers).map((q) => ({ tab: 'quizzes', item: q.id, subject: q.subject, title: q.title,
      note: `Quiz, ${q.questions.length} questions`, action: 'Start quiz' })),
    ...data.lessons.filter((l) => !l.done).map((l) => ({ tab: 'lessons', item: null, subject: l.subject, title: l.title, note: 'Lesson', action: 'Read lesson' })),
  ];
  $('.page').innerHTML = `${studentHead(`Hello, ${esc(user.name.split(' ')[0])}`, `Class ${user.classId}. ${longDate(user.today)}`)}
    <div class="stats">${stat(count(data.lessons, (l) => l.done), data.lessons.length, 'lessons finished', 'leave')}
      ${stat(count(data.homework, (h) => h.sent_on), data.homework.length, 'homework sent', 'late')}
      ${stat(count(data.quizzes, (q) => q.answers), data.quizzes.length, 'quizzes finished', 'present')}</div>
    <h2>To do</h2>${todo.length ? `<ul class="lines">${todo.map((t, i) => `<li class="line"><div class="who"><span class="subject">${esc(t.subject)}</span><br>${esc(t.title)}<small>${t.note}</small></div>
      <button class="button" data-todo="${i}">${t.action}</button></li>`).join('')}</ul>` : '<p class="empty">Everything is done. New work from your teacher shows here.</p>'}`;
  $$('[data-todo]').forEach((b) => (b.onclick = () => { const t = todo[b.dataset.todo]; go({ tab: t.tab, item: t.item }); }));
}

async function drawMyLessons(current) {
  const { lessons } = await learning();
  if (!current()) return;
  $('.page').innerHTML = `${studentHead('Lessons', `${lessons.filter((l) => l.done).length} of ${lessons.length} finished`)}
    ${lessons.length ? `<ul class="lines">${lessons.map((l) => `<li class="line"><div class="who"><span class="subject">${esc(l.subject)}</span>
      ${l.done ? '<span class="state high">Finished</span>' : ''}<details class="lesson"><summary>${esc(l.title)}</summary>${lessonText(l)}</details></div>
      <button class="button" data-done="${l.id}">${l.done ? 'Mark as not finished' : 'Mark as finished'}</button></li>`).join('')}</ul>`
      : '<p class="empty">No lessons yet. Your teacher adds them here.</p>'}`;
  $$('[data-done]').forEach((b) => (b.onclick = () => busy(b, async () => {
    const lesson = lessons.find((l) => l.id === Number(b.dataset.done));
    await api('PUT', `/api/my/lessons/${lesson.id}`, { done: !lesson.done });
    if (current()) render();
  })));
}

async function drawMyHomework(current) {
  const { homework } = await learning();
  if (!current()) return;
  const open = homework.find((h) => h.id === view.item);
  if (open && !open.checked) {
    $('.page').innerHTML = `${studentHead('Homework', `${esc(open.subject)}, due ${longDate(open.due_on)}`)}
      <form class="stack"><h2>${esc(open.title)}</h2>${open.details ? `<p class="text">${esc(open.details)}</p>` : ''}
        <label class="field">Your answer <textarea name="answer" rows="8" maxlength="5000">${esc(open.answer || '')}</textarea></label>
        ${open.file_name ? `<div>${fileView(open, `/api/my/homework/${open.id}/file`)}<label class="choice"><input type="checkbox" name="removeFile"> Remove this file</label></div>` : ''}
        <label class="field">${open.file_name ? 'Replace the file' : 'Photo or PDF of your work'} (optional)
          <input type="file" name="file" accept="image/*,application/pdf"></label>
        <div class="tools"><button class="button main">Send answer</button><button class="button" type="button" data-back>Back to homework</button></div></form>`;
    const form = $('.page form');
    form.oninput = () => (dirty = true);
    $('[data-back]').onclick = () => go({ item: null });
    form.onsubmit = (event) => {
      event.preventDefault();
      busy($('.main', form), async () => {
        const chosen = form.file.files[0];
        await api('PUT', `/api/my/homework/${open.id}`, {
          answer: form.answer.value,
          file: chosen ? await prepareFile(chosen) : undefined,
          remove_file: Boolean(form.removeFile && form.removeFile.checked),
        });
        toast('Answer sent to your teacher');
        dirty = false;
        go({ item: null });
      });
    };
    return;
  }
  const state = (h) => (h.checked ? '<span class="state high">Checked</span>' : h.sent_on ? '<span class="state leave">Sent</span>'
    : h.due_on < user.today ? '<span class="state absent">Late</span>' : '<span class="state late">To do</span>');
  $('.page').innerHTML = `${studentHead('Homework', `${homework.filter((h) => h.sent_on).length} of ${homework.length} sent`)}
    ${homework.length ? `<ul class="lines">${homework.map((h) => `<li class="line"><div class="who"><span class="subject">${esc(h.subject)}</span> ${state(h)}<br>${esc(h.title)}
      ${h.details ? `<p class="text">${esc(h.details)}</p>` : ''}<small>Due ${longDate(h.due_on)}</small>
      ${h.checked ? `${h.answer ? `<p class="answer text">${esc(h.answer)}</p>` : ''}${fileView(h, `/api/my/homework/${h.id}/file`)}${h.remark ? `<p>Teacher's remark: ${esc(h.remark)}</p>` : ''}` : ''}</div>
      ${h.checked ? '' : `<button class="button ${h.sent_on ? '' : 'main'}" data-open="${h.id}">${h.sent_on ? 'Change answer' : 'Write answer'}</button>`}</li>`).join('')}</ul>`
      : '<p class="empty">No homework yet.</p>'}`;
  $$('[data-open]').forEach((b) => (b.onclick = () => go({ item: Number(b.dataset.open) })));
}

async function drawMyQuizzes(current) {
  const { quizzes } = await learning();
  if (!current()) return;
  const quiz = quizzes.find((q) => q.id === view.item);
  if (!quiz) {
    $('.page').innerHTML = `${studentHead('Quizzes', 'You can take each quiz once')}
      ${quizzes.length ? `<ul class="lines">${quizzes.map((q) => `<li class="line"><div class="who"><span class="subject">${esc(q.subject)}</span><br>${esc(q.title)}
        <small>${q.questions.length} questions</small></div>${q.answers ? `<span class="state high">${q.score} of ${q.questions.length}</span>` : ''}
        <button class="button ${q.answers ? '' : 'main'}" data-open="${q.id}">${q.answers ? 'See answers' : 'Start quiz'}</button></li>`).join('')}</ul>`
        : '<p class="empty">No quizzes yet.</p>'}`;
    $$('[data-open]').forEach((b) => (b.onclick = () => go({ item: Number(b.dataset.open) })));
    return;
  }
  const done = quiz.answers;
  const option = (q, i, o, n) => {
    if (!done) return `<label class="choice"><input type="radio" name="q${i}" value="${n}" required>${esc(o)}</label>`;
    const right = q.correct === n;
    const mine = done[i] === n;
    return `<div class="choice ${right ? 'high' : mine ? 'low' : ''}">${esc(o)}${right ? `<b>${mine ? 'Your answer, right' : 'Right answer'}</b>` : mine ? '<b>Your answer</b>' : ''}</div>`;
  };
  $('.page').innerHTML = `${studentHead(esc(quiz.title), done ? `You got ${quiz.score} of ${quiz.questions.length}` : `${esc(quiz.subject)}, ${quiz.questions.length} questions`)}
    <form>${quiz.questions.map((q, i) => `<fieldset class="question"><legend>${i + 1}. ${esc(q.text)}</legend>${q.options.map((o, n) => option(q, i, o, n)).join('')}</fieldset>`).join('')}
      <div class="tools">${done ? '' : '<button class="button main">Finish quiz</button>'}<button class="button" type="button" data-back>Back to quizzes</button></div></form>`;
  const form = $('.page form');
  $('[data-back]').onclick = () => go({ item: null });
  form.onchange = () => (dirty = true);
  form.onsubmit = (event) => {
    event.preventDefault();
    const answers = quiz.questions.map((q, i) => Number($(`[name=q${i}]:checked`, form).value));
    busy($('.main', form), async () => {
      const { score: got } = await api('POST', `/api/my/quizzes/${quiz.id}`, { answers });
      toast(`Finished: ${got} of ${answers.length} right`);
      if (current()) { await render(); window.scrollTo(0, 0); }
    });
  };
}

async function drawMyMarks(current) {
  const data = await learning();
  if (!current()) return;
  const score = (subject, exam) => (data.marks.find((m) => m.subject_id === subject && m.exam_id === exam) || {}).score ?? null;
  $('.page').innerHTML = `${studentHead('My marks', `Class ${user.classId}`)}${reportTable(data, score)}`;
}

async function drawMyAttendance(current) {
  const people = await api('GET', `/api/my/month?month=${view.month}`);
  if (!current()) return;
  $('.page').innerHTML = `${studentHead('Attendance', monthName(view.month), monthPicker())}${monthTable(people)}`;
  wirePickers();
}

/* ---------- names and passwords ---------- */

function editNames(title, people, url) {
  $('.page').innerHTML = `<form><div class="heading"><div><h1>${esc(title)}</h1><p>Edit names</p></div></div>
    <ol class="lines">${people.map((p) => `<li class="line"><span class="no">${p.number}</span><div class="who">
      <input type="text" data-person="${p.id}" value="${esc(p.name)}" maxlength="80" required aria-label="Name for number ${p.number}"></div></li>`).join('')}</ol>
    <div class="tools after"><button class="button main">Save names</button><button class="button" type="button" data-cancel>Cancel</button></div></form>`;
  $('.page form').oninput = () => (dirty = true);
  $('[data-cancel]').onclick = () => { dirty = false; render(); };
  $('.page form').onsubmit = (event) => {
    event.preventDefault();
    const list = $$('[data-person]').map((i) => ({ id: Number(i.dataset.person), name: i.value.trim() }));
    if (list.some((p) => !p.name)) return toast('Every line needs a name.');
    busy($('.page .main'), async () => {
      await api('PUT', url, { people: list });
      toast('Names saved');
      render();
    });
  };
}

function passwordDialog(title, fields, send) {
  dialog.onclose = null;
  dialog.innerHTML = `<h2>${title}</h2><form>${fields}
    <label class="field">New password (at least 8 characters)
      <input type="password" name="next" minlength="8" maxlength="200" autocomplete="new-password" required></label>
    <p class="error" role="alert"></p>
    <div class="tools"><button class="button main">Save password</button><button class="button" type="button" data-cancel>Cancel</button></div></form>`;
  const form = $('form', dialog);
  $('[data-cancel]', dialog).onclick = () => dialog.close();
  form.onsubmit = async (event) => {
    event.preventDefault();
    try {
      await send(form);
      dialog.close();
      toast('Password saved');
    } catch (error) {
      if (error.status === 401) return fail(error);
      $('.error', form).textContent = error.message;
    }
  };
  dialog.showModal();
}

const changePassword = () =>
  passwordDialog('Change your password',
    '<label class="field">Current password <input type="password" name="current" autocomplete="current-password" required></label>',
    (form) => api('PUT', '/api/password', { current: form.current.value, next: form.next.value }));

const resetPassword = (people) =>
  passwordDialog("Set a teacher's password",
    `<label class="field">Teacher <select name="teacher" class="button">${people.map((p) => `<option value="${p.number}">${esc(p.name)}, Class ${p.number}</option>`).join('')}</select></label>`,
    (form) => api('PUT', `/api/classes/${form.teacher.value}/teacher-password`, { next: form.next.value }));

/* ---------- start ---------- */

(async () => {
  if (window.demoApi) return showSignIn();
  try {
    user = await api('GET', '/api/me');
    start();
  } catch (error) {
    showSignIn();
    if (error.status !== 401) toast(error.message);
  }
})();
