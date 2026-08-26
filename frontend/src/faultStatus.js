// 统一的故障确认状态展示逻辑，供设备卡片、拓扑视图、统计卡共用，
// 保证同一设备在各视图的「待确认 / 故障中 / 已恢复」显示一致。

/**
 * 根据设备记录返回统一的确认状态标识。
 * 取值：'pending' | 'faulted' | 'recovered'
 * 首次检查或样本不足时后端置为 'pending'。
 */
export function getConfirmedStatus(device) {
  return device?.confirmed_status || 'pending';
}

/** 状态对应的中文标签、配色与说明，集中定义避免各处不一致。 */
export const STATUS_META = {
  pending: {
    label: '待确认',
    badgeCls: 'bg-amber-100 text-amber-700',
    dotCls: 'bg-amber-400',
    borderCls: 'border-amber-300',
    iconCls: 'bg-amber-100 text-amber-600',
    textCls: 'text-amber-700',
  },
  faulted: {
    label: '故障中',
    badgeCls: 'bg-red-100 text-red-700',
    dotCls: 'bg-red-500',
    borderCls: 'border-red-300',
    iconCls: 'bg-red-100 text-red-600',
    textCls: 'text-red-700',
  },
  recovered: {
    label: '已恢复',
    badgeCls: 'bg-green-100 text-green-700',
    dotCls: 'bg-green-500',
    borderCls: 'border-green-300',
    iconCls: 'bg-green-100 text-green-600',
    textCls: 'text-green-700',
  },
};

export function getStatusMeta(device) {
  return STATUS_META[getConfirmedStatus(device)] || STATUS_META.pending;
}

/**
 * 最近一次探测的原始结果（与确认状态相互独立，单独展示避免混淆）。
 * 返回 { label, dotCls, textCls } 或在无样本时返回“未检测”。
 */
export function getLastProbeResult(device) {
  if (device?.is_online === 1) {
    return { label: '在线', dotCls: 'bg-green-500', textCls: 'text-gray-600' };
  }
  if (device?.is_online === 0) {
    return { label: '离线', dotCls: 'bg-red-500', textCls: 'text-gray-600' };
  }
  return { label: '未检测', dotCls: 'bg-gray-400', textCls: 'text-gray-400' };
}

/** 是否存在可展示的最近一次已恢复事件。 */
export function hasLastRecoveredEvent(device) {
  return !!(device && device.last_recovered_at);
}

export function formatTime(isoString) {
  if (!isoString) return '-';
  return new Date(isoString).toLocaleString('zh-CN');
}

export function formatDuration(ms) {
  if (ms === null || ms === undefined) return '-';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  const rs = s % 60;
  if (m < 60) return `${m} 分 ${rs} 秒`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return `${h} 时 ${rm} 分`;
}
