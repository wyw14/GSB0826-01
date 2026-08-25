const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createDatabase } = require('../database');
const { createScheduler } = require('../scheduler');
const {
  getActiveIncidents,
  getIncidentHistory,
  loadMonitorState,
  applySample
} = require('../incidentStore');

const T0 = 1_700_000_000_000;
const SECOND = 1000;

function tempDbPath() {
  return path.join(
    os.tmpdir(),
    `nm-test-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.db`
  );
}

function createFakeClock(start = T0) {
  let now = start;
  return {
    now: () => now,
    setNow: (value) => { now = value; },
    advance: (ms) => { now += ms; },
    setInterval: () => 0,
    clearInterval: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {}
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function scriptedProbe(script, calls) {
  return async (device) => {
    calls.push({ id: device.id, at: Date.now() });
    const queue = script[device.id] || (script[device.id] = []);
    const next = queue.length > 0 ? queue.shift() : { isOnline: true, responseTime: 1 };
    if (next && typeof next.then === 'function') {
      return next;
    }
    return next;
  };
}

async function waitFor(predicate, timeoutMs = 2000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('waitFor 超时');
}

async function openDb(t) {
  const dbPath = tempDbPath();
  const db = createDatabase(dbPath);
  await db.init();
  t.after(async () => {
    await db.close().catch(() => {});
    fs.rmSync(dbPath, { force: true });
  });
  return db;
}

async function insertDevice(db, { id, name = 'dev', interval = 60 }) {
  await db.run(
    'INSERT INTO devices (id, name, address, type, interval) VALUES (?, ?, ?, ?, ?)',
    [id, name, `10.0.0.${id}`, 'ping', interval]
  );
}

test('不同 interval 的设备按各自周期独立到期检查', async (t) => {
  const db = await openDb(t);
  await insertDevice(db, { id: 1, name: 'fast', interval: 1 });
  await insertDevice(db, { id: 2, name: 'slow', interval: 3 });

  const clock = createFakeClock(T0);
  const calls = [];
  const scheduler = createScheduler({
    database: db,
    clock,
    probe: scriptedProbe({ 1: [], 2: [] }, calls)
  });

  for (let step = 0; step < 7; step++) {
    await scheduler.tick(clock.now());
    clock.advance(SECOND);
  }

  const callsFor = (id) => calls.filter((c) => c.id === id).length;
  assert.strictEqual(callsFor(1), 7, '1秒间隔设备应检查7次');
  assert.strictEqual(callsFor(2), 3, '3秒间隔设备应检查3次（第0、3、6秒）');
});

test('同一设备探测不重叠：调度tick与手工检查遇到在途探测均跳过', async (t) => {
  const db = await openDb(t);
  await insertDevice(db, { id: 1, interval: 60 });

  const clock = createFakeClock(T0);
  const calls = [];
  const gate = deferred();
  const probe = scriptedProbe({ 1: [gate.promise, { isOnline: true, responseTime: 3 }] }, calls);
  const scheduler = createScheduler({ database: db, clock, probe });

  const firstTick = scheduler.tick(T0);
  await waitFor(() => scheduler.isInFlight(1));
  assert.strictEqual(scheduler.isInFlight(1), true, '首次探测应在途');

  const secondTick = await scheduler.tick(T0);
  assert.deepStrictEqual(secondTick, [], '在途时调度tick不应再次触发该设备');

  const manual = await scheduler.checkNow(1);
  assert.strictEqual(manual[0].skipped, true, '手工检查应跳过在途设备');
  assert.strictEqual(manual[0].reason, 'in_flight');
  assert.strictEqual(calls.length, 1, '探测函数只应被调用一次');

  gate.resolve({ isOnline: true, responseTime: 5 });
  await firstTick;
  assert.strictEqual(scheduler.isInFlight(1), false, '探测结束后应释放');

  await scheduler.tick(T0 + 61 * SECOND);
  assert.strictEqual(calls.length, 2, '到期后应能再次探测');
});

test('失败后抖动恢复：3次离线开事件，单次在线不恢复，连续2次在线才关闭', async (t) => {
  const db = await openDb(t);
  await insertDevice(db, { id: 1, interval: 1 });

  const clock = createFakeClock(T0);
  const script = {
    1: [
      { isOnline: false }, { isOnline: false }, { isOnline: false },
      { isOnline: true },
      { isOnline: false },
      { isOnline: true }, { isOnline: true },
      { isOnline: true }, { isOnline: true }
    ]
  };
  const scheduler = createScheduler({
    database: db,
    clock,
    probe: scriptedProbe(script, [])
  });

  for (let step = 0; step < 3; step++) {
    await scheduler.tick(T0 + step * SECOND);
  }
  let active = await getActiveIncidents(db);
  assert.strictEqual(active.length, 1, '连续3次离线应打开1个故障事件');
  assert.strictEqual(active[0].status, 'open');
  assert.strictEqual(new Date(active[0].started_at).getTime(), T0, '开始时间为首次离线时间');
  assert.strictEqual(new Date(active[0].confirmed_at).getTime(), T0 + 2 * SECOND, '确认时间为第3次离线时间');

  let monitor = await loadMonitorState(db, 1);
  assert.strictEqual(monitor.status, 'offline');
  assert.strictEqual(monitor.offlineStreak, 3);

  await scheduler.tick(T0 + 3 * SECOND);
  active = await getActiveIncidents(db);
  assert.strictEqual(active.length, 1, '抖动中的单次在线不应恢复');
  monitor = await loadMonitorState(db, 1);
  assert.strictEqual(monitor.status, 'offline');

  await scheduler.tick(T0 + 4 * SECOND);
  assert.strictEqual((await getActiveIncidents(db)).length, 1, '抖动后再次离线仍保持故障');

  await scheduler.tick(T0 + 5 * SECOND);
  assert.strictEqual((await getActiveIncidents(db)).length, 1, '第1次连续在线仍不恢复');

  await scheduler.tick(T0 + 6 * SECOND);
  assert.strictEqual((await getActiveIncidents(db)).length, 0, '连续2次在线应恢复并关闭事件');

  const history = await getIncidentHistory(db, {});
  assert.strictEqual(history.incidents.length, 1);
  assert.strictEqual(history.incidents[0].status, 'recovered');
  assert.strictEqual(history.incidents[0].duration_ms, 6 * SECOND, '持续时长=恢复时间-开始时间');
  assert.strictEqual(new Date(history.incidents[0].recovered_at).getTime(), T0 + 6 * SECOND);

  monitor = await loadMonitorState(db, 1);
  assert.strictEqual(monitor.status, 'online');
  assert.strictEqual(monitor.openIncidentId, null);

  await scheduler.tick(T0 + 7 * SECOND);
  await scheduler.tick(T0 + 8 * SECOND);
  const historyAfter = await getIncidentHistory(db, {});
  assert.strictEqual(historyAfter.incidents.length, 1, '恢复后多余在线样本不产生新事件');

  const samples = await db.all('SELECT * FROM device_status WHERE device_id = 1 ORDER BY id');
  assert.strictEqual(samples.length, 9, '原始检查样本必须全部保留');
  const stats = await db.get('SELECT * FROM device_stats WHERE device_id = 1');
  assert.strictEqual(stats.total_checks, 9);
});

test('服务重启后连续计数与未恢复事件不丢失', async (t) => {
  const dbPath = tempDbPath();
  t.after(() => fs.rmSync(dbPath, { force: true }));

  const clock = createFakeClock(T0);
  const calls = [];

  {
    const db = createDatabase(dbPath);
    await db.init();
    await insertDevice(db, { id: 1, interval: 1 });

    const scheduler = createScheduler({
      database: db,
      clock,
      probe: scriptedProbe({ 1: [{ isOnline: false }, { isOnline: false }, { isOnline: false }] }, calls)
    });

    for (let step = 0; step < 3; step++) {
      await scheduler.tick(T0 + step * SECOND);
    }
    assert.strictEqual((await getActiveIncidents(db)).length, 1);
    await db.close();
  }

  {
    const restartedDb = createDatabase(dbPath);
    await restartedDb.init();

    const monitor = await loadMonitorState(restartedDb, 1);
    assert.strictEqual(monitor.status, 'offline', '重启后状态应为故障中');
    assert.strictEqual(monitor.offlineStreak, 3, '重启后连续离线计数应保留');
    assert.ok(monitor.openIncidentId, '重启后未恢复事件应保留');

    const active = await getActiveIncidents(restartedDb);
    assert.strictEqual(active.length, 1);
    assert.strictEqual(active[0].started_at, new Date(T0).toISOString());

    const scheduler2 = createScheduler({
      database: restartedDb,
      clock,
      probe: scriptedProbe({ 1: [{ isOnline: true }, { isOnline: true }] }, calls)
    });

    await scheduler2.tick(T0 + 3 * SECOND);
    assert.strictEqual((await getActiveIncidents(restartedDb)).length, 1, '重启后首次在线仍不恢复');
    await scheduler2.tick(T0 + 4 * SECOND);
    assert.strictEqual((await getActiveIncidents(restartedDb)).length, 0, '重启后连续2次在线应恢复');

    const history = await getIncidentHistory(restartedDb, {});
    assert.strictEqual(history.incidents.length, 1);
    assert.strictEqual(history.incidents[0].duration_ms, 4 * SECOND);

    const samples = await restartedDb.all('SELECT * FROM device_status WHERE device_id = 1');
    assert.strictEqual(samples.length, 5, '重启前后样本均应保留');

    await restartedDb.close();
  }
});

test('数据库迁移可重复执行并兼容已有旧数据', async (t) => {
  const dbPath = tempDbPath();
  t.after(() => fs.rmSync(dbPath, { force: true }));

  const db = createDatabase(dbPath);

  await db.exec(`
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
  await db.run(
    "INSERT INTO devices (id, name, address, type, interval) VALUES (1, 'old-dev', '192.168.1.1', 'ping', 60)"
  );
  await db.run(
    "INSERT INTO device_status (device_id, is_online, response_time) VALUES (1, 1, 10)"
  );
  await db.run(
    "INSERT INTO device_stats (device_id, total_checks, online_checks, total_response_time) VALUES (1, 1, 1, 10)"
  );

  await db.init();
  await db.init();

  const device = await db.get('SELECT * FROM devices WHERE id = 1');
  assert.strictEqual(device.name, 'old-dev', '旧设备数据应保留');
  const oldSamples = await db.all('SELECT * FROM device_status WHERE device_id = 1');
  assert.strictEqual(oldSamples.length, 1, '旧状态样本应保留');
  const oldStats = await db.get('SELECT * FROM device_stats WHERE device_id = 1');
  assert.strictEqual(oldStats.total_checks, 1);

  const monitor = await db.get('SELECT * FROM device_monitor WHERE device_id = 1');
  assert.ok(monitor, '应为已有设备补建监控状态行');
  assert.strictEqual(monitor.status, 'pending', '旧设备迁移后应为待确认状态');

  const incidentsTable = await db.all(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='incidents'"
  );
  assert.strictEqual(incidentsTable.length, 1, 'incidents 表应存在');

  const clock = createFakeClock(T0);
  const scheduler = createScheduler({
    database: db,
    clock,
    probe: scriptedProbe({ 1: [{ isOnline: true }, { isOnline: true }] }, [])
  });
  await scheduler.tick(T0);
  await scheduler.tick(T0 + 61 * SECOND);

  const after = await loadMonitorState(db, 1);
  assert.strictEqual(after.status, 'online', '迁移后的旧设备可正常进入状态机流程');
  const samples = await db.all('SELECT * FROM device_status WHERE device_id = 1');
  assert.strictEqual(samples.length, 3, '新样本应追加在旧样本之后');

  await db.close();
});

test('两台设备检查同时完成时事务不冲突，样本/统计/故障状态均成功落库', async (t) => {
  const db = await openDb(t);
  await insertDevice(db, { id: 1, name: 'dev1', interval: 1 });
  await insertDevice(db, { id: 2, name: 'dev2', interval: 1 });

  const clock = createFakeClock(T0);

  // 第1轮：两台设备的探测都挂起，然后在同一时刻释放，制造事务并发碰撞
  const gate1 = deferred();
  const gate2 = deferred();
  const scheduler = createScheduler({
    database: db,
    clock,
    probe: scriptedProbe({
      1: [gate1.promise, { isOnline: false }, { isOnline: false }],
      2: [gate2.promise, { isOnline: true }, { isOnline: true }]
    }, [])
  });

  const tick1 = scheduler.tick(T0);
  await waitFor(() => scheduler.isInFlight(1) && scheduler.isInFlight(2));

  gate1.resolve({ isOnline: false });
  gate2.resolve({ isOnline: true });
  const results1 = await tick1;

  assert.strictEqual(results1.length, 2);
  assert.ok(
    results1.every((r) => !r.error && !r.skipped),
    '两台设备首轮检查都不应失败或跳过'
  );

  const count = (deviceId) =>
    db.get('SELECT COUNT(*) AS c FROM device_status WHERE device_id = ?', [deviceId])
      .then((row) => row.c);
  assert.strictEqual(await count(1), 1, '设备1首轮样本应落库');
  assert.strictEqual(await count(2), 1, '设备2首轮样本应落库');

  // 第2、3轮推进状态机：设备1累计3次离线应开事件，设备2连续在线应转在线
  const results2 = await scheduler.tick(T0 + SECOND);
  const results3 = await scheduler.tick(T0 + 2 * SECOND);
  assert.ok(results2.every((r) => !r.error), '第2轮检查不应失败');
  assert.ok(results3.every((r) => !r.error), '第3轮检查不应失败');

  assert.strictEqual(await count(1), 3, '设备1的原始样本应全部落库');
  assert.strictEqual(await count(2), 3, '设备2的原始样本应全部落库');

  const stats1 = await db.get('SELECT * FROM device_stats WHERE device_id = 1');
  const stats2 = await db.get('SELECT * FROM device_stats WHERE device_id = 2');
  assert.strictEqual(stats1.total_checks, 3, '设备1统计应更新');
  assert.strictEqual(stats1.online_checks, 0);
  assert.strictEqual(stats2.total_checks, 3, '设备2统计应更新');
  assert.strictEqual(stats2.online_checks, 3);

  const monitor1 = await loadMonitorState(db, 1);
  const monitor2 = await loadMonitorState(db, 2);
  assert.strictEqual(monitor1.status, 'offline', '设备1连续3次离线应确认故障');
  assert.strictEqual(monitor1.offlineStreak, 3);
  assert.ok(monitor1.openIncidentId, '设备1应存在未恢复事件');
  assert.strictEqual(monitor2.status, 'online', '设备2连续2次在线应转为在线');

  const active = await getActiveIncidents(db);
  assert.strictEqual(active.length, 1, '应恰好有1个未恢复事件');
  assert.strictEqual(active[0].device_id, 1);
});

test('并发压测：两台设备多轮同时写入样本，所有事务都应完整落库', async (t) => {
  const db = await openDb(t);
  await insertDevice(db, { id: 1, interval: 60 });
  await insertDevice(db, { id: 2, interval: 60 });

  const rounds = 15;
  for (let round = 0; round < rounds; round++) {
    await Promise.all([
      applySample(db, 1, { isOnline: round % 2 === 0, responseTime: 5, at: T0 + round * SECOND }),
      applySample(db, 2, { isOnline: true, responseTime: 7, at: T0 + round * SECOND })
    ]);
  }

  const c1 = await db.get('SELECT COUNT(*) AS c FROM device_status WHERE device_id = 1');
  const c2 = await db.get('SELECT COUNT(*) AS c FROM device_status WHERE device_id = 2');
  assert.strictEqual(c1.c, rounds, '设备1所有样本应落库');
  assert.strictEqual(c2.c, rounds, '设备2所有样本应落库');

  const s1 = await db.get('SELECT * FROM device_stats WHERE device_id = 1');
  const s2 = await db.get('SELECT * FROM device_stats WHERE device_id = 2');
  assert.strictEqual(s1.total_checks, rounds);
  assert.strictEqual(s2.total_checks, rounds);
  assert.strictEqual(s2.online_checks, rounds);
});
