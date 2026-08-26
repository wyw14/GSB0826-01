const d = require('../database');
(async () => {
  await d.init();
  await d.migrate();
  await d.migrate(); // 第三次调用，验证幂等
  const cols = await d.all('PRAGMA table_info(device_stats)');
  console.log('device_stats cols:', cols.map(c => c.name).join(','));
  const fe = await d.all('PRAGMA table_info(fault_events)');
  console.log('fault_events cols:', fe.map(c => c.name).join(','));
  const idx = await d.all("SELECT name FROM sqlite_master WHERE type='index' AND name='uniq_fault_events_open'");
  console.log('uniq index present:', idx.length === 1);
  const devs = await d.all('SELECT id,name,interval FROM devices');
  console.log('devices preserved:', JSON.stringify(devs));
  d.db.close();
})().catch(e => { console.error(e); process.exit(1); });
