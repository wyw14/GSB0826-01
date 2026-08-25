/**
 * 故障状态机（纯函数，零依赖，可确定性测试）
 *
 * 职责：仅根据「当前持久化状态 + 一次探测样本」推导出下一个状态与需要执行的事件动作。
 * 不做任何 I/O、不读时钟。所有时间戳由调用方以 `now` 传入，便于假时钟测试。
 *
 * 确认规则：
 *   - 连续 OFFLINE_THRESHOLD(3) 次离线 -> 确认故障，打开事件
 *   - 连续 ONLINE_THRESHOLD(2)  次在线 -> 确认恢复，关闭事件
 *   - 首次检查或样本不足     -> 待确认(pending)
 *
 * 确认状态(confirmed_status)取值：
 *   'pending'   待确认
 *   'faulted'   故障中（存在未恢复事件）
 *   'recovered' 已恢复 / 正常已确认在线
 */

const OFFLINE_THRESHOLD = 3;
const ONLINE_THRESHOLD = 2;

/**
 * @typedef {Object} FaultState
 * @property {string} confirmedStatus            'pending' | 'faulted' | 'recovered'
 * @property {number} consecutiveOffline         连续离线次数
 * @property {number} consecutiveOnline          连续在线次数
 * @property {?string} offlineStreakStartedAt    当前离线连击首个样本时间（无则 null）
 */

/**
 * 返回设备的初始状态（首次检查前）。
 * @returns {FaultState}
 */
function initialState() {
  return {
    confirmedStatus: 'pending',
    consecutiveOffline: 0,
    consecutiveOnline: 0,
    offlineStreakStartedAt: null,
  };
}

/**
 * 推导下一状态。
 *
 * @param {FaultState} state  当前状态
 * @param {{ isOnline: boolean }} sample 探测样本
 * @param {string} now ISO 时间戳（由调用方提供，便于假时钟测试）
 * @param {{ offlineThreshold?: number, onlineThreshold?: number }} [options]
 * @returns {{ state: FaultState, action: { type: 'none'|'open'|'close', startedAt?: string, confirmedAt?: string, recoveredAt?: string } }}
 */
function transition(state, sample, now, options = {}) {
  const offlineThreshold = options.offlineThreshold ?? OFFLINE_THRESHOLD;
  const onlineThreshold = options.onlineThreshold ?? ONLINE_THRESHOLD;

  const prev = { ...initialState(), ...state };
  const next = { ...prev };
  let action = { type: 'none' };

  if (sample.isOnline) {
    next.consecutiveOnline = prev.consecutiveOnline + 1;
    next.consecutiveOffline = 0;
    next.offlineStreakStartedAt = null;

    if (next.consecutiveOnline >= onlineThreshold) {
      // 达到在线阈值：若此前处于故障中则关闭事件，否则确认为正常
      if (prev.confirmedStatus === 'faulted') {
        action = { type: 'close', recoveredAt: now };
      }
      next.confirmedStatus = 'recovered';
    }
    // 未达到阈值时保持既有确认状态（pending 仍为 pending，faulted 仍为 faulted）
  } else {
    next.consecutiveOffline = prev.consecutiveOffline + 1;
    next.consecutiveOnline = 0;
    // 记录连击起点（本次是连击的第一次离线）
    next.offlineStreakStartedAt =
      prev.consecutiveOffline === 0 ? now : prev.offlineStreakStartedAt;

    if (next.consecutiveOffline >= offlineThreshold && prev.confirmedStatus !== 'faulted') {
      // 达到离线阈值：确认故障并打开事件
      next.confirmedStatus = 'faulted';
      action = {
        type: 'open',
        startedAt: next.offlineStreakStartedAt,
        confirmedAt: now,
      };
    }
    // 未达到阈值时保持既有确认状态
  }

  return { state: next, action };
}

module.exports = {
  OFFLINE_THRESHOLD,
  ONLINE_THRESHOLD,
  initialState,
  transition,
};
