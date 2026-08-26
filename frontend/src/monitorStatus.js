export const MONITOR_STATUS = {
  PENDING: 'pending',
  ONLINE: 'online',
  OFFLINE: 'offline'
};

export function getMonitorStatus(device) {
  return device?.monitor_status || MONITOR_STATUS.PENDING;
}

export function statusMeta(status) {
  switch (status) {
    case MONITOR_STATUS.ONLINE:
      return {
        label: '在线',
        dotClass: 'bg-green-500',
        badgeClass: 'bg-green-100 text-green-700',
        iconClass: 'bg-green-100 text-green-600',
        borderClass: 'border-green-300'
      };
    case MONITOR_STATUS.OFFLINE:
      return {
        label: '故障中',
        dotClass: 'bg-red-500',
        badgeClass: 'bg-red-100 text-red-700',
        iconClass: 'bg-red-100 text-red-600',
        borderClass: 'border-red-300'
      };
    case MONITOR_STATUS.PENDING:
    default:
      return {
        label: '待确认',
        dotClass: 'bg-amber-500',
        badgeClass: 'bg-amber-100 text-amber-700',
        iconClass: 'bg-amber-100 text-amber-600',
        borderClass: 'border-amber-300'
      };
  }
}

export function formatTime(isoString) {
  if (!isoString) return '-';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString('zh-CN');
}

export function formatDuration(ms) {
  if (ms === null || ms === undefined || Number.isNaN(ms)) return '-';
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  const parts = [];
  if (days > 0) parts.push(`${days}天`);
  if (hours > 0) parts.push(`${hours}小时`);
  if (minutes > 0) parts.push(`${minutes}分`);
  if (parts.length === 0 || secs > 0) parts.push(`${secs}秒`);
  return parts.join('');
}

export function ongoingDuration(startedAtIso, now = Date.now()) {
  if (!startedAtIso) return null;
  const start = new Date(startedAtIso).getTime();
  if (Number.isNaN(start)) return null;
  return now - start;
}
