/**
 * 调度层确定性测试：验证独立 interval 到期、单设备探测互斥、并发手工检查跳过。
 * 通过替换 probes.checkDevice 为伪探测（可控延迟/结果），并直接驱动 scheduler 的
 * tick()/manualCheck()，用假时钟传入 nowMs。使用内存库避免真实 I/O。
 *
 * 运行：node backend/tests/scheduler.test.js
 */

const assert = require('assert');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const Module = require('module');

let passed = 0, failed = 0;
function test(name, fn) {
  return Promise.resolve().then(fn)
    .then(() => { passed++; console.log(`  ✓ ${name}`); })
    .catch((err) => { failed++; console.error(`  ✗ ${name}\n    ${err.message}`); });
}

// ---- 用内存库替换 database 模块 & 用伪探测替换 probes 模块 ----
function setupMocks() {
  const db = new sqlite3.Database(':memory:');
  const run = (sql, params = []) => new Promise((res, rej) => db.run(sql, params, function (e) { e ? rej(e) : res({ lastID: this.lastID, changes: this.changes }); }));
  const get = (sql, params = []) => new Promise((res, rej) => db.get(sql, params, (e, r) => (e ? rej(e) : res(r))));
  const all = (sql, params = []) => new Promise((res, rej) => db.all(sql, params, (e, r) => (e ? rej(e) : res(r))));
  const exec = (sql) => new Promise((res, rej) => db.exec(sql, (e) => (e ? rej(e) : res())));

  const dbHelpers = { db, run, get, all, exec, init: async () => {}, migrate: async () => {} };

  // 伪探测：可配置每台设备的结果与延迟
  const probeConfig = new Map(); // deviceId -> { isOnline, delayMs }
  let concurrentPeak = new Map(); // deviceId -> 当前并发计数峰值
  let active = new Map();
  const checkDevice = (device) => {
    const cfg = probeConfig.get(device.id) || { isOnline: true, delayMs: 20 };
    const cur = (active.get(device.id) || 0) + 1;
    active.set(device.id, cur);
    concurrentPeak.set(device.id, Math.max(concurrentPeak.get(device.id) || 0, cur));
    return new Promise((resolve) => {
      setTimeout(() => {
        active.set(device.id, active.get(device.id) - 1);
        resolve({ deviceId: device.id, isOnline: cfg.isOnline, responseTime: cfg.isOnline ? 5 : null });
      }, cfg.delayMs);
    });
  };

  // 注入到 require 缓存
  const dbPath = require.resolve('../database');
  const probesPath = require.resolve('../probes');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: dbHelpers };
  require.cache[probesPath] = { id: probesPath, filename: probesPath, loaded: true, exports: { checkDevice } };

  return { dbHelpers, probeConfig, concurrentPeak, exec };
}

async function initSchema(exec, run) {
  await exec(`
    CREATE TABLE devices (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, address TEXT, type TEXT, port INTEGER, interval INTEGER DEFAULT 60, description TEXT);
    CREATE TABLE device_status (id INTEGER PRIMARY KEY AUTOINCREMENT, device_id INTEGER, is_online INTEGER, response_time INTEGER, last_check DATETIME);
    CREATE TABLE device_stats (id INTEGER PRIMARY KEY AUTOINCREMENT, device_id INTEGER UNIQUE, total_checks INTEGER DEFAULT 0, online_checks INTEGER DEFAULT 0, total_response_time INTEGER DEFAULT 0, last_online_time DATETIME, last_offline_time DATETIME, confirmed_status TEXT NOT NULL DEFAULT 'pending', consecutive_offline INTEGER NOT NULL DEFAULT 0, consecutive_online INTEGER NOT NULL DEFAULT 0, offline_streak_started_at DATETIME, next_check_at DATETIME);
    CREATE TABLE fault_events (id INTEGER PRIMARY KEY AUTOINCREMENT, device_id INTEGER NOT NULL, started_at DATETIME NOT NULL, confirmed_at DATETIME NOT NULL, recovered_at DATETIME, duration_ms INTEGER, status TEXT NOT NULL DEFAULT 'open');
    CREATE UNIQUE INDEX uniq_fault_events_open ON fault_events(device_id) WHERE status = 'open';
  `);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run() {
  console.log('== 调度层测试 ==');

  await test('不同 interval 独立到期检查', async () => {
    const m = setupMocks();
    await initSchema(m.dbHelpers.exec);
    await m.dbHelpers.run(`INSERT INTO devices (id,name,address,type,interval) VALUES (1,'fast','a','ping',10),(2,'slow','b','ping',60)`);
    m.probeConfig.set(1, { isOnline: true, delayMs: 1 });
    m.probeConfig.set(2, { isOnline: true, delayMs: 1 });

    const sched = require('../scheduler');
    const base = Date.parse('2026-01-01T00:00:00Z');

    // t0: 两台都未检查 -> 都到期
    await sched.tick(base); await sleep(30);
    // t0+15s: fast(10s) 到期, slow(60s) 未到
    await sched.tick(base + 15000); await sleep(30);
    // t0+25s: fast 再次到期
    await sched.tick(base + 25000); await sleep(30);

    const s1 = await m.dbHelpers.get(`SELECT total_checks FROM device_stats WHERE device_id=1`);
    const s2 = await m.dbHelpers.get(`SELECT total_checks FROM device_stats WHERE device_id=2`);
    assert.strictEqual(s1.total_checks, 3, 'fast 应被检查3次');
    assert.strictEqual(s2.total_checks, 1, 'slow 应只被检查1次');
    cleanup();
  });

  await test('同一设备不重叠探测（慢探测期间 tick 不重入）', async () => {
    const m = setupMocks();
    await initSchema(m.dbHelpers.exec);
    await m.dbHelpers.run(`INSERT INTO devices (id,name,address,type,interval) VALUES (1,'slowprobe','a','ping',1)`);
    m.probeConfig.set(1, { isOnline: true, delayMs: 100 }); // 探测耗时100ms

    const sched = require('../scheduler');
    const base = Date.parse('2026-01-01T00:00:00Z');
    // 连续多次 tick，探测尚未完成
    sched.tick(base);
    await sleep(10); sched.tick(base + 5000);
    await sleep(10); sched.tick(base + 6000);
    await sleep(150); // 等第一次探测完成
    assert.strictEqual(m.concurrentPeak.get(1), 1, '并发探测峰值应为1');
    const s = await m.dbHelpers.get(`SELECT total_checks FROM device_stats WHERE device_id=1`);
    assert.strictEqual(s.total_checks, 1, '重叠期间只应记录1次');
    cleanup();
  });

  await test('并发手工检查：正在执行的设备被跳过', async () => {
    const m = setupMocks();
    await initSchema(m.dbHelpers.exec);
    await m.dbHelpers.run(`INSERT INTO devices (id,name,address,type,interval) VALUES (1,'d','a','ping',60)`);
    m.probeConfig.set(1, { isOnline: true, delayMs: 80 });

    const sched = require('../scheduler');
    const [r1, r2] = await Promise.all([sched.manualCheck(1), sched.manualCheck(1)]);
    // 一个执行、一个跳过
    const checkedTotal = r1.checked.length + r2.checked.length;
    const skippedTotal = r1.skipped.length + r2.skipped.length;
    assert.strictEqual(checkedTotal, 1, '应恰好执行1次');
    assert.strictEqual(skippedTotal, 1, '应恰好跳过1次');
    assert.strictEqual(m.concurrentPeak.get(1), 1);
    cleanup();
  });

  await test('手工检查与恢复：抖动后连续在线关闭事件', async () => {
    const m = setupMocks();
    await initSchema(m.dbHelpers.exec);
    await m.dbHelpers.run(`INSERT INTO devices (id,name,address,type,interval) VALUES (1,'d','a','ping',60)`);
    const sched = require('../scheduler');

    // 3次离线确认故障
    m.probeConfig.set(1, { isOnline: false, delayMs: 1 });
    for (let i = 0; i < 3; i++) { await sched.manualCheck(1); }
    let open = await m.dbHelpers.get(`SELECT * FROM fault_events WHERE device_id=1 AND status='open'`);
    assert.ok(open, '应确认故障');

    // 1次在线抖动 + 1次离线 -> 仍故障
    m.probeConfig.set(1, { isOnline: true, delayMs: 1 }); await sched.manualCheck(1);
    m.probeConfig.set(1, { isOnline: false, delayMs: 1 }); await sched.manualCheck(1);
    open = await m.dbHelpers.get(`SELECT * FROM fault_events WHERE device_id=1 AND status='open'`);
    assert.ok(open, '抖动后仍应故障中');

    // 连续2次在线 -> 恢复
    m.probeConfig.set(1, { isOnline: true, delayMs: 1 });
    await sched.manualCheck(1); await sched.manualCheck(1);
    const closed = await m.dbHelpers.get(`SELECT * FROM fault_events WHERE device_id=1 AND status='closed'`);
    assert.ok(closed, '应恢复关闭');
    const stillOpen = await m.dbHelpers.get(`SELECT * FROM fault_events WHERE device_id=1 AND status='open'`);
    assert.ok(!stillOpen);
    cleanup();
  });

  console.log(`\n结果: ${passed} 通过, ${failed} 失败`);
  process.exit(failed === 0 ? 0 : 1);
}

// 每个用例后清理 scheduler / database / probes 缓存，保证隔离
function cleanup() {
  delete require.cache[require.resolve('../scheduler')];
  delete require.cache[require.resolve('../fault-store')];
  delete require.cache[require.resolve('../database')];
  delete require.cache[require.resolve('../probes')];
}

run();
