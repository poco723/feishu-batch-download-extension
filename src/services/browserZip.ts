import { zip } from 'fflate';
import { ResolvedDownloadItem } from '../types';

export interface BrowserZipProgress {
  done: number;
  total: number;
  failed: Array<{ fileName: string; reason: string }>;
}

export async function downloadAsBrowserZip(
  items: ResolvedDownloadItem[],
  zipName: string,
  onProgress?: (p: BrowserZipProgress) => void
): Promise<BrowserZipProgress> {
  const filesMap: Record<string, Uint8Array> = {};
  const usedNames = new Set<string>();
  const failed: Array<{ fileName: string; reason: string }> = [];
  let done = 0;

  const dedupPath = (relDir: string, fileName: string) => {
    const baseFull = relDir ? `${relDir}/${fileName}` : fileName;
    if (!usedNames.has(baseFull)) {
      usedNames.add(baseFull);
      return baseFull;
    }
    const dot = fileName.lastIndexOf('.');
    const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
    const ext = dot > 0 ? fileName.slice(dot) : '';
    let i = 1;
    while (true) {
      const candidate = relDir ? `${relDir}/${stem} (${i})${ext}` : `${stem} (${i})${ext}`;
      if (!usedNames.has(candidate)) {
        usedNames.add(candidate);
        return candidate;
      }
      i++;
    }
  };

  let cursor = 0;
  const concurrency = Math.min(4, Math.max(1, items.length));

  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (true) {
        const idx = cursor++;
        if (idx >= items.length) return;
        const item = items[idx];
        try {
          const res = await fetch(item.url);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const buf = new Uint8Array(await res.arrayBuffer());
          const archivePath = dedupPath(item.relativeDir, item.fileName);
          filesMap[archivePath] = buf;
        } catch (err) {
          const reason =
            err instanceof TypeError
              ? '浏览器跨域 (CORS) 拦截，请改用“本地客户端下载”'
              : err instanceof Error
                ? err.message
                : String(err);
          failed.push({ fileName: item.fileName, reason });
        }
        done++;
        onProgress?.({ done, total: items.length, failed: [...failed] });
      }
    })
  );

  const entryCount = Object.keys(filesMap).length;
  if (entryCount === 0) {
    throw new Error(
      failed[0]?.reason || '浏览器直接下载失败（飞书存储可能限制了跨域访问），请启动本地高速引擎后重试'
    );
  }

  const zipped = await new Promise<Uint8Array>((resolve, reject) => {
    zip(filesMap, { level: 6 }, (err, data) => {
      if (err) reject(err);
      else resolve(data);
    });
  });

  const blob = new Blob([zipped.buffer as ArrayBuffer], { type: 'application/zip' });
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = zipName.endsWith('.zip') ? zipName : `${zipName}.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);

  return { done, total: items.length, failed };
}
