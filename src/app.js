const express = require('express');
const { createAuth } = require('./auth');

function createApp(db, options) {
  const app = express();
  app.use(express.json({ limit: '10kb' }));
  const auth = createAuth(db, options);

  const taskFromRow = (row) => ({
    id: row.id,
    title: row.title,
    completed: Boolean(row.completed),
  });

  const parseTaskId = (value) => {
    if (!/^[1-9]\d*$/.test(value)) {
      return null;
    }

    const id = Number(value);
    return Number.isSafeInteger(id) ? id : null;
  };

  app.get('/tasks', auth.requireAuth, (req, res) => {
    const rows = db.prepare(
      'SELECT id, title, completed FROM tasks WHERE user_id = ? ORDER BY id',
    ).all(req.authUser.id);
    res.json(rows.map(taskFromRow));
  });

  app.get('/tasks/:id', auth.requireAuth, (req, res) => {
    const id = parseTaskId(req.params.id);
    if (id === null) {
      return res.status(400).json({ error: 'ID tugas harus berupa bilangan bulat positif.' });
    }

    const row = db.prepare(
      'SELECT id, title, completed FROM tasks WHERE id = ? AND user_id = ?',
    ).get(id, req.authUser.id);
    if (!row) {
      return res.status(404).json({ error: 'Tugas tidak ditemukan.' });
    }

    res.json(taskFromRow(row));
  });

  app.post('/tasks', auth.requireAuth, (req, res) => {
    const { title } = req.body ?? {};
    if (typeof title !== 'string' || title.trim().length === 0 || title.trim().length > 200) {
      return res.status(400).json({
        error: 'title wajib berupa teks 1 sampai 200 karakter.',
      });
    }

    const result = db.prepare(
      'INSERT INTO tasks (title, completed, user_id) VALUES (?, ?, ?)',
    ).run(title.trim(), 0, req.authUser.id);
    const row = db.prepare(
      'SELECT id, title, completed FROM tasks WHERE id = ? AND user_id = ?',
    ).get(Number(result.lastInsertRowid), req.authUser.id);

    res.location(`/tasks/${row.id}`).status(201).json(taskFromRow(row));
  });

  app.patch('/tasks/:id', auth.requireAuth, (req, res) => {
    const id = parseTaskId(req.params.id);
    if (id === null) {
      return res.status(400).json({ error: 'ID tugas harus berupa bilangan bulat positif.' });
    }

    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: 'Body harus berupa object JSON.' });
    }

    const keys = Object.keys(body);
    if (keys.length === 0 || keys.some((key) => !['title', 'completed'].includes(key))) {
      return res.status(400).json({
        error: 'Kirim setidaknya satu field yang valid: title atau completed.',
      });
    }

    if (
      Object.hasOwn(body, 'title')
      && (typeof body.title !== 'string' || body.title.trim().length === 0 || body.title.trim().length > 200)
    ) {
      return res.status(400).json({
        error: 'title harus berupa teks 1 sampai 200 karakter.',
      });
    }

    if (Object.hasOwn(body, 'completed') && typeof body.completed !== 'boolean') {
      return res.status(400).json({ error: 'completed harus bernilai true atau false.' });
    }

    const existing = db.prepare(
      'SELECT id, title, completed FROM tasks WHERE id = ? AND user_id = ?',
    ).get(id, req.authUser.id);
    if (!existing) {
      return res.status(404).json({ error: 'Tugas tidak ditemukan.' });
    }

    const title = Object.hasOwn(body, 'title') ? body.title.trim() : existing.title;
    const completed = Object.hasOwn(body, 'completed')
      ? Number(body.completed)
      : existing.completed;

    db.prepare('UPDATE tasks SET title = ?, completed = ? WHERE id = ? AND user_id = ?')
      .run(title, completed, id, req.authUser.id);

    const updated = db.prepare(
      'SELECT id, title, completed FROM tasks WHERE id = ? AND user_id = ?',
    ).get(id, req.authUser.id);
    res.json(taskFromRow(updated));
  });

  app.delete('/tasks/:id', auth.requireAuth, (req, res) => {
    const id = parseTaskId(req.params.id);
    if (id === null) {
      return res.status(400).json({ error: 'ID tugas harus berupa bilangan bulat positif.' });
    }

    const result = db.prepare(
      'DELETE FROM tasks WHERE id = ? AND user_id = ?',
    ).run(id, req.authUser.id);
    if (result.changes === 0) {
      return res.status(404).json({ error: 'Tugas tidak ditemukan.' });
    }

    res.status(204).end();
  });

  app.use(auth.router);

  app.get('/admin/users', auth.requireAuth, (req, res) => {
    if (req.authUser.role !== 'admin') {
      return res.status(403).json({ error: 'Akses hanya untuk admin.' });
    }

    const users = db.prepare(
      'SELECT id, email, role FROM users ORDER BY id',
    ).all();
    res.json(users);
  });

  app.use((req, res) => {
    res.status(404).json({ error: 'Endpoint tidak ditemukan.' });
  });

  app.use((error, _req, res, _next) => {
    if (error.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Body harus berupa JSON yang valid.' });
    }
    if (error.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Ukuran body melebihi batas 10kb.' });
    }
    res.status(500).json({ error: 'Terjadi kesalahan pada server.' });
  });

  return app;
}

module.exports = { createApp };
