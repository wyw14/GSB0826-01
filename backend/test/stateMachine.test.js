/**
 * 状态机单元测试：假时钟（显式传入 nowIso）+ 伪探测样本，完全确定性。
 */
const { test } = require('node:test');
const assert = require('node:assert');
const { applySample, createInitialState, STATUS } = require('../stateMachine');

const online = { isOnline: true, responseTime: 10 };
const offline = { isOnline: false, responseTime: null };

function t(seconds) {
  return new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)).toISOString();
}

// 连续送入样本，返回最终 { state, actions(累计) }
function feed(state, samples) {
  let allActions = [];
  let current = state;
  for (const { sample, now } of samples) {
    const r = applySample(current, sample, now);
    current = r.state;
    allActions = allActions.concat(r.actions);
  }
  return { state: current, actions: allActions };
}

test('首次检查样本不足：保持待确认', () => {
  let s = createInitialState();
  assert.strictEqual(s.status, STATUS.PENDING);

  // 1 次在线不足以确认
  let r = applySample(s, online, t(0));
  assert.strictEqual(r.state.status, STATUS.PENDING);
  assert.strictEqual(r.actions.length, 0);

  // 1 次离线也不足以确认
  r = applySample(r.state, offline, t(10));
  assert.strictEqual(r.state.status, STATUS.PENDING);
  assert.strictEqual(r.actions.length, 0);
});

test('连续2次在线：确认为已恢复，且不产生事件', () => {
  const { state, actions } = feed(createInitialState(), [
    { sample: online, now: t(0) },
    { sample: online, now: t(10) }
  ]);
  assert.strictEqual(state.status, STATUS.RECOVERED);
  assert.strictEqual(state.consecutiveOnline, 2);
  assert.strictEqual(actions.length, 0);
});

test('连续3次离线：打开故障事件，事件开始时间为首个离线样本', () => {
  const { state, actions } = feed(createInitialState(), [
    { sample: offline, now: t(1) },
    { sample: offline, now: t(2) },
    { sample: offline, now: t(3) }
  ]);
  assert.strictEqual(state.status, STATUS.FAULTING);
  assert.strictEqual(actions.length, 1);
  assert.strictEqual(actions[0].type, 'open_event');
  assert.strictEqual(actions[0].startedAt, t(1));
  assert.strictEqual(actions[0].confirmedAt, t(3));
  assert.deepStrictEqual(state.openEvent, { id: null, startedAt: t(1) });
});

test('故障确认后继续离线：不重复打开事件（最多一个未恢复事件）', () => {
  const { state, actions } = feed(createInitialState(), [
    { sample: offline, now: t(1) },
    { sample: offline, now: t(2) },
    { sample: offline, now: t(3) },
    { sample: offline, now: t(4) },
    { sample: offline, now: t(5) }
  ]);
  assert.strictEqual(state.status, STATUS.FAULTING);
  assert.strictEqual(actions.filter(a => a.type === 'open_event').length, 1);
});

test('抖动恢复：on/off 交替不复位故障，连续2次在线才关闭事件并计算时长', () => {
  // 3 次离线确认故障（streak 从 t(1) 开始）
  let { state } = feed(createInitialState(), [
    { sample: offline, now: t(1) },
    { sample: offline, now: t(2) },
    { sample: offline, now: t(3) }
  ]);
  state.openEvent.id = 42; // 模拟持久层回填的事件 id

  // 抖动：on, off -> 在线计数被重置，事件保持打开
  let r = applySample(state, online, t(4));
  assert.strictEqual(r.state.consecutiveOnline, 1);
  assert.ok(r.state.openEvent);
  r = applySample(r.state, offline, t(5));
  assert.strictEqual(r.state.consecutiveOnline, 0);
  assert.strictEqual(r.state.consecutiveOffline, 1);
  assert.ok(r.state.openEvent, '事件仍未恢复');
  assert.strictEqual(r.actions.length, 0);

  // 再 on, off -> 依然未连续2次在线
  r = applySample(r.state, online, t(6));
  r = applySample(r.state, offline, t(7));
  assert.ok(r.state.openEvent, '抖动期间事件不应被关闭');

  // 连续 2 次在线 -> 关闭事件
  r = applySample(r.state, online, t(8));
  assert.strictEqual(r.actions.length, 0);
  r = applySample(r.state, online, t(9));
  assert.strictEqual(r.actions.length, 1);
  assert.strictEqual(r.actions[0].type, 'close_event');
  assert.strictEqual(r.actions[0].eventId, 42);
  assert.strictEqual(r.actions[0].recoveredAt, t(9));
  // 时长 = 恢复时间 - 事件开始时间 = 9s - 1s = 8000ms
  assert.strictEqual(r.actions[0].durationMs, 8000);
  assert.strictEqual(r.state.status, STATUS.RECOVERED);
  assert.strictEqual(r.state.openEvent, null);
});

test('重复恢复：已恢复后的在线样本不再产生关闭动作', () => {
  let { state } = feed(createInitialState(), [
    { sample: offline, now: t(1) },
    { sample: offline, now: t(2) },
    { sample: offline, now: t(3) },
    { sample: online, now: t(4) },
    { sample: online, now: t(5) }
  ]);
  assert.strictEqual(state.status, STATUS.RECOVERED);

  // 恢复后再来在线样本：无任何动作
  const r = applySample(state, online, t(6));
  assert.strictEqual(r.actions.length, 0);
  assert.strictEqual(r.state.status, STATUS.RECOVERED);
});

test('恢复后再次连续3次离线：打开新事件', () => {
  const { state, actions } = feed(createInitialState(), [
    { sample: offline, now: t(1) },
    { sample: offline, now: t(2) },
    { sample: offline, now: t(3) },
    { sample: online, now: t(4) },
    { sample: online, now: t(5) },
    { sample: offline, now: t(6) },
    { sample: offline, now: t(7) },
    { sample: offline, now: t(8) }
  ]);
  assert.strictEqual(state.status, STATUS.FAULTING);
  const opens = actions.filter(a => a.type === 'open_event');
  const closes = actions.filter(a => a.type === 'close_event');
  assert.strictEqual(opens.length, 2);
  assert.strictEqual(closes.length, 1);
  assert.strictEqual(opens[1].startedAt, t(6));
});

test('故障中经历服务重启后的状态恢复：从持久化状态继续迁移', () => {
  // 模拟“重启前”：2 次离线后的状态
  const { state: beforeRestart } = feed(createInitialState(), [
    { sample: offline, now: t(1) },
    { sample: offline, now: t(2) }
  ]);
  assert.strictEqual(beforeRestart.status, STATUS.PENDING);
  assert.strictEqual(beforeRestart.consecutiveOffline, 2);

  // “重启后”用持久化的状态继续：第 3 次离线应确认故障，且开始时间保留
  const r = applySample(beforeRestart, offline, t(3));
  assert.strictEqual(r.state.status, STATUS.FAULTING);
  assert.strictEqual(r.actions[0].type, 'open_event');
  assert.strictEqual(r.actions[0].startedAt, t(1));
});
