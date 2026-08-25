/**
 * 确定性前端测试：验证设备卡片/拓扑/统计卡共用的状态展示助手，
 * 重点覆盖「确认状态」与「最近探测结果」相互矛盾的两种组合，
 * 确保卡片徽标/图标/圆点/文字统一到确认状态，探测结果单独呈现。
 *
 * 运行：node frontend/tests/faultStatus.test.mjs
 */

import assert from 'node:assert';
import {
  getConfirmedStatus,
  getStatusMeta,
  getLastProbeResult,
  STATUS_META,
  hasLastRecoveredEvent,
  formatDuration,
} from '../src/faultStatus.js';

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (err) { failed++; console.error(`  ✗ ${name}\n    ${err.message}`); }
}

console.log('== 前端状态助手测试 ==');

test('确认状态默认 pending', () => {
  assert.strictEqual(getConfirmedStatus({}), 'pending');
  assert.strictEqual(getConfirmedStatus({ confirmed_status: 'faulted' }), 'faulted');
});

// 关键组合一：确认为“故障中”，但最近探测恰好在线
test('故障中 + 最近探测在线：确认元素统一为故障，探测结果独立为在线', () => {
  const device = { confirmed_status: 'faulted', is_online: 1 };
  const meta = getStatusMeta(device);
  // 徽标/图标/圆点/文字都来自同一 meta（故障中）
  assert.strictEqual(meta.label, '故障中');
  assert.strictEqual(meta, STATUS_META.faulted);
  assert.ok(meta.dotCls.includes('red'), '圆点应为红色');
  assert.ok(meta.iconCls.includes('red'), '图标底色应为红色');
  assert.ok(meta.textCls.includes('red'), '文字应为红色');
  // 最近探测作为独立字段，显示“在线”，不影响确认状态
  const probe = getLastProbeResult(device);
  assert.strictEqual(probe.label, '在线');
  assert.ok(probe.dotCls.includes('green'));
  // 二者标签不同，证明不再混淆
  assert.notStrictEqual(meta.label, probe.label);
});

// 关键组合二：确认为“已恢复”，但最近探测恰好离线
test('已恢复 + 最近探测离线：确认元素统一为已恢复，探测结果独立为离线', () => {
  const device = { confirmed_status: 'recovered', is_online: 0 };
  const meta = getStatusMeta(device);
  assert.strictEqual(meta.label, '已恢复');
  assert.strictEqual(meta, STATUS_META.recovered);
  assert.ok(meta.dotCls.includes('green'), '圆点应为绿色');
  assert.ok(meta.iconCls.includes('green'), '图标底色应为绿色');
  assert.ok(meta.textCls.includes('green'), '文字应为绿色');
  const probe = getLastProbeResult(device);
  assert.strictEqual(probe.label, '离线');
  assert.ok(probe.dotCls.includes('red'));
  assert.notStrictEqual(meta.label, probe.label);
});

test('待确认状态与无样本探测', () => {
  const device = { confirmed_status: 'pending', is_online: null };
  assert.strictEqual(getStatusMeta(device).label, '待确认');
  assert.strictEqual(getLastProbeResult(device).label, '未检测');
});

test('未知 confirmed_status 回退为待确认样式', () => {
  assert.strictEqual(getStatusMeta({ confirmed_status: 'weird' }).label, '待确认');
});

test('最近恢复事件判定与时长格式化', () => {
  assert.strictEqual(hasLastRecoveredEvent({}), false);
  assert.strictEqual(hasLastRecoveredEvent({ last_recovered_at: '2026-01-01T00:00:00Z' }), true);
  assert.strictEqual(formatDuration(80000), '1 分 20 秒');
});

// 一致性：三视图共用同一 meta 源，标签与配色必然一致
test('三视图共用 STATUS_META，标签一致', () => {
  for (const s of ['pending', 'faulted', 'recovered']) {
    const viaHelper = getStatusMeta({ confirmed_status: s });
    assert.strictEqual(viaHelper, STATUS_META[s], `${s} 应指向同一 meta 对象`);
  }
});

console.log(`\n结果: ${passed} 通过, ${failed} 失败`);
process.exit(failed === 0 ? 0 : 1);
