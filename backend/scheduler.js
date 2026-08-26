const database = require('./database');
const { checkDevice } = require('./probes');
const { applySample } = require('./incidentStore');

function createDefaultClock() {
  return {
    now: () => Date.now(),
    setInterval: (fn, ms) => setInterval(fn, ms),
    clearInterval: (handle) => clearInterval(handle),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (handle) => clearTimeout(handle)
  };
}

function createScheduler(options = {}) {
  const db = options.database || database;
  const probe = options.probe || checkDevice;
  const clock = options.clock || createDefaultClock();
  const tickIntervalMs = options.tickIntervalMs || 1000;

  const inFlight = new Set();
  const entries = new Map();
  let tickTimer = null;
  let startTimer = null;
  let started = false;

  async function refreshDevices() {
    const devices = await db.all('SELECT id, interval FROM devices ORDER BY id ASC');
    const seen = new Set();
    for (const device of devices) {
      seen.add(device.id);
      const entry = entries.get(device.id);
      if (!entry) {
        entries.set(device.id, { id: device.id, intervalSec: device.interval, lastCheckAt: null });
      } else if (entry.intervalSec !== device.interval) {
        entry.intervalSec = device.interval;
      }
    }
    for (const id of Array.from(entries.keys())) {
      if (!seen.has(id)) {
        entries.delete(id);
      }
    }
  }

  function isDue(entry, now) {
    if (entry.lastCheckAt === null) {
      return true;
    }
    return now - entry.lastCheckAt >= entry.intervalSec * 1000;
  }

  async function runCheck(deviceId, now) {
    if (inFlight.has(deviceId)) {
      return { deviceId, skipped: true, reason: 'in_flight' };
    }
    inFlight.add(deviceId);
    try {
      const device = await db.get('SELECT * FROM devices WHERE id = ?', [deviceId]);
      if (!device) {
        entries.delete(deviceId);
        return { deviceId, skipped: true, reason: 'device_not_found' };
      }

      let result;
      try {
        result = await probe(device);
      } catch (probeError) {
        result = { isOnline: false, responseTime: null, error: probeError.message };
      }

      const applied = await applySample(db, deviceId, {
        isOnline: !!result.isOnline,
        responseTime: result.responseTime || null,
        at: now
      });

      for (const event of applied.events) {
        if (event.type === 'incident_opened') {
          console.log(`[${new Date(now).toISOString()}] 故障事件打开: ${device.name} (${device.address}) 连续${applied.state.offlineStreak}次离线`);
        } else if (event.type === 'incident_recovered') {
          console.log(`[${new Date(now).toISOString()}] 故障事件恢复: ${device.name} (${device.address})`);
        }
      }
      console.log(`[${new Date(now).toISOString()}] ${device.name} (${device.address}): ${result.isOnline ? '在线' : '离线'}${result.responseTime ? ` (${result.responseTime}ms)` : ''} -> 状态: ${applied.state.status}`);

      return {
        deviceId,
        skipped: false,
        isOnline: !!result.isOnline,
        responseTime: result.responseTime || null,
        status: applied.state.status,
        events: applied.events
      };
    } catch (error) {
      console.error(`检查设备失败 (id=${deviceId}):`, error);
      return { deviceId, skipped: false, error: error.message };
    } finally {
      const entry = entries.get(deviceId);
      if (entry) {
        entry.lastCheckAt = now;
      }
      inFlight.delete(deviceId);
    }
  }

  async function tick(now = clock.now()) {
    await refreshDevices();
    const due = Array.from(entries.values()).filter(
      (entry) => isDue(entry, now) && !inFlight.has(entry.id)
    );
    return Promise.all(
      due.map((entry) =>
        runCheck(entry.id, now).catch((error) => ({ deviceId: entry.id, error: error.message }))
      )
    );
  }

  async function checkNow(deviceId = null) {
    const now = clock.now();
    if (deviceId !== null && deviceId !== undefined) {
      return [await runCheck(parseInt(deviceId, 10), now)];
    }
    await refreshDevices();
    return Promise.all(
      Array.from(entries.keys()).map((id) =>
        runCheck(id, now).catch((error) => ({ deviceId: id, error: error.message }))
      )
    );
  }

  function start() {
    if (started) return;
    started = true;
    console.log('启动设备监测调度器（按设备独立间隔调度）...');
    tickTimer = clock.setInterval(() => {
      tick().catch((error) => console.error('调度tick失败:', error));
    }, tickIntervalMs);
    startTimer = clock.setTimeout(() => {
      tick().catch((error) => console.error('首次检查失败:', error));
    }, 1000);
  }

  function stop() {
    started = false;
    if (tickTimer) {
      clock.clearInterval(tickTimer);
      tickTimer = null;
    }
    if (startTimer) {
      clock.clearTimeout(startTimer);
      startTimer = null;
    }
  }

  function isInFlight(deviceId) {
    return inFlight.has(deviceId);
  }

  return { start, stop, tick, checkNow, isInFlight, refreshDevices };
}

const defaultScheduler = createScheduler();

module.exports = {
  createScheduler,
  createDefaultClock,
  startScheduler: () => defaultScheduler.start(),
  stopScheduler: () => defaultScheduler.stop(),
  checkAllDevices: () => defaultScheduler.checkNow(),
  checkDeviceNow: (deviceId) => defaultScheduler.checkNow(deviceId)
};
