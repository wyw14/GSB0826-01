import React, { useState, useEffect, useCallback } from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, Clock } from 'lucide-react';
import { api } from '../api';

function formatTime(isoString) {
  if (!isoString) return '-';
  return new Date(isoString).toLocaleString('zh-CN');
}

function formatDuration(seconds) {
  if (seconds == null) return '-';
  if (seconds < 60) return `${seconds}秒`;
  const mins = Math.floor(seconds / 60);
  if (mins < 60) return `${mins}分${seconds % 60}秒`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}时${mins % 60}分`;
  return `${Math.floor(hours / 24)}天${hours % 24}时`;
}

export default function FaultEvents() {
  const [tab, setTab] = useState('current');
  const [currentFaults, setCurrentFaults] = useState([]);
  const [history, setHistory] = useState({ rows: [], total: 0, page: 1 });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (tab === 'current') {
        const data = await api.getCurrentFaults();
        setCurrentFaults(data);
      } else {
        const data = await api.getFaultHistory(page, 20);
        setHistory(data);
      }
    } catch (err) {
      setError(err.message || '获取故障事件失败');
    } finally {
      setLoading(false);
    }
  }, [tab, page]);

  useEffect(() => {
    fetchData();
    const timer = setInterval(fetchData, 10000);
    return () => clearInterval(timer);
  }, [fetchData]);

  useEffect(() => {
    setPage(1);
  }, [tab]);

  const totalPages = Math.ceil(history.total / 20);

  const renderCurrentFaults = () => {
    if (currentFaults.length === 0) {
      return (
        <div className="text-center py-16 text-gray-500">
          <CheckCircle2 size={48} className="mx-auto mb-4 text-green-300" />
          <p className="text-lg">当前没有未恢复的故障</p>
          <p className="text-sm mt-1">所有设备运行正常</p>
        </div>
      );
    }

    return (
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 border-b">
            <tr>
              <th className="text-left px-4 py-3 font-medium text-gray-600">设备</th>
              <th className="text-left px-4 py-3 font-medium text-gray-600">地址</th>
              <th className="text-left px-4 py-3 font-medium text-gray-600">故障开始</th>
              <th className="text-left px-4 py-3 font-medium text-gray-600">确认时间</th>
              <th className="text-left px-4 py-3 font-medium text-gray-600">持续时长</th>
              <th className="text-left px-4 py-3 font-medium text-gray-600">状态</th>
            </tr>
          </thead>
          <tbody>
            {currentFaults.map((f) => (
              <tr key={f.id} className="border-b hover:bg-red-50/50">
                <td className="px-4 py-3 font-medium text-gray-900">{f.device_name}</td>
                <td className="px-4 py-3 text-gray-600">
                  {f.device_address}
                  {f.device_type === 'tcp' && <span className="text-blue-500">:{f.device_port}</span>}
                </td>
                <td className="px-4 py-3 text-gray-600">{formatTime(f.started_at)}</td>
                <td className="px-4 py-3 text-gray-600">{formatTime(f.confirmed_at)}</td>
                <td className="px-4 py-3 text-red-600 font-medium">
                  {formatDuration(Math.round((Date.now() - new Date(f.started_at).getTime()) / 1000))}
                </td>
                <td className="px-4 py-3">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-700">
                    <AlertTriangle size={12} />
                    故障中
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  const renderHistory = () => {
    if (history.rows.length === 0) {
      return (
        <div className="text-center py-16 text-gray-500">
          <Clock size={48} className="mx-auto mb-4 text-gray-300" />
          <p className="text-lg">暂无历史故障记录</p>
        </div>
      );
    }

    return (
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 border-b">
            <tr>
              <th className="text-left px-4 py-3 font-medium text-gray-600">设备</th>
              <th className="text-left px-4 py-3 font-medium text-gray-600">故障开始</th>
              <th className="text-left px-4 py-3 font-medium text-gray-600">恢复时间</th>
              <th className="text-left px-4 py-3 font-medium text-gray-600">持续时长</th>
              <th className="text-left px-4 py-3 font-medium text-gray-600">状态</th>
            </tr>
          </thead>
          <tbody>
            {history.rows.map((f) => (
              <tr key={f.id} className="border-b hover:bg-gray-50">
                <td className="px-4 py-3 font-medium text-gray-900">{f.device_name}</td>
                <td className="px-4 py-3 text-gray-600">{formatTime(f.started_at)}</td>
                <td className="px-4 py-3 text-gray-600">{formatTime(f.recovered_at)}</td>
                <td className="px-4 py-3 text-gray-700">{formatDuration(f.duration_seconds)}</td>
                <td className="px-4 py-3">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-700">
                    <CheckCircle2 size={12} />
                    已恢复
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {totalPages > 1 && (
          <div className="flex items-center justify-between px-4 py-3 border-t">
            <span className="text-sm text-gray-500">共 {history.total} 条，第 {page}/{totalPages} 页</span>
            <div className="flex gap-2">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
                className="px-3 py-1 text-sm border rounded-md hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                上一页
              </button>
              <button
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages}
                className="px-3 py-1 text-sm border rounded-md hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                下一页
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="bg-white rounded-lg shadow-sm border border-gray-200">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 border-b">
        <div className="flex items-center gap-2">
          <AlertTriangle size={20} className="text-red-500" />
          <h2 className="text-lg font-semibold text-gray-900">故障事件</h2>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex bg-gray-100 rounded-lg p-1">
            <button
              onClick={() => setTab('current')}
              className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${
                tab === 'current' ? 'bg-white shadow text-red-600' : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              当前故障 ({currentFaults.length})
            </button>
            <button
              onClick={() => setTab('history')}
              className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${
                tab === 'history' ? 'bg-white shadow text-gray-900' : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              历史记录
            </button>
          </div>
          <button
            onClick={fetchData}
            disabled={loading}
            className="p-2 border border-gray-300 rounded-md hover:bg-gray-50 transition-colors disabled:opacity-50"
            title="刷新"
          >
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {error && (
        <div className="mx-4 mt-4 bg-red-50 border border-red-200 text-red-700 px-4 py-2 rounded-md text-sm">
          {error}
        </div>
      )}

      <div className="p-4">
        {tab === 'current' ? renderCurrentFaults() : renderHistory()}
      </div>
    </div>
  );
}
