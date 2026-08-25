/**
 * 故障持久化层
 *
 * 职责：把「一次探测样本」原子地落库——
 *   1. 保留原始检查样本 (device_status)
 *   2. 累计统计 (device_stats 的 total/online/response 及在线/离线时间)
 *   3. 推进故障状态机的连续计数与确认状态 (device_stats 的 fault 列)
 *   4. 按状态机动作打开/关闭故障事件 (fault_events)
 *
 * 所有写操作在单个事务内完成，服务重启后连续计数与未恢复事件都可从库中恢复。
 * 通过工厂函数注入 db helper，便于用内存库做确定性测试。
 */

const stateMachine = require('./fault-state-machine');

function createFaultStore(dbHelpers, options = {}) {
  const { run, get } = dbHelpers;
  const smOptions = {
    offlineThreshold: options.offlineThreshold,
    onlineThreshold: options.onlineThreshold,
  };

  // 写串行化队列：SQLite 单连接不支持并发/嵌套事务。
  // 各设备探测可并行发起，但落库事务在此串行执行，保证一致性。
  let writeChain = Promise.resolve();
  function serialize(fn) {
    const result = writeChain.then(fn, fn);
    // 无论成败都推进队列，但不吞掉错误
    writeChain = result.then(() => {}, () => {});
    return result;
  }

  async function withTransaction(fn) {
    return serialize(async () => {
      await run('BEGIN IMMEDIATE');
      try {
        const result = await fn();
        await run('COMMIT');
        return result;
      } catch (err) {
        try { await run('ROLLBACK'); } catch (_) { /* ignore */ }
        throw err;
      }
    });
  }

  /** 读取（或初始化）设备的故障状态。 */
  async function loadState(deviceId) {
    const row = await get('SELECT * FROM device_stats WHERE device_id = ?', [deviceId]);
    if (!row) {
      return { exists: false, ...stateMachine.initialState() };
    }
    return {
      exists: true,
      confirmedStatus: row.confirmed_status || 'pending',
      consecutiveOffline: row.consecutive_offline || 0,
      consecutiveOnline: row.consecutive_online || 0,
      offlineStreakStartedAt: row.offline_streak_started_at || null,
    };
  }

  /**
   * 记录一次探测结果并推进状态机。
   *
   * @param {number} deviceId
   * @param {{ isOnline: boolean, responseTime: ?number }} sample
   * @param {string} now ISO 时间戳（调用方注入，支持假时钟）
   * @param {?string} nextCheckAt 下次到期时间（ISO），用于独立调度
   * @returns {Promise<{ confirmedStatus: string, action: object }>}
   */
  async function recordSample(deviceId, sample, now, nextCheckAt = null) {
    return withTransaction(async () => {
      const prev = await loadState(deviceId);
      const { state, action } = stateMachine.transition(
        prev,
        { isOnline: sample.isOnline },
        now,
        smOptions
      );

      const onlineValue = sample.isOnline ? 1 : 0;
      const responseTime = sample.responseTime ?? null;

      // 1) 保留原始样本
      await run(
        `INSERT INTO device_status (device_id, is_online, response_time, last_check)
         VALUES (?, ?, ?, ?)`,
        [deviceId, onlineValue, responseTime, now]
      );

      // 2) + 3) 累计统计与故障状态
      if (prev.exists) {
        await run(
          `UPDATE device_stats
             SET total_checks = total_checks + 1,
                 online_checks = online_checks + ?,
                 total_response_time = total_response_time + COALESCE(?, 0),
                 last_online_time = CASE WHEN ? = 1 THEN ? ELSE last_online_time END,
                 last_offline_time = CASE WHEN ? = 0 THEN ? ELSE last_offline_time END,
                 confirmed_status = ?,
                 consecutive_offline = ?,
                 consecutive_online = ?,
                 offline_streak_started_at = ?,
                 next_check_at = ?
           WHERE device_id = ?`,
          [
            onlineValue,
            responseTime,
            onlineValue, now,
            onlineValue, now,
            state.confirmedStatus,
            state.consecutiveOffline,
            state.consecutiveOnline,
            state.offlineStreakStartedAt,
            nextCheckAt,
            deviceId,
          ]
        );
      } else {
        await run(
          `INSERT INTO device_stats
             (device_id, total_checks, online_checks, total_response_time,
              last_online_time, last_offline_time,
              confirmed_status, consecutive_offline, consecutive_online,
              offline_streak_started_at, next_check_at)
           VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            deviceId,
            onlineValue,
            responseTime || 0,
            sample.isOnline ? now : null,
            !sample.isOnline ? now : null,
            state.confirmedStatus,
            state.consecutiveOffline,
            state.consecutiveOnline,
            state.offlineStreakStartedAt,
            nextCheckAt,
          ]
        );
      }

      // 4) 事件打开/关闭
      if (action.type === 'open') {
        // 依赖 uniq_fault_events_open 保证每台设备至多一个未恢复事件；
        // 若已存在 open 事件则跳过（幂等，防止重复恢复/重复打开竞态）。
        const existingOpen = await get(
          `SELECT id FROM fault_events WHERE device_id = ? AND status = 'open'`,
          [deviceId]
        );
        if (!existingOpen) {
          await run(
            `INSERT INTO fault_events (device_id, started_at, confirmed_at, status)
             VALUES (?, ?, ?, 'open')`,
            [deviceId, action.startedAt, action.confirmedAt]
          );
        }
      } else if (action.type === 'close') {
        const openEvent = await get(
          `SELECT id, started_at FROM fault_events WHERE device_id = ? AND status = 'open'`,
          [deviceId]
        );
        if (openEvent) {
          // 持续时长从「第一次离线」(started_at) 算到恢复时间，
          // 涵盖确认前的离线样本间隔。
          const durationMs =
            new Date(action.recoveredAt).getTime() -
            new Date(openEvent.started_at).getTime();
          await run(
            `UPDATE fault_events
               SET recovered_at = ?, duration_ms = ?, status = 'closed'
             WHERE id = ?`,
            [action.recoveredAt, durationMs, openEvent.id]
          );
        }
      }

      return { confirmedStatus: state.confirmedStatus, action };
    });
  }

  // 读取现有时间戳（用于在线时保留上一次离线时间，反之亦然）— 现已在 SQL 内用 CASE 处理

  /** 查询设备的当前未恢复事件（若有）。 */
  function getOpenEvent(deviceId) {
    return get(
      `SELECT * FROM fault_events WHERE device_id = ? AND status = 'open'`,
      [deviceId]
    );
  }

  return { recordSample, loadState, getOpenEvent, withTransaction };
}

module.exports = { createFaultStore };
