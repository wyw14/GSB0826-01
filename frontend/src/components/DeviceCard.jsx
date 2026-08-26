import React, { useState } from 'react';
import { Monitor, Server, Wifi, Settings, Trash2, Clock, Activity, RefreshCw, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { getMonitorStatus, statusMeta, formatTime, formatDuration, ongoingDuration } from '../monitorStatus';

export default function DeviceCard({ device, onEdit, onDelete, onCheck, checking = false }) {
  const [showMenu, setShowMenu] = useState(false);

  const status = getMonitorStatus(device);
  const meta = statusMeta(status);
  const isOnline = status === 'online';

  const uptime = device.total_checks > 0
    ? ((device.online_checks || 0) / device.total_checks * 100).toFixed(1)
    : null;

  const hasOpenIncident = device.incident_status === 'open';
  const hasRecoveredIncident = device.incident_id && device.incident_status === 'recovered';

  const getIcon = () => {
    if (device.type === 'tcp') return <Server size={24} />;
    if (device.address.includes('router') || device.address.includes('192.168')) return <Wifi size={24} />;
    return <Monitor size={24} />;
  };

  return (
    <div className="bg-white rounded-lg shadow-sm border border-gray-200 hover:shadow-md transition-shadow relative">
      <div className="p-4">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3">
            <div className={`p-2 rounded-lg ${meta.iconClass}`}>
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
                {onCheck && (
                  <button
                    onClick={() => { onCheck(device); setShowMenu(false); }}
                    disabled={checking}
                    className="w-full px-4 py-2 text-left text-sm hover:bg-gray-50 flex items-center gap-2 disabled:opacity-50"
                  >
                    <RefreshCw size={14} className={checking ? 'animate-spin' : ''} /> 立即检查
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

        <div className="mt-4 grid grid-cols-2 gap-3">
          <div className="flex items-center gap-2">
            <span className={`w-2.5 h-2.5 rounded-full ${meta.dotClass}`}></span>
            <span className={`text-sm font-medium px-2 py-0.5 rounded-full ${meta.badgeClass}`}>
              {meta.label}
            </span>
          </div>

          {device.response_time && isOnline && (
            <div className="flex items-center gap-2">
              <Activity size={14} className="text-blue-500" />
              <span className="text-sm text-gray-600">{device.response_time}ms</span>
            </div>
          )}

          {status === 'pending' && (
            <div className="flex items-center gap-2 text-xs text-amber-600">
              <Clock size={14} />
              <span>
                {device.offline_streak > 0
                  ? `连续${device.offline_streak}次离线，待确认`
                  : device.online_streak > 0
                    ? `连续${device.online_streak}次在线，待确认`
                    : '样本不足，待确认'}
              </span>
            </div>
          )}

          {hasOpenIncident && (
            <div className="col-span-2 bg-red-50 border border-red-100 rounded-md p-2 text-xs text-red-700 space-y-1">
              <div className="flex items-center gap-1.5 font-medium">
                <AlertTriangle size={14} />
                <span>
                  故障已持续 {formatDuration(ongoingDuration(device.incident_started_at))}
                </span>
              </div>
              <div>开始: {formatTime(device.incident_started_at)}</div>
              <div>确认: {formatTime(device.incident_confirmed_at)}</div>
            </div>
          )}

          {hasRecoveredIncident && (
            <div className="col-span-2 bg-gray-50 border border-gray-100 rounded-md p-2 text-xs text-gray-600 space-y-1">
              <div className="flex items-center gap-1.5 font-medium text-green-700">
                <CheckCircle2 size={14} />
                <span>最近故障已恢复（持续 {formatDuration(device.incident_duration_ms)}）</span>
              </div>
              <div>恢复: {formatTime(device.incident_recovered_at)}</div>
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

          <div className="col-span-2 text-xs text-gray-400">
            {device.last_check ? `上次检测: ${formatTime(device.last_check)}` : '等待检测...'}
            <span className="ml-2">每{device.interval}秒</span>
          </div>
        </div>
      </div>
    </div>
  );
}
