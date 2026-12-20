require('dotenv').config();

const path = require('node:path');
const { createApp } = require('./app');
const { createDatabase } = require('./database');

const databasePath = process.env.TASKS_DB_PATH
  || path.join(__dirname, '..', 'data', 'tasks.sqlite');
const port = Number(process.env.PORT || 3000);
const sessionSecret = process.env.SESSION_SECRET;
const sessionTtlSeconds = Number(process.env.SESSION_TTL_SECONDS || 3600);

if (typeof sessionSecret !== 'string' || Buffer.byteLength(sessionSecret) < 32) {
  throw new Error('Isi SESSION_SECRET dengan rahasia acak minimal 32 byte di file .env.');
}
if (!Number.isInteger(sessionTtlSeconds) || sessionTtlSeconds < 1) {
  throw new Error('SESSION_TTL_SECONDS harus berupa bilangan bulat positif.');
}

const db = createDatabase(databasePath);
const server = createApp(db, {
  sessionSecret,
  sessionTtlSeconds,
  secureCookies: process.env.NODE_ENV === 'production',
}).listen(port, () => {
  const address = server.address();
  console.log(`API berjalan di http://localhost:${address.port}`);
  console.log(`Database: ${databasePath}`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
