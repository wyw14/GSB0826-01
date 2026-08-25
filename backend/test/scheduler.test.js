/**
 * 调度器测试：注入假时钟 + 伪探测函数 + 内存 store，
 * 验证独立 interval、防重叠、手工检查防重入。
 * 使用临时 SQLite 库提供 devices 表数据。
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DB_PATH = path.join(os.tmpdir(), `nm-scheduler-test-${process.pid}.db`);
try { fs.unlinkSync(process.env.DB_PATH); } catch {}

const db = require('../database');
const { createScheduler } = require('../scheduler');

before(async () => {
  await db.init();
});

after(async () => {
  await db.close();
  try { fs.unlinkSync(process.env.DB_PATH); } catch {}
});

async function insertDevice(name, intervalSeconds) {
  const r = await db.run(
    'INSERT INTO devices (name, address, type, interval) VALUES (?, ?, ?, ?)',
    [name, `${name}.local`, 'ping', intervalSeconds]
  );
  return r.lastID;
}

function makeHarness() {
  let currentTime = Date.UTC(2026, 0, 1, 0, 0, 0);
  const probeCalls = [];
  const recorded = [];
  let probeImpl = async (device) => ({ deviceId: device.id, isOnline: true, responseTime: 1, checkTime: new Date(currentTime).toISOString() });

  const scheduler = createScheduler({
    now: () => currentTime,
    probeFn: (device) => {
      probeCalls.push({ deviceId: device.id, at: currentTime });
      return probeImpl(device);
    },
    store: { recordSample: async (deviceId, sample) => { recorded.push({ deviceId, sample }); } }
  });

  return {
    scheduler,
    probeCalls,
    recorded,
    advance: (ms) => { currentTime += ms; },
    setProbeImpl: (fn) => { probeImpl = fn; }
  };
}

test('不同 interval 的设备各自独立到期检查', async () => {
  const idA = await insertDevice('sched-a-30s', 30);
  const idB = await insertDevice('sched-b-60s', 60);
  const h = makeHarness();

  // t=0：两台设备首次都到期
  await h.scheduler.runDueChecks();
  assert.strictEqual(h.probeCalls.filter(c => c.deviceId === idA).length, 1);
  assert.strictEqual(h.probeCalls.filter(c => c.deviceId === idB).length, 1);

  // t=30s：只有 A 到期
  h.advance(30 * 1000);
  await h.scheduler.runDueChecks();
  assert.strictEqual(h.probeCalls.filter(c => c.deviceId === idA).length, 2);
  assert.strictEqual(h.probeCalls.filter(c => c.deviceId === idB).length, 1);

  // t=60s：A 第3次，B 第2次
  h.advance(30 * 1000);
  await h.scheduler.runDueChecks();
  assert.strictEqual(h.probeCalls.filter(c => c.deviceId === idA).length, 3);
  assert.strictEqual(h.probeCalls.filter(c => c.deviceId === idB).length, 2);

  // 每个样本都被持久化
  assert.strictEqual(h.recorded.length, h.probeCalls.length);
});

test('探测未完成时到期的同一设备不会重叠探测', async () => {
  const id = await insertDevice('sched-slow', 10);
  const h = makeHarness();

  let resolveProbe;
  const gate = new Promise((resolve) => { resolveProbe = resolve; });
  h.setProbeImpl(async (device) => {
    await gate; // 阻塞，模拟慢探测
    return { deviceId: device.id, isOnline: true, responseTime: 1, checkTime: new Date().toISOString() };
  });

  // t=0：启动第一次探测（不等待完成）
  const first = h.scheduler.runDueChecks();
  // 等待慢探测真正进入执行中（DB 注册是异步的）
  for (let i = 0; i < 100 && !h.scheduler.isRunning(id); i++) {
    await new Promise(r => setImmediate(r));
  }
  assert.strictEqual(h.scheduler.isRunning(id), true);

  // t=10s：又到期，但正在执行 -> 不启动第二次
  h.advance(10 * 1000);
  await h.scheduler.runDueChecks();
  assert.strictEqual(h.probeCalls.filter(c => c.deviceId === id).length, 1);

  // 放行第一次探测
  resolveProbe();
  await first;
  assert.strictEqual(h.scheduler.isRunning(id), false);
  assert.strictEqual(h.probeCalls.filter(c => c.deviceId === id).length, 1);

  // t=30s（慢探测跨过一个周期）：恢复后正常调度
  h.advance(20 * 1000);
  await h.scheduler.runDueChecks();
  assert.strictEqual(h.probeCalls.filter(c => c.deviceId === id).length, 2);
});

test('并发手工检查：同一设备只启动一次探测', async () => {
  const id = await insertDevice('sched-manual', 60);
  const h = makeHarness();
  await h.scheduler.runDueChecks(); // 注册设备（含一次首轮探测）
  const base = h.probeCalls.filter(c => c.deviceId === id).length;

  let resolveProbe;
  const gate = new Promise((resolve) => { resolveProbe = resolve; });
  h.setProbeImpl(async (device) => {
    await gate;
    return { deviceId: device.id, isOnline: true, responseTime: 1, checkTime: new Date().toISOString() };
  });

  // 并发触发两次手工检查
  const p1 = h.scheduler.checkDeviceNow(id);
  const p2 = h.scheduler.checkDeviceNow(id);
  resolveProbe();
  const [r1, r2] = await Promise.all([p1, p2]);

  const startedCount = [r1, r2].filter(r => r.started).length;
  const skipped = [r1, r2].find(r => !r.started);
  assert.strictEqual(startedCount, 1, '只有一次手工检查真正启动');
  assert.strictEqual(skipped.reason, 'already-running');
  assert.strictEqual(h.probeCalls.filter(c => c.deviceId === id).length - base, 1, '手工阶段只探测了一次');
});

test('手工检查全部：执行中的设备被跳过且不重复探测', async () => {
  const idSlow = await insertDevice('sched-manual-slow', 60);
  const idFast = await insertDevice('sched-manual-fast', 60);
  const h = makeHarness();
  await h.scheduler.runDueChecks(); // 注册设备（含一次首轮探测）
  const baseCalls = h.probeCalls.length;
  const baseSlow = h.probeCalls.filter(c => c.deviceId === idSlow).length;

  let resolveProbe;
  const gate = new Promise((resolve) => { resolveProbe = resolve; });
  h.setProbeImpl(async (device) => {
    if (device.id === idSlow) await gate;
    return { deviceId: device.id, isOnline: true, responseTime: 1, checkTime: new Date().toISOString() };
  });

  // 先让慢设备进入执行中
  const slow = h.scheduler.checkDeviceNow(idSlow);
  for (let i = 0; i < 100 && !h.scheduler.isRunning(idSlow); i++) {
    await new Promise(r => setImmediate(r));
  }

  // 再触发全量手工检查
  const result = await h.scheduler.checkAllNow();
  assert.deepStrictEqual(result.skipped.map(s => s.deviceId), [idSlow]);
  assert.ok(result.checked.includes(idFast));
  // 慢设备没有第二次探测
  assert.strictEqual(h.probeCalls.filter(c => c.deviceId === idSlow).length - baseSlow, 1);

  resolveProbe();
  await slow;
  assert.ok(h.probeCalls.length > baseCalls);
});

test('设备 interval 修改后按新周期对齐；设备删除后不再调度', async () => {
  const id = await insertDevice('sched-reconfig', 60);
  const h = makeHarness();
  await h.scheduler.runDueChecks();
  assert.strictEqual(h.probeCalls.filter(c => c.deviceId === id).length, 1);

  // interval 改为 10s -> 下个 tick 立即到期
  await db.run('UPDATE devices SET interval = 10 WHERE id = ?', [id]);
  h.advance(1000);
  await h.scheduler.runDueChecks();
  assert.strictEqual(h.probeCalls.filter(c => c.deviceId === id).length, 2);

  // 删除设备 -> 不再调度
  await db.run('DELETE FROM devices WHERE id = ?', [id]);
  h.advance(60 * 1000);
  await h.scheduler.runDueChecks();
  assert.strictEqual(h.probeCalls.filter(c => c.deviceId === id).length, 2);
});
