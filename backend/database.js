const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');

const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

// 允许通过环境变量覆盖数据库路径（测试时可指向临时库），默认保持原有路径不变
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

    -- 故障事件机制：每设备的连续计数与确认状态（服务重启后从这里恢复）
    CREATE TABLE IF NOT EXISTS device_state (
      device_id INTEGER PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'pending',
      consecutive_offline INTEGER NOT NULL DEFAULT 0,
      consecutive_online INTEGER NOT NULL DEFAULT 0,
      streak_started_at DATETIME,
      updated_at DATETIME
    );

    -- 故障事件：开始/确认/恢复时间与持续时长，恢复后即为历史事件
    CREATE TABLE IF NOT EXISTS fault_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id INTEGER NOT NULL,
      started_at DATETIME NOT NULL,
      confirmed_at DATETIME NOT NULL,
      recovered_at DATETIME,
      duration_ms INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_fault_events_device_id ON fault_events(device_id);
    CREATE INDEX IF NOT EXISTS idx_fault_events_recovered_at ON fault_events(recovered_at DESC);
    -- 同一设备最多一个未恢复事件（部分唯一索引，重复执行安全）
    CREATE UNIQUE INDEX IF NOT EXISTS idx_fault_events_open ON fault_events(device_id) WHERE recovered_at IS NULL;
  `);

  // 为已有设备补齐状态行（旧库升级时幂等执行）
  await exec(`
    INSERT OR IGNORE INTO device_state (device_id) SELECT id FROM devices;
  `);
  
  console.log('数据库初始化完成');
}

function close() {
  return new Promise((resolve, reject) => {
    db.close((err) => {
      if (err) return reject(err);
      resolve();
    });
  });
}

module.exports = {
  db,
  run,
  get,
  all,
  exec,
  init,
  close
};
