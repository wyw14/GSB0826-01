const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');

const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const defaultDbPath = path.join(dataDir, 'network-monitor.db');

function createDatabase(dbPath = defaultDbPath) {
  const db = new sqlite3.Database(dbPath);

  function run(sql, params = []) {
    return new Promise((resolve, reject) => {
      db.run(sql, params, function(err) {
        if (err) return reject(err);
        resolve({ lastID: this.lastID, changes: this.changes });
      });
    });
  }

  function get(sql, params = []) {
    return new Promise((resolve, reject) => {
      db.get(sql, params, (err, row) => {
        if (err) return reject(err);
        resolve(row);
      });
    });
  }

  function all(sql, params = []) {
    return new Promise((resolve, reject) => {
      db.all(sql, params, (err, rows) => {
        if (err) return reject(err);
        resolve(rows);
      });
    });
  }

  function exec(sql) {
    return new Promise((resolve, reject) => {
      db.exec(sql, (err) => {
        if (err) return reject(err);
        resolve();
      });
    });
  }

  function close() {
    return new Promise((resolve, reject) => {
      db.close((err) => {
        if (err) return reject(err);
        resolve();
      });
    });
  }

  // 单个 SQLite 连接上事务不能嵌套：并发的 BEGIN 会报
  // "cannot start a transaction within a transaction"。
  // 用 Promise 链把事务串行化，保证同一连接上同一时刻只有一个事务；
  // 探测等耗时操作发生在事务之外，不同设备仍可并发检查。
  let txQueue = Promise.resolve();

  function withTransaction(fn) {
    const job = txQueue.then(async () => {
      await run('BEGIN IMMEDIATE TRANSACTION');
      try {
        const result = await fn();
        await run('COMMIT');
        return result;
      } catch (err) {
        await run('ROLLBACK').catch(() => {});
        throw err;
      }
    });
    txQueue = job.then(() => {}, () => {});
    return job;
  }

  async function init() {
    await exec(`
      CREATE TABLE IF NOT EXISTS devices (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        address TEXT NOT NULL,
        type TEXT NOT NULL DEFAULT 'ping',
        port INTEGER,
        interval INTEGER NOT NULL DEFAULT 60,
        description TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS device_status (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        device_id INTEGER NOT NULL,
        is_online INTEGER NOT NULL,
        response_time INTEGER,
        last_check DATETIME DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS device_stats (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        device_id INTEGER NOT NULL UNIQUE,
        total_checks INTEGER DEFAULT 0,
        online_checks INTEGER DEFAULT 0,
        total_response_time INTEGER DEFAULT 0,
        last_online_time DATETIME,
        last_offline_time DATETIME
      );

      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        password TEXT NOT NULL,
        email TEXT UNIQUE,
        role TEXT NOT NULL DEFAULT 'user',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );

      CREATE INDEX IF NOT EXISTS idx_device_status_device_id ON device_status(device_id);
      CREATE INDEX IF NOT EXISTS idx_device_status_last_check ON device_status(last_check DESC);
    `);

    await runMigrations({ run, get, all, exec });

    console.log('数据库初始化完成');
  }

  return { db, run, get, all, exec, close, withTransaction, init };
}

async function runMigrations(database) {
  await database.exec(`
    CREATE TABLE IF NOT EXISTS device_monitor (
      device_id INTEGER PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'pending',
      offline_streak INTEGER NOT NULL DEFAULT 0,
      online_streak INTEGER NOT NULL DEFAULT 0,
      streak_started_at DATETIME,
      open_incident_id INTEGER,
      last_sample_at DATETIME,
      last_sample_online INTEGER,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS incidents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id INTEGER NOT NULL,
      started_at DATETIME NOT NULL,
      confirmed_at DATETIME NOT NULL,
      recovered_at DATETIME,
      duration_ms INTEGER,
      status TEXT NOT NULL DEFAULT 'open',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_incidents_device_id ON incidents(device_id);
    CREATE INDEX IF NOT EXISTS idx_incidents_status ON incidents(status);
    CREATE INDEX IF NOT EXISTS idx_incidents_recovered_at ON incidents(recovered_at DESC);
  `);

  await database.run(`
    INSERT OR IGNORE INTO device_monitor (device_id, status)
    SELECT id, 'pending' FROM devices
  `);
}

const defaultDb = createDatabase(defaultDbPath);

module.exports = {
  createDatabase,
  runMigrations,
  db: defaultDb.db,
  run: defaultDb.run,
  get: defaultDb.get,
  all: defaultDb.all,
  exec: defaultDb.exec,
  close: defaultDb.close,
  withTransaction: defaultDb.withTransaction,
  init: defaultDb.init
};
