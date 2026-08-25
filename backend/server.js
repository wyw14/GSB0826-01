const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { db, init, all, get, run } = require('./database');
const { startScheduler, stopScheduler } = require('./scheduler');
const { authenticateToken, requireAdmin } = require('./middleware/auth');
const authRoutes = require('./routes/auth');
const adminRoutes = require('./routes/admin');

const app = express();
const PORT = process.env.PORT || 3002;

const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

app.use(cors());
app.use(express.json());

app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);

app.get('/api/devices', authenticateToken, async (req, res) => {
  try {
    const devices = await all(`
      SELECT d.*, 
        ds.is_online, 
        ds.response_time, 
        ds.last_check,
        dst.total_checks,
        dst.online_checks,
        dst.last_online_time,
        dst.last_offline_time
      FROM devices d
      LEFT JOIN (
        SELECT device_id, is_online, response_time, last_check
        FROM device_status
        WHERE id IN (
          SELECT MAX(id)
          FROM device_status
          GROUP BY device_id
        )
      ) ds ON d.id = ds.device_id
      LEFT JOIN device_stats dst ON d.id = dst.device_id
      ORDER BY d.id ASC
    `);
    
    res.json(devices);
  } catch (error) {
    console.error('获取设备列表失败:', error);
    res.status(500).json({ error: '获取设备列表失败' });
  }
});

app.get('/api/devices/:id', authenticateToken, async (req, res) => {
  try {
    const device = await get(`
      SELECT d.*, 
        ds.is_online, 
        ds.response_time, 
        ds.last_check,
        dst.total_checks,
        dst.online_checks,
        dst.total_response_time,
        dst.last_online_time,
        dst.last_offline_time
      FROM devices d
      LEFT JOIN (
        SELECT device_id, is_online, response_time, last_check
        FROM device_status
        WHERE id IN (
          SELECT MAX(id)
          FROM device_status
          GROUP BY device_id
        )
      ) ds ON d.id = ds.device_id
      LEFT JOIN device_stats dst ON d.id = dst.device_id
      WHERE d.id = ?
    `, [req.params.id]);
    
    if (!device) {
      return res.status(404).json({ error: '设备不存在' });
    }
    
    res.json(device);
  } catch (error) {
    console.error('获取设备详情失败:', error);
    res.status(500).json({ error: '获取设备详情失败' });
  }
});

app.get('/api/devices/:id/history', authenticateToken, async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 100;
    const history = await all(`
      SELECT is_online, response_time, last_check
      FROM device_status
      WHERE device_id = ?
      ORDER BY last_check DESC
      LIMIT ?
    `, [req.params.id, limit]);
    
    res.json(history);
  } catch (error) {
    console.error('获取设备历史失败:', error);
    res.status(500).json({ error: '获取设备历史失败' });
  }
});

app.post('/api/devices', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { name, address, type, port, interval, description } = req.body;
    
    if (!name || !address) {
      return res.status(400).json({ error: '设备名称和地址不能为空' });
    }
    
    if (type === 'tcp' && (!port || port < 1 || port > 65535)) {
      return res.status(400).json({ error: 'TCP检查需要有效的端口号 (1-65535)' });
    }
    
    const result = await run(`
      INSERT INTO devices (name, address, type, port, interval, description)
      VALUES (?, ?, ?, ?, ?, ?)
    `, [
      name, 
      address, 
      type || 'ping', 
      type === 'tcp' ? port : null, 
      interval || 60, 
      description
    ]);
    
    res.status(201).json({ id: result.lastID });
  } catch (error) {
    console.error('添加设备失败:', error);
    res.status(500).json({ error: '添加设备失败' });
  }
});

app.put('/api/devices/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { name, address, type, port, interval, description } = req.body;
    
    const device = await get('SELECT * FROM devices WHERE id = ?', [req.params.id]);
    if (!device) {
      return res.status(404).json({ error: '设备不存在' });
    }
    
    if (type === 'tcp' && (!port || port < 1 || port > 65535)) {
      return res.status(400).json({ error: 'TCP检查需要有效的端口号 (1-65535)' });
    }
    
    await run(`
      UPDATE devices 
      SET name = ?, address = ?, type = ?, port = ?, interval = ?, description = ?
      WHERE id = ?
    `, [
      name || device.name,
      address || device.address,
      type || device.type,
      type === 'tcp' ? port : null,
      interval || device.interval,
      description,
      req.params.id
    ]);
    
    res.json({ success: true });
  } catch (error) {
    console.error('更新设备失败:', error);
    res.status(500).json({ error: '更新设备失败' });
  }
});

app.delete('/api/devices/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const device = await get('SELECT * FROM devices WHERE id = ?', [req.params.id]);
    if (!device) {
      return res.status(404).json({ error: '设备不存在' });
    }
    
    await run('DELETE FROM device_status WHERE device_id = ?', [req.params.id]);
    await run('DELETE FROM device_stats WHERE device_id = ?', [req.params.id]);
    await run('DELETE FROM devices WHERE id = ?', [req.params.id]);
    
    res.json({ success: true });
  } catch (error) {
    console.error('删除设备失败:', error);
    res.status(500).json({ error: '删除设备失败' });
  }
});

app.get('/api/stats', authenticateToken, async (req, res) => {
  try {
    const devices = await all(`
      SELECT d.id, 
        ds.is_online, 
        dst.total_checks,
        dst.online_checks,
        dst.total_response_time,
        dst.last_online_time,
        dst.last_offline_time
      FROM devices d
      LEFT JOIN (
        SELECT device_id, is_online
        FROM device_status
        WHERE id IN (
          SELECT MAX(id)
          FROM device_status
          GROUP BY device_id
        )
      ) ds ON d.id = ds.device_id
      LEFT JOIN device_stats dst ON d.id = dst.device_id
    `);
    
    const total = devices.length;
    const online = devices.filter(d => d.is_online === 1).length;
    const offline = devices.filter(d => d.is_online === 0).length;
    const unknown = devices.filter(d => d.is_online === null || d.is_online === undefined).length;
    
    let avgResponseTime = 0;
    const onlineDevicesWithStats = devices.filter(d => d.is_online === 1 && d.total_response_time && d.online_checks);
    if (onlineDevicesWithStats.length > 0) {
      avgResponseTime = onlineDevicesWithStats.reduce((sum, d) => {
        return sum + (d.total_response_time / d.online_checks);
      }, 0) / onlineDevicesWithStats.length;
    }
    
    const uptimePercentages = devices.map(d => {
      if (d.total_checks && d.total_checks > 0) {
        return {
          deviceId: d.id,
          uptime: ((d.online_checks || 0) / d.total_checks) * 100
        };
      }
      return { deviceId: d.id, uptime: null };
    });
    
    res.json({
      total,
      online,
      offline,
      unknown,
      avgResponseTime: Math.round(avgResponseTime),
      uptimePercentages
    });
  } catch (error) {
    console.error('获取统计信息失败:', error);
    res.status(500).json({ error: '获取统计信息失败' });
  }
});

app.post('/api/check', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { checkAllDevices } = require('./scheduler');
    await checkAllDevices();
    res.json({ success: true, message: '已触发所有设备检查' });
  } catch (error) {
    console.error('触发检查失败:', error);
    res.status(500).json({ error: '触发检查失败' });
  }
});

app.use(express.static(path.join(__dirname, 'dist')));

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'dist', 'index.html'));
});

async function startServer() {
  try {
    await init();
    
    app.listen(PORT, () => {
      console.log(`服务器运行在 http://localhost:${PORT}`);
      startScheduler();
    });
    
    process.on('SIGINT', () => {
      console.log('正在关闭服务器...');
      stopScheduler();
      db.close();
      process.exit(0);
    });
  } catch (error) {
    console.error('启动服务器失败:', error);
    process.exit(1);
  }
}

startServer();
