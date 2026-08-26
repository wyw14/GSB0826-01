/**
 * 探测调度层：每台设备按自己的 interval 独立到期检查。
 * - 每台设备维护独立的 nextDueAt，互不影响；
 * - 同一设备通过 inFlight 标记保证不出现重叠探测；
 * - 手工“立即检查”遇到正在执行的设备时直接跳过，不启动第二次探测；
 * - 调度本身只做“何时探测”，状态迁移与持久化分别交给 stateMachine / faultStore。
 *
 * createScheduler 支持注入 probeFn / store / now，测试中可用伪探测与假时钟。
 */
const { all, get } = require('./database');
const probes = require('./probes');
const faultStore = require('./faultStore');

function createScheduler(deps = {}) {
  const probeFn = deps.probeFn || probes.checkDevice;
  const store = deps.store || faultStore;
  const now = deps.now || (() => Date.now());
  const tickMs = deps.tickMs || 1000;

  // deviceId -> { device, nextDueAt, inFlight }
  const devices = new Map();
  let timer = null;

  async function refreshDevices() {
    const rows = await all('SELECT * FROM devices');
    const seen = new Set();
    for (const device of rows) {
      seen.add(device.id);
      const entry = devices.get(device.id);
      if (entry) {
        const intervalChanged = entry.device.interval !== device.interval;
        entry.device = device;
        if (intervalChanged) {
          // interval 修改后按新周期重新对齐
          entry.nextDueAt = now();
        }
      } else {
        devices.set(device.id, { device, nextDueAt: now(), inFlight: false });
      }
    }
    for (const [id, entry] of devices) {
      if (!seen.has(id)) {
        if (!entry.inFlight) {
          devices.delete(id);
        }
      }
    }
  }

  async function runProbe(entry, trigger) {
    if (entry.inFlight) {
      return { started: false, reason: 'already-running', deviceId: entry.device.id };
    }
    entry.inFlight = true;
    try {
      const result = await probeFn(entry.device);
      await store.recordSample(entry.device.id, result);
      console.log(`[${new Date().toISOString()}] ${entry.device.name} (${entry.device.address}) [${trigger}]: ${result.isOnline ? '在线' : '离线'}${result.responseTime ? ` (${result.responseTime}ms)` : ''}`);
      return { started: true, deviceId: entry.device.id, result };
    } catch (error) {
      console.error(`检查设备失败 ${entry.device.name}:`, error);
      return { started: true, deviceId: entry.device.id, error: error.message };
    } finally {
      entry.inFlight = false;
    }
  }

  /** 每 tick 检查一次：到期且未在执行中的设备发起探测（各设备并行、同设备不重叠） */
  async function runDueChecks() {
    await refreshDevices();
    const t = now();
    const tasks = [];
    for (const entry of devices.values()) {
      if (entry.nextDueAt <= t) {
        // 无论是否立即执行，都先推进到下一个周期，避免到期堆积
        entry.nextDueAt = t + entry.device.interval * 1000;
        if (!entry.inFlight) {
          tasks.push(runProbe(entry, 'scheduled'));
        }
      }
    }
    await Promise.all(tasks);
  }

  /** 手工立即检查单台设备；正在执行中则不启动第二次探测 */
  async function checkDeviceNow(deviceId) {
    let entry = devices.get(deviceId);
    if (!entry) {
      const device = await get('SELECT * FROM devices WHERE id = ?', [deviceId]);
      if (!device) {
        return { started: false, reason: 'not-found', deviceId };
      }
      entry = { device, nextDueAt: now(), inFlight: false };
      devices.set(deviceId, entry);
    }
    if (entry.inFlight) {
      return { started: false, reason: 'already-running', deviceId };
    }
    return runProbe(entry, 'manual');
  }

  /** 手工立即检查全部设备；执行中的设备会被跳过并列入 skipped */
  async function checkAllNow() {
    await refreshDevices();
    const checked = [];
    const skipped = [];
    const tasks = [];
    for (const entry of devices.values()) {
      if (entry.inFlight) {
        skipped.push({ deviceId: entry.device.id, name: entry.device.name });
      } else {
        checked.push(entry.device.id);
        tasks.push(runProbe(entry, 'manual'));
      }
    }
    await Promise.all(tasks);
    return { checked, skipped };
  }

  function isRunning(deviceId) {
    const entry = devices.get(deviceId);
    return !!entry && entry.inFlight;
  }

  function start() {
    if (timer) return;
    console.log(`启动设备调度器（每 ${tickMs}ms 巡检一次到期设备，各设备按自身 interval 独立调度）...`);
    runDueChecks().catch(console.error);
    timer = setInterval(() => {
      runDueChecks().catch(console.error);
    }, tickMs);
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
      console.log('设备调度器已停止');
    }
  }

  return {
    start,
    stop,
    runDueChecks,
    checkDeviceNow,
    checkAllNow,
    isRunning,
    _devices: devices // 测试用
  };
}

// 生产环境使用的单例
const defaultScheduler = createScheduler();

module.exports = {
  createScheduler,
  startScheduler: () => defaultScheduler.start(),
  stopScheduler: () => defaultScheduler.stop(),
  checkDeviceNow: (id) => defaultScheduler.checkDeviceNow(id),
  checkAllNow: () => defaultScheduler.checkAllNow(),
  isRunning: (id) => defaultScheduler.isRunning(id)
};
