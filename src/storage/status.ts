export interface StorageStatus {
  persistent: boolean;
  usedBytes: number | null;
  quotaBytes: number | null;
}

export async function storageStatus(): Promise<StorageStatus> {
  // navigator.storage is missing outside secure contexts, whatever the DOM types say.
  const storage = navigator.storage as StorageManager | undefined;
  if (!storage) return { persistent: false, usedBytes: null, quotaBytes: null };
  const [persistent, estimate] = await Promise.all([
    storage.persisted().catch(() => false),
    storage.estimate().catch((): StorageEstimate => ({})),
  ]);
  return { persistent, usedBytes: estimate.usage ?? null, quotaBytes: estimate.quota ?? null };
}
