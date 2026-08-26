import React, { useState } from 'react';
import { Monitor, Server, Wifi, Settings, Trash2, Clock, Activity, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { getConfirmedStatus, getStatusMeta, getLastProbeResult, hasLastRecoveredEvent, formatTime, formatDuration } from '../faultStatus';

export default function DeviceCard({ device, onEdit, onDelete }) {
  const [showMenu, setShowMenu] = useState(false);

  const isOnline = device.is_online === 1;
  const uptime = device.total_checks > 0 
    ? ((device.online_checks || 0) / device.total_checks * 100).toFixed(1) 
    : null;

  // 确认状态：故障事件机制的对外呈现（待确认 / 故障中 / 已恢复），与拓扑/统计卡统一。
  // 卡片的徽标、图标底色、状态圆点与状态文字都以「确认状态」为准，避免与下方读数矛盾。
  const confirmed = getConfirmedStatus(device);
  const statusMeta = getStatusMeta(device);
  // 最近一次探测的原始结果，作为独立字段展示，不参与上面的确认状态呈现。
  const lastProbe = getLastProbeResult(device);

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
            <div className={`p-2 rounded-lg ${statusMeta.iconCls}`}>
              {getIcon()}
            </div>
            <div>
              <h4 className="font-medium text-gray-900">{device.name}</h4>
              <p className="text-sm text-gray-500">
                {device.address}
                {device.type === 'tcp' && <span className="ml-1 text-blue-500">:{device.port}</span>}
              </p>
              <span className={`inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded text-xs font-medium ${statusMeta.badgeCls}`}>
                {confirmed === 'faulted' && <AlertTriangle size={14} />}
                {confirmed === 'recovered' && <CheckCircle2 size={14} />}
                {statusMeta.label}
              </span>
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
          {/* 确认状态：与顶部徽标同源，圆点与文字一致 */}
          <div className="flex items-center gap-2">
            <span className={`w-2.5 h-2.5 rounded-full ${statusMeta.dotCls}`}></span>
            <span className={`text-sm font-medium ${statusMeta.textCls}`}>{statusMeta.label}</span>
          </div>

          {/* 最近探测：原始样本，独立字段，不与确认状态混淆 */}
          <div className="flex items-center gap-2">
            <span className={`w-2.5 h-2.5 rounded-full ${lastProbe.dotCls}`}></span>
            <span className={`text-sm ${lastProbe.textCls}`}>最近探测: {lastProbe.label}</span>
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
          
          <div className="col-span-2 text-xs text-gray-400">
            {device.last_check ? `上次检测: ${formatTime(device.last_check)}` : '等待检测...'}
          </div>

          {confirmed === 'faulted' && device.open_event_confirmed_at && (
            <div className="col-span-2 flex items-center gap-2 text-xs text-red-600">
              <AlertTriangle size={12} />
              <span>故障确认于: {formatTime(device.open_event_confirmed_at)}</span>
            </div>
          )}

          {hasLastRecoveredEvent(device) && (
            <div className="col-span-2 flex items-center gap-2 text-xs text-green-600">
              <CheckCircle2 size={12} />
              <span>
                最近恢复: {formatTime(device.last_recovered_at)}（持续 {formatDuration(device.last_recovered_duration_ms)}）
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
