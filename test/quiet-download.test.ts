import { downloadQuietly, type DownloadsApi } from "../extension/src/quiet-download";

type Delta = { id: number; state?: { current?: string }; error?: { current?: string } };

/** A fake of the parts of browser.downloads the helper uses; `finish` fires onChanged like Firefox does. */
function fakeDownloads(opts: { id?: number; finishBeforeResolve?: Delta[] } = {}) {
  const id = opts.id ?? 7;
  const listeners = new Set<(d: Delta) => void>();
  const erased: number[] = [];
  const api: DownloadsApi = {
    download: vi.fn(async () => {
      for (const d of opts.finishBeforeResolve ?? []) listeners.forEach((l) => l(d));
      return id;
    }),
    erase: vi.fn(async (q: { id: number }) => {
      erased.push(q.id);
      return [q.id];
    }),
    onChanged: {
      addListener: (l) => listeners.add(l),
      removeListener: (l) => listeners.delete(l),
    },
  };
  return { api, erased, listeners, finish: (d: Delta) => listeners.forEach((l) => l(d)) };
}

const OPTIONS = { url: "blob:x", filename: "monarch-walmart-sync/walmart-sync-2026-12-14.json" };

describe("downloadQuietly", () => {
  it("passes the options through with no save dialog and overwrite on conflict", async () => {
    const f = fakeDownloads();
    const done = downloadQuietly(f.api, OPTIONS);
    await Promise.resolve();
    f.finish({ id: 7, state: { current: "complete" } });
    await done;
    expect(f.api.download).toHaveBeenCalledWith({ ...OPTIONS, saveAs: false, conflictAction: "overwrite" });
  });

  it("removes the entry from the downloads list once the file is complete", async () => {
    const f = fakeDownloads();
    const done = downloadQuietly(f.api, OPTIONS);
    await Promise.resolve();
    expect(f.erased).toEqual([]);
    f.finish({ id: 7, state: { current: "complete" } });
    await done;
    expect(f.erased).toEqual([7]);
    expect(f.listeners.size).toBe(0);
  });

  it("ignores changes to other downloads", async () => {
    const f = fakeDownloads();
    let settled = false;
    const done = downloadQuietly(f.api, OPTIONS).then(() => (settled = true));
    await Promise.resolve();
    f.finish({ id: 99, state: { current: "complete" } });
    await Promise.resolve();
    expect(settled).toBe(false);
    f.finish({ id: 7, state: { current: "complete" } });
    await done;
    expect(f.erased).toEqual([7]);
  });

  it("still sees a download that finishes before download() resolves", async () => {
    const f = fakeDownloads({ finishBeforeResolve: [{ id: 7, state: { current: "complete" } }] });
    await downloadQuietly(f.api, OPTIONS);
    expect(f.erased).toEqual([7]);
  });

  it("throws when the download is interrupted, and clears the failed entry", async () => {
    const f = fakeDownloads();
    const done = downloadQuietly(f.api, OPTIONS);
    await Promise.resolve();
    f.finish({ id: 7, state: { current: "interrupted" }, error: { current: "FILE_NO_SPACE" } });
    await expect(done).rejects.toThrow("FILE_NO_SPACE");
    expect(f.erased).toEqual([7]);
    expect(f.listeners.size).toBe(0);
  });

  it("gives up waiting after the timeout and leaves the entry in the list", async () => {
    vi.useFakeTimers();
    try {
      const f = fakeDownloads();
      const done = downloadQuietly(f.api, OPTIONS, 1000);
      await vi.advanceTimersByTimeAsync(1000);
      await done;
      expect(f.erased).toEqual([]);
      expect(f.listeners.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops listening when download() itself fails", async () => {
    const f = fakeDownloads();
    (f.api.download as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("bad filename"));
    await expect(downloadQuietly(f.api, OPTIONS)).rejects.toThrow("bad filename");
    expect(f.listeners.size).toBe(0);
  });
});
