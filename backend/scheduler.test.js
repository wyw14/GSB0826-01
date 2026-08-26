process.env.DB_PATH = ':memory:';

const { test, describe, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { init, run, get, all, db } = require('./database');
const { createScheduler } = require('./scheduler');
const faultRepo = require('./faultRepository');

function createFakeClock(startMs) {
  let current = startMs;
  return {
    now: () => new Date(current).toISOString(),
    advance: (ms) => { current += ms; },
    set: (ms) => { current = ms; }
  };
}

function createScriptedProbe(clock, sequence) {
  let calls = 0;
  const probe = async (device) => {
    const idx = Math.min(calls, sequence.length - 1);
    const item = sequence[idx];
    calls++;
    return {
      deviceId: device.id,
      isOnline: item.isOnline,
      responseTime: item.responseTime != null ? item.responseTime : (item.isOnline ? 10 : null),
      checkTime: clock.now()
    };
  };
  probe.callCount = () => calls;
  return probe;
}

function createDeferredProbe(clock) {
  let pendingPromise = null;
  let pendingResolve = null;
  let currentResult = { isOnline: true, responseTime: 1 };
  const probe = async () => {
    if (pendingPromise) {
      const p = pendingPromise;
      pendingPromise = null;
      const result = await p;
      return { ...result, checkTime: clock.now() };
    }
    return { ...currentResult, checkTime: clock.now() };
  };
  probe.startCall = () => {
    pendingResolve = null;
    pendingPromise = new Promise((r) => { pendingResolve = r; });
  };
  probe.resolveCall = (result) => {
    if (pendingResolve) {
      pendingResolve({
        isOnline: result.isOnline,
        responseTime: result.responseTime != null ? result.responseTime : null
      });
      pendingResolve = null;
    }
  };
  probe.setResult = (result) => { currentResult = result; };
  return probe;
}

async function insertDevice(name, intervalSec) {
  const result = await run(
    'INSERT INTO devices (name, address, type, interval) VALUES (?, ?, ?, ?)',
    [name, `10.0.0.${Math.floor(Math.random() * 254) + 1}`, 'ping', intervalSec]
  );
  return result.lastID;
}

describe('scheduler integration', () => {
  before(async () => {
    await init();
  });

  after(() => {
    db.close();
  });

  afterEach(async () => {
    await run('DELETE FROM fault_events');
    await run('DELETE FROM device_status');
    await run('DELETE FROM device_stats');
    await run('DELETE FROM devices');
  });

  test('three offline samples open a fault event with persisted timestamps', async () => {
    const clock = createFakeClock(Date.parse('2026-01-01T00:00:00Z'));
    const probe = createScriptedProbe(clock, [
      { isOnline: false }, { isOnline: false }, { isOnline: false }
    ]);
    const scheduler = createScheduler(probe);
    const deviceId = await insertDevice('router-A', 30);

    await scheduler.runCheck(deviceId);
    clock.advance(30000);
    await scheduler.runCheck(deviceId);
    clock.advance(30000);
    const r3 = await scheduler.runCheck(deviceId);

    assert.equal(r3.outcome.state.state, 'fault');
    assert.equal(r3.outcome.event.action, 'open');
    const events = await all('SELECT * FROM fault_events WHERE device_id = ?', [deviceId]);
    assert.equal(events.length, 1);
    assert.equal(events[0].status, 'open');
    assert.equal(events[0].started_at, '2026-01-01T00:00:00.000Z');
    assert.equal(events[0].confirmed_at, '2026-01-01T00:01:00.000Z');
    assert.equal(events[0].recovered_at, null);

    const state = await faultRepo.getMonitorState(deviceId);
    assert.equal(state.state, 'fault');
    assert.equal(state.consecutiveOffline, 3);
    assert.equal(state.openEventId, events[0].id);
  });

  test('two online samples after fault close event with duration', async () => {
    const clock = createFakeClock(Date.parse('2026-01-01T00:00:00Z'));
    const probe = createScriptedProbe(clock, [
      { isOnline: false }, { isOnline: false }, { isOnline: false },
      { isOnline: true, responseTime: 12 }, { isOnline: true, responseTime: 8 }
    ]);
    const scheduler = createScheduler(probe);
    const deviceId = await insertDevice('router-B', 60);

    await scheduler.runCheck(deviceId);
    clock.advance(60000);
    await scheduler.runCheck(deviceId);
    clock.advance(60000);
    await scheduler.runCheck(deviceId);
    clock.advance(60000);
    await scheduler.runCheck(deviceId);
    clock.advance(60000);
    const r5 = await scheduler.runCheck(deviceId);

    assert.equal(r5.outcome.state.state, 'online');
    assert.equal(r5.outcome.event.action, 'close');

    const events = await all('SELECT * FROM fault_events WHERE device_id = ?', [deviceId]);
    assert.equal(events.length, 1);
    assert.equal(events[0].status, 'recovered');
    assert.equal(events[0].recovered_at, '2026-01-01T00:04:00.000Z');
    assert.equal(events[0].duration_seconds, 240);

    const state = await faultRepo.getMonitorState(deviceId);
    assert.equal(state.state, 'online');
    assert.equal(state.openEventId, null);
  });

  test('jitter: single online during fault does not recover; two consecutive online do', async () => {
    const clock = createFakeClock(Date.parse('2026-01-01T00:00:00Z'));
    const probe = createScriptedProbe(clock, [
      { isOnline: false }, { isOnline: false }, { isOnline: false },
      { isOnline: true }, { isOnline: false }, { isOnline: false }, { isOnline: false },
      { isOnline: true }, { isOnline: true }
    ]);
    const scheduler = createScheduler(probe);
    const deviceId = await insertDevice('jitter', 10);

    for (let i = 0; i < 9; i++) {
      await scheduler.runCheck(deviceId);
      clock.advance(10000);
    }

    const events = await all('SELECT * FROM fault_events WHERE device_id = ? ORDER BY id', [deviceId]);
    assert.equal(events.length, 1);
    assert.equal(events[0].status, 'recovered');
    const state = await faultRepo.getMonitorState(deviceId);
    assert.equal(state.state, 'online');
    assert.equal(state.consecutiveOnline, 2);
    assert.equal(probe.callCount(), 9);
  });

  test('concurrent manual checks: second call is skipped while first is in-flight', async () => {
    const clock = createFakeClock(Date.parse('2026-01-01T00:00:00Z'));
    const probe = createDeferredProbe(clock);
    const scheduler = createScheduler(probe);
    const deviceId = await insertDevice('slow-device', 60);

    probe.startCall();
    const firstCheck = scheduler.runCheck(deviceId);

    assert.equal(scheduler.isChecking(deviceId), true);

    const secondCheck = await scheduler.runCheck(deviceId);
    assert.equal(secondCheck.skipped, true);
    assert.equal(secondCheck.reason, 'in-flight');

    probe.resolveCall({ isOnline: true, responseTime: 5 });
    const firstResult = await firstCheck;

    assert.equal(firstResult.skipped, false);
    assert.equal(firstResult.result.isOnline, true);
    assert.equal(scheduler.isChecking(deviceId), false);

    const statusRows = await all('SELECT * FROM device_status WHERE device_id = ?', [deviceId]);
    assert.equal(statusRows.length, 1);
  });

  test('service restart: monitor state and open event survive a new scheduler instance', async () => {
    const clock = createFakeClock(Date.parse('2026-01-01T00:00:00Z'));
    const deviceId = await insertDevice('restart-me', 45);

    const probe1 = createScriptedProbe(clock, [
      { isOnline: false }, { isOnline: false }, { isOnline: false }
    ]);
    const scheduler1 = createScheduler(probe1);
    await scheduler1.runCheck(deviceId);
    clock.advance(45000);
    await scheduler1.runCheck(deviceId);
    clock.advance(45000);
    await scheduler1.runCheck(deviceId);

    const openBefore = await faultRepo.getCurrentFaults();
    assert.equal(openBefore.length, 1);
    const eventId = openBefore[0].id;

    const probe2 = createScriptedProbe(clock, [
      { isOnline: true, responseTime: 3 }, { isOnline: true, responseTime: 4 }
    ]);
    const scheduler2 = createScheduler(probe2);

    const stateAfterRestart = await faultRepo.getMonitorState(deviceId);
    assert.equal(stateAfterRestart.state, 'fault');
    assert.equal(stateAfterRestart.openEventId, eventId);
    assert.equal(stateAfterRestart.consecutiveOffline, 3);

    clock.advance(45000);
    await scheduler2.runCheck(deviceId);
    clock.advance(45000);
    const recoverResult = await scheduler2.runCheck(deviceId);
    assert.equal(recoverResult.outcome.state.state, 'online');
    assert.equal(recoverResult.outcome.event.action, 'close');

    const eventAfter = await get('SELECT * FROM fault_events WHERE id = ?', [eventId]);
    assert.equal(eventAfter.status, 'recovered');
    assert.ok(eventAfter.duration_seconds > 0);
  });

  test('different intervals: scheduler sets up independent timers per device', async () => {
    const id1 = await insertDevice('fast', 10);
    const id2 = await insertDevice('slow', 120);

    const probe = async (device) => ({
      deviceId: device.id, isOnline: true, responseTime: 1, checkTime: new Date().toISOString()
    });
    const scheduler = createScheduler(probe);

    const devices = await all('SELECT * FROM devices');
    for (const d of devices) {
      scheduler.startDeviceSchedule(d);
    }

    const scheduled = scheduler.getScheduledDeviceIds();
    assert.ok(scheduled.includes(id1));
    assert.ok(scheduled.includes(id2));
    assert.equal(scheduled.length, 2);

    scheduler.stopScheduler();
  });

  test('duplicate recovery does not create extra close events or re-open', async () => {
    const clock = createFakeClock(Date.parse('2026-01-01T00:00:00Z'));
    const probe = createScriptedProbe(clock, [
      { isOnline: false }, { isOnline: false }, { isOnline: false },
      { isOnline: true }, { isOnline: true },
      { isOnline: true }, { isOnline: true }, { isOnline: true }
    ]);
    const scheduler = createScheduler(probe);
    const deviceId = await insertDevice('stable', 30);

    for (let i = 0; i < 8; i++) {
      await scheduler.runCheck(deviceId);
      clock.advance(30000);
    }

    const events = await all('SELECT * FROM fault_events WHERE device_id = ?', [deviceId]);
    assert.equal(events.length, 1);
    assert.equal(events[0].status, 'recovered');

    const state = await faultRepo.getMonitorState(deviceId);
    assert.equal(state.state, 'online');
    assert.equal(state.openEventId, null);
    assert.equal(state.consecutiveOnline, 5);
  });

  test('raw samples are retained alongside event state', async () => {
    const clock = createFakeClock(Date.parse('2026-01-01T00:00:00Z'));
    const probe = createScriptedProbe(clock, [
      { isOnline: false }, { isOnline: true }
    ]);
    const scheduler = createScheduler(probe);
    const deviceId = await insertDevice('raw-samples', 30);

    await scheduler.runCheck(deviceId);
    clock.advance(30000);
    await scheduler.runCheck(deviceId);

    const samples = await all('SELECT * FROM device_status WHERE device_id = ? ORDER BY id', [deviceId]);
    assert.equal(samples.length, 2);
    assert.equal(samples[0].is_online, 0);
    assert.equal(samples[1].is_online, 1);

    const state = await faultRepo.getMonitorState(deviceId);
    assert.equal(state.state, 'pending');
  });

  test('checkAllDevices skips in-flight devices and checks the rest', async () => {
    const clock = createFakeClock(Date.parse('2026-01-01T00:00:00Z'));
    const id1 = await insertDevice('dev1', 30);
    const id2 = await insertDevice('dev2', 30);

    const deferredProbe = createDeferredProbe(clock);
    const scheduler = createScheduler(deferredProbe);

    deferredProbe.startCall();
    const inFlightPromise = scheduler.runCheck(id1);

    deferredProbe.setResult({ isOnline: true, responseTime: 1 });
    const result = await scheduler.checkAllDevices();

    assert.equal(result.total, 2);
    assert.equal(result.checked, 1);
    assert.equal(result.skipped, 1);

    deferredProbe.resolveCall({ isOnline: false, responseTime: null });
    await inFlightPromise;

    scheduler.stopScheduler();
  });

  test('pending state is shown when samples are insufficient', async () => {
    const clock = createFakeClock(Date.parse('2026-01-01T00:00:00Z'));
    const probe = createScriptedProbe(clock, [{ isOnline: true }]);
    const scheduler = createScheduler(probe);
    const deviceId = await insertDevice('newbie', 60);

    const r = await scheduler.runCheck(deviceId);
    assert.equal(r.outcome.state.state, 'pending');
    const state = await faultRepo.getMonitorState(deviceId);
    assert.equal(state.state, 'pending');
    assert.equal(state.consecutiveOnline, 1);
  });

  test('concurrent offline samples at threshold produce exactly one open event', async () => {
    const clock = createFakeClock(Date.parse('2026-01-01T00:00:00Z'));
    const scheduler = createScheduler(null);
    const deviceId = await insertDevice('race-offline', 30);

    await scheduler.processSample(deviceId, false, null, clock.now());
    clock.advance(30000);
    await scheduler.processSample(deviceId, false, null, clock.now());

    let state = await faultRepo.getMonitorState(deviceId);
    assert.equal(state.state, 'pending');
    assert.equal(state.consecutiveOffline, 2);

    clock.advance(30000);
    const t1 = clock.now();
    clock.advance(1000);
    const t2 = clock.now();

    const [r1, r2] = await Promise.all([
      scheduler.processSample(deviceId, false, null, t1),
      scheduler.processSample(deviceId, false, null, t2)
    ]);

    const openEvents = await all(
      "SELECT * FROM fault_events WHERE device_id = ? AND status = 'open'",
      [deviceId]
    );
    assert.equal(openEvents.length, 1, 'exactly one open fault event must exist');
    assert.equal(openEvents[0].started_at, '2026-01-01T00:00:00.000Z');
    assert.equal(openEvents[0].confirmed_at, t1);

    state = await faultRepo.getMonitorState(deviceId);
    assert.equal(state.state, 'fault');
    assert.equal(state.consecutiveOffline, 4, 'both offline samples must be counted (2+1+1)');
    assert.equal(state.openEventId, openEvents[0].id);

    const samples = await all('SELECT * FROM device_status WHERE device_id = ? ORDER BY id', [deviceId]);
    assert.equal(samples.length, 4, 'all four raw samples must be retained');

    const eventOpenedCount = [r1, r2].filter(r => r.event && r.event.action === 'open').length;
    assert.equal(eventOpenedCount, 1, 'only one transition should emit an open event');
  });

  test('concurrent online samples after fault close the same single event', async () => {
    const clock = createFakeClock(Date.parse('2026-01-01T00:00:00Z'));
    const scheduler = createScheduler(null);
    const deviceId = await insertDevice('race-recover', 30);

    for (let i = 0; i < 3; i++) {
      await scheduler.processSample(deviceId, false, null, clock.now());
      clock.advance(30000);
    }

    let state = await faultRepo.getMonitorState(deviceId);
    assert.equal(state.state, 'fault');
    const openEventId = state.openEventId;
    assert.ok(openEventId, 'an open event must exist');

    const t1 = clock.now();
    clock.advance(30000);
    const t2 = clock.now();

    const [r1, r2] = await Promise.all([
      scheduler.processSample(deviceId, true, 5, t1),
      scheduler.processSample(deviceId, true, 6, t2)
    ]);

    const events = await all('SELECT * FROM fault_events WHERE device_id = ? ORDER BY id', [deviceId]);
    assert.equal(events.length, 1, 'still exactly one event (no duplicate close/reopen)');
    assert.equal(events[0].id, openEventId);
    assert.equal(events[0].status, 'recovered');
    assert.equal(events[0].recovered_at, t2);
    assert.ok(events[0].duration_seconds > 0);

    state = await faultRepo.getMonitorState(deviceId);
    assert.equal(state.state, 'online');
    assert.equal(state.openEventId, null);
    assert.equal(state.consecutiveOnline, 2, 'both online samples must be counted');

    const closeCount = [r1, r2].filter(r => r.event && r.event.action === 'close').length;
    assert.equal(closeCount, 1, 'only one transition should emit a close event');

    const samples = await all('SELECT * FROM device_status WHERE device_id = ? ORDER BY id', [deviceId]);
    assert.equal(samples.length, 5, 'all raw samples must be retained (3 offline + 2 online)');
  });

  test('DB unique index rejects duplicate open events for the same device', async () => {
    const deviceId = await insertDevice('db-constraint', 30);
    await run(
      "INSERT INTO fault_events (device_id, started_at, confirmed_at, status) VALUES (?, ?, ?, 'open')",
      [deviceId, '2026-01-01T00:00:00Z', '2026-01-01T00:02:00Z']
    );

    await assert.rejects(
      () => run(
        "INSERT INTO fault_events (device_id, started_at, confirmed_at, status) VALUES (?, ?, ?, 'open')",
        [deviceId, '2026-01-01T00:03:00Z', '2026-01-01T00:05:00Z']
      ),
      /UNIQUE constraint/i
    );

    const openEvents = await all(
      "SELECT * FROM fault_events WHERE device_id = ? AND status = 'open'",
      [deviceId]
    );
    assert.equal(openEvents.length, 1);

    await run(
      "UPDATE fault_events SET status = 'recovered', recovered_at = confirmed_at, duration_seconds = 0 WHERE id = ?",
      [openEvents[0].id]
    );
    const secondId = await run(
      "INSERT INTO fault_events (device_id, started_at, confirmed_at, status) VALUES (?, ?, ?, 'open')",
      [deviceId, '2026-01-01T00:10:00Z', '2026-01-01T00:12:00Z']
    );
    assert.ok(secondId.lastID > 0);
  });
});
