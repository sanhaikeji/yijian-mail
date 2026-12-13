/** Per-folder IMAP fetch cap for sync (0 = no cap, fetch all in chunks). */
export function syncPerFolderLimit() {
  const raw = process.env.YIJIAN_SYNC_PER_FOLDER;
  if (raw === undefined || raw === "") return 500;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return 500;
  return Math.floor(n);
}

export const IMAP_FETCH_CHUNK = 80;