const { run, get, all } = require('./database');

async function getMonitorState(deviceId) {
  const row = await get(
    `SELECT consecutive_offline, consecutive_online, monitor_state, streak_started_at, open_event_id
     FROM device_stats WHERE device_id = ?`,
    [deviceId]
  );
  if (!row) {
    return null;
  }
  return {
    state: row.monitor_state,
    consecutiveOffline: row.consecutive_offline,
    consecutiveOnline: row.consecutive_online,
    streakStartedAt: row.streak_started_at,
    openEventId: row.open_event_id
  };
}

async function saveMonitorState(deviceId, state) {
  const existing = await get('SELECT id FROM device_stats WHERE device_id = ?', [deviceId]);
  if (existing) {
    await run(
      `UPDATE device_stats
       SET consecutive_offline = ?, consecutive_online = ?, monitor_state = ?,
           streak_started_at = ?, open_event_id = ?
       WHERE device_id = ?`,
      [
        state.consecutiveOffline,
        state.consecutiveOnline,
        state.state,
        state.streakStartedAt,
        state.openEventId,
        deviceId
      ]
    );
  } else {
    await run(
      `INSERT INTO device_stats
        (device_id, total_checks, online_checks, total_response_time,
         consecutive_offline, consecutive_online, monitor_state, streak_started_at, open_event_id)
       VALUES (?, 0, 0, 0, ?, ?, ?, ?, ?)`,
      [
        deviceId,
        state.consecutiveOffline,
        state.consecutiveOnline,
        state.state,
        state.streakStartedAt,
        state.openEventId
      ]
    );
  }
}

async function openFaultEvent(deviceId, startedAt, confirmedAt) {
  try {
    const result = await run(
      `INSERT INTO fault_events (device_id, started_at, confirmed_at, status)
       VALUES (?, ?, ?, 'open')`,
      [deviceId, startedAt, confirmedAt]
    );
    return result.lastID;
  } catch (err) {
    if (err && (err.code === 'SQLITE_CONSTRAINT' || /UNIQUE constraint/i.test(err.message))) {
      const existing = await get(
        `SELECT id FROM fault_events WHERE device_id = ? AND status = 'open' ORDER BY id ASC LIMIT 1`,
        [deviceId]
      );
      if (existing) {
        return existing.id;
      }
    }
    throw err;
  }
}

async function closeFaultEvent(eventId, recoveredAt) {
  const event = await get('SELECT started_at FROM fault_events WHERE id = ?', [eventId]);
  if (!event) return;

  const startedMs = new Date(event.started_at).getTime();
  const recoveredMs = new Date(recoveredAt).getTime();
  const durationSeconds = Math.max(0, Math.round((recoveredMs - startedMs) / 1000));

  await run(
    `UPDATE fault_events
     SET recovered_at = ?, duration_seconds = ?, status = 'recovered'
     WHERE id = ?`,
    [recoveredAt, durationSeconds, eventId]
  );
}

async function getOpenEvent(deviceId) {
  return get(
    `SELECT * FROM fault_events WHERE device_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1`,
    [deviceId]
  );
}

async function getLatestEvent(deviceId) {
  return get(
    `SELECT * FROM fault_events WHERE device_id = ? ORDER BY id DESC LIMIT 1`,
    [deviceId]
  );
}

async function getCurrentFaults() {
  return all(
    `SELECT fe.*, d.name AS device_name, d.address AS device_address, d.type AS device_type, d.port AS device_port
     FROM fault_events fe
     JOIN devices d ON fe.device_id = d.id
     WHERE fe.status = 'open'
     ORDER BY fe.started_at DESC`
  );
}

async function getFaultHistory(limit = 100, offset = 0) {
  const rows = await all(
    `SELECT fe.*, d.name AS device_name, d.address AS device_address, d.type AS device_type, d.port AS device_port
     FROM fault_events fe
     JOIN devices d ON fe.device_id = d.id
     WHERE fe.status = 'recovered'
     ORDER BY fe.recovered_at DESC
     LIMIT ? OFFSET ?`,
    [limit, offset]
  );
  const countRow = await get(`SELECT COUNT(*) AS count FROM fault_events WHERE status = 'recovered'`);
  return { rows, total: countRow.count };
}

async function getFaultsByDevice(deviceId, limit = 50) {
  return all(
    `SELECT * FROM fault_events WHERE device_id = ? ORDER BY id DESC LIMIT ?`,
    [deviceId, limit]
  );
}

async function deleteFaultsForDevice(deviceId) {
  await run('DELETE FROM fault_events WHERE device_id = ?', [deviceId]);
}

module.exports = {
  getMonitorState,
  saveMonitorState,
  openFaultEvent,
  closeFaultEvent,
  getOpenEvent,
  getLatestEvent,
  getCurrentFaults,
  getFaultHistory,
  getFaultsByDevice,
  deleteFaultsForDevice
};
