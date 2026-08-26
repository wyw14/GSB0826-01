/**
 * 持久化层：负责把探测样本、状态迁移结果和故障事件写入 SQLite。
 * 状态迁移本身由 stateMachine（纯函数）完成，本模块只处理读写。
 * 同一设备的样本处理通过 Promise 链串行化，避免并发写导致计数错乱。
 */
const { run, get, all } = require('./database');
const { applySample, createInitialState } = require('./stateMachine');

const deviceChains = new Map(); // deviceId -> Promise（每设备串行队列）

async function loadState(deviceId) {
  let row = await get('SELECT * FROM device_state WHERE device_id = ?', [deviceId]);
  if (!row) {
    await run('INSERT OR IGNORE INTO device_state (device_id) VALUES (?)', [deviceId]);
    row = await get('SELECT * FROM device_state WHERE device_id = ?', [deviceId]);
  }
  const openEvent = await get(
    'SELECT id, started_at FROM fault_events WHERE device_id = ? AND recovered_at IS NULL',
    [deviceId]
  );
  const base = createInitialState();
  return {
    ...base,
    status: row.status,
    consecutiveOffline: row.consecutive_offline,
    consecutiveOnline: row.consecutive_online,
    streakStartedAt: row.streak_started_at,
    openEvent: openEvent ? { id: openEvent.id, startedAt: openEvent.started_at } : null
  };
}

async function persistState(deviceId, state, nowIso) {
  await run(`
    UPDATE device_state
    SET status = ?, consecutive_offline = ?, consecutive_online = ?, streak_started_at = ?, updated_at = ?
    WHERE device_id = ?
  `, [state.status, state.consecutiveOffline, state.consecutiveOnline, state.streakStartedAt, nowIso, deviceId]);
}

async function applyActions(deviceId, state, actions) {
  for (const action of actions) {
    if (action.type === 'open_event') {
      const result = await run(`
        INSERT INTO fault_events (device_id, started_at, confirmed_at)
        VALUES (?, ?, ?)
      `, [deviceId, action.startedAt, action.confirmedAt]);
      if (state.openEvent) {
        state.openEvent.id = result.lastID;
      }
    } else if (action.type === 'close_event' && action.eventId != null) {
      await run(`
        UPDATE fault_events
        SET recovered_at = ?, duration_ms = ?
        WHERE id = ? AND recovered_at IS NULL
      `, [action.recoveredAt, action.durationMs, action.eventId]);
    }
  }
}

async function saveRawSample(deviceId, isOnline, responseTime, nowIso) {
  const onlineValue = isOnline ? 1 : 0;
  const onlineIncrement = isOnline ? 1 : 0;

  await run(`
    INSERT INTO device_status (device_id, is_online, response_time, last_check)
    VALUES (?, ?, ?, ?)
  `, [deviceId, onlineValue, responseTime, nowIso]);

  const existingStats = await get('SELECT * FROM device_stats WHERE device_id = ?', [deviceId]);

  if (existingStats) {
    const lastOnline = isOnline ? nowIso : existingStats.last_online_time;
    const lastOffline = !isOnline ? nowIso : existingStats.last_offline_time;

    await run(`
      UPDATE device_stats
      SET total_checks = total_checks + 1,
          online_checks = online_checks + ?,
          total_response_time = total_response_time + COALESCE(?, 0),
          last_online_time = ?,
          last_offline_time = ?
      WHERE device_id = ?
    `, [onlineIncrement, responseTime, lastOnline, lastOffline, deviceId]);
  } else {
    await run(`
      INSERT INTO device_stats (device_id, total_checks, online_checks, total_response_time, last_online_time, last_offline_time)
      VALUES (?, 1, ?, ?, ?, ?)
    `, [deviceId, onlineIncrement, responseTime || 0, isOnline ? nowIso : null, isOnline ? null : nowIso]);
  }
}

async function recordSampleInternal(deviceId, sample) {
  const nowIso = sample.checkTime || new Date().toISOString();

  // 原始样本与统计数据始终保留
  await saveRawSample(deviceId, sample.isOnline, sample.responseTime, nowIso);

  // 从库中读取最新状态 -> 纯函数迁移 -> 落库
  const state = await loadState(deviceId);
  const { state: nextState, actions } = applySample(state, sample, nowIso);
  await applyActions(deviceId, nextState, actions);
  await persistState(deviceId, nextState, nowIso);

  return nextState;
}

/**
 * 记录一次探测样本。同一设备的调用会被串行化。
 * @param {number} deviceId
 * @param {{isOnline: boolean, responseTime: number|null, checkTime?: string}} sample
 */
function recordSample(deviceId, sample) {
  const prev = deviceChains.get(deviceId) || Promise.resolve();
  const task = prev.then(() => recordSampleInternal(deviceId, sample));
  // 队列中保存吞错版本，避免一次失败阻塞后续样本
  deviceChains.set(deviceId, task.catch(() => {}));
  return task;
}

/** 设备删除时清理内存队列 */
function clearDevice(deviceId) {
  deviceChains.delete(deviceId);
}

function getOpenEvent(deviceId) {
  return get(`
    SELECT fe.*, d.name AS device_name, d.address AS device_address
    FROM fault_events fe
    JOIN devices d ON d.id = fe.device_id
    WHERE fe.device_id = ? AND fe.recovered_at IS NULL
  `, [deviceId]);
}

function getCurrentEvents() {
  return all(`
    SELECT fe.*, d.name AS device_name, d.address AS device_address
    FROM fault_events fe
    JOIN devices d ON d.id = fe.device_id
    WHERE fe.recovered_at IS NULL
    ORDER BY fe.started_at DESC
  `);
}

function getEventHistory({ deviceId = null, limit = 50 } = {}) {
  const params = [];
  let where = 'WHERE fe.recovered_at IS NOT NULL';
  if (deviceId != null) {
    where += ' AND fe.device_id = ?';
    params.push(deviceId);
  }
  params.push(limit);
  return all(`
    SELECT fe.*, d.name AS device_name, d.address AS device_address
    FROM fault_events fe
    JOIN devices d ON d.id = fe.device_id
    ${where}
    ORDER BY fe.recovered_at DESC
    LIMIT ?
  `, params);
}

module.exports = {
  recordSample,
  loadState,
  clearDevice,
  getOpenEvent,
  getCurrentEvents,
  getEventHistory
};
