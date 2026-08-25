import React from 'react';
import { AlertTriangle, CheckCircle2, History, Server, Wifi } from 'lucide-react';
import { formatTime, formatDuration, ongoingDuration } from '../monitorStatus';

function DeviceTag({ incident }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {incident.device_type === 'tcp' ? <Server size={14} className="text-blue-500" /> : <Wifi size={14} className="text-blue-500" />}
      <span className="font-medium text-gray-900">{incident.device_name}</span>
      <span className="text-gray-400 text-xs">
        ({incident.device_address}{incident.device_type === 'tcp' ? `:${incident.device_port}` : ''})
      </span>
    </span>
  );
}

export default function IncidentPanel({ activeIncidents, historyData }) {
  const incidents = historyData?.incidents || [];
  const total = historyData?.total || 0;

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-lg shadow-sm border border-gray-200">
        <div className="flex items-center justify-between p-4 border-b">
          <div className="flex items-center gap-2">
            <AlertTriangle size={20} className="text-red-500" />
            <h2 className="text-lg font-semibold text-gray-900">当前故障</h2>
            <span className="px-2 py-0.5 bg-red-100 text-red-700 text-sm rounded-full">
              {activeIncidents.length}
            </span>
          </div>
        </div>

        {activeIncidents.length === 0 ? (
          <div className="p-8 text-center text-gray-500">
            <CheckCircle2 size={40} className="mx-auto mb-3 text-green-400" />
            <p>当前没有未恢复的故障事件</p>
          </div>
        ) : (
          <div className="divide-y">
            {activeIncidents.map((incident) => (
              <div key={incident.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <DeviceTag incident={incident} />
                  <div className="text-sm text-gray-500 space-x-4">
                    <span>开始: {formatTime(incident.started_at)}</span>
                    <span>确认: {formatTime(incident.confirmed_at)}</span>
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-sm text-gray-500">已持续</div>
                  <div className="text-lg font-bold text-red-600">
                    {formatDuration(ongoingDuration(incident.started_at))}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="bg-white rounded-lg shadow-sm border border-gray-200">
        <div className="flex items-center justify-between p-4 border-b">
          <div className="flex items-center gap-2">
            <History size={20} className="text-gray-500" />
            <h2 className="text-lg font-semibold text-gray-900">历史故障</h2>
            <span className="px-2 py-0.5 bg-gray-100 text-gray-600 text-sm rounded-full">
              共 {total} 条
            </span>
          </div>
        </div>

        {incidents.length === 0 ? (
          <div className="p-8 text-center text-gray-500">
            <History size={40} className="mx-auto mb-3 text-gray-300" />
            <p>暂无历史故障记录</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 text-gray-500 text-left">
                  <th className="px-4 py-3 font-medium">设备</th>
                  <th className="px-4 py-3 font-medium">开始时间</th>
                  <th className="px-4 py-3 font-medium">确认时间</th>
                  <th className="px-4 py-3 font-medium">恢复时间</th>
                  <th className="px-4 py-3 font-medium">持续时长</th>
                  <th className="px-4 py-3 font-medium">状态</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {incidents.map((incident) => (
                  <tr key={incident.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3"><DeviceTag incident={incident} /></td>
                    <td className="px-4 py-3 text-gray-600">{formatTime(incident.started_at)}</td>
                    <td className="px-4 py-3 text-gray-600">{formatTime(incident.confirmed_at)}</td>
                    <td className="px-4 py-3 text-gray-600">{formatTime(incident.recovered_at)}</td>
                    <td className="px-4 py-3 text-gray-900 font-medium">
                      {formatDuration(incident.duration_ms)}
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-green-100 text-green-700 rounded-full text-xs">
                        <CheckCircle2 size={12} />
                        已恢复
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
