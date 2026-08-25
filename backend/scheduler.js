const cron = require('node-cron');
const { all, run, get } = require('./database');
const { checkDevice } = require('./probes');

let runningJobs = new Map();

async function saveDeviceStatus(deviceId, isOnline, responseTime) {
  const onlineValue = isOnline ? 1 : 0;
  const onlineIncrement = isOnline ? 1 : 0;
  const now = new Date().toISOString();
  const nowOnline = isOnline ? now : null;
  const nowOffline = !isOnline ? now : null;
  
  await run(`
    INSERT INTO device_status (device_id, is_online, response_time, last_check)
    VALUES (?, ?, ?, ?)
  `, [deviceId, onlineValue, responseTime, now]);
  
  const existingStats = await get('SELECT * FROM device_stats WHERE device_id = ?', [deviceId]);
  
  if (existingStats) {
    const lastOnline = isOnline ? now : existingStats.last_online_time;
    const lastOffline = !isOnline ? now : existingStats.last_offline_time;
    
    await run(`
      UPDATE device_stats 
      SET total_checks = total_checks + 1,
          online_checks = online_checks + ?,
          total_response_time = total_response_time + COALESCE(?, 0),
          last_online_time = ?,
          last_offline_time = ?
      WHERE device_id = ?
    `, [onlineIncrement, responseTime, lastOnline, lastOffline, deviceId]);
  } else {
    await run(`
      INSERT INTO device_stats (device_id, total_checks, online_checks, total_response_time, last_online_time, last_offline_time)
      VALUES (?, 1, ?, ?, ?, ?)
    `, [deviceId, onlineIncrement, responseTime || 0, nowOnline, nowOffline]);
  }
}

async function checkAllDevices() {
  try {
    const devices = await all('SELECT * FROM devices');
    
    for (const device of devices) {
      try {
        const result = await checkDevice(device);
        await saveDeviceStatus(device.id, result.isOnline, result.responseTime);
        console.log(`[${new Date().toISOString()}] ${device.name} (${device.address}): ${result.isOnline ? '在线' : '离线'}${result.responseTime ? ` (${result.responseTime}ms)` : ''}`);
      } catch (error) {
        console.error(`检查设备失败 ${device.name}:`, error);
      }
    }
  } catch (error) {
    console.error('获取设备列表失败:', error);
  }
}

function startScheduler() {
  console.log('启动定时任务调度器...');
  
  const mainJob = cron.schedule('*/60 * * * * *', () => {
    checkAllDevices().catch(console.error);
  });
  
  runningJobs.set('main', mainJob);
  
  console.log('定时任务已启动，每60秒执行一次');
  
  setTimeout(() => {
    console.log('执行首次设备检查...');
    checkAllDevices().catch(console.error);
  }, 1000);
}

function stopScheduler() {
  runningJobs.forEach((job, id) => {
    job.stop();
    console.log(`已停止任务: ${id}`);
  });
  runningJobs.clear();
}

module.exports = {
  startScheduler,
  stopScheduler,
  checkAllDevices
};
