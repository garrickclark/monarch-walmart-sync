/** The parts of browser.downloads used here, so the helper can be tested without Firefox. */
export interface DownloadsApi {
  download(options: { url: string; filename: string; saveAs: boolean; conflictAction: "overwrite" }): Promise<number>;
  erase(query: { id: number }): Promise<number[]>;
  onChanged: {
    addListener(listener: (delta: DownloadDelta) => void): void;
    removeListener(listener: (delta: DownloadDelta) => void): void;
  };
}

interface DownloadDelta {
  id: number;
  state?: { current?: string };
  error?: { current?: string };
}

/**
 * Saves a file through the downloads API, waits for it to finish, then removes it from Firefox's
 * downloads list (the file itself stays on disk). Throws if Firefox reports the download failed.
 * If it hasn't finished within `timeoutMs`, it stops waiting and leaves the entry in the list.
 */
export async function downloadQuietly(
  api: DownloadsApi,
  options: { url: string; filename: string },
  timeoutMs = 30_000,
): Promise<void> {
  // Listen before starting: a small file can finish before download() resolves with its id.
  const seen: DownloadDelta[] = [];
  let onDelta: (delta: DownloadDelta) => void = (d) => void seen.push(d);
  const listener = (d: DownloadDelta) => onDelta(d);
  api.onChanged.addListener(listener);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const id = await api.download({ ...options, saveAs: false, conflictAction: "overwrite" });
    const outcome = await new Promise<DownloadDelta | undefined>((resolve) => {
      const check = (d: DownloadDelta) => {
        const state = d.state?.current;
        if (d.id === id && (state === "complete" || state === "interrupted")) resolve(d);
      };
      onDelta = check;
      seen.forEach(check);
      timer = setTimeout(() => resolve(undefined), timeoutMs);
    });
    if (!outcome) return;
    await api.erase({ id });
    if (outcome.state?.current === "interrupted") {
      throw new Error(`the file couldn't be saved (${outcome.error?.current ?? "download interrupted"})`);
    }
  } finally {
    clearTimeout(timer);
    api.onChanged.removeListener(listener);
  }
}
