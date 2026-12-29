import assert from 'node:assert/strict';
import test from 'node:test';
import { nextSingleSelection } from '../src/shared/components/singleSkuPick';

test('单选 SKU 弹窗选择语义：点新行选中，点已选行取消，空值安全', () => {
  // 初次点击未选中行 → 选中
  assert.equal(nextSingleSelection(null, 'sku-1'), 'sku-1');
  assert.equal(nextSingleSelection('', 'sku-1'), 'sku-1');

  // 点击另一行 → 单选切换（不会多选）
  assert.equal(nextSingleSelection('sku-1', 'sku-2'), 'sku-2');

  // 再次点击当前已选行 → 取消选择
  assert.equal(nextSingleSelection('sku-2', 'sku-2'), '');

  // 跨页/翻页场景：已选行不在当前页，点当前页另一行 → 直接切换
  assert.equal(nextSingleSelection('sku-hidden-on-other-page', 'sku-9'), 'sku-9');

  // 空 clickedId（防御性）→ 结果为不选
  assert.equal(nextSingleSelection('sku-1', ''), '');
});
