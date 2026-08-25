import React, { useState, useEffect, useCallback } from 'react';
import { AlertTriangle, CheckCircle2, History, RefreshCw } from 'lucide-react';
import { api } from '../api';
import { formatTime, formatDuration } from '../faultStatus';

export default function FaultPanel() {
  const [current, setCurrent] = useState([]);
  const [history, setHistory] = useState([]);
  const [error, setError] = useState(null);

  const fetchFaults = useCallback(async () => {
    try {
      const [cur, hist] = await Promise.all([
        api.getCurrentFaults(),
        api.getFaultHistory(20),
      ]);
      setCurrent(cur);
      setHistory(hist);
      setError(null);
    } catch (err) {
      setError(err.message || '获取故障事件失败');
    }
  }, []);

  useEffect(() => {
    fetchFaults();
    const t = setInterval(fetchFaults, 5000);
    return () => clearInterval(t);
  }, [fetchFaults]);

  return (
    <div className="bg-white rounded-lg shadow-sm border border-gray-200">
      <div className="flex items-center justify-between p-4 border-b">
        <h2 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
          <AlertTriangle size={18} className="text-red-500" />
          故障事件
        </h2>
        <button
          onClick={fetchFaults}
          className="p-1.5 text-gray-500 hover:bg-gray-100 rounded"
          title="刷新"
        >
          <RefreshCw size={16} />
        </button>
      </div>

      {error && (
        <div className="m-4 bg-red-50 border border-red-200 text-red-700 px-3 py-2 rounded text-sm">
          {error}
        </div>
      )}

      <div className="p-4 space-y-6">
        {/* 当前故障（未恢复） */}
        <div>
          <h3 className="text-sm font-medium text-gray-700 mb-2 flex items-center gap-1.5">
            <AlertTriangle size={14} className="text-red-500" />
            当前故障（{current.length}）
          </h3>
          {current.length === 0 ? (
            <p className="text-sm text-gray-400">当前无未恢复故障</p>
          ) : (
            <div className="space-y-2">
              {current.map((f) => (
                <div key={f.id} className="flex items-center justify-between bg-red-50 border border-red-100 rounded px-3 py-2">
                  <div>
                    <p className="text-sm font-medium text-gray-900">{f.device_name}</p>
                    <p className="text-xs text-gray-500">{f.device_address}</p>
                  </div>
                  <div className="text-right text-xs text-red-600">
                    <p>确认于 {formatTime(f.confirmed_at)}</p>
                    <p className="text-gray-400">首次离线 {formatTime(f.started_at)}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 历史故障（已恢复） */}
        <div>
          <h3 className="text-sm font-medium text-gray-700 mb-2 flex items-center gap-1.5">
            <History size={14} className="text-gray-500" />
            最近已恢复（{history.length}）
          </h3>
          {history.length === 0 ? (
            <p className="text-sm text-gray-400">暂无历史故障记录</p>
          ) : (
            <div className="space-y-2">
              {history.map((f) => (
                <div key={f.id} className="flex items-center justify-between bg-gray-50 border border-gray-100 rounded px-3 py-2">
                  <div>
                    <p className="text-sm font-medium text-gray-900 flex items-center gap-1">
                      <CheckCircle2 size={14} className="text-green-500" />
                      {f.device_name}
                    </p>
                    <p className="text-xs text-gray-500">{f.device_address}</p>
                  </div>
                  <div className="text-right text-xs text-gray-500">
                    <p>持续 {formatDuration(f.duration_ms)}</p>
                    <p className="text-gray-400">恢复于 {formatTime(f.recovered_at)}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
