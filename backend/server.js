const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { db, init, all, get, run } = require('./database');
const { startScheduler, stopScheduler, checkAllNow, checkDeviceNow } = require('./scheduler');
const faultStore = require('./faultStore');
const { authenticateToken, requireAdmin } = require('./middleware/auth');
const authRoutes = require('./routes/auth');
const adminRoutes = require('./routes/admin');

const app = express();
const PORT = process.env.PORT || 3104;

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
        COALESCE(st.status, 'pending') AS status,
        COALESCE(st.consecutive_offline, 0) AS consecutive_offline,
        COALESCE(st.consecutive_online, 0) AS consecutive_online,
        ev.id AS event_id,
        ev.started_at AS event_started_at,
        ev.confirmed_at AS event_confirmed_at,
        ev.recovered_at AS event_recovered_at,
        ev.duration_ms AS event_duration_ms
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
      LEFT JOIN device_state st ON d.id = st.device_id
      LEFT JOIN fault_events ev ON ev.id = (
        SELECT fe.id FROM fault_events fe
        WHERE fe.device_id = d.id
        ORDER BY fe.id DESC
        LIMIT 1
      )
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
        dst.last_offline_time,
        COALESCE(st.status, 'pending') AS status,
        COALESCE(st.consecutive_offline, 0) AS consecutive_offline,
        COALESCE(st.consecutive_online, 0) AS consecutive_online,
        ev.id AS event_id,
        ev.started_at AS event_started_at,
        ev.confirmed_at AS event_confirmed_at,
        ev.recovered_at AS event_recovered_at,
        ev.duration_ms AS event_duration_ms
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
      LEFT JOIN device_state st ON d.id = st.device_id
      LEFT JOIN fault_events ev ON ev.id = (
        SELECT fe.id FROM fault_events fe
        WHERE fe.device_id = d.id
        ORDER BY fe.id DESC
        LIMIT 1
      )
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
    await run('DELETE FROM device_state WHERE device_id = ?', [req.params.id]);
    await run('DELETE FROM fault_events WHERE device_id = ?', [req.params.id]);
    await run('DELETE FROM devices WHERE id = ?', [req.params.id]);
    faultStore.clearDevice(parseInt(req.params.id));
    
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
        COALESCE(st.status, 'pending') AS status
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
      LEFT JOIN device_state st ON d.id = st.device_id
    `);
    
    const total = devices.length;
    const online = devices.filter(d => d.is_online === 1).length;
    const offline = devices.filter(d => d.is_online === 0).length;
    const unknown = devices.filter(d => d.is_online === null || d.is_online === undefined).length;
    const statusCounts = devices.reduce((acc, d) => {
      const s = d.status || 'pending';
      acc[s] = (acc[s] || 0) + 1;
      return acc;
    }, { pending: 0, faulting: 0, recovered: 0 });
    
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
      pending: statusCounts.pending,
      faulting: statusCounts.faulting,
      recovered: statusCounts.recovered,
      avgResponseTime: Math.round(avgResponseTime),
      uptimePercentages
    });
  } catch (error) {
    console.error('获取统计信息失败:', error);
    res.status(500).json({ error: '获取统计信息失败' });
  }
});

// 手工触发全部设备检查：正在执行中的设备会被跳过，不会启动第二次探测
app.post('/api/check', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { checked, skipped } = await checkAllNow();
    res.json({
      success: true,
      checked: checked.length,
      skipped: skipped.length,
      skippedDevices: skipped,
      message: skipped.length > 0
        ? `已触发 ${checked.length} 台设备检查，${skipped.length} 台正在检查中已跳过`
        : `已触发 ${checked.length} 台设备检查`
    });
  } catch (error) {
    console.error('触发检查失败:', error);
    res.status(500).json({ error: '触发检查失败' });
  }
});

// 手工触发单台设备检查：若该设备正在执行探测则不重复启动
app.post('/api/devices/:id/check', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const result = await checkDeviceNow(parseInt(req.params.id));
    if (result.reason === 'not-found') {
      return res.status(404).json({ error: '设备不存在' });
    }
    if (!result.started) {
      return res.json({ success: true, started: false, message: '该设备正在检查中，未重复触发' });
    }
    res.json({ success: true, started: true, result: result.result });
  } catch (error) {
    console.error('触发设备检查失败:', error);
    res.status(500).json({ error: '触发设备检查失败' });
  }
});

// 当前故障（未恢复事件）
app.get('/api/events/current', authenticateToken, async (req, res) => {
  try {
    const events = await faultStore.getCurrentEvents();
    res.json(events);
  } catch (error) {
    console.error('获取当前故障失败:', error);
    res.status(500).json({ error: '获取当前故障失败' });
  }
});

// 历史故障（已恢复事件）
app.get('/api/events/history', authenticateToken, async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 50, 500);
    const deviceId = req.query.device_id ? parseInt(req.query.device_id) : null;
    const events = await faultStore.getEventHistory({ deviceId, limit });
    res.json(events);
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
