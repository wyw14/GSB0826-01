import React, { useRef, useEffect, useState } from 'react';
import { Network } from 'lucide-react';
import { getMonitorStatus, statusMeta } from '../monitorStatus';

export default function TopologyView({ devices }) {
  const [selectedDevice, setSelectedDevice] = useState(null);

  const onlineDevices = devices.filter(d => getMonitorStatus(d) === 'online');
  const offlineDevices = devices.filter(d => getMonitorStatus(d) === 'offline');
  const unknownDevices = devices.filter(d => getMonitorStatus(d) === 'pending');

  const getStatusColor = (device) => statusMeta(getMonitorStatus(device)).dotClass;
  const getStatusBorder = (device) => statusMeta(getMonitorStatus(device)).borderClass;

  const formatTime = (isoString) => {
    if (!isoString) return '-';
    const date = new Date(isoString);
    return date.toLocaleString('zh-CN');
  };

  return (
    <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-6">
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-2">
          <Network size={20} className="text-blue-500" />
          <h3 className="text-lg font-semibold">网络拓扑视图</h3>
        </div>
        <div className="flex gap-4 text-sm">
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 bg-green-500 rounded-full"></span>
            <span className="text-gray-600">在线 {onlineDevices.length}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 bg-red-500 rounded-full"></span>
            <span className="text-gray-600">故障中 {offlineDevices.length}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 bg-amber-500 rounded-full"></span>
            <span className="text-gray-600">待确认 {unknownDevices.length}</span>
          </div>
        </div>
      </div>

      <div className="flex flex-col items-center">
        <div className="relative">
          <div className="w-24 h-24 bg-blue-500 rounded-full flex items-center justify-center text-white font-bold shadow-lg z-10 relative">
            <div className="text-center">
              <div className="text-xs opacity-80">网关</div>
              <div className="text-sm">网络</div>
            </div>
          </div>
        </div>

        <div className="w-1 h-8 bg-gray-300"></div>

        <div className="w-full max-w-4xl relative">
          <div className="absolute left-1/2 top-0 w-1 h-4 bg-gray-300" style={{ transform: 'translateX(-50%)' }}></div>
          
          <div className="h-1 bg-gray-300 rounded-full"></div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4 mt-6">
            {devices.map((device) => {
              const uptime = device.total_checks > 0 
                ? ((device.online_checks || 0) / device.total_checks * 100).toFixed(1) 
                : null;

              return (
                <div
                  key={device.id}
                  className={`relative cursor-pointer transform transition-all hover:scale-105 ${selectedDevice?.id === device.id ? 'scale-105' : ''}`}
                  onClick={() => setSelectedDevice(selectedDevice?.id === device.id ? null : device)}
                >
                  <div className="w-1 h-4 bg-gray-300 mx-auto"></div>
                  
                  <div className={`p-3 rounded-xl border-2 ${getStatusBorder(device)} bg-white shadow-sm hover:shadow-md`}>
                    <div className="flex items-center justify-center mb-2">
                      <span className={`w-3 h-3 rounded-full ${getStatusColor(device)}`}></span>
                    </div>
                    <div className="text-center">
                      <div className="font-medium text-sm text-gray-900 truncate">{device.name}</div>
                      <div className="text-xs text-gray-500 mt-1">
                        {device.address}
                        {device.type === 'tcp' && <span className="text-blue-500">:{device.port}</span>}
                      </div>
                      {device.response_time && getMonitorStatus(device) === 'online' && (
                        <div className="text-xs text-blue-500 mt-1">
                          {device.response_time}ms
                        </div>
                      )}
                      <div className="text-xs mt-1">
                        <span className={`px-1.5 py-0.5 rounded-full ${statusMeta(getMonitorStatus(device)).badgeClass}`}>
                          {statusMeta(getMonitorStatus(device)).label}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {devices.length === 0 && (
          <div className="text-center py-12 text-gray-500">
            <Network size={48} className="mx-auto mb-4 text-gray-300" />
            <p>暂无设备，请添加设备开始监测</p>
          </div>
        )}
      </div>

      {selectedDevice && (
        <div className="mt-6 p-4 bg-gray-50 rounded-lg border">
          <div className="flex items-start justify-between">
            <div>
              <h4 className="font-semibold text-gray-900">{selectedDevice.name}</h4>
              <p className="text-sm text-gray-500 mt-1">
                {selectedDevice.address}
                {selectedDevice.type === 'tcp' && <span className="text-blue-500">:{selectedDevice.port}</span>}
              </p>
              {selectedDevice.description && (
                <p className="text-sm text-gray-600 mt-2">{selectedDevice.description}</p>
              )}
            </div>
            <button
              onClick={() => setSelectedDevice(null)}
              className="text-gray-400 hover:text-gray-600"
            >
              ✕
            </button>
          </div>
          
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-4 text-sm">
            <div>
              <div className="text-gray-500">检测方式</div>
              <div className="font-medium">{selectedDevice.type === 'tcp' ? 'TCP端口' : 'Ping'}</div>
            </div>
            <div>
              <div className="text-gray-500">检测间隔</div>
              <div className="font-medium">{selectedDevice.interval}秒</div>
            </div>
            <div>
              <div className="text-gray-500">在线率</div>
              <div className="font-medium">
                {selectedDevice.total_checks > 0 
                  ? ((selectedDevice.online_checks || 0) / selectedDevice.total_checks * 100).toFixed(1) + '%'
                  : '-'}
              </div>
            </div>
            <div>
              <div className="text-gray-500">上次检测</div>
              <div className="font-medium">{formatTime(selectedDevice.last_check)}</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
