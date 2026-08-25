const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { transition, createInitialState, STATES } = require('./stateMachine');

const T0 = '2026-01-01T00:00:00.000Z';
const T1 = '2026-01-01T00:01:00.000Z';
const T2 = '2026-01-01T00:02:00.000Z';
const T3 = '2026-01-01T00:03:00.000Z';
const T4 = '2026-01-01T00:04:00.000Z';
const T5 = '2026-01-01T00:05:00.000Z';

function feed(initialState, samples) {
  let state = initialState;
  const events = [];
  const states = [];
  for (const [isOnline, now] of samples) {
    const result = transition(state, isOnline, now);
    state = result.state;
    states.push(state.state);
    if (result.event) events.push(result.event);
  }
  return { state, events, states };
}

describe('stateMachine', () => {
  test('initial state is pending', () => {
    const s = createInitialState();
    assert.equal(s.state, STATES.PENDING);
    assert.equal(s.consecutiveOffline, 0);
    assert.equal(s.consecutiveOnline, 0);
  });

  test('pending requires 2 consecutive online to confirm online', () => {
    const { state, events, states } = feed(createInitialState(), [
      [true, T0],
      [true, T1]
    ]);
    assert.deepEqual(states, [STATES.PENDING, STATES.ONLINE]);
    assert.equal(events.length, 0);
    assert.equal(state.consecutiveOnline, 2);
    assert.equal(state.streakStartedAt, T0);
  });

  test('pending requires 3 consecutive offline to open fault', () => {
    const { state, events, states } = feed(createInitialState(), [
      [false, T0],
      [false, T1],
      [false, T2]
    ]);
    assert.deepEqual(states, [STATES.PENDING, STATES.PENDING, STATES.FAULT]);
    assert.equal(events.length, 1);
    assert.equal(events[0].action, 'open');
    assert.equal(events[0].startedAt, T0);
    assert.equal(events[0].confirmedAt, T2);
    assert.equal(state.consecutiveOffline, 3);
    assert.equal(state.openEventId, null);
  });

  test('single online during offline streak resets counter and stays pending', () => {
    const { state, events, states } = feed(createInitialState(), [
      [false, T0],
      [false, T1],
      [true, T2],
      [true, T3]
    ]);
    assert.deepEqual(states, [STATES.PENDING, STATES.PENDING, STATES.PENDING, STATES.ONLINE]);
    assert.equal(events.length, 0);
    assert.equal(state.consecutiveOffline, 0);
    assert.equal(state.consecutiveOnline, 2);
    assert.equal(state.streakStartedAt, T2);
  });

  test('online to fault: 3 consecutive offline opens event with first offline as startedAt', () => {
    const online = { state: STATES.ONLINE, consecutiveOffline: 0, consecutiveOnline: 5, streakStartedAt: T0, openEventId: null };
    const { state, events, states } = feed(online, [
      [false, T1],
      [false, T2],
      [false, T3]
    ]);
    assert.deepEqual(states, [STATES.ONLINE, STATES.ONLINE, STATES.FAULT]);
    assert.equal(events.length, 1);
    assert.equal(events[0].action, 'open');
    assert.equal(events[0].startedAt, T1);
    assert.equal(events[0].confirmedAt, T3);
    assert.equal(state.state, STATES.FAULT);
    assert.equal(state.consecutiveOffline, 3);
  });

  test('fault recovery: 2 consecutive online closes event', () => {
    const fault = { state: STATES.FAULT, consecutiveOffline: 3, consecutiveOnline: 0, streakStartedAt: T0, openEventId: 42 };
    const { state, events, states } = feed(fault, [
      [true, T1],
      [true, T2]
    ]);
    assert.deepEqual(states, [STATES.FAULT, STATES.ONLINE]);
    assert.equal(events.length, 1);
    assert.equal(events[0].action, 'close');
    assert.equal(events[0].recoveredAt, T2);
    assert.equal(state.state, STATES.ONLINE);
    assert.equal(state.openEventId, 42);
  });

  test('single online during fault does not close (jitter tolerance)', () => {
    const fault = { state: STATES.FAULT, consecutiveOffline: 3, consecutiveOnline: 0, streakStartedAt: T0, openEventId: 42 };
    const { state, events, states } = feed(fault, [
      [true, T1],
      [false, T2],
      [false, T3],
      [false, T4]
    ]);
    assert.deepEqual(states, [STATES.FAULT, STATES.FAULT, STATES.FAULT, STATES.FAULT]);
    assert.equal(events.length, 0);
    assert.equal(state.consecutiveOnline, 0);
    assert.equal(state.consecutiveOffline, 3);
    assert.equal(state.streakStartedAt, T2);
  });

  test('duplicate recovery: already online, further online samples do not emit close events', () => {
    const online = { state: STATES.ONLINE, consecutiveOffline: 0, consecutiveOnline: 2, streakStartedAt: T0, openEventId: null };
    const { state, events, states } = feed(online, [
      [true, T1],
      [true, T2],
      [true, T3]
    ]);
    assert.deepEqual(states, [STATES.ONLINE, STATES.ONLINE, STATES.ONLINE]);
    assert.equal(events.length, 0);
  });

  test('already in fault with further offline does not open a second event', () => {
    const fault = { state: STATES.FAULT, consecutiveOffline: 3, consecutiveOnline: 0, streakStartedAt: T0, openEventId: 42 };
    const { state, events, states } = feed(fault, [
      [false, T1],
      [false, T2]
    ]);
    assert.deepEqual(states, [STATES.FAULT, STATES.FAULT]);
    assert.equal(events.length, 0);
    assert.equal(state.consecutiveOffline, 5);
  });

  test('full lifecycle: online -> fault -> recover -> fault again with jitter', () => {
    const { state, events, states } = feed(createInitialState(), [
      [true, T0],
      [true, T1],
      [false, T2],
      [false, T3],
      [false, T4],
      [true, T5],
      [false, '2026-01-01T00:06:00.000Z'],
      [true, '2026-01-01T00:07:00.000Z'],
      [true, '2026-01-01T00:08:00.000Z']
    ]);
    assert.equal(states[0], STATES.PENDING);
    assert.equal(states[1], STATES.ONLINE);
    assert.equal(states[4], STATES.FAULT);
    assert.equal(events.length, 2);
    assert.equal(events[0].action, 'open');
    assert.equal(events[0].startedAt, T2);
    assert.equal(events[1].action, 'close');
    assert.equal(events[1].recoveredAt, '2026-01-01T00:08:00.000Z');
    assert.equal(state.state, STATES.ONLINE);
  });

  test('mixed samples in pending never open or close prematurely', () => {
    const { state, events } = feed(createInitialState(), [
      [true, T0],
      [false, T1],
      [true, T2],
      [false, T3],
      [true, T4]
    ]);
    assert.equal(events.length, 0);
    assert.equal(state.state, STATES.PENDING);
    assert.equal(state.consecutiveOnline, 1);
    assert.equal(state.consecutiveOffline, 0);
  });

  test('normalizeState handles null/undefined input gracefully', () => {
    const { transition } = require('./stateMachine');
    const result = transition(null, true, T0);
    assert.equal(result.state.state, STATES.PENDING);
    assert.equal(result.state.consecutiveOnline, 1);
  });

  test('fault open event startedAt equals first offline of the streak even after prior online streak', () => {
    const online = { state: STATES.ONLINE, consecutiveOffline: 0, consecutiveOnline: 10, streakStartedAt: T0, openEventId: null };
    const { events } = feed(online, [
      [false, T2],
      [false, T3],
      [false, T4]
    ]);
    assert.equal(events[0].startedAt, T2);
    assert.equal(events[0].confirmedAt, T4);
  });
});
