const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');

const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = process.env.DB_PATH || path.join(dataDir, 'network-monitor.db');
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

async function columnExists(tableName, columnName) {
  const columns = await all(`PRAGMA table_info(${tableName})`);
  return columns.some(c => c.name === columnName);
}

async function addColumnIfMissing(tableName, columnName, definition) {
  const exists = await columnExists(tableName, columnName);
  if (!exists) {
    await exec(`ALTER TABLE ${tableName} ADD COLUMN ${definition}`);
    console.log(`数据库迁移: ${tableName}.${columnName} 已添加`);
  }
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

    CREATE TABLE IF NOT EXISTS fault_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id INTEGER NOT NULL,
      started_at DATETIME NOT NULL,
      confirmed_at DATETIME NOT NULL,
      recovered_at DATETIME,
      duration_seconds INTEGER,
      status TEXT NOT NULL DEFAULT 'open',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_device_status_device_id ON device_status(device_id);
    CREATE INDEX IF NOT EXISTS idx_device_status_last_check ON device_status(last_check DESC);
    CREATE INDEX IF NOT EXISTS idx_fault_events_device_id ON fault_events(device_id);
    CREATE INDEX IF NOT EXISTS idx_fault_events_status ON fault_events(status);
    CREATE INDEX IF NOT EXISTS idx_fault_events_started_at ON fault_events(started_at DESC);
  `);

  await addColumnIfMissing('device_stats', 'consecutive_offline', 'consecutive_offline INTEGER NOT NULL DEFAULT 0');
  await addColumnIfMissing('device_stats', 'consecutive_online', 'consecutive_online INTEGER NOT NULL DEFAULT 0');
  await addColumnIfMissing('device_stats', 'monitor_state', "monitor_state TEXT NOT NULL DEFAULT 'pending'");
  await addColumnIfMissing('device_stats', 'streak_started_at', 'streak_started_at DATETIME');
  await addColumnIfMissing('device_stats', 'open_event_id', 'open_event_id INTEGER');

  await exec(`
    UPDATE fault_events
    SET status = 'recovered',
        recovered_at = confirmed_at,
        duration_seconds = 0
    WHERE status = 'open'
      AND id NOT IN (
        SELECT MIN(id) FROM fault_events WHERE status = 'open' GROUP BY device_id
      );
  `);

  await exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_fault_events_one_open_per_device
    ON fault_events(device_id) WHERE status = 'open';
  `);

  console.log('数据库初始化完成');
}

module.exports = {
  db,
  run,
  get,
  all,
  exec,
  init
};
