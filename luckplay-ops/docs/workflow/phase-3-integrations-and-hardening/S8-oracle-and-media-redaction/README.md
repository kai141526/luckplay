# Phase 3 · 大切片 S8：五源夜间抓价、策略 A 切版与内存脱敏图床

> 上级入口：[INDEX.md](../../../INDEX.md) · 常驻红线：[00-top0-invariants.md](../../../00-top0-invariants.md)

## 目标
在主业务和事件中心稳定运行后，将人工定价升级为五源自动采集参考体系（完整复用泰国站 D-090 / D-098 规则：Yuyu-tei / SNKRDUNK / Renaiss / PriceCharting / Collectr），接入 `libvips` 内存级实拍脱敏，并启用策略 A 夜间自动切版与暴涨暴跌对称熔断。

## 子切片顺序
1. [S8.1 五源夜间采集接入](S8.1-five-source-collectors.md)（`NORMAL`）
2. [S8.2 策略 A 自动切版与 `libvips` 内存脱敏](S8.2-strategy-a-and-libvips.md)（`HIGH`）
