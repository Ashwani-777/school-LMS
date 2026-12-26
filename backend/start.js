// One-step start: asks for passwords the first time, prepares the database, opens the site.
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { execSync, spawnSync, exec } = require('node:child_process');

process.chdir(__dirname);
const ENV = path.join(__dirname, '.env');
const rl = readline.createInterface({ input: process.stdin });
const lines = rl[Symbol.asyncIterator]();

async function ask(question, fallback, minLength = 1) {
  for (;;) {
    process.stdout.write(`${question}${fallback ? ` [${fallback}]` : ''}: `);
    const next = await lines.next();
    if (next.done) throw new Error('No answer was given.');
    const value = next.value || fallback || '';
    if (value.length < minLength) console.log(`  Use at least ${minLength} characters.`);
    else if (/['\r\n]/.test(value)) console.log("  The ' character cannot be used here.");
    else return value;
  }
}

async function firstRun() {
  console.log('\nFirst start. Answer these questions once.\n');
  const env = {
    PGHOST: 'localhost',
    PGPORT: await ask('PostgreSQL port', '5432'),
    PGUSER: await ask('PostgreSQL user', 'postgres'),
    PGPASSWORD: await ask('PostgreSQL password (chosen when you installed PostgreSQL)'),
    PGDATABASE: 'school_attendance',
    ADMIN_PASSWORD: await ask('Choose a password for the principal (8 or more characters)', '', 8),
    TEACHER_PASSWORD: await ask('Choose a first password for the teachers (8 or more characters)', '', 8),
    STUDENT_PASSWORD: await ask('Choose a first password for the students (8 or more characters)', '', 8),
    PORT: '3000',
    SCHOOL_TIMEZONE: 'Asia/Kolkata',
    COOKIE_SECURE: 'false',
  };
  console.log('\nPreparing the database...');
  const setup = spawnSync(process.execPath, ['setup.js'], { stdio: 'inherit', env: { ...process.env, ...env } });
  if (setup.status !== 0) {
    throw new Error('The database could not be prepared. Check that PostgreSQL is running and the password is right, then start again.');
  }
  // Saved only after the connection worked, so a wrong password is asked again
  fs.writeFileSync(ENV, Object.entries(env).map(([k, v]) => `${k}='${v}'`).join('\n') + '\n');
}

(async () => {
  if (!fs.existsSync(path.join(__dirname, 'node_modules', 'pg')) && !process.env.NODE_PATH) {
    console.log('Installing the PostgreSQL package...');
    execSync('npm install', { stdio: 'inherit' });
  }
  if (!fs.existsSync(ENV)) {
    await firstRun();
    process.loadEnvFile(ENV);
  } else {
    // Adds any new tables after an update; existing data is kept
    process.loadEnvFile(ENV);
    if (!process.env.STUDENT_PASSWORD) {
      console.log('\nStudents can now sign in.');
      process.env.STUDENT_PASSWORD = await ask('Choose a first password for the students (8 or more characters)', '', 8);
      fs.appendFileSync(ENV, `\nSTUDENT_PASSWORD='${process.env.STUDENT_PASSWORD}'\n`);
    }
    if (spawnSync(process.execPath, ['setup.js'], { stdio: 'inherit' }).status !== 0) {
      throw new Error('The database is not ready. Check that PostgreSQL is running. If its password changed, edit backend/.env.');
    }
  }
  rl.close();
  require('./server.js');
  if (process.platform === 'win32') setTimeout(() => exec(`start http://localhost:${process.env.PORT || 3000}`), 1500);
  console.log('Keep this window open while you use the site. Close it to stop.');
})().catch((err) => {
  console.error(`\n${err.message}`);
  process.exit(1);
});
