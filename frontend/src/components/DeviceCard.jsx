import React, { useState } from 'react';
import { Monitor, Server, Wifi, Settings, Trash2, Clock, Activity } from 'lucide-react';

export default function DeviceCard({ device, onEdit, onDelete }) {
  const [showMenu, setShowMenu] = useState(false);

  const isOnline = device.is_online === 1;
  const uptime = device.total_checks > 0 
    ? ((device.online_checks || 0) / device.total_checks * 100).toFixed(1) 
    : null;

  const getStatusColor = () => {
    if (isOnline) return 'bg-green-500';
    if (device.is_online === 0) return 'bg-red-500';
    return 'bg-gray-400';
  };

  const getStatusText = () => {
    if (isOnline) return '在线';
    if (device.is_online === 0) return '离线';
    return '未知';
  };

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

  return (
    <div className="bg-white rounded-lg shadow-sm border border-gray-200 hover:shadow-md transition-shadow relative">
      <div className="p-4">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3">
            <div className={`p-2 rounded-lg ${isOnline ? 'bg-green-100 text-green-600' : 'bg-gray-100 text-gray-500'}`}>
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
            <span className={`w-2.5 h-2.5 rounded-full ${getStatusColor()}`}></span>
            <span className="text-sm text-gray-600">{getStatusText()}</span>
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
        </div>
      </div>
    </div>
  );
}
