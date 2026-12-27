// ============================================================================
// File: trash.ts
// Description: Shared Trash retention calculation helpers for soft-deleted items.
// ============================================================================

// ----------------------------------------------------------------------------
// 1. getTrashDaysLeft
// - Computes the remaining retention days in the 30-day Trash window.
//
// Args:
//   - deletedAt: Optional UTC Unix timestamp (in seconds) when the entry was deleted.
//
// Return:
//   - number: Remaining days before automatic purge (clamped to at least 1).
// ----------------------------------------------------------------------------
export function getTrashDaysLeft(deletedAt?: number | null): number {
  if (!deletedAt) return 30;
  const expiresAt = deletedAt + 30 * 86400;
  const nowSec = Math.floor(Date.now() / 1000);
  return Math.max(1, Math.ceil((expiresAt - nowSec) / 86400));
}
