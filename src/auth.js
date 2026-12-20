const crypto = require('node:crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const { isValidPassword, normalizeEmail } = require('./authValidation');
const { createRateLimiter } = require('./rateLimit');

const SESSION_COOKIE = 'sid';
const LOGIN_ERROR = { error: 'Email atau kata sandi salah.' };
const REGISTRATION_RESPONSE = {
  message: 'Jika email dapat didaftarkan, proses pendaftaran telah diterima.',
};

function readSessionCookie(req) {
  const cookieHeader = req.headers.cookie || '';
  const cookie = cookieHeader.split(';').map((part) => part.trim())
    .find((part) => part.startsWith(`${SESSION_COOKIE}=`));
  return cookie ? cookie.slice(SESSION_COOKIE.length + 1) : null;
}

function createAuth(db, { sessionSecret, sessionTtlSeconds, secureCookies }) {
  if (typeof sessionSecret !== 'string' || Buffer.byteLength(sessionSecret) < 32) {
    throw new Error('SESSION_SECRET harus berisi setidaknya 32 byte.');
  }
  if (!Number.isInteger(sessionTtlSeconds) || sessionTtlSeconds < 1) {
    throw new Error('SESSION_TTL_SECONDS harus berupa bilangan bulat positif.');
  }

  const router = express.Router();
  const limitRegistration = createRateLimiter(5, 15 * 60 * 1000);
  const limitLogin = createRateLimiter(10, 15 * 60 * 1000);
  const dummyPasswordHash = bcrypt.hashSync(
    crypto.randomBytes(32).toString('hex'),
    12,
  );
  const secureAttribute = secureCookies ? '; Secure' : '';
  const hashSessionId = (sessionId) => crypto
    .createHmac('sha256', sessionSecret)
    .update(sessionId)
    .digest('hex');

  router.post('/auth/register', limitRegistration, async (req, res, next) => {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: 'Body harus berupa object JSON.' });
    }

    const email = normalizeEmail(body.email);
    if (!email) {
      return res.status(400).json({ error: 'Email tidak valid.' });
    }
    if (!isValidPassword(body.password)) {
      return res.status(400).json({
        error: 'Kata sandi harus memiliki 12 karakter atau lebih dan maksimal 72 byte.',
      });
    }

    try {
      const passwordHash = await bcrypt.hash(body.password, 12);
      db.prepare(
        'INSERT INTO users (email, password_hash, role) VALUES (?, ?, ?)',
      ).run(email, passwordHash, 'user');

      res.status(202).json(REGISTRATION_RESPONSE);
    } catch (error) {
      if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
        return res.status(202).json(REGISTRATION_RESPONSE);
      }
      next(error);
    }
  });

  router.post('/auth/login', limitLogin, async (req, res, next) => {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: 'Body harus berupa object JSON.' });
    }

    const email = normalizeEmail(body.email);
    if (!email || typeof body.password !== 'string' || body.password.length === 0) {
      return res.status(401).json(LOGIN_ERROR);
    }

    try {
      const user = db.prepare(
        'SELECT id, email, password_hash, role FROM users WHERE email = ?',
      ).get(email);
      const passwordMatches = await bcrypt.compare(
        body.password,
        user ? user.password_hash : dummyPasswordHash,
      );
      if (!user || !passwordMatches) {
        return res.status(401).json(LOGIN_ERROR);
      }

      const sessionId = crypto.randomBytes(32).toString('hex');
      const sessionHash = hashSessionId(sessionId);
      const expiresAt = Date.now() + sessionTtlSeconds * 1000;
      db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
      db.prepare(
        'INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)',
      ).run(sessionHash, user.id, expiresAt);

      res.setHeader(
        'Set-Cookie',
        `${SESSION_COOKIE}=${sessionId}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${sessionTtlSeconds}${secureAttribute}`,
      );
      res.json({ id: user.id, email: user.email, role: user.role });
    } catch (error) {
      next(error);
    }
  });

  router.post('/auth/logout', (req, res, next) => {
    try {
      const sessionId = readSessionCookie(req);
      if (sessionId && /^[a-f0-9]{64}$/.test(sessionId)) {
        db.prepare('DELETE FROM sessions WHERE id = ?').run(hashSessionId(sessionId));
      }

      res.setHeader(
        'Set-Cookie',
        `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT${secureAttribute}`,
      );
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  function requireAuth(req, res, next) {
    const sessionId = readSessionCookie(req);
    if (!sessionId || !/^[a-f0-9]{64}$/.test(sessionId)) {
      return res.status(401).json({ error: 'Sesi tidak valid atau sudah berakhir.' });
    }

    const sessionHash = hashSessionId(sessionId);
    const session = db.prepare(`
      SELECT users.id, users.email, users.role, sessions.expires_at
      FROM sessions
      JOIN users ON users.id = sessions.user_id
      WHERE sessions.id = ?
    `).get(sessionHash);

    if (!session || session.expires_at <= Date.now()) {
      db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionHash);
      return res.status(401).json({ error: 'Sesi tidak valid atau sudah berakhir.' });
    }

    req.authUser = {
      id: session.id,
      email: session.email,
      role: session.role,
    };
    next();
  }

  return { requireAuth, router };
}

module.exports = { createAuth };
