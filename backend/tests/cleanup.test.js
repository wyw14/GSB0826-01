/**
 * 删除清理 + 设备/统计状态一致性 测试（确定性，内存库）。
 * 直接以后端使用的同一套 SQL 验证：
 *   - 删除设备时 device_status / device_stats / fault_events 一并清理
 *   - /api/devices 查询暴露 confirmed_status 与「最近一次已恢复事件」
 *   - /api/stats 的确认状态计数与设备记录一致
 *
 * 运行：node backend/tests/cleanup.test.js
 */

const assert = require('assert');
const sqlite3 = require('sqlite3').verbose();
const { createFaultStore } = require('../fault-store');

let passed = 0, failed = 0;
function test(name, fn) {
  return Promise.resolve().then(fn)
    .then(() => { passed++; console.log(`  ✓ ${name}`); })
    .catch((err) => { failed++; console.error(`  ✗ ${name}\n    ${err.message}`); });
}

function makeDb() {
  const db = new sqlite3.Database(':memory:');
  const run = (sql, params = []) => new Promise((res, rej) => db.run(sql, params, function (e) { e ? rej(e) : res({ lastID: this.lastID, changes: this.changes }); }));
  const get = (sql, params = []) => new Promise((res, rej) => db.get(sql, params, (e, r) => (e ? rej(e) : res(r))));
  const all = (sql, params = []) => new Promise((res, rej) => db.all(sql, params, (e, r) => (e ? rej(e) : res(r))));
  const exec = (sql) => new Promise((res, rej) => db.exec(sql, (e) => (e ? rej(e) : res())));
  return { db, run, get, all, exec };
}

async function initSchema(h) {
  await h.exec(`
    CREATE TABLE devices (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, address TEXT, type TEXT, port INTEGER, interval INTEGER DEFAULT 60, description TEXT);
    CREATE TABLE device_status (id INTEGER PRIMARY KEY AUTOINCREMENT, device_id INTEGER, is_online INTEGER, response_time INTEGER, last_check DATETIME);
    CREATE TABLE device_stats (id INTEGER PRIMARY KEY AUTOINCREMENT, device_id INTEGER UNIQUE, total_checks INTEGER DEFAULT 0, online_checks INTEGER DEFAULT 0, total_response_time INTEGER DEFAULT 0, last_online_time DATETIME, last_offline_time DATETIME, confirmed_status TEXT NOT NULL DEFAULT 'pending', consecutive_offline INTEGER NOT NULL DEFAULT 0, consecutive_online INTEGER NOT NULL DEFAULT 0, offline_streak_started_at DATETIME, next_check_at DATETIME);
    CREATE TABLE fault_events (id INTEGER PRIMARY KEY AUTOINCREMENT, device_id INTEGER NOT NULL, started_at DATETIME NOT NULL, confirmed_at DATETIME NOT NULL, recovered_at DATETIME, duration_ms INTEGER, status TEXT NOT NULL DEFAULT 'open');
    CREATE UNIQUE INDEX uniq_fault_events_open ON fault_events(device_id) WHERE status = 'open';
  `);
}

// 与 server.js /api/devices 完全一致的查询
const DEVICES_SQL = `
  SELECT d.*, ds.is_online, ds.response_time, ds.last_check,
    dst.total_checks, dst.online_checks, dst.last_online_time, dst.last_offline_time,
    dst.confirmed_status, dst.consecutive_offline, dst.consecutive_online,
    fe.id AS open_event_id, fe.started_at AS open_event_started_at, fe.confirmed_at AS open_event_confirmed_at,
    lce.started_at AS last_recovered_started_at, lce.confirmed_at AS last_recovered_confirmed_at,
    lce.recovered_at AS last_recovered_at, lce.duration_ms AS last_recovered_duration_ms
  FROM devices d
  LEFT JOIN (SELECT device_id, is_online, response_time, last_check FROM device_status WHERE id IN (SELECT MAX(id) FROM device_status GROUP BY device_id)) ds ON d.id = ds.device_id
  LEFT JOIN device_stats dst ON d.id = dst.device_id
  LEFT JOIN fault_events fe ON d.id = fe.device_id AND fe.status = 'open'
  LEFT JOIN (SELECT device_id, started_at, confirmed_at, recovered_at, duration_ms FROM fault_events WHERE status = 'closed' AND id IN (SELECT MAX(id) FROM fault_events WHERE status = 'closed' GROUP BY device_id)) lce ON d.id = lce.device_id
  ORDER BY d.id ASC`;

// 与 server.js DELETE /api/devices/:id 一致的清理
async function deleteDevice(h, id) {
  await h.run('DELETE FROM device_status WHERE device_id = ?', [id]);
  await h.run('DELETE FROM device_stats WHERE device_id = ?', [id]);
  await h.run('DELETE FROM fault_events WHERE device_id = ?', [id]);
  await h.run('DELETE FROM devices WHERE id = ?', [id]);
}

async function run() {
  console.log('== 删除清理 & 状态一致性测试 ==');

  await test('删除已产生故障的设备后，历史与监控数据一并清理', async () => {
    const h = makeDb();
    await initSchema(h);
    await h.run(`INSERT INTO devices (id,name,address,type,interval) VALUES (1,'d1','a','ping',60)`);
    const store = createFaultStore(h);
    const t0 = Date.parse('2026-03-01T00:00:00Z');
    const at = (ms) => new Date(t0 + ms).toISOString();
    // 制造一次完整故障->恢复，产生历史事件 + 统计 + 样本
    for (let i = 0; i < 3; i++) await store.recordSample(1, { isOnline: false, responseTime: null }, at(i * 1000));
    for (let i = 0; i < 2; i++) await store.recordSample(1, { isOnline: true, responseTime: 5 }, at((3 + i) * 1000));

    // 删除前确认确有历史
    let hist = await h.all(`SELECT * FROM fault_events WHERE device_id=1`);
    assert.ok(hist.length >= 1, '删除前应有故障历史');

    await deleteDevice(h, 1);

    assert.strictEqual((await h.all(`SELECT * FROM fault_events WHERE device_id=1`)).length, 0, 'fault_events 应清空');
    assert.strictEqual((await h.all(`SELECT * FROM device_status WHERE device_id=1`)).length, 0, 'device_status 应清空');
    assert.strictEqual((await h.all(`SELECT * FROM device_stats WHERE device_id=1`)).length, 0, 'device_stats 应清空');
    assert.strictEqual((await h.all(`SELECT * FROM devices WHERE id=1`)).length, 0, 'devices 应删除');
    // 历史接口口径：closed 事件不再返回该设备
    const historyApi = await h.all(`SELECT * FROM fault_events WHERE status='closed' AND device_id=1`);
    assert.strictEqual(historyApi.length, 0);
  });

  await test('设备查询暴露确认状态与最近一次已恢复事件', async () => {
    const h = makeDb();
    await initSchema(h);
    await h.run(`INSERT INTO devices (id,name,address,type,interval) VALUES (1,'d1','a','ping',60)`);
    const store = createFaultStore(h);
    const t0 = Date.parse('2026-03-02T00:00:00Z');
    const at = (ms) => new Date(t0 + ms).toISOString();
    // 完整一次故障->恢复
    for (let i = 0; i < 3; i++) await store.recordSample(1, { isOnline: false, responseTime: null }, at(i * 10000));
    for (let i = 0; i < 2; i++) await store.recordSample(1, { isOnline: true, responseTime: 5 }, at((3 + i) * 10000));

    const rows = await h.all(DEVICES_SQL);
    const dev = rows.find(r => r.id === 1);
    assert.strictEqual(dev.confirmed_status, 'recovered', '应为已恢复');
    assert.ok(dev.last_recovered_at, '应暴露最近恢复事件时间');
    assert.ok(dev.last_recovered_duration_ms > 0, '应暴露最近恢复事件时长');
    assert.strictEqual(dev.open_event_id, null, '恢复后无未恢复事件');
  });

  await test('多次故障后设备卡稳定显示最近一次已恢复事件', async () => {
    const h = makeDb();
    await initSchema(h);
    await h.run(`INSERT INTO devices (id,name,address,type,interval) VALUES (1,'d1','a','ping',60)`);
    const store = createFaultStore(h);
    const t0 = Date.parse('2026-03-03T00:00:00Z');
    let k = 0;
    const next = () => new Date(t0 + (k++) * 5000).toISOString();
    const cycle = async () => {
      for (let i = 0; i < 3; i++) await store.recordSample(1, { isOnline: false, responseTime: null }, next());
      for (let i = 0; i < 2; i++) await store.recordSample(1, { isOnline: true, responseTime: 5 }, next());
    };
    await cycle();
    await cycle(); // 第二次故障->恢复

    const rows = await h.all(DEVICES_SQL);
    const dev = rows.find(r => r.id === 1);
    // last_recovered_* 应指向最新（第二次）的 closed 事件
    const closedEvents = await h.all(`SELECT * FROM fault_events WHERE device_id=1 AND status='closed' ORDER BY id`);
    assert.strictEqual(closedEvents.length, 2);
    assert.strictEqual(dev.last_recovered_at, closedEvents[1].recovered_at, '应显示最近一次已恢复事件');
  });

  await test('stats 确认状态计数与设备记录一致', async () => {
    const h = makeDb();
    await initSchema(h);
    await h.run(`INSERT INTO devices (id,name,address,type,interval) VALUES (1,'faulted','a','ping',60),(2,'recovered','b','ping',60),(3,'pending','c','ping',60)`);
    const store = createFaultStore(h);
    const t0 = Date.parse('2026-03-04T00:00:00Z');
    let k = 0; const next = () => new Date(t0 + (k++) * 1000).toISOString();
    // dev1 -> faulted
    for (let i = 0; i < 3; i++) await store.recordSample(1, { isOnline: false, responseTime: null }, next());
    // dev2 -> recovered
    for (let i = 0; i < 3; i++) await store.recordSample(2, { isOnline: false, responseTime: null }, next());
    for (let i = 0; i < 2; i++) await store.recordSample(2, { isOnline: true, responseTime: 5 }, next());
    // dev3 -> pending (仅1次离线)
    await store.recordSample(3, { isOnline: false, responseTime: null }, next());

    // 复用 stats 的确认状态计数口径
    const devs = await h.all(`SELECT d.id, dst.confirmed_status FROM devices d LEFT JOIN device_stats dst ON d.id=dst.device_id`);
    const statusOf = (d) => d.confirmed_status || 'pending';
    const faulted = devs.filter(d => statusOf(d) === 'faulted').length;
    const recovered = devs.filter(d => statusOf(d) === 'recovered').length;
    const pending = devs.filter(d => statusOf(d) === 'pending').length;
    assert.strictEqual(faulted, 1);
    assert.strictEqual(recovered, 1);
    assert.strictEqual(pending, 1);

    // 与 /api/devices 查询暴露的 confirmed_status 一致
    const rows = await h.all(DEVICES_SQL);
    assert.strictEqual(rows.find(r => r.id === 1).confirmed_status, 'faulted');
    assert.strictEqual(rows.find(r => r.id === 2).confirmed_status, 'recovered');
    assert.strictEqual(rows.find(r => r.id === 3).confirmed_status, 'pending');
  });

  console.log(`\n结果: ${passed} 通过, ${failed} 失败`);
  process.exit(failed === 0 ? 0 : 1);
}

run();
