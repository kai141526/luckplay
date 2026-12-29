/**
 * 单选 SKU 选择纯逻辑（与 SingleSkuPickerModal 配套，供轻量边界单测）：
 * 点击已选中的行 = 取消选择；点击未选中的行 = 选中该行（单选语义，跨页/筛选保持）。
 */
export function nextSingleSelection(prevId: string | null, clickedId: string): string {
  return prevId === clickedId ? '' : clickedId;
}
