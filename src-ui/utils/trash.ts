// Shared helper computing remaining Trash retention days (30-day window).
export function getTrashDaysLeft(deletedAt?: number | null): number {
  if (!deletedAt) return 30;
  const expiresAt = deletedAt + 30 * 86400;
  const nowSec = Math.floor(Date.now() / 1000);
  return Math.max(1, Math.ceil((expiresAt - nowSec) / 86400));
}
