import React, { useState, useEffect, useCallback } from 'react';
import { Plus, RefreshCw, Layout, Grid, Network, Users, Shield, User as UserIcon, LogOut, Menu, X, AlertTriangle } from 'lucide-react';
import { api } from './api';
import StatsCard from './components/StatsCard';
import DeviceCard from './components/DeviceCard';
import DeviceForm from './components/DeviceForm';
import TopologyView from './components/TopologyView';
import IncidentPanel from './components/IncidentPanel';
import AuthPage from './components/AuthPage';
import UserManagement from './components/UserManagement';

function App() {
  const [currentUser, setCurrentUser] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [activeTab, setActiveTab] = useState('devices');
  const [devices, setDevices] = useState([]);
  const [stats, setStats] = useState({
    total: 0,
    online: 0,
    offline: 0,
    unknown: 0,
    avgResponseTime: 0
  });
  const [viewMode, setViewMode] = useState('cards');
  const [showForm, setShowForm] = useState(false);
  const [editingDevice, setEditingDevice] = useState(null);
  const [loading, setLoading] = useState(false);
  const [checkingDeviceId, setCheckingDeviceId] = useState(null);
  const [error, setError] = useState(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeIncidents, setActiveIncidents] = useState([]);
  const [incidentHistory, setIncidentHistory] = useState({ incidents: [], total: 0 });

  const checkAuth = useCallback(async () => {
    if (!api.auth.isAuthenticated()) {
      setCheckingAuth(false);
      return;
    }

    try {
      const user = await api.getCurrentUser();
      api.auth.setUser(user);
      setCurrentUser(user);
    } catch (err) {
      api.auth.logout();
      setCurrentUser(null);
    } finally {
      setCheckingAuth(false);
    }
  }, []);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  const fetchData = useCallback(async () => {
    try {
      const [devicesData, statsData, activeData, historyData] = await Promise.all([
        api.getDevices(),
        api.getStats(),
        api.getActiveIncidents(),
        api.getIncidentHistory({ limit: 50 })
      ]);
      setDevices(devicesData);
      setStats(statsData);
      setActiveIncidents(activeData);
      setIncidentHistory(historyData);
      setError(null);
    } catch (err) {
      setError(err.message || '获取数据失败');
    }
  }, []);

  useEffect(() => {
    if (!currentUser) return;

    fetchData();
    const interval = setInterval(fetchData, 5000);
    return () => clearInterval(interval);
  }, [currentUser, fetchData]);

  const handleAuthSuccess = (user) => {
    setCurrentUser(user);
    setActiveTab('devices');
  };

  const handleLogout = () => {
    api.auth.logout();
    setCurrentUser(null);
    setDevices([]);
    setStats({ total: 0, online: 0, offline: 0, unknown: 0, avgResponseTime: 0 });
    setActiveIncidents([]);
    setIncidentHistory({ incidents: [], total: 0 });
  };

  const handleAddDevice = async (deviceData) => {
    try {
      await api.addDevice(deviceData);
      setShowForm(false);
      fetchData();
    } catch (err) {
      setError(err.message || '添加设备失败');
    }
  };

  const handleEditDevice = async (deviceData) => {
    try {
      await api.updateDevice(editingDevice.id, deviceData);
      setEditingDevice(null);
      setShowForm(false);
      fetchData();
    } catch (err) {
      setError(err.message || '更新设备失败');
    }
  };

  const handleDeleteDevice = async (device) => {
    if (!confirm(`确定要删除设备"${device.name}"吗？`)) {
      return;
    }
    
    try {
      await api.deleteDevice(device.id);
      fetchData();
    } catch (err) {
      setError(err.message || '删除设备失败');
    }
  };

  const handleManualCheck = async () => {
    setLoading(true);
    try {
      await api.checkAll();
      setError(null);
      setTimeout(fetchData, 1000);
    } catch (err) {
      setError(err.message || '手动检查失败');
    } finally {
      setLoading(false);
    }
  };

  const handleCheckDevice = async (device) => {
    setCheckingDeviceId(device.id);
    try {
      await api.checkDevice(device.id);
      setError(null);
      setTimeout(fetchData, 1000);
    } catch (err) {
      setError(err.message || '触发检查失败');
    } finally {
      setCheckingDeviceId(null);
    }
  };

  const handleEditClick = (device) => {
    setEditingDevice(device);
    setShowForm(true);
  };

  const handleCloseForm = () => {
    setShowForm(false);
    setEditingDevice(null);
  };

  const isAdmin = currentUser?.role === 'admin';

  if (checkingAuth) {
    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <RefreshCw size={32} className="text-blue-500 animate-spin" />
          <p className="text-gray-600">正在验证登录状态...</p>
        </div>
      </div>
    );
  }

  if (!currentUser) {
    return <AuthPage onAuthSuccess={handleAuthSuccess} />;
  }

  return (
    <div className="min-h-screen bg-slate-100">
      <header className="bg-white shadow-sm border-b sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <div className="flex items-center gap-3">
              <Network size={28} className="text-blue-500" />
              <div className="hidden sm:block">
                <h1 className="text-lg font-bold text-gray-900">局域网设备在线监测系统</h1>
              </div>
            </div>
            
            <nav className="hidden md:flex items-center gap-1">
              <button
                onClick={() => setActiveTab('devices')}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                  activeTab === 'devices'
                    ? 'bg-blue-50 text-blue-600'
                    : 'text-gray-600 hover:bg-gray-100'
                }`}
              >
                <Grid size={18} />
                设备监控
              </button>
              <button
                onClick={() => setActiveTab('incidents')}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors relative ${
                  activeTab === 'incidents'
                    ? 'bg-blue-50 text-blue-600'
                    : 'text-gray-600 hover:bg-gray-100'
                }`}
              >
                <AlertTriangle size={18} />
                故障事件
                {activeIncidents.length > 0 && (
                  <span className="ml-1 px-1.5 py-0.5 text-xs bg-red-500 text-white rounded-full">
                    {activeIncidents.length}
                  </span>
                )}
              </button>
              {isAdmin && (
                <button
                  onClick={() => setActiveTab('users')}
                  className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                    activeTab === 'users'
                      ? 'bg-blue-50 text-blue-600'
                      : 'text-gray-600 hover:bg-gray-100'
                  }`}
                >
                  <Users size={18} />
                  用户管理
                </button>
              )}
            </nav>

            <div className="flex items-center gap-2">
              <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 bg-gray-100 rounded-lg">
                <div className={`w-2 h-2 rounded-full ${isAdmin ? 'bg-amber-500' : 'bg-blue-500'}`} />
                <span className="text-sm text-gray-700">{currentUser.username}</span>
                {isAdmin && (
                  <Shield size={14} className="text-amber-500" />
                )}
              </div>
              
              <button
                onClick={handleLogout}
                className="flex items-center gap-2 px-3 py-2 text-gray-600 hover:bg-red-50 hover:text-red-600 rounded-lg transition-colors"
                title="退出登录"
              >
                <LogOut size={18} />
                <span className="hidden sm:inline text-sm">退出</span>
              </button>

              <button
                onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                className="md:hidden p-2 text-gray-600 hover:bg-gray-100 rounded-lg"
              >
                {mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
              </button>
            </div>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="md:hidden border-t bg-white px-4 py-2 space-y-1">
            <button
              onClick={() => { setActiveTab('devices'); setMobileMenuOpen(false); }}
              className={`flex items-center gap-2 w-full px-4 py-3 rounded-lg text-sm font-medium transition-colors ${
                activeTab === 'devices'
                  ? 'bg-blue-50 text-blue-600'
                  : 'text-gray-600 hover:bg-gray-100'
              }`}
            >
              <Grid size={18} />
              设备监控
            </button>
            <button
              onClick={() => { setActiveTab('incidents'); setMobileMenuOpen(false); }}
              className={`flex items-center gap-2 w-full px-4 py-3 rounded-lg text-sm font-medium transition-colors ${
                activeTab === 'incidents'
                  ? 'bg-blue-50 text-blue-600'
                  : 'text-gray-600 hover:bg-gray-100'
              }`}
            >
              <AlertTriangle size={18} />
              故障事件
              {activeIncidents.length > 0 && (
                <span className="ml-1 px-1.5 py-0.5 text-xs bg-red-500 text-white rounded-full">
                  {activeIncidents.length}
                </span>
              )}
            </button>
            {isAdmin && (
              <button
                onClick={() => { setActiveTab('users'); setMobileMenuOpen(false); }}
                className={`flex items-center gap-2 w-full px-4 py-3 rounded-lg text-sm font-medium transition-colors ${
                  activeTab === 'users'
                    ? 'bg-blue-50 text-blue-600'
                    : 'text-gray-600 hover:bg-gray-100'
                }`}
              >
                <Users size={18} />
                用户管理
              </button>
            )}
            <div className="flex items-center gap-2 px-4 py-3 text-gray-600">
              <UserIcon size={18} />
              <span className="text-sm">{currentUser.username}</span>
              {isAdmin && <Shield size={14} className="text-amber-500" />}
            </div>
          </div>
        )}
      </header>

      {activeTab === 'devices' && (
        <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-md flex items-center justify-between">
              {error}
              <button 
                onClick={() => setError(null)} 
                className="text-red-500 hover:text-red-700"
              >
                ✕
              </button>
            </div>
          )}

          <StatsCard stats={stats} />

          <div className="bg-white rounded-lg shadow-sm border border-gray-200">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 border-b">
              <h2 className="text-lg font-semibold text-gray-900">设备列表</h2>
              <div className="flex items-center gap-3">
                <div className="flex bg-gray-100 rounded-lg p-1">
                  <button
                    onClick={() => setViewMode('cards')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm transition-colors ${
                      viewMode === 'cards' 
                        ? 'bg-white shadow text-gray-900' 
                        : 'text-gray-500 hover:text-gray-700'
                    }`}
                  >
                    <Grid size={16} />
                    <span className="hidden sm:inline">卡片视图</span>
                  </button>
                  <button
                    onClick={() => setViewMode('topology')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm transition-colors ${
                      viewMode === 'topology' 
                        ? 'bg-white shadow text-gray-900' 
                        : 'text-gray-500 hover:text-gray-700'
                    }`}
                  >
                    <Network size={16} />
                    <span className="hidden sm:inline">拓扑视图</span>
                  </button>
                </div>

                <button
                  onClick={handleManualCheck}
                  disabled={loading || !isAdmin}
                  className="flex items-center gap-2 px-3 py-2 border border-gray-300 rounded-md hover:bg-gray-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  title={!isAdmin ? '仅管理员可操作' : ''}
                >
                  <RefreshCw size={18} className={loading ? 'animate-spin' : ''} />
                  <span className="hidden sm:inline">立即检查</span>
                </button>
                
                {isAdmin && (
                  <button
                    onClick={() => { setEditingDevice(null); setShowForm(true); }}
                    className="flex items-center gap-2 px-4 py-2 bg-blue-500 text-white rounded-md hover:bg-blue-600 transition-colors"
                  >
                    <Plus size={18} />
                    <span className="hidden sm:inline">添加设备</span>
                  </button>
                )}
              </div>
            </div>

            <div className="p-4">
              {viewMode === 'cards' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                  {devices.map((device) => (
                    <DeviceCard
                      key={device.id}
                      device={device}
                      onEdit={isAdmin ? handleEditClick : null}
                      onDelete={isAdmin ? handleDeleteDevice : null}
                      onCheck={isAdmin ? handleCheckDevice : null}
                      checking={checkingDeviceId === device.id}
                    />
                  ))}
                </div>
              )}

              {viewMode === 'topology' && (
                <TopologyView devices={devices} />
              )}

              {devices.length === 0 && (
                <div className="text-center py-16">
                  <Grid size={64} className="mx-auto mb-4 text-gray-300" />
                  <h3 className="text-lg font-medium text-gray-900 mb-2">暂无设备</h3>
                  <p className="text-gray-500 mb-6">
                    {isAdmin 
                      ? '添加设备后开始监测您的局域网设备'
                      : '请联系管理员添加设备'}
                  </p>
                  {isAdmin && (
                    <button
                      onClick={() => { setEditingDevice(null); setShowForm(true); }}
                      className="inline-flex items-center gap-2 px-4 py-2 bg-blue-500 text-white rounded-md hover:bg-blue-600 transition-colors"
                    >
                      <Plus size={18} />
                      添加第一个设备
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </main>
      )}

      {activeTab === 'incidents' && (
        <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          {error && (
            <div className="mb-4 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-md flex items-center justify-between">
              {error}
              <button
                onClick={() => setError(null)}
                className="text-red-500 hover:text-red-700"
              >
                ✕
              </button>
            </div>
          )}
          <IncidentPanel
            activeIncidents={activeIncidents}
            historyData={incidentHistory}
          />
        </main>
      )}

      {activeTab === 'users' && isAdmin && (
        <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <UserManagement currentUser={currentUser} />
        </main>
      )}

      <footer className="bg-white border-t mt-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <p className="text-center text-sm text-gray-500">
            局域网设备在线状态监测系统 - 每5秒自动刷新
          </p>
        </div>
      </footer>

      {showForm && (
        <DeviceForm
          device={editingDevice}
          onSubmit={editingDevice ? handleEditDevice : handleAddDevice}
          onClose={handleCloseForm}
        />
      )}
    </div>
  );
}

export default App;
