const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');

const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = path.join(dataDir, 'network-monitor.db');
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

  await migrate();

  console.log('数据库初始化完成');
}

/**
 * 可重复执行、兼容已有数据的迁移。
 * 所有语句均为幂等（IF NOT EXISTS / 先探测列是否存在），可安全多次运行。
 */
async function migrate() {
  // 1) 故障事件表：持久化每个未恢复/历史事件的开始、确认、恢复时间及持续时长。
  await exec(`
    CREATE TABLE IF NOT EXISTS fault_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id INTEGER NOT NULL,
      started_at DATETIME NOT NULL,       -- 首次离线样本时间（连击起点）
      confirmed_at DATETIME NOT NULL,     -- 连续第3次离线、确认故障的时间
      recovered_at DATETIME,              -- 恢复关闭时间，NULL 表示未恢复
      duration_ms INTEGER,                -- confirmed_at -> recovered_at 的毫秒时长
      status TEXT NOT NULL DEFAULT 'open' -- 'open' 未恢复 / 'closed' 已恢复
    );

    CREATE INDEX IF NOT EXISTS idx_fault_events_device ON fault_events(device_id);
    CREATE INDEX IF NOT EXISTS idx_fault_events_status ON fault_events(status);

    -- 每台设备至多一个未恢复(open)事件：以部分唯一索引强约束
    CREATE UNIQUE INDEX IF NOT EXISTS uniq_fault_events_open
      ON fault_events(device_id) WHERE status = 'open';
  `);

  // 2) 在 device_stats 上补充故障追踪列（连续计数、确认状态、下次到期时间）。
  //    先检测列是否存在再 ADD COLUMN，保证可重复执行。
  const cols = await all(`PRAGMA table_info(device_stats)`);
  const names = new Set(cols.map((c) => c.name));
  const addColumn = async (name, ddl) => {
    if (!names.has(name)) {
      await exec(`ALTER TABLE device_stats ADD COLUMN ${ddl}`);
    }
  };

  await addColumn('confirmed_status', `confirmed_status TEXT NOT NULL DEFAULT 'pending'`);
  await addColumn('consecutive_offline', `consecutive_offline INTEGER NOT NULL DEFAULT 0`);
  await addColumn('consecutive_online', `consecutive_online INTEGER NOT NULL DEFAULT 0`);
  await addColumn('offline_streak_started_at', `offline_streak_started_at DATETIME`);
  await addColumn('next_check_at', `next_check_at DATETIME`);
}

module.exports = {
  db,
  run,
  get,
  all,
  exec,
  init,
  migrate
};
