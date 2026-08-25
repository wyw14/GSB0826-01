const STATES = Object.freeze({
  PENDING: 'pending',
  ONLINE: 'online',
  FAULT: 'fault'
});

const OFFLINE_THRESHOLD = 3;
const ONLINE_THRESHOLD = 2;

function createInitialState() {
  return {
    state: STATES.PENDING,
    consecutiveOffline: 0,
    consecutiveOnline: 0,
    streakStartedAt: null,
    openEventId: null
  };
}

function normalizeState(raw) {
  if (!raw) return createInitialState();
  return {
    state: raw.state || STATES.PENDING,
    consecutiveOffline: Number(raw.consecutiveOffline || 0),
    consecutiveOnline: Number(raw.consecutiveOnline || 0),
    streakStartedAt: raw.streakStartedAt || null,
    openEventId: raw.openEventId || null
  };
}

function transition(current, isOnline, now) {
  const prev = normalizeState(current);
  const next = {
    state: prev.state,
    consecutiveOffline: prev.consecutiveOffline,
    consecutiveOnline: prev.consecutiveOnline,
    streakStartedAt: prev.streakStartedAt,
    openEventId: prev.openEventId
  };

  let event = null;

  if (isOnline) {
    if (next.consecutiveOnline === 0) {
      next.streakStartedAt = now;
    }
    next.consecutiveOnline += 1;
    next.consecutiveOffline = 0;

    if (next.state === STATES.PENDING && next.consecutiveOnline >= ONLINE_THRESHOLD) {
      next.state = STATES.ONLINE;
    } else if (next.state === STATES.FAULT && next.consecutiveOnline >= ONLINE_THRESHOLD) {
      next.state = STATES.ONLINE;
      event = {
        action: 'close',
        recoveredAt: now
      };
    }
  } else {
    if (next.consecutiveOffline === 0) {
      next.streakStartedAt = now;
    }
    next.consecutiveOffline += 1;
    next.consecutiveOnline = 0;

    if (next.state !== STATES.FAULT && next.consecutiveOffline >= OFFLINE_THRESHOLD) {
      next.state = STATES.FAULT;
      event = {
        action: 'open',
        startedAt: next.streakStartedAt,
        confirmedAt: now
      };
    }
  }

  return { state: next, event };
}

module.exports = {
  STATES,
  OFFLINE_THRESHOLD,
  ONLINE_THRESHOLD,
  createInitialState,
  normalizeState,
  transition
};
