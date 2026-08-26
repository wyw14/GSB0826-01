const API_BASE = '/api';

function getToken() {
  return localStorage.getItem('token');
}

function setToken(token) {
  if (token) {
    localStorage.setItem('token', token);
  } else {
    localStorage.removeItem('token');
  }
}

function getUser() {
  const user = localStorage.getItem('user');
  return user ? JSON.parse(user) : null;
}

function setUser(user) {
  if (user) {
    localStorage.setItem('user', JSON.stringify(user));
  } else {
    localStorage.removeItem('user');
  }
}

function getAuthReason() {
  return localStorage.getItem('auth_reason');
}

function setAuthReason(reason) {
  if (reason) {
    localStorage.setItem('auth_reason', reason);
  } else {
    localStorage.removeItem('auth_reason');
  }
}

function clearAuthState(reason = null) {
  const token = getToken();
  const username = getUser()?.username;
  
  setToken(null);
  setUser(null);
  
  if (reason) {
    let message = reason;
    if (token && username) {
      message = `用户「${username}」已被删除。${reason}`;
    }
    setAuthReason(message);
  }
}

async function request(url, options = {}) {
  const token = getToken();
  const headers = {
    'Content-Type': 'application/json',
    ...options.headers
  };
  
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  
  const response = await fetch(`${API_BASE}${url}`, {
    headers,
    ...options
  });
  
  if (response.status === 401) {
    const errorData = await response.json().catch(() => ({}));
    let reason = errorData.error || '您的登录状态已过期，请重新登录。';
    clearAuthState(reason);
    window.location.reload();
  }
  
  if (response.status === 404 && url.includes('/auth/me')) {
    clearAuthState('该账户已不存在，可能已被管理员删除。请联系管理员或注册新账户。');
    window.location.reload();
  }
  
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || '请求失败');
  }
  
  return response.json();
}

export const api = {
  getDevices: () => request('/devices'),
  getDevice: (id) => request(`/devices/${id}`),
  getDeviceHistory: (id, limit = 100) => request(`/devices/${id}/history?limit=${limit}`),
  addDevice: (device) => request('/devices', {
    method: 'POST',
    body: JSON.stringify(device)
  }),
  updateDevice: (id, device) => request(`/devices/${id}`, {
    method: 'PUT',
    body: JSON.stringify(device)
  }),
  deleteDevice: (id) => request(`/devices/${id}`, {
    method: 'DELETE'
  }),
  getStats: () => request('/stats'),
  checkAll: () => request('/check', {
    method: 'POST'
  }),
  checkDevice: (id) => request(`/devices/${id}/check`, {
    method: 'POST'
  }),
  getDeviceFaults: (id, limit = 50) => request(`/devices/${id}/faults?limit=${limit}`),
  getCurrentFaults: () => request('/faults/current'),
  getFaultHistory: (page = 1, limit = 100) => request(`/faults/history?page=${page}&limit=${limit}`),
  getFaults: (status = 'all', limit = 100, offset = 0) =>
    request(`/faults?status=${status}&limit=${limit}&offset=${offset}`),
  
  login: (username, password) => request('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password })
  }),
  
  register: (username, password, email) => request('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ username, password, email })
  }),
  
  getCurrentUser: () => request('/auth/me'),
  
  updateCurrentUser: (data) => request('/auth/me', {
    method: 'PUT',
    body: JSON.stringify(data)
  }),
  
  admin: {
    getUsers: () => request('/admin/users'),
    getUser: (id) => request(`/admin/users/${id}`),
    createUser: (user) => request('/admin/users', {
      method: 'POST',
      body: JSON.stringify(user)
    }),
    updateUser: (id, user) => request(`/admin/users/${id}`, {
      method: 'PUT',
      body: JSON.stringify(user)
    }),
    deleteUser: (id) => request(`/admin/users/${id}`, {
      method: 'DELETE'
    }),
    getStats: () => request('/admin/stats')
  },
  
  auth: {
    getToken,
    setToken,
    getUser,
    setUser,
    getAuthReason,
    setAuthReason,
    logout: () => {
      setToken(null);
      setUser(null);
      setAuthReason(null);
    },
    isAuthenticated: () => !!getToken(),
    isAdmin: () => {
      const user = getUser();
      return user?.role === 'admin';
    }
  }
};
