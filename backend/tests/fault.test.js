/**
 * 确定性测试：假时钟 + 伪探测结果，验证状态迁移与持久化。
 * 使用内存 SQLite（:memory:），无需真实网络或真实时间。
 * 运行：node backend/tests/fault.test.js
 */

const assert = require('assert');
const sqlite3 = require('sqlite3').verbose();
const stateMachine = require('../fault-state-machine');
const { createFaultStore } = require('../fault-store');

let passed = 0;
let failed = 0;
function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { passed++; console.log(`  ✓ ${name}`); })
    .catch((err) => { failed++; console.error(`  ✗ ${name}\n    ${err.message}`); });
}

// ---- 内存数据库辅助 ----
function makeDb() {
  const db = new sqlite3.Database(':memory:');
  const run = (sql, params = []) =>
    new Promise((res, rej) => db.run(sql, params, function (e) { e ? rej(e) : res({ lastID: this.lastID, changes: this.changes }); }));
  const get = (sql, params = []) =>
    new Promise((res, rej) => db.get(sql, params, (e, r) => (e ? rej(e) : res(r))));
  const all = (sql, params = []) =>
    new Promise((res, rej) => db.all(sql, params, (e, r) => (e ? rej(e) : res(r))));
  const exec = (sql) => new Promise((res, rej) => db.exec(sql, (e) => (e ? rej(e) : res())));
  return { db, run, get, all, exec };
}

async function initSchema(h) {
  await h.exec(`
    CREATE TABLE devices (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, address TEXT, type TEXT, port INTEGER, interval INTEGER DEFAULT 60, description TEXT);
    CREATE TABLE device_status (id INTEGER PRIMARY KEY AUTOINCREMENT, device_id INTEGER, is_online INTEGER, response_time INTEGER, last_check DATETIME);
    CREATE TABLE device_stats (
      id INTEGER PRIMARY KEY AUTOINCREMENT, device_id INTEGER UNIQUE,
      total_checks INTEGER DEFAULT 0, online_checks INTEGER DEFAULT 0, total_response_time INTEGER DEFAULT 0,
      last_online_time DATETIME, last_offline_time DATETIME,
      confirmed_status TEXT NOT NULL DEFAULT 'pending',
      consecutive_offline INTEGER NOT NULL DEFAULT 0, consecutive_online INTEGER NOT NULL DEFAULT 0,
      offline_streak_started_at DATETIME, next_check_at DATETIME
    );
    CREATE TABLE fault_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, device_id INTEGER NOT NULL,
      started_at DATETIME NOT NULL, confirmed_at DATETIME NOT NULL, recovered_at DATETIME,
      duration_ms INTEGER, status TEXT NOT NULL DEFAULT 'open'
    );
    CREATE UNIQUE INDEX uniq_fault_events_open ON fault_events(device_id) WHERE status = 'open';
  `);
  await h.run(`INSERT INTO devices (id, name, address, type, interval) VALUES (1, 'dev1', '10.0.0.1', 'ping', 60)`);
}

// 假时钟
function clock(startMs) {
  let t = startMs;
  return {
    iso: () => new Date(t).toISOString(),
    ms: () => t,
    advance: (deltaMs) => { t += deltaMs; },
  };
}

async function run() {
  console.log('== 纯状态机测试 ==');

  await test('首次检查为待确认(pending)', () => {
    const { state, action } = stateMachine.transition(stateMachine.initialState(), { isOnline: false }, 't0');
    assert.strictEqual(state.confirmedStatus, 'pending');
    assert.strictEqual(action.type, 'none');
  });

  await test('连续3次离线才确认故障并打开事件', () => {
    let s = stateMachine.initialState();
    let a;
    ({ state: s, action: a } = stateMachine.transition(s, { isOnline: false }, 't1'));
    assert.strictEqual(a.type, 'none'); assert.strictEqual(s.confirmedStatus, 'pending');
    ({ state: s, action: a } = stateMachine.transition(s, { isOnline: false }, 't2'));
    assert.strictEqual(a.type, 'none'); assert.strictEqual(s.confirmedStatus, 'pending');
    ({ state: s, action: a } = stateMachine.transition(s, { isOnline: false }, 't3'));
    assert.strictEqual(a.type, 'open');
    assert.strictEqual(a.startedAt, 't1'); // 连击起点
    assert.strictEqual(a.confirmedAt, 't3');
    assert.strictEqual(s.confirmedStatus, 'faulted');
  });

  await test('失败后单次抖动恢复不确认恢复（需连续2次在线）', () => {
    let s = { confirmedStatus: 'faulted', consecutiveOffline: 3, consecutiveOnline: 0, offlineStreakStartedAt: 't1' };
    let a;
    ({ state: s, action: a } = stateMachine.transition(s, { isOnline: true }, 't4'));
    assert.strictEqual(a.type, 'none'); // 仅1次在线，仍故障中
    assert.strictEqual(s.confirmedStatus, 'faulted');
    ({ state: s, action: a } = stateMachine.transition(s, { isOnline: false }, 't5'));
    assert.strictEqual(s.confirmedStatus, 'faulted'); // 抖回离线，仍故障
    assert.strictEqual(s.consecutiveOnline, 0);
  });

  await test('连续2次在线确认恢复并关闭事件', () => {
    let s = { confirmedStatus: 'faulted', consecutiveOffline: 3, consecutiveOnline: 0, offlineStreakStartedAt: 't1' };
    let a;
    ({ state: s, action: a } = stateMachine.transition(s, { isOnline: true }, 't6'));
    assert.strictEqual(a.type, 'none');
    ({ state: s, action: a } = stateMachine.transition(s, { isOnline: true }, 't7'));
    assert.strictEqual(a.type, 'close');
    assert.strictEqual(a.recoveredAt, 't7');
    assert.strictEqual(s.confirmedStatus, 'recovered');
  });

  console.log('== 持久化 + 事件测试 ==');

  await test('完整故障->恢复事件持久化含时长', async () => {
    const h = makeDb();
    await initSchema(h);
    const store = createFaultStore(h);
    const c = clock(Date.parse('2026-01-01T00:00:00Z'));

    // 3次离线 -> 打开事件
    for (let i = 0; i < 3; i++) {
      await store.recordSample(1, { isOnline: false, responseTime: null }, c.iso());
      c.advance(60000);
    }
    let open = await h.get(`SELECT * FROM fault_events WHERE device_id=1 AND status='open'`);
    assert.ok(open, '应存在未恢复事件');
    assert.strictEqual(open.started_at, '2026-01-01T00:00:00.000Z');
    assert.strictEqual(open.confirmed_at, '2026-01-01T00:02:00.000Z');

    // 2次在线 -> 关闭事件
    await store.recordSample(1, { isOnline: true, responseTime: 10 }, c.iso());
    c.advance(60000);
    await store.recordSample(1, { isOnline: true, responseTime: 10 }, c.iso());
    const closed = await h.get(`SELECT * FROM fault_events WHERE device_id=1 AND status='closed'`);
    assert.ok(closed, '事件应已关闭');
    assert.ok(closed.recovered_at, '应有恢复时间');
    assert.ok(closed.duration_ms > 0, '应有持续时长');
    // started_at=00:00:00, recovered_at=00:04:00 -> 时长从第一次离线算起 = 240000ms
    assert.strictEqual(closed.duration_ms, 240000);

    const openCount = await h.get(`SELECT COUNT(*) n FROM fault_events WHERE status='open'`);
    assert.strictEqual(openCount.n, 0);
  });

  await test('时长涵盖确认前两次离线之间的间隔', async () => {
    const h = makeDb();
    await initSchema(h);
    const store = createFaultStore(h);
    // 用不等间隔，确保时长确实从「第一次离线」而非「确认时刻」算起
    // t0 离线, +30s 离线, +30s 离线(确认), +10s 在线, +10s 在线(恢复)
    const t0 = Date.parse('2026-02-01T00:00:00Z');
    const at = (deltaMs) => new Date(t0 + deltaMs).toISOString();
    await store.recordSample(1, { isOnline: false, responseTime: null }, at(0));
    await store.recordSample(1, { isOnline: false, responseTime: null }, at(30000));
    await store.recordSample(1, { isOnline: false, responseTime: null }, at(60000)); // 确认于 +60s
    await store.recordSample(1, { isOnline: true, responseTime: 5 }, at(70000));
    await store.recordSample(1, { isOnline: true, responseTime: 5 }, at(80000)); // 恢复于 +80s

    const closed = await h.get(`SELECT * FROM fault_events WHERE device_id=1 AND status='closed'`);
    assert.strictEqual(closed.started_at, at(0));
    assert.strictEqual(closed.confirmed_at, at(60000));
    assert.strictEqual(closed.recovered_at, at(80000));
    // 从第一次离线(0) 到恢复(80s) = 80000ms；若错误地从确认(60s)算则为20000ms
    assert.strictEqual(closed.duration_ms, 80000);
  });

  await test('每台设备至多一个未恢复事件（重复open幂等）', async () => {
    const h = makeDb();
    await initSchema(h);
    const store = createFaultStore(h);
    const c = clock(Date.parse('2026-01-01T00:00:00Z'));
    // 大量连续离线，多次跨过阈值仍应只有1个 open
    for (let i = 0; i < 6; i++) {
      await store.recordSample(1, { isOnline: false, responseTime: null }, c.iso());
      c.advance(60000);
    }
    const rows = await h.all(`SELECT * FROM fault_events WHERE device_id=1 AND status='open'`);
    assert.strictEqual(rows.length, 1);
  });

  await test('服务重启后连续计数与未恢复事件不丢失', async () => {
    const h = makeDb();
    await initSchema(h);
    const store1 = createFaultStore(h);
    const c = clock(Date.parse('2026-01-01T00:00:00Z'));
    // 2次离线（尚未确认）
    await store1.recordSample(1, { isOnline: false, responseTime: null }, c.iso()); c.advance(60000);
    await store1.recordSample(1, { isOnline: false, responseTime: null }, c.iso()); c.advance(60000);

    // 模拟“重启”：用同一个库新建 store，从库中恢复状态
    const store2 = createFaultStore(h);
    const restored = await store2.loadState(1);
    assert.strictEqual(restored.consecutiveOffline, 2);
    assert.strictEqual(restored.confirmedStatus, 'pending');

    // 重启后第3次离线应确认故障
    const { action } = await store2.recordSample(1, { isOnline: false, responseTime: null }, c.iso());
    assert.strictEqual(action.type, 'open');
    const open = await h.get(`SELECT * FROM fault_events WHERE device_id=1 AND status='open'`);
    assert.ok(open);
    // 连击起点应为重启前的第一次离线
    assert.strictEqual(open.started_at, '2026-01-01T00:00:00.000Z');
  });

  await test('重复恢复不产生多余关闭/异常', async () => {
    const h = makeDb();
    await initSchema(h);
    const store = createFaultStore(h);
    const c = clock(Date.parse('2026-01-01T00:00:00Z'));
    // 制造并关闭一个事件
    for (let i = 0; i < 3; i++) { await store.recordSample(1, { isOnline: false, responseTime: null }, c.iso()); c.advance(1000); }
    await store.recordSample(1, { isOnline: true, responseTime: 5 }, c.iso()); c.advance(1000);
    await store.recordSample(1, { isOnline: true, responseTime: 5 }, c.iso()); c.advance(1000);
    // 继续在线（"重复恢复"）：不应新增或改动已关闭事件
    await store.recordSample(1, { isOnline: true, responseTime: 5 }, c.iso()); c.advance(1000);
    await store.recordSample(1, { isOnline: true, responseTime: 5 }, c.iso());
    const closed = await h.all(`SELECT * FROM fault_events WHERE device_id=1`);
    assert.strictEqual(closed.length, 1);
    assert.strictEqual(closed[0].status, 'closed');
  });

  await test('多次故障->恢复循环产生多个独立事件', async () => {
    const h = makeDb();
    await initSchema(h);
    const store = createFaultStore(h);
    const c = clock(Date.parse('2026-01-01T00:00:00Z'));
    const cycle = async () => {
      for (let i = 0; i < 3; i++) { await store.recordSample(1, { isOnline: false, responseTime: null }, c.iso()); c.advance(1000); }
      for (let i = 0; i < 2; i++) { await store.recordSample(1, { isOnline: true, responseTime: 5 }, c.iso()); c.advance(1000); }
    };
    await cycle();
    await cycle();
    const events = await h.all(`SELECT * FROM fault_events WHERE device_id=1 ORDER BY id`);
    assert.strictEqual(events.length, 2);
    assert.ok(events.every((e) => e.status === 'closed'));
  });

  await test('原始样本全部保留', async () => {
    const h = makeDb();
    await initSchema(h);
    const store = createFaultStore(h);
    const c = clock(Date.parse('2026-01-01T00:00:00Z'));
    for (let i = 0; i < 5; i++) { await store.recordSample(1, { isOnline: i % 2 === 0, responseTime: 1 }, c.iso()); c.advance(1000); }
    const samples = await h.all(`SELECT * FROM device_status WHERE device_id=1`);
    assert.strictEqual(samples.length, 5);
  });

  console.log(`\n结果: ${passed} 通过, ${failed} 失败`);
  process.exit(failed === 0 ? 0 : 1);
}

run();
