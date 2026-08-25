import React, { useState, useEffect } from 'react';
import { X } from 'lucide-react';

export default function DeviceForm({ device, onSubmit, onClose }) {
  const [formData, setFormData] = useState({
    name: '',
    address: '',
    type: 'ping',
    port: '',
    interval: 60,
    description: ''
  });

  useEffect(() => {
    if (device) {
      setFormData({
        name: device.name || '',
        address: device.address || '',
        type: device.type || 'ping',
        port: device.port || '',
        interval: device.interval || 60,
        description: device.description || ''
      });
    }
  }, [device]);

  const handleSubmit = (e) => {
    e.preventDefault();
    const data = {
      ...formData,
      port: formData.type === 'tcp' ? parseInt(formData.port) : null,
      interval: parseInt(formData.interval)
    };
    onSubmit(data);
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg shadow-xl w-full max-w-md">
        <div className="flex items-center justify-between p-4 border-b">
          <h3 className="text-lg font-semibold">
            {device ? '编辑设备' : '添加设备'}
          </h3>
          <button
            onClick={onClose}
            className="p-1 hover:bg-gray-100 rounded transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              设备名称 <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              required
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              className="w-full px-3 py-2 border rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              placeholder="例如：服务器1、路由器、打印机"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              IP地址/域名 <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              required
              value={formData.address}
              onChange={(e) => setFormData({ ...formData, address: e.target.value })}
              className="w-full px-3 py-2 border rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              placeholder="例如：192.168.1.1、server.local"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              检测方式
            </label>
            <select
              value={formData.type}
              onChange={(e) => setFormData({ ...formData, type: e.target.value })}
              className="w-full px-3 py-2 border rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="ping">Ping 检测</option>
              <option value="tcp">TCP 端口检测</option>
            </select>
          </div>

          {formData.type === 'tcp' && (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                端口号 <span className="text-red-500">*</span>
              </label>
              <input
                type="number"
                required
                min="1"
                max="65535"
                value={formData.port}
                onChange={(e) => setFormData({ ...formData, port: e.target.value })}
                className="w-full px-3 py-2 border rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                placeholder="例如：80、443、3306"
              />
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              检测间隔（秒）
            </label>
            <input
              type="number"
              min="10"
              max="3600"
              value={formData.interval}
              onChange={(e) => setFormData({ ...formData, interval: e.target.value })}
              className="w-full px-3 py-2 border rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              描述
            </label>
            <textarea
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              className="w-full px-3 py-2 border rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              rows="2"
              placeholder="可选，用于记录设备用途或备注"
            />
          </div>

          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 px-4 py-2 border border-gray-300 rounded-md hover:bg-gray-50 transition-colors"
            >
              取消
            </button>
            <button
              type="submit"
              className="flex-1 px-4 py-2 bg-blue-500 text-white rounded-md hover:bg-blue-600 transition-colors"
            >
              {device ? '保存修改' : '添加设备'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
