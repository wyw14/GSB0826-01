/**
 * 持久化层集成测试（真实 SQLite 临时库）：
 * 覆盖失败确认、抖动恢复、重复恢复、服务重启后计数与未恢复事件不丢、
 * 并发样本串行化、同一设备最多一个未恢复事件。
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DB_PATH = path.join(os.tmpdir(), `nm-store-test-${process.pid}.db`);
try { fs.unlinkSync(process.env.DB_PATH); } catch {}

const db = require('../database');
const faultStore = require('../faultStore');

before(async () => {
  await db.init();
});

after(async () => {
  await db.close();
  try { fs.unlinkSync(process.env.DB_PATH); } catch {}
});

let deviceSeq = 0;
async function newDevice() {
  deviceSeq += 1;
  const r = await db.run(
    'INSERT INTO devices (name, address, type, interval) VALUES (?, ?, ?, ?)',
    [`store-dev-${deviceSeq}-${Date.now()}`, `10.0.0.${deviceSeq}`, 'ping', 60]
  );
  return r.lastID;
}

let clockSec = 0;
function now() {
  clockSec += 10;
  return new Date(Date.UTC(2026, 0, 1, 0, 0, clockSec)).toISOString();
}
const on = () => ({ isOnline: true, responseTime: 5, checkTime: now() });
const off = () => ({ isOnline: false, responseTime: null, checkTime: now() });

function getState(deviceId) {
  return db.get('SELECT * FROM device_state WHERE device_id = ?', [deviceId]);
}
function getEvents(deviceId) {
  return db.all('SELECT * FROM fault_events WHERE device_id = ? ORDER BY id ASC', [deviceId]);
}

test('3次离线确认故障事件：开始/确认时间持久化，最多一个未恢复事件', async () => {
  const id = await newDevice();

  await faultStore.recordSample(id, off());
  await faultStore.recordSample(id, off());
  let state = await getState(id);
  assert.strictEqual(state.status, 'pending', '2次离线仍为待确认');
  assert.strictEqual((await getEvents(id)).length, 0);

  const thirdTime = now(); // 第3次离线的时间点
  clockSec -= 1; // 回退，保证 checkTime 就是 thirdTime
  await faultStore.recordSample(id, { isOnline: false, responseTime: null, checkTime: thirdTime });

  state = await getState(id);
  assert.strictEqual(state.status, 'faulting');
  const events = await getEvents(id);
  assert.strictEqual(events.length, 1);
  assert.strictEqual(events[0].recovered_at, null);
  assert.strictEqual(events[0].confirmed_at, thirdTime);
  assert.ok(events[0].started_at < events[0].confirmed_at, '开始时间早于确认时间');

  // 继续离线：不新增事件
  await faultStore.recordSample(id, off());
  await faultStore.recordSample(id, off());
  assert.strictEqual((await getEvents(id)).length, 1);
});

test('抖动恢复：交替样本不关闭事件，连续2次在线关闭并写入恢复时间与时长', async () => {
  const id = await newDevice();
  await faultStore.recordSample(id, off());
  await faultStore.recordSample(id, off());
  await faultStore.recordSample(id, off());
  let events = await getEvents(id);
  assert.strictEqual(events.length, 1);

  // 抖动 on/off/on/off：不恢复
  await faultStore.recordSample(id, on());
  await faultStore.recordSample(id, off());
  await faultStore.recordSample(id, on());
  await faultStore.recordSample(id, off());
  events = await getEvents(id);
  assert.strictEqual(events.length, 1, '抖动期间不应关闭旧事件也不应开新事件');
  assert.strictEqual(events[0].recovered_at, null);
  assert.strictEqual((await getState(id)).status, 'faulting');

  // 连续2次在线：恢复
  await faultStore.recordSample(id, on());
  const recoverSample = on();
  await faultStore.recordSample(id, recoverSample);

  events = await getEvents(id);
  assert.strictEqual(events.length, 1);
  assert.strictEqual(events[0].recovered_at, recoverSample.checkTime);
  const expected = Date.parse(recoverSample.checkTime) - Date.parse(events[0].started_at);
  assert.strictEqual(events[0].duration_ms, expected);
  assert.strictEqual((await getState(id)).status, 'recovered');
});

test('重复恢复：恢复后的在线样本不修改已关闭事件', async () => {
  const id = await newDevice();
  for (let i = 0; i < 3; i++) await faultStore.recordSample(id, off());
  for (let i = 0; i < 2; i++) await faultStore.recordSample(id, on());

  const before = (await getEvents(id))[0];
  assert.ok(before.recovered_at);

  // 再来 5 次在线
  for (let i = 0; i < 5; i++) await faultStore.recordSample(id, on());

  const afterEvents = await getEvents(id);
  assert.strictEqual(afterEvents.length, 1);
  assert.strictEqual(afterEvents[0].recovered_at, before.recovered_at);
  assert.strictEqual(afterEvents[0].duration_ms, before.duration_ms);
});

test('服务重启：连续计数与未恢复事件不丢失', async () => {
  const id = await newDevice();
  await faultStore.recordSample(id, off());
  await faultStore.recordSample(id, off());

  // 模拟服务重启：丢弃模块缓存，用同一个库文件重新加载
  for (const key of Object.keys(require.cache)) {
    if (/faultStore|database|stateMachine/.test(key)) delete require.cache[key];
  }
  const freshStore = require('../faultStore');

  // 重启后第3次离线 -> 应确认故障（计数未丢）
  await freshStore.recordSample(id, off());
  const events = await getEvents(id);
  assert.strictEqual(events.length, 1, '重启后计数延续，第3次离线打开事件');
  assert.strictEqual(events[0].recovered_at, null);

  // 未恢复事件在重启后仍可被查询并恢复
  const openEvent = await freshStore.getOpenEvent(id);
  assert.ok(openEvent, '重启后未恢复事件仍然存在');

  await freshStore.recordSample(id, on());
  await freshStore.recordSample(id, on());
  const after = await getEvents(id);
  assert.strictEqual(after[0].recovered_at !== null, true, '重启后恢复流程正常');
});

test('并发样本：同一设备串行处理，计数与事件一致', async () => {
  const id = await newDevice();
  // 并发提交 3 个离线样本
  await Promise.all([
    faultStore.recordSample(id, off()),
    faultStore.recordSample(id, off()),
    faultStore.recordSample(id, off())
  ]);
  const events = await getEvents(id);
  assert.strictEqual(events.length, 1, '并发下只打开一个事件');
  const state = await getState(id);
  assert.strictEqual(state.consecutive_offline, 3);
  assert.strictEqual(state.status, 'faulting');
});

test('原始样本始终保留', async () => {
  const id = await newDevice();
  await faultStore.recordSample(id, on());
  await faultStore.recordSample(id, off());
  const rows = await db.all('SELECT * FROM device_status WHERE device_id = ?', [id]);
  assert.strictEqual(rows.length, 2);
  const stats = await db.get('SELECT * FROM device_stats WHERE device_id = ?', [id]);
  assert.strictEqual(stats.total_checks, 2);
  assert.strictEqual(stats.online_checks, 1);
});
