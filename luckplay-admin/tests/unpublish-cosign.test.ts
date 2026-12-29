import assert from 'node:assert/strict';
import test from 'node:test';
import {
  unpublishErrorMessage,
  approvalStatusAt,
  matchesUnpublishApproval,
  buildUnpublishCanonical,
  isApprovalExpired,
  normalizeApprovalId,
} from '../src/modules/pack-studio/helpers';

test('下架双签 canonical：同卡包同模式同站点集合恒定，参数任一变化即不同', () => {
  // 站点集合去重 + 大写 + 排序，顺序与大小写不影响签名
  const a = buildUnpublishCanonical('pack-1', 'GRACEFUL_OFFLINE', ['th', 'SG', 'th', ' sg ']);
  const b = buildUnpublishCanonical('pack-1', 'GRACEFUL_OFFLINE', ['SG', 'TH']);
  assert.equal(a, b);
  assert.equal(a, 'PACK_UNPUBLISH|pack-1|GRACEFUL_OFFLINE|SG,TH');

  // 换模式 → 不同
  assert.notEqual(buildUnpublishCanonical('pack-1', 'EMERGENCY_HALT', ['TH']), a);
  // 紧急硬停忽略站点集合（后端站点数组恒为空）
  assert.equal(
    buildUnpublishCanonical('pack-1', 'EMERGENCY_HALT', ['TH', 'SG']),
    'PACK_UNPUBLISH|pack-1|EMERGENCY_HALT|',
  );
  // 换卡包 → 不同
  assert.notEqual(buildUnpublishCanonical('pack-2', 'GRACEFUL_OFFLINE', ['TH']), a);
});

test('审批单 ID 归一化：兼容 APR- 前缀与空白，非法输入返回空串', () => {
  // 纯数字 ID 原样通过
  assert.equal(normalizeApprovalId('130936073042792448'), '130936073042792448');
  // 整串审批单号（APR- 前缀自动剥离，大小写不敏感）
  assert.equal(normalizeApprovalId('APR-130936073042792448'), '130936073042792448');
  assert.equal(normalizeApprovalId('apr-130936073042792448'), '130936073042792448');
  // 首尾/内部空白容忍
  assert.equal(normalizeApprovalId('  APR-130936073042792448  '), '130936073042792448');
  assert.equal(normalizeApprovalId('130936073042792448 '), '130936073042792448');
  // 非法输入 → 空串（调用方报错提示）
  assert.equal(normalizeApprovalId(''), '');
  assert.equal(normalizeApprovalId('APR-'), '');
  assert.equal(normalizeApprovalId('ABC123'), '');
  assert.equal(normalizeApprovalId('13093 6073042792 448x'), '');
});

test('审批单过期判定：过期即禁用 2签，非法时间串视为未过期（保守展示由后端兜底）', () => {
  const expires = '2026-12-28T00:35:57.916Z';
  // 未到过期时间
  assert.equal(isApprovalExpired(expires, Date.parse('2026-12-28T00:35:57.000Z')), false);
  // 恰好到达过期时刻即视为过期
  assert.equal(isApprovalExpired(expires, Date.parse('2026-12-28T00:35:57.916Z')), true);
  assert.equal(isApprovalExpired(expires, Date.parse('2026-12-28T00:36:00.000Z')), true);
  // 非法/缺失时间串 → 不拦截（交后端校验），避免前端误杀有效单
  assert.equal(isApprovalExpired('', Date.now()), false);
  assert.equal(isApprovalExpired('not-a-date', Date.now()), false);
});

test('扫描器落库前待签和已批均按截止时间失效，终态保持不变', () => {
  const expires_at = '2026-12-28T00:00:00Z';
  const now = Date.parse(expires_at);
  for (const status of ['PENDING_CHECKER', 'APPROVED']) {
    assert.equal(approvalStatusAt({ status, expires_at }, now - 1), status);
    assert.equal(approvalStatusAt({ status, expires_at }, now), 'EXPIRED');
  }
  for (const status of ['EXPIRED', 'REJECTED', 'CONSUMED']) {
    assert.equal(approvalStatusAt({ status, expires_at }, now + 1), status);
  }
});

test('下架审批仅匹配当前站点、卡包、版本、币种及模式摘要', () => {
  const row = { site_code: 'TH', target_order_id: '123', amount_minor: 1, currency: 'USD', dest_hash: 'hash' };
  assert.equal(matchesUnpublishApproval(row, 'TH', '123', 0, 'hash'), true);
  for (const change of [{ site_code: 'VN' }, { target_order_id: '124' }, { amount_minor: 2 },
    { currency: 'THB' }, { dest_hash: '' }, { dest_hash: 'other' }]) {
    assert.equal(matchesUnpublishApproval({ ...row, ...change }, 'TH', '123', 1, 'hash'), false);
  }
});

test('下架错误按管理端语言展示，不透传内部英文异常', () => {
  assert.match(unpublishErrorMessage('zh-Hans', 'APPROVAL_CONFLICT'), /审批单/);
  assert.match(unpublishErrorMessage('zh-Hant', 'APPROVAL_CONFLICT'), /審批單/);
  assert.match(unpublishErrorMessage('en', 'APPROVAL_CONFLICT'), /Approval/);
  assert.match(unpublishErrorMessage('zh-Hans', 'APPROVAL_EXPIRED'), /过期/);
  assert.match(unpublishErrorMessage('zh-Hans', 'adminauth: resource already exists or state conflict'), /^下架操作/);
});
