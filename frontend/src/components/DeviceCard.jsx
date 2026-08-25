import React, { useState } from 'react';
import { Monitor, Server, Wifi, Settings, Trash2, Clock, Activity, AlertTriangle } from 'lucide-react';

const STATUS_META = {
  pending: {
    text: '待确认',
    dot: 'bg-amber-400',
    badge: 'bg-amber-50 text-amber-700 border-amber-200',
    iconBox: 'bg-amber-100 text-amber-600'
  },
  faulting: {
    text: '故障中',
    dot: 'bg-red-500',
    badge: 'bg-red-50 text-red-700 border-red-200',
    iconBox: 'bg-red-100 text-red-600'
  },
  recovered: {
    text: '已恢复',
    dot: 'bg-green-500',
    badge: 'bg-green-50 text-green-700 border-green-200',
    iconBox: 'bg-green-100 text-green-600'
  }
};

export function formatDuration(ms) {
  if (ms == null) return '-';
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}小时${minutes}分`;
  if (minutes > 0) return `${minutes}分${seconds}秒`;
  return `${seconds}秒`;
}

export default function DeviceCard({ device, onEdit, onDelete }) {
  const [showMenu, setShowMenu] = useState(false);

  const isOnline = device.is_online === 1;
  const meta = STATUS_META[device.status] || STATUS_META.pending;
  const uptime = device.total_checks > 0
    ? ((device.online_checks || 0) / device.total_checks * 100).toFixed(1)
    : null;

  const getIcon = () => {
    if (device.type === 'tcp') return <Server size={24} />;
    if (device.address.includes('router') || device.address.includes('192.168')) return <Wifi size={24} />;
    return <Monitor size={24} />;
  };

  const formatTime = (isoString) => {
    if (!isoString) return '-';
    const date = new Date(isoString);
    return date.toLocaleString('zh-CN');
  };

  const getPendingHint = () => {
    if (device.status !== 'pending') return null;
    if (device.consecutive_offline > 0) return `连续离线 ${device.consecutive_offline}/3`;
    if (device.consecutive_online > 0) return `连续在线 ${device.consecutive_online}/2`;
    return '等待样本';
  };

  const renderLatestEvent = () => {
    if (!device.event_id) {
      return <span className="text-gray-400">暂无故障事件</span>;
    }
    if (!device.event_recovered_at) {
      return (
        <span className="text-red-600">
          故障开始于 {formatTime(device.event_started_at)}
        </span>
      );
    }
    return (
      <span className="text-gray-500">
        最近故障持续 {formatDuration(device.event_duration_ms)}（恢复于 {formatTime(device.event_recovered_at)}）
      </span>
    );
  };

  return (
    <div className="bg-white rounded-lg shadow-sm border border-gray-200 hover:shadow-md transition-shadow relative">
      <div className="p-4">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3">
            <div className={`p-2 rounded-lg ${meta.iconBox}`}>
              {getIcon()}
            </div>
            <div>
              <h4 className="font-medium text-gray-900">{device.name}</h4>
              <p className="text-sm text-gray-500">
                {device.address}
                {device.type === 'tcp' && <span className="ml-1 text-blue-500">:{device.port}</span>}
              </p>
            </div>
          </div>

          <div className="relative">
            <button
              onClick={() => setShowMenu(!showMenu)}
              className="p-1 hover:bg-gray-100 rounded transition-colors"
            >
              <Settings size={18} className="text-gray-400" />
            </button>

            {showMenu && (
              <div className="absolute right-0 mt-1 bg-white border rounded-lg shadow-lg py-1 z-10 min-w-[120px]">
                <button
                  onClick={() => { onEdit(device); setShowMenu(false); }}
                  className="w-full px-4 py-2 text-left text-sm hover:bg-gray-50 flex items-center gap-2"
                >
                  <Settings size={14} /> 编辑
                </button>
                <button
                  onClick={() => { onDelete(device); setShowMenu(false); }}
                  className="w-full px-4 py-2 text-left text-sm text-red-600 hover:bg-red-50 flex items-center gap-2"
                >
                  <Trash2 size={14} /> 删除
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3">
          <div className="flex items-center gap-2">
            <span className={`w-2.5 h-2.5 rounded-full ${meta.dot}`}></span>
            <span className={`text-xs px-2 py-0.5 rounded-full border ${meta.badge}`}>{meta.text}</span>
            {device.status === 'pending' && (
              <span className="text-xs text-gray-400">{getPendingHint()}</span>
            )}
          </div>

          {device.response_time && isOnline && (
            <div className="flex items-center gap-2">
              <Activity size={14} className="text-blue-500" />
              <span className="text-sm text-gray-600">{device.response_time}ms</span>
            </div>
          )}

          {uptime !== null && (
            <div className="flex items-center gap-2 col-span-2">
              <Clock size={14} className="text-purple-500" />
              <span className="text-sm text-gray-600">
                在线率: {uptime}%
              </span>
            </div>
          )}

          <div className="col-span-2 flex items-center gap-2 text-xs">
            <AlertTriangle size={13} className={device.event_id && !device.event_recovered_at ? 'text-red-500' : 'text-gray-300'} />
            {renderLatestEvent()}
          </div>

          <div className="col-span-2 text-xs text-gray-400">
            {device.last_check ? `上次检测: ${formatTime(device.last_check)}` : '等待检测...'}
          </div>
        </div>
      </div>
    </div>
  );
}
