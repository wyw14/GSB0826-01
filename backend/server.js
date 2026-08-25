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
const PORT = process.env.PORT || 3103;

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
        dst.last_offline_time,
        dst.confirmed_status,
        dst.consecutive_offline,
        dst.consecutive_online,
        fe.id AS open_event_id,
        fe.started_at AS open_event_started_at,
        fe.confirmed_at AS open_event_confirmed_at,
        lce.started_at AS last_recovered_started_at,
        lce.confirmed_at AS last_recovered_confirmed_at,
        lce.recovered_at AS last_recovered_at,
        lce.duration_ms AS last_recovered_duration_ms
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
      LEFT JOIN fault_events fe ON d.id = fe.device_id AND fe.status = 'open'
      LEFT JOIN (
        SELECT device_id, started_at, confirmed_at, recovered_at, duration_ms
        FROM fault_events
        WHERE status = 'closed' AND id IN (
          SELECT MAX(id) FROM fault_events WHERE status = 'closed' GROUP BY device_id
        )
      ) lce ON d.id = lce.device_id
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
    await run('DELETE FROM fault_events WHERE device_id = ?', [req.params.id]);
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
        dst.last_offline_time,
        dst.confirmed_status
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

    // 基于统一的确认状态统计，与设备卡/拓扑视图口径一致
    const statusOf = (d) => d.confirmed_status || 'pending';
    const faulted = devices.filter(d => statusOf(d) === 'faulted').length;
    const recovered = devices.filter(d => statusOf(d) === 'recovered').length;
    const pending = devices.filter(d => statusOf(d) === 'pending').length;
    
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
      faulted,
      recovered,
      pending,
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
    const { manualCheck } = require('./scheduler');
    // 支持可选 deviceId：手工立即检查单台或全部设备，正在执行的设备会被跳过
    const deviceId = req.body && req.body.deviceId ? parseInt(req.body.deviceId) : null;
    const result = await manualCheck(deviceId);
    res.json({
      success: true,
      message: `已触发检查（执行 ${result.checked.length} 台，跳过 ${result.skipped.length} 台正在探测的设备）`,
      ...result,
    });
  } catch (error) {
    console.error('触发检查失败:', error);
    res.status(500).json({ error: '触发检查失败' });
  }
});

// 当前故障：所有未恢复(open)的故障事件
app.get('/api/faults/current', authenticateToken, async (req, res) => {
  try {
    const faults = await all(`
      SELECT fe.*, d.name AS device_name, d.address AS device_address, d.type AS device_type
      FROM fault_events fe
      JOIN devices d ON d.id = fe.device_id
      WHERE fe.status = 'open'
      ORDER BY fe.confirmed_at DESC
    `);
    res.json(faults);
  } catch (error) {
    console.error('获取当前故障失败:', error);
    res.status(500).json({ error: '获取当前故障失败' });
  }
});

// 历史故障：已恢复(closed)事件，可按 deviceId 过滤
app.get('/api/faults/history', authenticateToken, async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 100;
    const deviceId = req.query.deviceId ? parseInt(req.query.deviceId) : null;
    const params = [];
    let where = `WHERE fe.status = 'closed'`;
    if (deviceId) {
      where += ' AND fe.device_id = ?';
      params.push(deviceId);
    }
    params.push(limit);
    const faults = await all(`
      SELECT fe.*, d.name AS device_name, d.address AS device_address, d.type AS device_type
      FROM fault_events fe
      JOIN devices d ON d.id = fe.device_id
      ${where}
      ORDER BY fe.recovered_at DESC
      LIMIT ?
    `, params);
    res.json(faults);
  } catch (error) {
    console.error('获取历史故障失败:', error);
    res.status(500).json({ error: '获取历史故障失败' });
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
