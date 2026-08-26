const { all, run, get } = require('./database');
const { checkDevice: defaultProbe } = require('./probes');
const stateMachine = require('./stateMachine');
const faultRepo = require('./faultRepository');

function createScheduler(probeFn) {
  const probe = probeFn || defaultProbe;
  const timers = new Map();
  const inFlight = new Set();
  const deviceLocks = new Map();

  function withDeviceLock(deviceId, fn) {
    if (!deviceLocks.has(deviceId)) {
      deviceLocks.set(deviceId, Promise.resolve());
    }
    const prev = deviceLocks.get(deviceId);
    let release;
    const next = new Promise((resolve) => { release = resolve; });
    deviceLocks.set(deviceId, prev.then(() => next));
    return prev.then(async () => {
      try {
        return await fn();
      } finally {
        release();
      }
    });
  }

  async function saveRawSample(deviceId, isOnline, responseTime, checkTime) {
    await run(
      `INSERT INTO device_status (device_id, is_online, response_time, last_check)
       VALUES (?, ?, ?, ?)`,
      [deviceId, isOnline ? 1 : 0, responseTime, checkTime]
    );
  }

  async function updateDeviceStats(deviceId, isOnline, responseTime, checkTime) {
    const existing = await get('SELECT * FROM device_stats WHERE device_id = ?', [deviceId]);
    const onlineIncrement = isOnline ? 1 : 0;
    const now = checkTime;

    if (existing) {
      const lastOnline = isOnline ? now : existing.last_online_time;
      const lastOffline = !isOnline ? now : existing.last_offline_time;
      await run(
        `UPDATE device_stats
         SET total_checks = total_checks + 1,
             online_checks = online_checks + ?,
             total_response_time = total_response_time + COALESCE(?, 0),
             last_online_time = ?,
             last_offline_time = ?
         WHERE device_id = ?`,
        [onlineIncrement, responseTime, lastOnline, lastOffline, deviceId]
      );
    } else {
      await run(
        `INSERT INTO device_stats
          (device_id, total_checks, online_checks, total_response_time,
           last_online_time, last_offline_time,
           consecutive_offline, consecutive_online, monitor_state, streak_started_at, open_event_id)
         VALUES (?, 1, ?, ?, ?, ?, 0, 0, 'pending', NULL, NULL)`,
        [deviceId, onlineIncrement, responseTime || 0, isOnline ? now : null, !isOnline ? now : null]
      );
    }
  }

  async function processSample(deviceId, isOnline, responseTime, checkTime) {
    await saveRawSample(deviceId, isOnline, responseTime, checkTime);

    return withDeviceLock(deviceId, async () => {
      await updateDeviceStats(deviceId, isOnline, responseTime, checkTime);

      let monitorState = await faultRepo.getMonitorState(deviceId);
      if (!monitorState) {
        monitorState = stateMachine.createInitialState();
      }

      const { state: nextState, event } = stateMachine.transition(monitorState, isOnline, checkTime);

      if (event && event.action === 'open') {
        const eventId = await faultRepo.openFaultEvent(deviceId, event.startedAt, event.confirmedAt);
        nextState.openEventId = eventId;
        console.log(`[故障事件] 设备 ${deviceId} 故障已确认，事件 #${eventId} 开启`);
      } else if (event && event.action === 'close') {
        if (nextState.openEventId) {
          await faultRepo.closeFaultEvent(nextState.openEventId, event.recoveredAt);
          console.log(`[故障事件] 设备 ${deviceId} 已恢复，事件 #${nextState.openEventId} 关闭`);
          nextState.openEventId = null;
        }
      }

      await faultRepo.saveMonitorState(deviceId, nextState);
      return { state: nextState, event };
    });
  }

  async function runCheck(deviceId) {
    if (inFlight.has(deviceId)) {
      return { skipped: true, reason: 'in-flight' };
    }
    inFlight.add(deviceId);

    try {
      const device = await get('SELECT * FROM devices WHERE id = ?', [deviceId]);
      if (!device) {
        return { skipped: true, reason: 'not-found' };
      }

      const result = await probe(device);
      const checkTime = result.checkTime || new Date().toISOString();
      const outcome = await processSample(deviceId, result.isOnline, result.responseTime, checkTime);
      console.log(
        `[${checkTime}] ${device.name} (${device.address}): ${result.isOnline ? '在线' : '离线'}` +
        `${result.responseTime ? ` (${result.responseTime}ms)` : ''} [${outcome.state.state}]`
      );
      return { skipped: false, result, outcome };
    } catch (error) {
      console.error(`检查设备失败 id=${deviceId}:`, error);
      const checkTime = new Date().toISOString();
      const outcome = await processSample(deviceId, false, null, checkTime);
      return { skipped: false, result: { isOnline: false, responseTime: null, checkTime }, outcome, error };
    } finally {
      inFlight.delete(deviceId);
    }
  }

  function startDeviceSchedule(device) {
    stopDeviceSchedule(device.id);
    const intervalMs = Math.max(1, Number(device.interval) || 60) * 1000;
    const timer = setInterval(() => {
      runCheck(device.id).catch((err) => {
        console.error(`定时检查设备 ${device.id} 失败:`, err);
      });
    }, intervalMs);
    timers.set(device.id, timer);
  }

  function stopDeviceSchedule(deviceId) {
    const existing = timers.get(deviceId);
    if (existing) {
      clearInterval(existing);
      timers.delete(deviceId);
    }
  }

  async function checkAllDevices() {
    const devices = await all('SELECT id FROM devices');
    const results = await Promise.all(
      devices.map((d) => runCheck(d.id))
    );
    const skipped = results.filter((r) => r.skipped).length;
    const checked = results.length - skipped;
    return { total: results.length, checked, skipped };
  }

  async function startScheduler() {
    console.log('启动设备监测调度器（按设备独立间隔）...');
    const devices = await all('SELECT * FROM devices');
    for (const device of devices) {
      startDeviceSchedule(device);
      setTimeout(() => {
        runCheck(device.id).catch((err) => {
          console.error(`首次检查设备 ${device.id} 失败:`, err);
        });
      }, 500 + device.id * 200);
    }
    console.log(`已为 ${devices.length} 台设备启动独立监测调度`);
  }

  function stopScheduler() {
    for (const [deviceId, timer] of timers.entries()) {
      clearInterval(timer);
    }
    timers.clear();
    inFlight.clear();
    console.log('调度器已停止');
  }

  function isChecking(deviceId) {
    return inFlight.has(deviceId);
  }

  function getScheduledDeviceIds() {
    return Array.from(timers.keys());
  }

  return {
    runCheck,
    processSample,
    startDeviceSchedule,
    stopDeviceSchedule,
    checkAllDevices,
    startScheduler,
    stopScheduler,
    isChecking,
    getScheduledDeviceIds
  };
}

const defaultScheduler = createScheduler();

module.exports = {
  createScheduler,
  startScheduler: defaultScheduler.startScheduler,
  stopScheduler: defaultScheduler.stopScheduler,
  checkAllDevices: defaultScheduler.checkAllDevices,
  runCheck: defaultScheduler.runCheck,
  processSample: defaultScheduler.processSample,
  startDeviceSchedule: defaultScheduler.startDeviceSchedule,
  stopDeviceSchedule: defaultScheduler.stopDeviceSchedule,
  isChecking: defaultScheduler.isChecking
};
