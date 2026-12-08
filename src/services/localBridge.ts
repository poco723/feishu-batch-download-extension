import { ConflictPolicy, LocalJobRecord, ResolvedDownloadItem } from '../types';

export const DEFAULT_LOCAL_SERVER = 'http://127.0.0.1:19527';

export interface EngineHealth {
  ok: boolean;
  version: string;
  platform: string;
  defaultSaveDir: string;
  activeJobs: string[];
}

export async function pingLocalEngine(baseUrl = DEFAULT_LOCAL_SERVER): Promise<EngineHealth | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    const res = await fetch(`${baseUrl}/api/health`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    return (await res.json()) as EngineHealth;
  } catch {
    return null;
  }
}

export async function submitLocalJob(
  baseUrl: string,
  payload: {
    title: string;
    mode: 'folder' | 'zip' | 'excel_with_images';
    conflictPolicy: ConflictPolicy;
    items: ResolvedDownloadItem[];
    excelColumns: string[];
  }
): Promise<LocalJobRecord> {
  const res = await fetch(`${baseUrl}/api/jobs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `本地引擎创建任务失败 (${res.status})`);
  }
  return data.job as LocalJobRecord;
}

export async function cancelLocalJob(baseUrl: string, jobId: string): Promise<void> {
  await fetch(`${baseUrl}/api/jobs/${jobId}/cancel`, { method: 'POST' });
}

export async function retryLocalJob(baseUrl: string, jobId: string): Promise<void> {
  await fetch(`${baseUrl}/api/jobs/${jobId}/retry`, { method: 'POST' });
}

export async function revealInFinder(baseUrl: string, path: string): Promise<void> {
  await fetch(`${baseUrl}/api/system/reveal`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path }),
  });
}

export function subscribeJobEvents(
  baseUrl: string,
  onSnapshot: (jobs: LocalJobRecord[]) => void,
  onJobUpdate: (job: LocalJobRecord) => void
): () => void {
  const es = new EventSource(`${baseUrl}/api/events`);
  es.addEventListener('snapshot', (ev) => {
    try {
      const data = JSON.parse((ev as MessageEvent).data) as { jobs: LocalJobRecord[] };
      onSnapshot(data.jobs || []);
    } catch {
      // ignore
    }
  });
  const handleOne = (ev: Event) => {
    try {
      const job = JSON.parse((ev as MessageEvent).data) as LocalJobRecord;
      onJobUpdate(job);
    } catch {
      // ignore
    }
  };
  es.addEventListener('job:update', handleOne);
  es.addEventListener('job:progress', handleOne);
  return () => es.close();
}
