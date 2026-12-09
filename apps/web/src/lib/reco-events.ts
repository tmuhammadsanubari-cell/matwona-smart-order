/** Kirim recommendation_events ke API (FR-019). Fire-and-forget, abaikan error. */
export function sendRecoEvents(
  outletId: string,
  sessionId: string,
  events: Array<{ menuItemId: string; eventType: 'IMPRESSION' | 'ADD_TO_CART'; source: 'CART_ASSOCIATION' | 'POPULAR_NOW' }>,
): void {
  if (!events.length || !outletId || !sessionId) return;
  const base = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api';
  void fetch(`${base}/public/recommendation-events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ outletId, sessionId, events }),
  }).catch(() => {});
}
