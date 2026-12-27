// Display only. Shipping must wait for provider confirmation before releasing items.
export function effectiveStatus(row: {status: string; pay_expires_at?: string}, now: number): string {
  if (row.pay_expires_at && Date.parse(row.pay_expires_at) <= now) {
    if (row.status === 'INITIATED' || row.status === 'PENDING_PAY') return 'EXPIRED';
    if (row.status === 'PENDING_PAYMENT') return 'PAYMENT_EXPIRED';
  }
  return row.status;
}
