const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const Database = require('better-sqlite3');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { test } = require('node:test');

const projectPath = path.join(__dirname, '..');
const serverPath = path.join(projectPath, 'src', 'server.js');
const adminScriptPath = path.join(projectPath, 'scripts', 'create-admin.js');
const testSessionSecret = 'test-only-session-secret-with-at-least-32-bytes';

async function getAvailablePort() {
  const listener = net.createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise((resolve, reject) => {
    listener.close((error) => error ? reject(error) : resolve());
  });
  return port;
}

async function startServer(port, databasePath, sessionTtlSeconds = 3600) {
  const child = spawn(process.execPath, [serverPath], {
    cwd: projectPath,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(port),
      TASKS_DB_PATH: databasePath,
      SESSION_SECRET: testSessionSecret,
      SESSION_TTL_SECONDS: String(sessionTtlSeconds),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let output = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });

  const ready = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Server tidak siap: ${output}`)), 5000);
    const checkOutput = (chunk) => {
      if (chunk.includes('API berjalan di')) {
        clearTimeout(timeout);
        resolve();
      }
    };
    child.stdout.on('data', checkOutput);
    child.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once('exit', (code) => {
      clearTimeout(timeout);
      reject(new Error(`Server berhenti dengan kode ${code}: ${output}`));
    });
  });

  await ready;
  return child;
}

async function stopServer(child) {
  if (child.exitCode !== null) {
    return;
  }
  const exited = once(child, 'exit');
  child.kill();
  await exited;
}

function request(port, route, options) {
  return fetch(`http://127.0.0.1:${port}${route}`, options);
}

function jsonOptions(method, body, cookie) {
  return {
    method,
    headers: {
      'content-type': 'application/json',
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  };
}

function cookieFrom(response) {
  const setCookie = response.headers.get('set-cookie');
  assert.ok(setCookie);
  assert.match(setCookie, /HttpOnly/i);
  const cookie = setCookie.split(';', 1)[0];
  assert.match(cookie, /^sid=[a-f0-9]{64}$/);
  return cookie;
}

test('CRUD berjalan, input divalidasi, dan data bertahan setelah server restart', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-api-'));
  const databasePath = path.join(directory, 'tasks.sqlite');
  const port = await getAvailablePort();
  let server = await startServer(port, databasePath);

  t.after(async () => {
    if (server) {
      await stopServer(server);
    }
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const anonymousList = await request(port, '/tasks');
  const anonymousCreate = await request(
    port,
    '/tasks',
    jsonOptions('POST', { title: 'Task tanpa login' }),
  );
  const anonymousDetail = await request(port, '/tasks/1');
  const anonymousUpdate = await request(
    port,
    '/tasks/1',
    jsonOptions('PATCH', { completed: true }),
  );
  const anonymousDelete = await request(port, '/tasks/1', { method: 'DELETE' });
  assert.equal(anonymousList.status, 401);
  assert.equal(anonymousCreate.status, 401);
  assert.equal(anonymousDetail.status, 401);
  assert.equal(anonymousUpdate.status, 401);
  assert.equal(anonymousDelete.status, 401);

  const registration = await request(
    port,
    '/auth/register',
    jsonOptions('POST', { email: 'owner@example.test', password: 'owner-password-123' }),
  );
  assert.equal(registration.status, 202);
  const login = await request(
    port,
    '/auth/login',
    jsonOptions('POST', { email: 'owner@example.test', password: 'owner-password-123' }),
  );
  const ownerCookie = cookieFrom(login);

  const invalid = await request(
    port,
    '/tasks',
    jsonOptions('POST', { title: '   ' }, ownerCookie),
  );
  assert.equal(invalid.status, 400);

  const createdResponse = await request(
    port,
    '/tasks',
    jsonOptions('POST', { title: '  Baca materi Express  ' }, ownerCookie),
  );
  assert.equal(createdResponse.status, 201);
  assert.match(createdResponse.headers.get('location'), /^\/tasks\/\d+$/);
  const created = await createdResponse.json();
  assert.equal(created.title, 'Baca materi Express');
  assert.equal(created.completed, false);
  assert.ok(Number.isInteger(created.id));

  const listResponse = await request(port, '/tasks', { headers: { cookie: ownerCookie } });
  assert.deepEqual(await listResponse.json(), [created]);

  const detailResponse = await request(port, `/tasks/${created.id}`, {
    headers: { cookie: ownerCookie },
  });
  assert.deepEqual(await detailResponse.json(), created);

  const updatedResponse = await request(
    port,
    `/tasks/${created.id}`,
    jsonOptions('PATCH', { completed: true }, ownerCookie),
  );
  assert.equal(updatedResponse.status, 200);
  assert.deepEqual(await updatedResponse.json(), {
    ...created,
    completed: true,
  });

  const invalidUpdate = await request(
    port,
    `/tasks/${created.id}`,
    jsonOptions('PATCH', { completed: 'true' }, ownerCookie),
  );
  assert.equal(invalidUpdate.status, 400);

  const otherRegistration = await request(
    port,
    '/auth/register',
    jsonOptions('POST', { email: 'other@example.test', password: 'other-password-123' }),
  );
  assert.equal(otherRegistration.status, 202);
  const otherLogin = await request(
    port,
    '/auth/login',
    jsonOptions('POST', { email: 'other@example.test', password: 'other-password-123' }),
  );
  const otherCookie = cookieFrom(otherLogin);

  const otherList = await request(port, '/tasks', { headers: { cookie: otherCookie } });
  assert.deepEqual(await otherList.json(), []);
  const otherDetail = await request(port, `/tasks/${created.id}`, {
    headers: { cookie: otherCookie },
  });
  assert.equal(otherDetail.status, 404);
  const otherUpdate = await request(
    port,
    `/tasks/${created.id}`,
    jsonOptions('PATCH', { title: 'Bukan milik akun ini' }, otherCookie),
  );
  assert.equal(otherUpdate.status, 404);
  const otherDelete = await request(port, `/tasks/${created.id}`, {
    method: 'DELETE',
    headers: { cookie: otherCookie },
  });
  assert.equal(otherDelete.status, 404);

  await stopServer(server);
  server = null;
  server = await startServer(port, databasePath);

  const afterRestartResponse = await request(port, `/tasks/${created.id}`, {
    headers: { cookie: ownerCookie },
  });
  assert.equal(afterRestartResponse.status, 200);
  assert.deepEqual(await afterRestartResponse.json(), {
    ...created,
    completed: true,
  });

  const deleteResponse = await request(port, `/tasks/${created.id}`, {
    method: 'DELETE',
    headers: { cookie: ownerCookie },
  });
  assert.equal(deleteResponse.status, 204);

  const missingResponse = await request(port, `/tasks/${created.id}`, {
    headers: { cookie: ownerCookie },
  });
  assert.equal(missingResponse.status, 404);
});

test('register, login, akses admin, logout, dan sesi kedaluwarsa', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-auth-'));
  const databasePath = path.join(directory, 'tasks.sqlite');
  const port = await getAvailablePort();
  const adminEmail = 'admin@example.test';
  const adminPassword = 'admin-password-123';
  const userEmail = 'user@example.test';
  const userPassword = 'user-password-123';

  execFileSync(process.execPath, [adminScriptPath], {
    cwd: projectPath,
    env: {
      ...process.env,
      TASKS_DB_PATH: databasePath,
      ADMIN_EMAIL: adminEmail,
      ADMIN_PASSWORD: adminPassword,
    },
    stdio: 'pipe',
  });

  let server = await startServer(port, databasePath);
  t.after(async () => {
    if (server) {
      await stopServer(server);
    }
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const noSession = await request(port, '/admin/users');
  assert.equal(noSession.status, 401);

  const invalidEmail = await request(
    port,
    '/auth/register',
    jsonOptions('POST', { email: 'not-an-email', password: userPassword }),
  );
  assert.equal(invalidEmail.status, 400);

  const invalidPassword = await request(
    port,
    '/auth/register',
    jsonOptions('POST', { email: userEmail, password: 'short' }),
  );
  assert.equal(invalidPassword.status, 400);

  const registration = await request(
    port,
    '/auth/register',
    jsonOptions('POST', { email: userEmail, password: userPassword, role: 'admin' }),
  );
  assert.equal(registration.status, 202);
  const registrationBody = await registration.json();
  const verificationDb = new Database(databasePath);
  const registeredAccount = verificationDb.prepare(
    'SELECT password_hash FROM users WHERE email = ?',
  ).get(userEmail);
  verificationDb.close();
  assert.match(registeredAccount.password_hash, /^\$2[ab]\$12\$/);
  assert.notEqual(registeredAccount.password_hash, userPassword);

  const duplicateRegistration = await request(
    port,
    '/auth/register',
    jsonOptions('POST', { email: userEmail, password: userPassword }),
  );
  assert.equal(duplicateRegistration.status, 202);
  assert.deepEqual(await duplicateRegistration.json(), registrationBody);

  const unknownLogin = await request(
    port,
    '/auth/login',
    jsonOptions('POST', { email: 'missing@example.test', password: userPassword }),
  );
  const wrongPasswordLogin = await request(
    port,
    '/auth/login',
    jsonOptions('POST', { email: userEmail, password: 'wrong-password-123' }),
  );
  assert.equal(unknownLogin.status, 401);
  assert.equal(wrongPasswordLogin.status, 401);
  assert.deepEqual(await unknownLogin.json(), await wrongPasswordLogin.json());

  const userLogin = await request(
    port,
    '/auth/login',
    jsonOptions('POST', { email: userEmail, password: userPassword }),
  );
  assert.equal(userLogin.status, 200);
  assert.deepEqual(await userLogin.json(), {
    id: 2,
    email: userEmail,
    role: 'user',
  });
  const userCookie = cookieFrom(userLogin);
  const userAdminAccess = await request(port, '/admin/users', {
    headers: { cookie: userCookie },
  });
  assert.equal(userAdminAccess.status, 403);

  const adminLogin = await request(
    port,
    '/auth/login',
    jsonOptions('POST', { email: adminEmail, password: adminPassword }),
  );
  assert.equal(adminLogin.status, 200);
  const adminCookie = cookieFrom(adminLogin);
  const adminAccess = await request(port, '/admin/users', {
    headers: { cookie: adminCookie },
  });
  assert.equal(adminAccess.status, 200);
  const adminUsers = await adminAccess.json();
  assert.deepEqual(adminUsers, [
    { id: 1, email: adminEmail, role: 'admin' },
    { id: 2, email: userEmail, role: 'user' },
  ]);
  assert.equal(JSON.stringify(adminUsers).includes('password_hash'), false);

  const logout = await request(port, '/auth/logout', {
    method: 'POST',
    headers: { cookie: adminCookie },
  });
  assert.equal(logout.status, 204);
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);

  const accessAfterLogout = await request(port, '/admin/users', {
    headers: { cookie: adminCookie },
  });
  assert.equal(accessAfterLogout.status, 401);

  const duplicateAtLimit = await request(
    port,
    '/auth/register',
    jsonOptions('POST', { email: userEmail, password: userPassword }),
  );
  assert.equal(duplicateAtLimit.status, 202);
  const registrationRateLimited = await request(
    port,
    '/auth/register',
    jsonOptions('POST', { email: 'new@example.test', password: userPassword }),
  );
  assert.equal(registrationRateLimited.status, 429);

  for (let attempt = 0; attempt < 6; attempt += 1) {
    const failedLogin = await request(
      port,
      '/auth/login',
      jsonOptions('POST', { email: userEmail, password: 'wrong-password-123' }),
    );
    assert.equal(failedLogin.status, 401);
  }
  const loginRateLimited = await request(
    port,
    '/auth/login',
    jsonOptions('POST', { email: userEmail, password: 'wrong-password-123' }),
  );
  assert.equal(loginRateLimited.status, 429);

  await stopServer(server);
  server = null;
  server = await startServer(port, databasePath, 1);
  const shortSessionLogin = await request(
    port,
    '/auth/login',
    jsonOptions('POST', { email: userEmail, password: userPassword }),
  );
  const shortSessionCookie = cookieFrom(shortSessionLogin);
  await new Promise((resolve) => setTimeout(resolve, 1200));

  const accessAfterExpiry = await request(port, '/admin/users', {
    headers: { cookie: shortSessionCookie },
  });
  assert.equal(accessAfterExpiry.status, 401);
});

test('migrasi mempertahankan task lama tanpa menebak pemiliknya', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-migration-'));
  const databasePath = path.join(directory, 'tasks.sqlite');
  const legacyDb = new Database(databasePath);
  legacyDb.exec(`
    CREATE TABLE tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1))
    )
  `);
  legacyDb.prepare('INSERT INTO tasks (title, completed) VALUES (?, ?)').run('Task lama', 0);
  legacyDb.close();

  const port = await getAvailablePort();
  let server = await startServer(port, databasePath);
  t.after(async () => {
    if (server) {
      await stopServer(server);
    }
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const email = 'new-owner@example.test';
  const password = 'new-owner-password-123';
  const registration = await request(
    port,
    '/auth/register',
    jsonOptions('POST', { email, password }),
  );
  assert.equal(registration.status, 202);
  const login = await request(port, '/auth/login', jsonOptions('POST', { email, password }));
  const cookie = cookieFrom(login);

  const visibleTasks = await request(port, '/tasks', { headers: { cookie } });
  assert.deepEqual(await visibleTasks.json(), []);
  const legacyDetail = await request(port, '/tasks/1', { headers: { cookie } });
  assert.equal(legacyDetail.status, 404);

  const migratedDb = new Database(databasePath);
  const legacyTask = migratedDb.prepare(
    'SELECT id, title, completed, user_id FROM tasks WHERE id = ?',
  ).get(1);
  assert.deepEqual(legacyTask, {
    id: 1,
    title: 'Task lama',
    completed: 0,
    user_id: null,
  });
  const taskForeignKeys = migratedDb.pragma('foreign_key_list(tasks)');
  assert.ok(taskForeignKeys.some(
    (foreignKey) => foreignKey.table === 'users' && foreignKey.from === 'user_id',
  ));
  migratedDb.close();
});
