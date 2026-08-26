const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');

function createTempDb() {
  const tmpDir = path.join(__dirname, 'data');
  if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
  const dbPath = path.join(tmpDir, `migration-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
  return { dbPath, db: new sqlite3.Database(dbPath) };
}

function run(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) return reject(err);
      resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
}

function all(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows));
  });
}

function exec(db, sql) {
  return new Promise((resolve, reject) => {
    db.exec(sql, (err) => err ? reject(err) : resolve());
  });
}

async function columnExists(db, table, column) {
  const cols = await all(db, `PRAGMA table_info(${table})`);
  return cols.some(c => c.name === column);
}

async function runMigration(dbPath) {
  delete require.cache[require.resolve('./database')];
  process.env.DB_PATH = dbPath;
  const database = require('./database');
  await database.init();
  database.db.close();
  delete require.cache[require.resolve('./database')];
}

describe('database migration', () => {
  test('migration is idempotent and compatible with existing data', async () => {
    const { dbPath, db } = createTempDb();

    await exec(db, `
      CREATE TABLE devices (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        address TEXT NOT NULL,
        type TEXT NOT NULL DEFAULT 'ping',
        port INTEGER,
        interval INTEGER NOT NULL DEFAULT 60,
        description TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE device_status (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        device_id INTEGER NOT NULL,
        is_online INTEGER NOT NULL,
        response_time INTEGER,
        last_check DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE device_stats (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        device_id INTEGER NOT NULL UNIQUE,
        total_checks INTEGER DEFAULT 0,
        online_checks INTEGER DEFAULT 0,
        total_response_time INTEGER DEFAULT 0,
        last_online_time DATETIME,
        last_offline_time DATETIME
      );
      CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        password TEXT NOT NULL,
        email TEXT UNIQUE,
        role TEXT NOT NULL DEFAULT 'user',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await run(db, `INSERT INTO devices (name, address, type, interval) VALUES (?, ?, 'ping', 60)`, ['legacy-router', '192.168.1.1']);
    const legacyDevice = await all(db, 'SELECT * FROM devices');
    assert.equal(legacyDevice.length, 1);
    db.close();

    await runMigration(dbPath);
    await runMigration(dbPath);

    const db2 = new sqlite3.Database(dbPath);
    assert.equal(await columnExists(db2, 'device_stats', 'consecutive_offline'), true);
    assert.equal(await columnExists(db2, 'device_stats', 'consecutive_online'), true);
    assert.equal(await columnExists(db2, 'device_stats', 'monitor_state'), true);
    assert.equal(await columnExists(db2, 'device_stats', 'streak_started_at'), true);
    assert.equal(await columnExists(db2, 'device_stats', 'open_event_id'), true);

    const tables = await all(db2, "SELECT name FROM sqlite_master WHERE type='table' AND name='fault_events'");
    assert.equal(tables.length, 1);

    const devicesAfter = await all(db2, 'SELECT * FROM devices');
    assert.equal(devicesAfter.length, 1);
    assert.equal(devicesAfter[0].name, 'legacy-router');

    const statsRow = await all(db2, 'SELECT monitor_state, consecutive_offline FROM device_stats');
    assert.equal(statsRow.length, 0);

    db2.close();
    fs.unlinkSync(dbPath);
  });
});
