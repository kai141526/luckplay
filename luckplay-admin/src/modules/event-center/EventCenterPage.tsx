import { useCallback, useEffect, useState } from 'react';
import { adminFetch, ApiError, hasPerm, type Operator } from '../../app/api';
import {
  formatUtcTimestamp,
  isRetryableDeliveryStatus,
  MAX_BATCH_RETRY,
  statusBadgeClass,
  validateBatchRetrySelection,
  type EventDeliveryDetail,
  type EventDeliveryItem,
  type EventDeliveryListResponse,
  type EventStatusCounts,
} from './eventCenterUtils';

interface EventCenterPageProps {
  operator: Operator;
  perms: string[];
  activeSite: string;
}

const EMPTY_COUNTS: EventStatusCounts = {
  pending: 0,
  processing: 0,
  retry_wait: 0,
  dead_letter: 0,
  succeeded: 0,
};

export function EventCenterPage({ operator, perms, activeSite }: EventCenterPageProps) {
  const canRetry = hasPerm(operator, perms, 'event:delivery:retry');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [eventTypeFilter, setEventTypeFilter] = useState<string>('ALL');
  const [consumerFilter, setConsumerFilter] = useState<string>('ALL');
  const [businessNoInput, setBusinessNoInput] = useState('');
  const [aggregateIdInput, setAggregateIdInput] = useState('');

  const [items, setItems] = useState<EventDeliveryItem[]>([]);
  const [counts, setCounts] = useState<EventStatusCounts>(EMPTY_COUNTS);
  const [consumers, setConsumers] = useState<string[]>([]);
  const [eventTypes, setEventTypes] = useState<string[]>([]);
  const [nextCursor, setNextCursor] = useState('');
  const [hasMore, setHasMore] = useState(false);
  const [cursorHistory, setCursorHistory] = useState<string[]>([]);
  const [currentCursor, setCurrentCursor] = useState('');

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');

  const [detailLoading, setDetailLoading] = useState(false);
  const [detail, setDetail] = useState<EventDeliveryDetail | null>(null);

  const [resetTick, setResetTick] = useState(0);

  const loadDeliveries = useCallback(
    async (cursorOverride?: string) => {
      if (!activeSite) return;
      setLoading(true);
      setErrorMsg('');
      try {
        const params = new URLSearchParams();
        params.set('site_code', activeSite);
        params.set('limit', '20');
        if (statusFilter !== 'ALL') params.set('status', statusFilter);
        if (eventTypeFilter !== 'ALL') params.set('event_type', eventTypeFilter);
        if (consumerFilter !== 'ALL') params.set('consumer_name', consumerFilter);
        if (businessNoInput.trim()) params.set('business_no', businessNoInput.trim());
        if (aggregateIdInput.trim()) params.set('aggregate_id', aggregateIdInput.trim());
        const useCursor = cursorOverride !== undefined ? cursorOverride : currentCursor;
        if (useCursor) params.set('cursor_id', useCursor);

        const data = await adminFetch<EventDeliveryListResponse>(
          `/api/v1/admin/events/deliveries?${params.toString()}`,
        );
        setItems(data.items ?? []);
        setCounts(data.counts ?? EMPTY_COUNTS);
        setConsumers(data.consumers ?? []);
        setEventTypes(data.event_types ?? []);
        setNextCursor(data.next_cursor ?? '');
        setHasMore(Boolean(data.has_more));
        setSelectedIds([]);
      } catch (err) {
        setErrorMsg(err instanceof ApiError ? `${err.code}: ${err.message}` : String(err));
      } finally {
        setLoading(false);
      }
    },
    [activeSite, statusFilter, eventTypeFilter, consumerFilter, businessNoInput, aggregateIdInput, currentCursor],
  );

  useEffect(() => {
    setCurrentCursor('');
    setCursorHistory([]);
    void loadDeliveries('');
  }, [activeSite, statusFilter, eventTypeFilter, consumerFilter, resetTick]);

  async function openDetail(deliveryId: string) {
    setDetailLoading(true);
    setErrorMsg('');
    try {
      const data = await adminFetch<EventDeliveryDetail>(
        `/api/v1/admin/events/deliveries/${encodeURIComponent(deliveryId)}`,
      );
      setDetail(data);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setDetailLoading(false);
    }
  }

  async function handleRetrySingle(deliveryId: string) {
    if (!canRetry) return;
    setRetrying(true);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      await adminFetch(`/api/v1/admin/events/deliveries/${encodeURIComponent(deliveryId)}/retry`, {
        method: 'POST',
      });
      setNoticeMsg(`已将投递 ${deliveryId} 重置为 PENDING 并唤醒 Worker 立即重跑（已写审计日志）`);
      await loadDeliveries();
      if (detail && detail.delivery.delivery_id === deliveryId) {
        await openDetail(deliveryId);
      }
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setRetrying(false);
    }
  }

  async function handleBatchRetry() {
    if (!canRetry) return;
    const check = validateBatchRetrySelection(selectedIds);
    if (!check.ok) {
      setErrorMsg(check.error ?? '无效的批量选择');
      return;
    }
    setRetrying(true);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      const res = await adminFetch<{ retried_ids: string[]; count: number }>(
        '/api/v1/admin/events/deliveries/batch-retry',
        {
          method: 'POST',
          body: JSON.stringify({ delivery_ids: selectedIds }),
        },
      );
      setNoticeMsg(`已批量重置 ${res.count} 条事件投递为 PENDING 并唤醒 Worker（已写审计日志）`);
      await loadDeliveries();
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setRetrying(false);
    }
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  const retryableOnPage = items.filter((it) => isRetryableDeliveryStatus(it.status));
  const allRetryableSelected =
    retryableOnPage.length > 0 && retryableOnPage.every((it) => selectedIds.includes(it.delivery_id));

  function toggleSelectAllRetryable() {
    if (allRetryableSelected) {
      setSelectedIds([]);
      return;
    }
    setSelectedIds(retryableOnPage.slice(0, MAX_BATCH_RETRY).map((it) => it.delivery_id));
  }

  const totalCount =
    counts.pending + counts.processing + counts.retry_wait + counts.dead_letter + counts.succeeded;

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>异步事件中心</h1>
          <p>
            0 JOIN 单表游标监控 <code>br_event_deliveries</code>（站点：{activeSite || '未选择'}）；支持按可读业务单号秒查、脱敏载荷审计与死信手动重试
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {canRetry && (
            <button
              type="button"
              className="l-btn primary"
              disabled={retrying || selectedIds.length === 0}
              onClick={() => void handleBatchRetry()}
            >
              {retrying ? '重试提交中…' : `批量重试 (${selectedIds.length}/${MAX_BATCH_RETRY})`}
            </button>
          )}
          <button
            type="button"
            className="l-btn"
            disabled={loading}
            onClick={() => void loadDeliveries()}
          >
            {loading ? '刷新中…' : '刷新'}
          </button>
        </div>
      </div>

      {/* 状态快捷筛选与徽标卡片 */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
          gap: 12,
          marginBottom: 16,
        }}
      >
        {[
          { key: 'ALL', label: '全部投递', count: totalCount, tone: '#171717' },
          { key: 'DEAD_LETTER', label: '死信 DEAD_LETTER', count: counts.dead_letter, tone: '#dc2626' },
          { key: 'RETRY_WAIT', label: '重试等待 RETRY_WAIT', count: counts.retry_wait, tone: '#d97706' },
          { key: 'PENDING', label: '待认领 PENDING', count: counts.pending, tone: '#525252' },
          { key: 'PROCESSING', label: '处理中 PROCESSING', count: counts.processing, tone: '#2563eb' },
          { key: 'SUCCEEDED', label: '已成功 SUCCEEDED', count: counts.succeeded, tone: '#16a34a' },
        ].map((card) => {
          const active = statusFilter === card.key;
          return (
            <button
              key={card.key}
              type="button"
              className="luka-card"
              onClick={() => setStatusFilter(card.key)}
              style={{
                textAlign: 'left',
                padding: '12px 14px',
                cursor: 'pointer',
                border: active ? `1.5px solid ${card.tone}` : '1px solid #e5e5e5',
                background: active ? '#fafafa' : '#fff',
              }}
            >
              <div style={{ fontSize: 12, color: '#737373', marginBottom: 4 }}>{card.label}</div>
              <div style={{ fontSize: 22, fontWeight: 700, color: card.tone, fontVariantNumeric: 'tabular-nums' }}>
                {card.count}
              </div>
            </button>
          );
        })}
      </div>

      {/* 单表筛选栏 */}
      <div className="luka-card" style={{ padding: 14, marginBottom: 16 }}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
            gap: 10,
            alignItems: 'end',
          }}
        >
          <div>
            <label className="luka-field-label">业务单号 (0 JOIN)</label>
            <input
              className="l-input"
              placeholder="如 CSH... / PAY... / SHP... / DRW..."
              value={businessNoInput}
              onChange={(e) => setBusinessNoInput(e.target.value)}
            />
          </div>
          <div>
            <label className="luka-field-label">聚合根 ID</label>
            <input
              className="l-input"
              placeholder="aggregate_id 精确检索"
              value={aggregateIdInput}
              onChange={(e) => setAggregateIdInput(e.target.value)}
            />
          </div>
          <div>
            <label className="luka-field-label">领域事件类型</label>
            <select
              className="l-input"
              value={eventTypeFilter}
              onChange={(e) => setEventTypeFilter(e.target.value)}
            >
              <option value="ALL">全部事件类型</option>
              {eventTypes.map((et) => (
                <option key={et} value={et}>
                  {et}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="luka-field-label">订阅消费者</label>
            <select
              className="l-input"
              value={consumerFilter}
              onChange={(e) => setConsumerFilter(e.target.value)}
            >
              <option value="ALL">全部消费者</option>
              {consumers.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="l-btn primary"
              onClick={() => {
                setCurrentCursor('');
                setCursorHistory([]);
                void loadDeliveries('');
              }}
            >
              查询
            </button>
            <button
              type="button"
              className="l-btn"
              onClick={() => {
                setStatusFilter('ALL');
                setEventTypeFilter('ALL');
                setConsumerFilter('ALL');
                setBusinessNoInput('');
                setAggregateIdInput('');
                setCurrentCursor('');
                setCursorHistory([]);
                setResetTick((n) => n + 1);
              }}
            >
              重置
            </button>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="luka-alert error" style={{ marginBottom: 12 }}>
          {errorMsg}
        </div>
      )}
      {noticeMsg && (
        <div className="luka-alert success" style={{ marginBottom: 12 }}>
          {noticeMsg}
        </div>
      )}

      {/* 投递记录单表 */}
      <div className="luka-card" style={{ overflowX: 'auto' }}>
        <table className="l-table">
          <thead>
            <tr>
              <th style={{ width: 36 }}>
                <input
                  type="checkbox"
                  disabled={!canRetry || retryableOnPage.length === 0}
                  checked={allRetryableSelected}
                  onChange={toggleSelectAllRetryable}
                  title="全选本页可重试记录（DEAD_LETTER / RETRY_WAIT）"
                />
              </th>
              <th>投递 ID / 事件 ID</th>
              <th>事件类型</th>
              <th>业务单号 / 聚合根</th>
              <th>消费者</th>
              <th>状态</th>
              <th>重试 / 累计</th>
              <th>下次重试 / 完成时间</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr>
                <td colSpan={9} style={{ textAlign: 'center', padding: 28, color: '#737373' }}>
                  {loading ? '加载中…' : '当前筛选条件下暂无事件投递记录'}
                </td>
              </tr>
            ) : (
              items.map((row) => {
                const retryable = isRetryableDeliveryStatus(row.status);
                const checked = selectedIds.includes(row.delivery_id);
                return (
                  <tr key={row.delivery_id}>
                    <td>
                      <input
                        type="checkbox"
                        disabled={!canRetry || !retryable}
                        checked={checked}
                        onChange={() => toggleSelect(row.delivery_id)}
                      />
                    </td>
                    <td style={{ fontFamily: 'monospace', fontSize: 12 }}>
                      <div>{row.delivery_id}</div>
                      <div style={{ color: '#737373' }}>ev:{row.event_id}</div>
                    </td>
                    <td>
                      <strong>{row.event_type}</strong>
                      <div style={{ fontSize: 11, color: '#737373' }}>{row.aggregate_type}</div>
                    </td>
                    <td style={{ fontFamily: 'monospace', fontSize: 12 }}>
                      <div>{row.business_no || '—'}</div>
                      {row.aggregate_id !== row.business_no && (
                        <div style={{ color: '#737373' }}>{row.aggregate_id}</div>
                      )}
                    </td>
                    <td>
                      <span className="l-badge gray">{row.consumer_name}</span>
                    </td>
                    <td>
                      <span className={statusBadgeClass(row.status)}>{row.status}</span>
                      {row.last_error && (
                        <div
                          style={{
                            fontSize: 11,
                            color: '#b91c1c',
                            maxWidth: 200,
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            marginTop: 3,
                          }}
                          title={row.last_error}
                        >
                          {row.last_error}
                        </div>
                      )}
                    </td>
                    <td style={{ fontVariantNumeric: 'tabular-nums', fontSize: 12 }}>
                      <div>
                        本轮 {row.retry_count}/{row.max_retries}
                      </div>
                      <div style={{ color: '#737373' }}>累计 {row.total_attempts} 次</div>
                    </td>
                    <td style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                      {row.status === 'SUCCEEDED'
                        ? formatUtcTimestamp(row.completed_at)
                        : formatUtcTimestamp(row.next_retry_at)}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          className="l-btn"
                          onClick={() => void openDetail(row.delivery_id)}
                        >
                          载荷详情
                        </button>
                        {canRetry && retryable && (
                          <button
                            type="button"
                            className="l-btn primary"
                            disabled={retrying}
                            onClick={() => void handleRetrySingle(row.delivery_id)}
                          >
                            重试
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>

        {/* 游标分页底栏 */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '12px 16px',
            borderTop: '1px solid #f0f0f0',
            fontSize: 13,
          }}
        >
          <span style={{ color: '#737373' }}>
            第 {cursorHistory.length + 1} 页 · 本页 {items.length} 条（0 JOIN 游标扫描）
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="l-btn"
              disabled={cursorHistory.length === 0 || loading}
              onClick={() => {
                const prev = cursorHistory[cursorHistory.length - 1] ?? '';
                setCursorHistory((h) => h.slice(0, -1));
                setCurrentCursor(prev);
                void loadDeliveries(prev);
              }}
            >
              上一页
            </button>
            <button
              type="button"
              className="l-btn"
              disabled={!hasMore || !nextCursor || loading}
              onClick={() => {
                setCursorHistory((h) => [...h, currentCursor]);
                setCurrentCursor(nextCursor);
                void loadDeliveries(nextCursor);
              }}
            >
              下一页
            </button>
          </div>
        </div>
      </div>

      {/* 脱敏详情弹窗 */}
      {(detail || detailLoading) && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.45)',
            display: 'flex',
            justifyContent: 'flex-end',
            zIndex: 60,
          }}
          onClick={() => !detailLoading && setDetail(null)}
        >
          <div
            className="luka-card"
            style={{
              width: 'min(560px, 94vw)',
              height: '100%',
              borderRadius: 0,
              padding: 20,
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 style={{ margin: 0, fontSize: 17 }}>事件投递与脱敏载荷详情</h2>
              <button type="button" className="l-btn" onClick={() => setDetail(null)}>
                关闭
              </button>
            </div>
            {detailLoading || !detail ? (
              <div style={{ color: '#737373' }}>加载详情中…</div>
            ) : (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: 13 }}>
                  <div>
                    <span style={{ color: '#737373' }}>投递 ID：</span>
                    <code>{detail.delivery.delivery_id}</code>
                  </div>
                  <div>
                    <span style={{ color: '#737373' }}>事件 ID：</span>
                    <code>{detail.delivery.event_id}</code>
                  </div>
                  <div>
                    <span style={{ color: '#737373' }}>事件类型：</span>
                    <strong>{detail.delivery.event_type}</strong>
                  </div>
                  <div>
                    <span style={{ color: '#737373' }}>消费者：</span>
                    <code>{detail.delivery.consumer_name}</code>
                  </div>
                  <div>
                    <span style={{ color: '#737373' }}>业务单号：</span>
                    <code>{detail.delivery.business_no}</code>
                  </div>
                  <div>
                    <span style={{ color: '#737373' }}>当前状态：</span>
                    <span className={statusBadgeClass(detail.delivery.status)}>
                      {detail.delivery.status}
                    </span>
                  </div>
                  <div>
                    <span style={{ color: '#737373' }}>重试 / 累计：</span>
                    {detail.delivery.retry_count}/{detail.delivery.max_retries}（累计 {detail.delivery.total_attempts} 次）
                  </div>
                  <div>
                    <span style={{ color: '#737373' }}>业务发生时间：</span>
                    {formatUtcTimestamp(detail.occurred_at)}
                  </div>
                  <div style={{ gridColumn: '1 / -1' }}>
                    <span style={{ color: '#737373' }}>幂等键：</span>
                    <code>{detail.idempotency_key}</code>
                  </div>
                </div>

                {detail.delivery.last_error && (
                  <div className="luka-alert error">
                    <div style={{ fontWeight: 600, marginBottom: 4 }}>最近一次失败原因 (last_error)</div>
                    <pre style={{ margin: 0, whiteSpace: 'pre-wrap', fontSize: 12 }}>
                      {detail.delivery.last_error}
                    </pre>
                  </div>
                )}

                <div>
                  <div style={{ fontSize: 12, fontWeight: 600, color: '#525252', marginBottom: 6 }}>
                    脱敏事件载荷（Payload JSON · 自动屏蔽密文/密钥字段，只读不可篡改）
                  </div>
                  <pre
                    style={{
                      margin: 0,
                      padding: 12,
                      background: '#171717',
                      color: '#f5f5f5',
                      borderRadius: 8,
                      fontSize: 12,
                      overflowX: 'auto',
                      maxHeight: 360,
                    }}
                  >
                    {JSON.stringify(detail.payload_json, null, 2)}
                  </pre>
                </div>

                {canRetry && isRetryableDeliveryStatus(detail.delivery.status) && (
                  <div style={{ marginTop: 'auto', paddingTop: 12, borderTop: '1px solid #e5e5e5' }}>
                    <button
                      type="button"
                      className="l-btn primary"
                      disabled={retrying}
                      onClick={() => void handleRetrySingle(detail.delivery.delivery_id)}
                    >
                      手动重试此投递（清零本轮 retry_count，保留累计 total_attempts）
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
