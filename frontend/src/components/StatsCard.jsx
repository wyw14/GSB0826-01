import React from 'react';
import { Activity, Box, Clock, AlertTriangle, CheckCircle2, HelpCircle } from 'lucide-react';

export default function StatsCard({ stats }) {
  const faulted = stats.faulted || 0;
  const recovered = stats.recovered || 0;
  const pending = stats.pending || 0;

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
      <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-4">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-blue-100 text-blue-600 rounded-lg">
            <Box size={20} />
          </div>
          <div>
            <p className="text-sm text-gray-500">设备总数</p>
            <p className="text-2xl font-bold text-gray-900">{stats.total}</p>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-4">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-red-100 text-red-600 rounded-lg">
            <AlertTriangle size={20} />
          </div>
          <div>
            <p className="text-sm text-gray-500">故障中</p>
            <p className="text-2xl font-bold text-red-600">{faulted}</p>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-4">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-green-100 text-green-600 rounded-lg">
            <CheckCircle2 size={20} />
          </div>
          <div>
            <p className="text-sm text-gray-500">已恢复</p>
            <p className="text-2xl font-bold text-green-600">{recovered}</p>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-4">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-amber-100 text-amber-600 rounded-lg">
            <HelpCircle size={20} />
          </div>
          <div>
            <p className="text-sm text-gray-500">待确认</p>
            <p className="text-2xl font-bold text-amber-600">{pending}</p>
          </div>
        </div>
      </div>

      {stats.avgResponseTime > 0 && (
        <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-4">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-orange-100 text-orange-600 rounded-lg">
              <Clock size={20} />
            </div>
            <div>
              <p className="text-sm text-gray-500">平均响应</p>
              <p className="text-2xl font-bold text-orange-600">{stats.avgResponseTime}ms</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
