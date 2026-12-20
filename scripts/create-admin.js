require('dotenv').config();

const path = require('node:path');
const bcrypt = require('bcryptjs');
const { isValidPassword, normalizeEmail } = require('../src/authValidation');
const { createDatabase } = require('../src/database');

async function createAdmin() {
  const email = normalizeEmail(process.env.ADMIN_EMAIL);
  const password = process.env.ADMIN_PASSWORD;

  if (!email) {
    throw new Error('Isi ADMIN_EMAIL dengan alamat email admin di file .env.');
  }
  if (!isValidPassword(password)) {
    throw new Error('ADMIN_PASSWORD harus memiliki 12 karakter atau lebih dan maksimal 72 byte.');
  }

  const databasePath = process.env.TASKS_DB_PATH
    || path.join(__dirname, '..', 'data', 'tasks.sqlite');
  const db = createDatabase(databasePath);

  try {
    const passwordHash = await bcrypt.hash(password, 12);
    const result = db.prepare(
      'INSERT INTO users (email, password_hash, role) VALUES (?, ?, ?)',
    ).run(email, passwordHash, 'admin');
    console.log(`Akun admin dibuat: ${email} (ID ${result.lastInsertRowid}).`);
  } finally {
    db.close();
  }
}

createAdmin().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
