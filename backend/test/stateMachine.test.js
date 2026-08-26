const test = require('node:test');
const assert = require('node:assert');
const {
  MONITOR_STATUS,
  initialMonitorState,
  processSample,
  replaySamples
} = require('../stateMachine');

const T0 = 1_700_000_000_000;
const SECOND = 1000;

function feed(state, results, startAt = T0, step = SECOND) {
  let current = state;
  const events = [];
  results.forEach((isOnline, index) => {
    const result = processSample(current, { isOnline, at: startAt + index * step });
    current = result.state;
    events.push(...result.events);
  });
  return { state: current, events };
}

test('初始状态为待确认，首次检查及样本不足时保持待确认', () => {
  let state = initialMonitorState();
  assert.strictEqual(state.status, MONITOR_STATUS.PENDING);

  const first = processSample(state, { isOnline: true, at: T0 });
  assert.strictEqual(first.state.status, MONITOR_STATUS.PENDING);
  assert.strictEqual(first.state.onlineStreak, 1);
  assert.deepStrictEqual(first.events, []);

  const firstOffline = processSample(initialMonitorState(), { isOnline: false, at: T0 });
  assert.strictEqual(firstOffline.state.status, MONITOR_STATUS.PENDING);
  assert.strictEqual(firstOffline.state.offlineStreak, 1);

  const twoOffline = feed(initialMonitorState(), [false, false]);
  assert.strictEqual(twoOffline.state.status, MONITOR_STATUS.PENDING);
  assert.strictEqual(twoOffline.events.length, 0);
});

test('待确认状态下连续2次在线转为在线', () => {
  const result = feed(initialMonitorState(), [true, true]);
  assert.strictEqual(result.state.status, MONITOR_STATUS.ONLINE);
  assert.strictEqual(result.events.length, 0);
});

test('连续3次离线才确认故障并打开事件，开始时间为首次离线时间', () => {
  const result = feed(initialMonitorState(), [false, false, false]);
  assert.strictEqual(result.state.status, MONITOR_STATUS.OFFLINE);
  assert.strictEqual(result.state.offlineStreak, 3);
  assert.strictEqual(result.events.length, 1);
  assert.strictEqual(result.events[0].type, 'incident_opened');
  assert.strictEqual(result.events[0].startedAt, T0);
  assert.strictEqual(result.events[0].confirmedAt, T0 + 2 * SECOND);
});

test('已在线设备的瞬时丢包（1-2次离线）不产生状态抖动', () => {
  const online = feed(initialMonitorState(), [true, true]);
  const oneLoss = processSample(online.state, { isOnline: false, at: T0 + 2 * SECOND });
  assert.strictEqual(oneLoss.state.status, MONITOR_STATUS.ONLINE);
  assert.deepStrictEqual(oneLoss.events, []);

  const twoLosses = feed(online.state, [false, false], T0 + 2 * SECOND);
  assert.strictEqual(twoLosses.state.status, MONITOR_STATUS.ONLINE);
  assert.strictEqual(twoLosses.events.length, 0);

  const thirdLoss = processSample(twoLosses.state, { isOnline: false, at: T0 + 4 * SECOND });
  assert.strictEqual(thirdLoss.state.status, MONITOR_STATUS.OFFLINE);
  assert.strictEqual(thirdLoss.events.length, 1);
  assert.strictEqual(thirdLoss.events[0].type, 'incident_opened');
  assert.strictEqual(thirdLoss.events[0].startedAt, T0 + 2 * SECOND);
});

test('故障中单次在线不恢复（抖动），连续2次在线才恢复并关闭事件', () => {
  const opened = feed(initialMonitorState(), [false, false, false]);
  assert.strictEqual(opened.state.status, MONITOR_STATUS.OFFLINE);

  const oneOnline = processSample(opened.state, { isOnline: true, at: T0 + 3 * SECOND });
  assert.strictEqual(oneOnline.state.status, MONITOR_STATUS.OFFLINE);
  assert.strictEqual(oneOnline.events.length, 0);
  assert.strictEqual(oneOnline.state.onlineStreak, 1);

  const offlineAgain = processSample(oneOnline.state, { isOnline: false, at: T0 + 4 * SECOND });
  assert.strictEqual(offlineAgain.state.status, MONITOR_STATUS.OFFLINE);
  assert.strictEqual(offlineAgain.events.length, 0);
  assert.strictEqual(offlineAgain.state.onlineStreak, 0);
  assert.strictEqual(offlineAgain.state.offlineStreak, 1);

  const backOnline = processSample(offlineAgain.state, { isOnline: true, at: T0 + 5 * SECOND });
  assert.strictEqual(backOnline.state.status, MONITOR_STATUS.OFFLINE);
  const recovered = processSample(backOnline.state, { isOnline: true, at: T0 + 6 * SECOND });
  assert.strictEqual(recovered.state.status, MONITOR_STATUS.ONLINE);
  assert.strictEqual(recovered.events.length, 1);
  assert.strictEqual(recovered.events[0].type, 'incident_recovered');
  assert.strictEqual(recovered.events[0].recoveredAt, T0 + 6 * SECOND);
  assert.strictEqual(recovered.state.openIncidentId, null);
});

test('重复恢复：恢复后继续收到在线样本不产生任何事件', () => {
  const recovered = feed(initialMonitorState(), [
    false, false, false, true, true, true, true, true
  ]);
  assert.strictEqual(recovered.state.status, MONITOR_STATUS.ONLINE);
  const opened = recovered.events.filter(e => e.type === 'incident_opened');
  const recoveredEvents = recovered.events.filter(e => e.type === 'incident_recovered');
  assert.strictEqual(opened.length, 1);
  assert.strictEqual(recoveredEvents.length, 1);
});

test('每台设备同时最多一个未恢复事件：故障期间持续离线不重复打开', () => {
  const result = feed(initialMonitorState(), [false, false, false, false, false, false]);
  assert.strictEqual(result.state.status, MONITOR_STATUS.OFFLINE);
  assert.strictEqual(result.events.length, 1);
  assert.strictEqual(result.events[0].type, 'incident_opened');
  assert.strictEqual(result.state.offlineStreak, 6);
});

test('恢复后再次连续3次离线会打开新事件（事件可串联）', () => {
  const result = feed(initialMonitorState(), [
    false, false, false, true, true,
    false, false, false, true, true
  ]);
  const opened = result.events.filter(e => e.type === 'incident_opened');
  const recoveredEvents = result.events.filter(e => e.type === 'incident_recovered');
  assert.strictEqual(opened.length, 2);
  assert.strictEqual(recoveredEvents.length, 2);
  assert.strictEqual(result.state.status, MONITOR_STATUS.ONLINE);
  assert.notStrictEqual(opened[0].confirmedAt, opened[1].confirmedAt);
});

test('确定性：相同样本序列在假时钟下产生完全相同的结果', () => {
  const sequence = [false, true, false, false, false, true, false, true, true, false];
  const run1 = replaySamples(
    sequence.map((isOnline, i) => ({ isOnline, at: T0 + i * SECOND }))
  );
  const run2 = replaySamples(
    sequence.map((isOnline, i) => ({ isOnline, at: T0 + i * SECOND }))
  );
  assert.deepStrictEqual(run1, run2);
});
