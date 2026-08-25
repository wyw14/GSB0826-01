/**
 * 探测调度层
 *
 * 职责（与状态迁移、持久化解耦）：
 *   - 每台设备按自己的 interval 独立到期检查（基于 device_stats.next_check_at）
 *   - 同一设备不得重叠探测：per-device in-flight 互斥锁
 *   - 手工「立即检查」遇到正在执行的设备时不再启动第二次探测
 *
 * 调度器只负责「何时探测哪台设备」，探测结果交给 fault-store 落库、由状态机判定。
 */

const { all, get, run } = require('./database');
const { checkDevice } = require('./probes');
const { createFaultStore } = require('./fault-store');

const store = createFaultStore({ run, get });

// 正在探测中的设备集合（进程内互斥，防止同一设备重叠探测）
const inFlight = new Set();

let tickTimer = null;
const TICK_MS = 1000; // 调度粒度：每秒扫描一次到期设备

/**
 * 对单台设备执行一次探测并落库。
 * @returns {Promise<boolean>} true 表示已执行；false 表示因互斥被跳过
 */
async function probeDevice(device, nowMs = Date.now()) {
  if (inFlight.has(device.id)) {
    // 已有探测在执行：跳过，绝不启动第二次
    return false;
  }
  inFlight.add(device.id);
  try {
    const now = new Date(nowMs).toISOString();
    const result = await checkDevice(device);
    const intervalMs = (device.interval || 60) * 1000;
    const nextCheckAt = new Date(nowMs + intervalMs).toISOString();

    await store.recordSample(
      device.id,
      { isOnline: result.isOnline, responseTime: result.responseTime },
      now,
      nextCheckAt
    );

    console.log(
      `[${now}] ${device.name} (${device.address}): ${result.isOnline ? '在线' : '离线'}` +
        `${result.responseTime ? ` (${result.responseTime}ms)` : ''}`
    );
    return true;
  } catch (error) {
    console.error(`检查设备失败 ${device.name}:`, error);
    return false;
  } finally {
    inFlight.delete(device.id);
  }
}

/**
 * 扫描所有设备，探测到期者（next_check_at 为空或已过期）。
 * 各设备互相独立，不再串行阻塞彼此。
 */
async function tick(nowMs = Date.now()) {
  let devices;
  try {
    devices = await all(`
      SELECT d.*, s.next_check_at
      FROM devices d
      LEFT JOIN device_stats s ON d.id = s.device_id
    `);
  } catch (error) {
    console.error('获取设备列表失败:', error);
    return;
  }

  const now = nowMs;
  for (const device of devices) {
    const due = !device.next_check_at || new Date(device.next_check_at).getTime() <= now;
    if (due && !inFlight.has(device.id)) {
      // 不 await：让各设备并行探测，单设备互斥由 inFlight 保证
      probeDevice(device, nowMs).catch(console.error);
    }
  }
}

/**
 * 手工「立即检查」：对指定设备（或全部）触发一次探测，
 * 正在执行的设备会被跳过（不启动第二次探测）。
 * @param {?number} deviceId 指定设备；为空表示全部
 * @returns {Promise<{ checked: number[], skipped: number[] }>}
 */
async function manualCheck(deviceId = null) {
  const devices = deviceId
    ? await all('SELECT * FROM devices WHERE id = ?', [deviceId])
    : await all('SELECT * FROM devices');

  const checked = [];
  const skipped = [];
  await Promise.all(
    devices.map(async (device) => {
      const ran = await probeDevice(device);
      if (ran) checked.push(device.id);
      else skipped.push(device.id);
    })
  );
  return { checked, skipped };
}

// 兼容旧接口：立即检查全部设备
async function checkAllDevices() {
  return manualCheck(null);
}

function startScheduler() {
  console.log('启动定时任务调度器...');
  tickTimer = setInterval(() => {
    tick().catch(console.error);
  }, TICK_MS);
  console.log(`调度器已启动，每 ${TICK_MS / 1000}s 扫描一次到期设备（按各设备 interval 独立调度）`);

  // 启动后立即扫描一次
  setTimeout(() => tick().catch(console.error), 1000);
}

function stopScheduler() {
  if (tickTimer) {
    clearInterval(tickTimer);
    tickTimer = null;
    console.log('已停止调度器');
  }
}

module.exports = {
  startScheduler,
  stopScheduler,
  checkAllDevices,
  manualCheck,
  probeDevice,
  tick,
  _inFlight: inFlight,
};
