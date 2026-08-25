import React, { useState } from 'react';
import { Monitor, Server, Wifi, Settings, Trash2, Clock, Activity, AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';

function formatTime(isoString) {
  if (!isoString) return '-';
  const date = new Date(isoString);
  return date.toLocaleString('zh-CN');
}

function formatDuration(seconds) {
  if (seconds == null) return '-';
  if (seconds < 60) return `${seconds}秒`;
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins < 60) return secs > 0 ? `${mins}分${secs}秒` : `${mins}分钟`;
  const hours = Math.floor(mins / 60);
  const remainMins = mins % 60;
  if (hours < 24) return remainMins > 0 ? `${hours}小时${remainMins}分` : `${hours}小时`;
  const days = Math.floor(hours / 24);
  return `${days}天${hours % 24}小时`;
}

function getStatusInfo(device) {
  const state = device.monitor_state || 'pending';
  if (state === 'fault') {
    return {
      label: '故障中',
      dotColor: 'bg-red-500',
      badgeClass: 'bg-red-50 text-red-700 border-red-200',
      icon: <AlertTriangle size={14} />,
      iconBg: 'bg-red-100 text-red-600'
    };
  }
  if (state === 'online') {
    return {
      label: '已恢复',
      dotColor: 'bg-green-500',
      badgeClass: 'bg-green-50 text-green-700 border-green-200',
      icon: <CheckCircle2 size={14} />,
      iconBg: 'bg-green-100 text-green-600'
    };
  }
  return {
    label: '待确认',
    dotColor: 'bg-amber-500',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',
    icon: <Loader2 size={14} />,
    iconBg: 'bg-amber-100 text-amber-600'
  };
}

export default function DeviceCard({ device, onEdit, onDelete, onCheck }) {
  const [showMenu, setShowMenu] = useState(false);
  const [checking, setChecking] = useState(false);

  const isOnline = device.is_online === 1;
  const uptime = device.total_checks > 0
    ? ((device.online_checks || 0) / device.total_checks * 100).toFixed(1)
    : null;

  const statusInfo = getStatusInfo(device);
  const hasEvent = device.event_id != null;
  const isEventOpen = device.event_status === 'open';

  const getIcon = () => {
    if (device.type === 'tcp') return <Server size={24} />;
    if (device.address.includes('router') || device.address.includes('192.168')) return <Wifi size={24} />;
    return <Monitor size={24} />;
  };

  const handleCheck = async (e) => {
    e.stopPropagation();
    if (checking || !onCheck) return;
    setChecking(true);
    try {
      await onCheck(device);
    } finally {
      setTimeout(() => setChecking(false), 1500);
    }
  };

  return (
    <div className="bg-white rounded-lg shadow-sm border border-gray-200 hover:shadow-md transition-shadow relative">
      <div className="p-4">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <div className={`p-2 rounded-lg flex-shrink-0 ${statusInfo.iconBg}`}>
              {getIcon()}
            </div>
            <div className="min-w-0">
              <h4 className="font-medium text-gray-900 truncate">{device.name}</h4>
              <p className="text-sm text-gray-500 truncate">
                {device.address}
                {device.type === 'tcp' && <span className="ml-1 text-blue-500">:{device.port}</span>}
              </p>
            </div>
          </div>

          <div className="relative flex-shrink-0">
            <button
              onClick={() => setShowMenu(!showMenu)}
              className="p-1 hover:bg-gray-100 rounded transition-colors"
            >
              <Settings size={18} className="text-gray-400" />
            </button>

            {showMenu && (
              <div className="absolute right-0 mt-1 bg-white border rounded-lg shadow-lg py-1 z-10 min-w-[120px]">
                {onCheck && (
                  <button
                    onClick={(e) => { handleCheck(e); setShowMenu(false); }}
                    disabled={checking}
                    className="w-full px-4 py-2 text-left text-sm hover:bg-gray-50 flex items-center gap-2 disabled:opacity-50"
                  >
                    <Activity size={14} /> 立即检查
                  </button>
                )}
                {onEdit && (
                  <button
                    onClick={() => { onEdit(device); setShowMenu(false); }}
                    className="w-full px-4 py-2 text-left text-sm hover:bg-gray-50 flex items-center gap-2"
                  >
                    <Settings size={14} /> 编辑
                  </button>
                )}
                {onDelete && (
                  <button
                    onClick={() => { onDelete(device); setShowMenu(false); }}
                    className="w-full px-4 py-2 text-left text-sm text-red-600 hover:bg-red-50 flex items-center gap-2"
                  >
                    <Trash2 size={14} /> 删除
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="mt-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-medium border ${statusInfo.badgeClass}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${statusInfo.dotColor} ${device.monitor_state === 'fault' ? 'animate-pulse' : ''}`}></span>
              {statusInfo.label}
            </span>
            {device.response_time != null && isOnline && (
              <div className="flex items-center gap-1 text-blue-500">
                <Activity size={14} />
                <span className="text-xs font-medium">{device.response_time}ms</span>
              </div>
            )}
          </div>

          {uptime !== null && (
            <div className="flex items-center gap-2">
              <Clock size={14} className="text-purple-500" />
              <span className="text-xs text-gray-600">在线率: {uptime}%</span>
              <span className="text-xs text-gray-400 ml-auto">{device.interval}秒/次</span>
            </div>
          )}

          {hasEvent && (
            <div className={`mt-2 p-2 rounded-md text-xs border ${
              isEventOpen
                ? 'bg-red-50 border-red-200 text-red-700'
                : 'bg-gray-50 border-gray-200 text-gray-600'
            }`}>
              <div className="flex items-center gap-1.5 font-medium mb-1">
                {isEventOpen ? <AlertTriangle size={12} /> : <CheckCircle2 size={12} />}
                {isEventOpen ? '当前故障' : '最近故障'}
              </div>
              <div className="space-y-0.5 text-gray-600">
                <div>开始: {formatTime(device.event_started_at)}</div>
                {isEventOpen ? (
                  <div>确认: {formatTime(device.event_confirmed_at)}</div>
                ) : (
                  <>
                    <div>恢复: {formatTime(device.event_recovered_at)}</div>
                    <div>持续: {formatDuration(device.event_duration_seconds)}</div>
                  </>
                )}
              </div>
            </div>
          )}

          <div className="text-xs text-gray-400 pt-1">
            {device.last_check ? `上次检测: ${formatTime(device.last_check)}` : '等待检测...'}
          </div>
        </div>
      </div>
    </div>
  );
}
