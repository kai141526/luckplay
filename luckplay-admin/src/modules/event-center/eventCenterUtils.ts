export const MAX_BATCH_RETRY = 50;

export type DeliveryStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'SUCCEEDED'
  | 'RETRY_WAIT'
  | 'DEAD_LETTER';

export interface EventDeliveryItem {
  delivery_id: string;
  event_id: string;
  site_code: string;
  event_type: string;
  aggregate_type: string;
  aggregate_id: string;
  business_no: string;
  consumer_name: string;
  status: DeliveryStatus;
  retry_count: number;
  max_retries: number;
  total_attempts: number;
  next_retry_at: string;
  locked_until?: string;
  last_error?: string;
  completed_at?: string;
  created_at: string;
  updated_at: string;
}

export interface EventDeliveryDetail {
  delivery: EventDeliveryItem;
  idempotency_key: string;
  occurred_at: string;
  dispatched_at?: string;
  payload_json: unknown;
}

export interface EventStatusCounts {
  pending: number;
  processing: number;
  retry_wait: number;
  dead_letter: number;
  succeeded: number;
}

export interface EventDeliveryListResponse {
  site_code: string;
  items: EventDeliveryItem[];
  next_cursor?: string;
  has_more: boolean;
  counts: EventStatusCounts;
  consumers: string[];
  event_types: string[];
}

export function isRetryableDeliveryStatus(status: string): boolean {
  return status === 'DEAD_LETTER' || status === 'RETRY_WAIT';
}

export function validateBatchRetrySelection(ids: string[]): { ok: boolean; error?: string } {
  if (ids.length === 0) {
    return { ok: false, error: '请至少选择 1 条 DEAD_LETTER 或 RETRY_WAIT 投递记录' };
  }
  if (ids.length > MAX_BATCH_RETRY) {
    return { ok: false, error: `单次批量重试最多支持 ${MAX_BATCH_RETRY} 条记录（当前已选 ${ids.length} 条）` };
  }
  return { ok: true };
}

export function statusBadgeClass(status: DeliveryStatus): string {
  switch (status) {
    case 'SUCCEEDED':
      return 'l-badge green';
    case 'DEAD_LETTER':
      return 'l-badge red';
    case 'RETRY_WAIT':
      return 'l-badge amber';
    case 'PROCESSING':
      return 'l-badge blue';
    default:
      return 'l-badge gray';
  }
}

export function formatUtcTimestamp(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}
