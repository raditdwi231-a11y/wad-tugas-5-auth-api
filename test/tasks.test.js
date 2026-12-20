const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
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

function jsonOptions(method, body) {
  return {
    method,
    headers: { 'content-type': 'application/json' },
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

  const invalid = await request(port, '/tasks', jsonOptions('POST', { title: '   ' }));
  assert.equal(invalid.status, 400);

  const createdResponse = await request(
    port,
    '/tasks',
    jsonOptions('POST', { title: '  Baca materi Express  ' }),
  );
  assert.equal(createdResponse.status, 201);
  assert.match(createdResponse.headers.get('location'), /^\/tasks\/\d+$/);
  const created = await createdResponse.json();
  assert.equal(created.title, 'Baca materi Express');
  assert.equal(created.completed, false);
  assert.ok(Number.isInteger(created.id));

  const listResponse = await request(port, '/tasks');
  assert.deepEqual(await listResponse.json(), [created]);

  const detailResponse = await request(port, `/tasks/${created.id}`);
  assert.deepEqual(await detailResponse.json(), created);

  const updatedResponse = await request(
    port,
    `/tasks/${created.id}`,
    jsonOptions('PATCH', { completed: true }),
  );
  assert.equal(updatedResponse.status, 200);
  assert.deepEqual(await updatedResponse.json(), {
    ...created,
    completed: true,
  });

  const invalidUpdate = await request(
    port,
    `/tasks/${created.id}`,
    jsonOptions('PATCH', { completed: 'true' }),
  );
  assert.equal(invalidUpdate.status, 400);

  await stopServer(server);
  server = null;
  server = await startServer(port, databasePath);

  const afterRestartResponse = await request(port, `/tasks/${created.id}`);
  assert.equal(afterRestartResponse.status, 200);
  assert.deepEqual(await afterRestartResponse.json(), {
    ...created,
    completed: true,
  });

  const deleteResponse = await request(port, `/tasks/${created.id}`, { method: 'DELETE' });
  assert.equal(deleteResponse.status, 204);

  const missingResponse = await request(port, `/tasks/${created.id}`);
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
  assert.equal(registration.status, 201);
  const user = await registration.json();
  assert.deepEqual(user, { id: 2, email: userEmail, role: 'user' });

  const duplicateRegistration = await request(
    port,
    '/auth/register',
    jsonOptions('POST', { email: userEmail, password: userPassword }),
  );
  assert.equal(duplicateRegistration.status, 409);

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
