/**
 * 迁移测试：旧库结构（无 device_state / fault_events）升级，
 * init() 可重复执行、已有数据保留、旧设备自动补齐状态行。
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();

const tmpDb = path.join(os.tmpdir(), `nm-migration-test-${process.pid}.db`);

function execRaw(database, sql) {
  return new Promise((resolve, reject) => {
    database.exec(sql, (err) => (err ? reject(err) : resolve()));
  });
}

test('旧库升级：幂等迁移且兼容已有数据', async () => {
  try { fs.unlinkSync(tmpDb); } catch {}

  // 1. 手工建立“旧版本”库：只有升级前的四张表 + 已有数据
  const raw = new sqlite3.Database(tmpDb);
  await execRaw(raw, `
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
    INSERT INTO devices (name, address, type, interval) VALUES ('legacy-1', '192.168.1.1', 'ping', 60);
    INSERT INTO devices (name, address, type, interval) VALUES ('legacy-2', '192.168.1.2', 'ping', 30);
    INSERT INTO device_status (device_id, is_online, response_time) VALUES (1, 1, 12);
    INSERT INTO device_stats (device_id, total_checks, online_checks) VALUES (1, 10, 9);
    INSERT INTO users (username, password, role) VALUES ('admin', 'x', 'admin');
  `);
  await new Promise((resolve, reject) => raw.close((e) => (e ? reject(e) : resolve())));

  // 2. 用升级后的代码打开并执行两次 init（验证可重复执行）
  process.env.DB_PATH = tmpDb;
  const db = require('../database');
  await db.init();
  await db.init();

  // 3. 已有数据保留
  const devices = await db.all('SELECT * FROM devices ORDER BY id');
  assert.strictEqual(devices.length, 2);
  const status = await db.all('SELECT * FROM device_status');
  assert.strictEqual(status.length, 1);
  const stats = await db.get('SELECT * FROM device_stats WHERE device_id = 1');
  assert.strictEqual(stats.total_checks, 10);
  const user = await db.get('SELECT * FROM users WHERE username = ?', ['admin']);
  assert.ok(user);

  // 4. 新表已创建，且旧设备已补齐状态行（待确认）
  const states = await db.all('SELECT * FROM device_state ORDER BY device_id');
  assert.strictEqual(states.length, 2);
  assert.ok(states.every(s => s.status === 'pending'));

  // 5. 部分唯一索引生效：同一设备不能有两个未恢复事件
  const nowIso = new Date().toISOString();
  await db.run('INSERT INTO fault_events (device_id, started_at, confirmed_at) VALUES (1, ?, ?)', [nowIso, nowIso]);
  await assert.rejects(
    db.run('INSERT INTO fault_events (device_id, started_at, confirmed_at) VALUES (1, ?, ?)', [nowIso, nowIso]),
    /UNIQUE/
  );

  // 6. 再次 init 不破坏已写入的事件
  await db.init();
  const events = await db.all('SELECT * FROM fault_events');
  assert.strictEqual(events.length, 1);

  await db.close();
  try { fs.unlinkSync(tmpDb); } catch {}
});
