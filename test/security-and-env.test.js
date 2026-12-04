/**
 * CT01 (complemento de segurança/expiração) e CT26 (reset/seed exclusivo de teste).
 *
 * Rastreabilidade:
 * - RNF04 (hash scrypt no SQLite, nunca texto claro)
 * - RNF06 (expiração de sessão após 30 minutos de inatividade)
 * - RNF20 / CT26 (indisponibilidade do reset/seed em ambiente normal)
 */
const assert = require('node:assert/strict');
const { describe, test } = require('node:test');
const createApp = require('../backend/src/app');
const { openDatabase } = require('../backend/src/db/connection');
const { runMigrations } = require('../backend/src/db/migrate');
const { seedDatabase } = require('../backend/src/db/seed');
const {
  SESSION_IDLE_TIMEOUT_MS,
  SQLiteSessionStore,
} = require('../backend/src/services/sqliteSessionStore');
const { verifyPassword } = require('../backend/src/services/passwordService');

describe('CT01 (unidade/segurança) — Hash de senha no SQLite (RNF04) e expiração de 30 min (RNF06)', () => {
  test('RNF04: senhas persistidas na seed usam hash scrypt e nunca texto claro', async () => {
    const previousEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'test';
    const db = openDatabase(':memory:');
    try {
      seedDatabase(db);
      const users = db.prepare('SELECT username, role, password_hash FROM users').all();
      assert.equal(users.length, 3);

      for (const user of users) {
        assert.notEqual(user.password_hash, 'TesteSGE!2026');
        assert.match(user.password_hash, /^scrypt\$\d+\$\d+\$\d+\$/);
        assert.equal(await verifyPassword('TesteSGE!2026', user.password_hash), true);
        assert.equal(await verifyPassword('SenhaErrada', user.password_hash), false);
      }
    } finally {
      db.close();
      process.env.NODE_ENV = previousEnv;
    }
  });

  test('RNF06: sessão configurada para 30 minutos e invalidada após expiração por inatividade', async () => {
    assert.equal(SESSION_IDLE_TIMEOUT_MS, 30 * 60 * 1000);

    const previousEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'test';
    const db = openDatabase(':memory:');
    try {
      seedDatabase(db);
      const store = new SQLiteSessionStore(db);

      await new Promise((resolve, reject) => {
        store.set('sessao-ct01', { userId: 1, cookie: {} }, (err) => (err ? reject(err) : resolve()));
      });

      const active = await new Promise((resolve, reject) => {
        store.get('sessao-ct01', (err, data) => (err ? reject(err) : resolve(data)));
      });
      assert.equal(active.userId, 1);

      // Simula inatividade > 30 minutos ajustando expires_at para 31 minutos atrás
      const expiredIso = new Date(Date.now() - 31 * 60 * 1000).toISOString();
      db.prepare('UPDATE sessions SET expires_at = ? WHERE id = ?').run(expiredIso, 'sessao-ct01');

      const expired = await new Promise((resolve, reject) => {
        store.get('sessao-ct01', (err, data) => (err ? reject(err) : resolve(data)));
      });
      assert.equal(expired, null);
    } finally {
      db.close();
      process.env.NODE_ENV = previousEnv;
    }
  });
});

describe('CT26 — Indisponibilidade do reset/seed no ambiente normal (RNF20)', () => {
  test('RNF20: seedDatabase() é bloqueado em ambiente normal (development/production) sem alterar dados', () => {
    const previousEnv = process.env.NODE_ENV;
    const db = openDatabase(':memory:');
    try {
      runMigrations(db);
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO regions (name, latitude, longitude, status, created_at, updated_at)
        VALUES ('Região Preservar', -12.97, -38.50, 'Ativo', ?, ?)
      `).run(now, now);

      for (const env of ['development', 'production', '']) {
        process.env.NODE_ENV = env;
        assert.throws(() => seedDatabase(db), /exclusivamente em NODE_ENV=test/i);
      }

      const count = db.prepare('SELECT COUNT(*) AS total FROM regions').get().total;
      const saved = db.prepare('SELECT name FROM regions').get();
      assert.equal(count, 1);
      assert.equal(saved.name, 'Região Preservar');
    } finally {
      db.close();
      process.env.NODE_ENV = previousEnv;
    }
  });

  test('RNF20: rota POST /api/test/reset responde 404 em ambiente normal e 200 apenas em NODE_ENV=test', async () => {
    const previousEnv = process.env.NODE_ENV;
    const secret = '12345678901234567890123456789012';

    async function probeResetStatus(env) {
      process.env.NODE_ENV = env;
      const db = openDatabase(':memory:');
      const server = createApp({ database: db, sessionSecret: secret }).listen(0);
      await new Promise((resolve) => server.once('listening', resolve));
      try {
        const res = await fetch(`http://127.0.0.1:${server.address().port}/api/test/reset`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        });
        return res.status;
      } finally {
        await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
        db.close();
      }
    }

    try {
      assert.equal(await probeResetStatus('development'), 404);
      assert.equal(await probeResetStatus('production'), 404);
      assert.equal(await probeResetStatus('test'), 200);
    } finally {
      process.env.NODE_ENV = previousEnv;
    }
  });
});
