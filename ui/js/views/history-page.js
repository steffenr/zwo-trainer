// Paging of the ride history list (views/history.js). Pure and DOM-free, like ride/end.js, so node
// tests can pin it without the view's browser module graph.

/** Rides per page. */
export const HISTORY_PAGE = 50;

/**
 * Rows [from, from + count) of the history, each with its index in the whole list. The h-* actions
 * find a ride by that index (`historyOf` in actions.js), so it must be the global one, never the
 * index within the page.
 */
export function historyPage(history, from = 0, count = HISTORY_PAGE) {
  const start = Math.max(0, from);
  const end = Math.min(start + count, history.length);
  const rows = [];
  for (let i = start; i < end; i++) rows.push({ h: history[i], i });
  return rows;
}
