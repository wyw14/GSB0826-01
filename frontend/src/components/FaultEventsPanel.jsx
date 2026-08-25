import React from 'react';
import { AlertTriangle, History } from 'lucide-react';
import { formatDuration } from './DeviceCard';

function formatTime(isoString) {
  if (!isoString) return '-';
  return new Date(isoString).toLocaleString('zh-CN');
}

export default function FaultEventsPanel({ currentEvents, historyEvents }) {
  if (currentEvents.length === 0 && historyEvents.length === 0) {
    return null;
  }

  return (
    <div className="bg-white rounded-lg shadow-sm border border-gray-200">
      <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x">
        <div className="p-4">
          <div className="flex items-center gap-2 mb-3">
            <AlertTriangle size={18} className="text-red-500" />
            <h3 className="font-semibold text-gray-900">当前故障</h3>
            <span className="text-xs px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200">
              {currentEvents.length}
            </span>
          </div>
          {currentEvents.length === 0 ? (
            <p className="text-sm text-gray-400">暂无未恢复故障</p>
          ) : (
            <ul className="space-y-2">
              {currentEvents.map((ev) => (
                <li key={ev.id} className="text-sm border-l-2 border-red-400 pl-3 py-1">
                  <span className="font-medium text-gray-900">{ev.device_name}</span>
                  <span className="text-gray-500 ml-2">{ev.device_address}</span>
                  <div className="text-xs text-gray-500 mt-0.5">
                    开始 {formatTime(ev.started_at)} · 确认 {formatTime(ev.confirmed_at)}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="p-4">
          <div className="flex items-center gap-2 mb-3">
            <History size={18} className="text-gray-500" />
            <h3 className="font-semibold text-gray-900">历史故障</h3>
            <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100 text-gray-600 border border-gray-200">
              {historyEvents.length}
            </span>
          </div>
          {historyEvents.length === 0 ? (
            <p className="text-sm text-gray-400">暂无历史故障</p>
          ) : (
            <ul className="space-y-2">
              {historyEvents.map((ev) => (
                <li key={ev.id} className="text-sm border-l-2 border-gray-300 pl-3 py-1">
                  <span className="font-medium text-gray-900">{ev.device_name}</span>
                  <span className="text-gray-500 ml-2">{ev.device_address}</span>
                  <div className="text-xs text-gray-500 mt-0.5">
                    {formatTime(ev.started_at)} ~ {formatTime(ev.recovered_at)} · 持续 {formatDuration(ev.duration_ms)}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
