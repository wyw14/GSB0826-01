const MONITOR_STATUS = Object.freeze({
  PENDING: 'pending',
  ONLINE: 'online',
  OFFLINE: 'offline'
});

const INCIDENT_STATUS = Object.freeze({
  OPEN: 'open',
  RECOVERED: 'recovered'
});

const CONFIRM_OFFLINE_SAMPLES = 3;
const CONFIRM_ONLINE_SAMPLES = 2;

function initialMonitorState() {
  return {
    status: MONITOR_STATUS.PENDING,
    offlineStreak: 0,
    onlineStreak: 0,
    streakStartedAt: null,
    openIncidentId: null,
    lastSampleAt: null,
    lastSampleOnline: null
  };
}

function processSample(state, sample) {
  const at = sample.at;
  const next = {
    status: state.status,
    offlineStreak: state.offlineStreak,
    onlineStreak: state.onlineStreak,
    streakStartedAt: state.streakStartedAt,
    openIncidentId: state.openIncidentId,
    lastSampleAt: at,
    lastSampleOnline: sample.isOnline ? 1 : 0
  };
  const events = [];

  if (sample.isOnline) {
    next.onlineStreak = state.onlineStreak + 1;
    next.offlineStreak = 0;
    next.streakStartedAt = null;

    if (state.status === MONITOR_STATUS.OFFLINE) {
      if (next.onlineStreak >= CONFIRM_ONLINE_SAMPLES) {
        events.push({
          type: 'incident_recovered',
          incidentId: state.openIncidentId,
          recoveredAt: at
        });
        next.status = MONITOR_STATUS.ONLINE;
        next.openIncidentId = null;
      }
    } else if (state.status === MONITOR_STATUS.PENDING) {
      if (next.onlineStreak >= CONFIRM_ONLINE_SAMPLES) {
        next.status = MONITOR_STATUS.ONLINE;
      }
    }
  } else {
    next.offlineStreak = state.offlineStreak + 1;
    next.onlineStreak = 0;
    if (next.offlineStreak === 1) {
      next.streakStartedAt = at;
    }

    if (state.status === MONITOR_STATUS.OFFLINE) {
      // 已有未恢复事件，继续累计离线样本，但不重复打开事件
    } else if (next.offlineStreak >= CONFIRM_OFFLINE_SAMPLES) {
      events.push({
        type: 'incident_opened',
        startedAt: next.streakStartedAt,
        confirmedAt: at
      });
      next.status = MONITOR_STATUS.OFFLINE;
    }
  }

  return { state: next, events };
}

function replaySamples(samples, baseState) {
  let state = baseState ? { ...baseState } : initialMonitorState();
  const allEvents = [];
  for (const sample of samples) {
    const result = processSample(state, sample);
    state = result.state;
    allEvents.push(...result.events);
  }
  return { state, events: allEvents };
}

module.exports = {
  MONITOR_STATUS,
  INCIDENT_STATUS,
  CONFIRM_OFFLINE_SAMPLES,
  CONFIRM_ONLINE_SAMPLES,
  initialMonitorState,
  processSample,
  replaySamples
};
