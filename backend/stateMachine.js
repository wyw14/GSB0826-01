/**
 * 故障状态机（纯函数，不依赖时钟与数据库）。
 * 所有时间均由调用方传入，便于使用假时钟做确定性测试。
 *
 * 规则：
 * - 连续 3 次离线样本 -> 确认故障，打开一个故障事件（status: faulting）
 * - 连续 2 次在线样本 -> 确认恢复，关闭未恢复事件（status: recovered）
 * - 样本不足 / 首次检查 -> status: pending（待确认）
 * - 同一设备最多一个未恢复事件；已恢复后的重复在线样本不再产生关闭动作
 */

const OFFLINE_THRESHOLD = 3;
const ONLINE_THRESHOLD = 2;

const STATUS = {
  PENDING: 'pending',
  FAULTING: 'faulting',
  RECOVERED: 'recovered'
};

function createInitialState() {
  return {
    status: STATUS.PENDING,
    consecutiveOffline: 0,
    consecutiveOnline: 0,
    streakStartedAt: null, // 当前离线 streak 首个样本时间（作为事件开始时间）
    openEvent: null        // { id, startedAt }，id 可能为空（尚未落库时由持久层回填）
  };
}

/**
 * @param {object} state 当前状态（不会被修改）
 * @param {{isOnline: boolean}} sample 一次探测样本
 * @param {string} nowIso 本次样本时间（ISO 字符串）
 * @returns {{state: object, actions: Array}} 新状态与需要持久化的动作
 */
function applySample(state, sample, nowIso) {
  const next = {
    ...state,
    openEvent: state.openEvent ? { ...state.openEvent } : null
  };
  const actions = [];

  if (sample.isOnline) {
    next.consecutiveOnline += 1;
    next.consecutiveOffline = 0;
    next.streakStartedAt = null;

    if (next.openEvent && next.consecutiveOnline >= ONLINE_THRESHOLD) {
      // 确认恢复：关闭唯一未恢复事件
      actions.push({
        type: 'close_event',
        eventId: next.openEvent.id,
        recoveredAt: nowIso,
        durationMs: Math.max(0, Date.parse(nowIso) - Date.parse(next.openEvent.startedAt))
      });
      next.openEvent = null;
      next.status = STATUS.RECOVERED;
    } else if (!next.openEvent && next.status !== STATUS.RECOVERED && next.consecutiveOnline >= ONLINE_THRESHOLD) {
      // 无未恢复事件但已确认在线（如启动后连续在线），直接进入已恢复
      next.status = STATUS.RECOVERED;
    }
    // 已恢复后的重复在线样本：无动作（避免重复恢复）
  } else {
    next.consecutiveOffline += 1;
    next.consecutiveOnline = 0;
    if (next.consecutiveOffline === 1) {
      next.streakStartedAt = nowIso;
    }

    if (!next.openEvent && next.consecutiveOffline >= OFFLINE_THRESHOLD) {
      // 确认故障：打开事件，开始时间为该 streak 首个离线样本时间
      next.openEvent = { id: null, startedAt: next.streakStartedAt };
      actions.push({
        type: 'open_event',
        startedAt: next.streakStartedAt,
        confirmedAt: nowIso
      });
      next.status = STATUS.FAULTING;
    }
    // 已有未恢复事件时的继续离线：无动作（保证最多一个未恢复事件）
  }

  return { state: next, actions };
}

module.exports = {
  OFFLINE_THRESHOLD,
  ONLINE_THRESHOLD,
  STATUS,
  createInitialState,
  applySample
};
