const {
  MONITOR_STATUS,
  INCIDENT_STATUS,
  initialMonitorState,
  processSample
} = require('./stateMachine');

function toIso(at) {
  return new Date(at).toISOString();
}

function rowToMonitorState(row) {
  if (!row) {
    return initialMonitorState();
  }
  return {
    status: row.status || MONITOR_STATUS.PENDING,
    offlineStreak: row.offline_streak || 0,
    onlineStreak: row.online_streak || 0,
    streakStartedAt: row.streak_started_at ? new Date(row.streak_started_at).getTime() : null,
    openIncidentId: row.open_incident_id || null,
    lastSampleAt: row.last_sample_at ? new Date(row.last_sample_at).getTime() : null,
    lastSampleOnline: row.last_sample_online === null || row.last_sample_online === undefined
      ? null
      : row.last_sample_online
  };
}

async function loadMonitorState(database, deviceId) {
  await database.run(
    'INSERT OR IGNORE INTO device_monitor (device_id, status) VALUES (?, ?)',
    [deviceId, MONITOR_STATUS.PENDING]
  );
  const row = await database.get(
    'SELECT * FROM device_monitor WHERE device_id = ?',
    [deviceId]
  );
  return rowToMonitorState(row);
}

async function persistMonitorState(database, deviceId, state, nowIso) {
  await database.run(`
    UPDATE device_monitor
    SET status = ?,
        offline_streak = ?,
        online_streak = ?,
        streak_started_at = ?,
        open_incident_id = ?,
        last_sample_at = ?,
        last_sample_online = ?,
        updated_at = ?
    WHERE device_id = ?
  `, [
    state.status,
    state.offlineStreak,
    state.onlineStreak,
    state.streakStartedAt ? toIso(state.streakStartedAt) : null,
    state.openIncidentId,
    state.lastSampleAt ? toIso(state.lastSampleAt) : null,
    state.lastSampleOnline,
    nowIso,
    deviceId
  ]);
}

async function recordRawSample(database, deviceId, isOnline, responseTime, nowIso) {
  await database.run(`
    INSERT INTO device_status (device_id, is_online, response_time, last_check)
    VALUES (?, ?, ?, ?)
  `, [deviceId, isOnline ? 1 : 0, responseTime, nowIso]);

  const existingStats = await database.get(
    'SELECT * FROM device_stats WHERE device_id = ?',
    [deviceId]
  );

  if (existingStats) {
    await database.run(`
      UPDATE device_stats
      SET total_checks = total_checks + 1,
          online_checks = online_checks + ?,
          total_response_time = total_response_time + COALESCE(?, 0),
          last_online_time = CASE WHEN ? = 1 THEN ? ELSE last_online_time END,
          last_offline_time = CASE WHEN ? = 0 THEN ? ELSE last_offline_time END
      WHERE device_id = ?
    `, [isOnline ? 1 : 0, responseTime, isOnline ? 1 : 0, nowIso, isOnline ? 1 : 0, nowIso, deviceId]);
  } else {
    await database.run(`
      INSERT INTO device_stats (device_id, total_checks, online_checks, total_response_time, last_online_time, last_offline_time)
      VALUES (?, 1, ?, ?, ?, ?)
    `, [
      deviceId,
      isOnline ? 1 : 0,
      responseTime || 0,
      isOnline ? nowIso : null,
      isOnline ? null : nowIso
    ]);
  }
}

async function openIncident(database, deviceId, event) {
  const result = await database.run(`
    INSERT INTO incidents (device_id, started_at, confirmed_at, status)
    VALUES (?, ?, ?, ?)
  `, [deviceId, toIso(event.startedAt), toIso(event.confirmedAt), INCIDENT_STATUS.OPEN]);
  return result.lastID;
}

async function recoverIncident(database, event) {
  const durationMs = event.incidentId && event.startedAt
    ? event.recoveredAt - event.startedAt
    : null;
  await database.run(`
    UPDATE incidents
    SET recovered_at = ?,
        duration_ms = ?,
        status = ?,
        updated_at = ?
    WHERE id = ? AND status = ?
  `, [
    toIso(event.recoveredAt),
    durationMs,
    INCIDENT_STATUS.RECOVERED,
    toIso(event.recoveredAt),
    event.incidentId,
    INCIDENT_STATUS.OPEN
  ]);
}

async function applySample(database, deviceId, sample) {
  const nowIso = toIso(sample.at);

  return database.withTransaction(async () => {
    await recordRawSample(database, deviceId, sample.isOnline, sample.responseTime, nowIso);

    const prevState = await loadMonitorState(database, deviceId);
    const { state: nextState, events } = processSample(prevState, sample);

    for (const event of events) {
      if (event.type === 'incident_opened') {
        const incidentId = await openIncident(database, deviceId, event);
        nextState.openIncidentId = incidentId;
      } else if (event.type === 'incident_recovered') {
        const incident = event.incidentId
          ? await database.get('SELECT started_at FROM incidents WHERE id = ?', [event.incidentId])
          : null;
        await recoverIncident(database, {
          ...event,
          startedAt: incident ? new Date(incident.started_at).getTime() : null
        });
      }
    }

    await persistMonitorState(database, deviceId, nextState, nowIso);

    return { state: nextState, events };
  });
}

async function getActiveIncidents(database) {
  return database.all(`
    SELECT i.*, d.name AS device_name, d.address AS device_address, d.type AS device_type, d.port AS device_port
    FROM incidents i
    JOIN devices d ON d.id = i.device_id
    WHERE i.status = ?
    ORDER BY i.confirmed_at ASC
  `, [INCIDENT_STATUS.OPEN]);
}

async function getIncidentHistory(database, options = {}) {
  const limit = Math.min(parseInt(options.limit, 10) || 50, 500);
  const offset = parseInt(options.offset, 10) || 0;
  const params = [INCIDENT_STATUS.RECOVERED];
  let where = 'i.status = ?';

  if (options.deviceId) {
    where += ' AND i.device_id = ?';
    params.push(options.deviceId);
  }

  const rows = await database.all(`
    SELECT i.*, d.name AS device_name, d.address AS device_address, d.type AS device_type, d.port AS device_port
    FROM incidents i
    JOIN devices d ON d.id = i.device_id
    WHERE ${where}
    ORDER BY i.recovered_at DESC, i.id DESC
    LIMIT ? OFFSET ?
  `, [...params, limit, offset]);

  const countRow = await database.get(`
    SELECT COUNT(*) AS total FROM incidents i WHERE ${where}
  `, params);

  return { incidents: rows, total: countRow.total, limit, offset };
}

async function getDeviceIncidents(database, deviceId, limit = 10) {
  return database.all(`
    SELECT * FROM incidents
    WHERE device_id = ?
    ORDER BY id DESC
    LIMIT ?
  `, [deviceId, limit]);
}

async function deleteDeviceData(database, deviceId) {
  await database.withTransaction(async () => {
    await database.run('DELETE FROM device_status WHERE device_id = ?', [deviceId]);
    await database.run('DELETE FROM device_stats WHERE device_id = ?', [deviceId]);
    await database.run('DELETE FROM device_monitor WHERE device_id = ?', [deviceId]);
    await database.run('DELETE FROM incidents WHERE device_id = ?', [deviceId]);
  });
}

module.exports = {
  rowToMonitorState,
  loadMonitorState,
  applySample,
  getActiveIncidents,
  getIncidentHistory,
  getDeviceIncidents,
  deleteDeviceData
};
