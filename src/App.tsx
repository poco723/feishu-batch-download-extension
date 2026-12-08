import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  Download,
  ExternalLink,
  FolderOpen,
  RefreshCw,
  RotateCcw,
  Square,
  XCircle,
} from 'lucide-react';
import {
  collectCandidates,
  loadBaseContext,
  pickRecordsFromBitable,
  resolveFreshDownloadItems,
  syncThemeAndEvents,
} from './services/bitable';
import { downloadAsBrowserZip } from './services/browserZip';
import {
  cancelLocalJob,
  DEFAULT_LOCAL_SERVER,
  EngineHealth,
  pingLocalEngine,
  revealInFinder,
  retryLocalJob,
  submitLocalJob,
  subscribeJobEvents,
} from './services/localBridge';
import { formatBytes, resolveCandidateOutputPath } from './services/naming';
import {
  BaseContextState,
  CollectedFileCandidate,
  ConflictPolicy,
  DownloadMode,
  LocalJobRecord,
} from './types';

export function App() {
  const [context, setContext] = useState<BaseContextState | null>(null);
  const [tableId, setTableId] = useState('');
  const [viewId, setViewId] = useState('');
  const [scope, setScope] = useState<'all' | 'selected'>('all');
  const [selectedRecordIds, setSelectedRecordIds] = useState<string[]>([]);
  const [targetFieldIds, setTargetFieldIds] = useState<string[]>([]);
  const [namingTemplate, setNamingTemplate] = useState('{原文件名}');
  const [folderFields, setFolderFields] = useState<string[]>([]);
  const [mode, setMode] = useState<DownloadMode>('folder');
  const [conflictPolicy, setConflictPolicy] = useState<ConflictPolicy>('rename');
  const [extFilter, setExtFilter] = useState('');

  const [candidates, setCandidates] = useState<CollectedFileCandidate[]>([]);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ kind: 'info' | 'ok' | 'warn' | 'err'; text: string } | null>(null);

  const [engine, setEngine] = useState<EngineHealth | null>(null);
  const [localJobs, setLocalJobs] = useState<LocalJobRecord[]>([]);
  const [resolvingProgress, setResolvingProgress] = useState<string>('');

  // Load Base context on mount
  const initBase = async (overrideTable?: string) => {
    setLoading(true);
    try {
      const ctx = await loadBaseContext(overrideTable);
      setContext(ctx);
      setTableId(ctx.activeTableId);
      setViewId(ctx.activeViewId);
      setSelectedRecordIds(ctx.selectedRecordIds);
      const defaultTargets = ctx.fields.filter((f) => f.isAttachment).map((f) => f.id);
      setTargetFieldIds(defaultTargets);
      setFolderFields([]);
    } catch (err) {
      setStatusMsg({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void initBase();
    let cleanup: (() => void) | undefined;
    void syncThemeAndEvents((nextTableId, nextViewId) => {
      setTableId((prevTable) => {
        if (nextTableId && nextTableId !== prevTable) {
          void initBase(nextTableId);
          return nextTableId;
        }
        if (nextViewId) {
          setViewId((prevView) => (nextViewId !== prevView ? nextViewId : prevView));
        }
        return prevTable;
      });
    }).then((fn) => {
      cleanup = fn;
    });
    return () => {
      cleanup?.();
    };
  }, []);

  // Poll local high-speed engine health
  useEffect(() => {
    let active = true;
    const check = async () => {
      const health = await pingLocalEngine(DEFAULT_LOCAL_SERVER);
      if (!active) return;
      setEngine(health);
      if (!health && mode !== 'browser_zip') {
        // Keep user choice if they already set it, or auto-fallback only on initial mount
      }
    };
    void check();
    const timer = setInterval(() => void check(), 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  // Subscribe to SSE when local engine is online
  useEffect(() => {
    if (!engine) return;
    const unsub = subscribeJobEvents(
      DEFAULT_LOCAL_SERVER,
      (jobs) => setLocalJobs(jobs.slice(0, 5)),
      (job) => {
        setLocalJobs((prev) => {
          const idx = prev.findIndex((j) => j.id === job.id);
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = job;
            return next;
          }
          return [job, ...prev].slice(0, 5);
        });
      }
    );
    return unsub;
  }, [engine?.version]);

  // Refresh candidates whenever scope/table/view/target fields change
  useEffect(() => {
    if (!context || !tableId || targetFieldIds.length === 0) {
      setCandidates([]);
      setCheckedIds(new Set());
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const list = await collectCandidates({
          isDemoMode: context.isDemoMode,
          tableId,
          viewId,
          fields: context.fields,
          targetFieldIds,
          scope,
          selectedRecordIds,
        });
        if (cancelled) return;
        setCandidates(list);
        setCheckedIds(new Set(list.map((c) => c.id)));
      } catch (err) {
        if (!cancelled) {
          setStatusMsg({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [context, tableId, viewId, targetFieldIds, scope, selectedRecordIds]);

  const metaFields = useMemo(() => (context ? context.fields.filter((f) => !f.isAttachment) : []), [context]);

  const previewList = useMemo(() => {
    const kw = extFilter.trim().toLowerCase();
    return candidates
      .map((c, idx) => ({
        candidate: c,
        resolved: resolveCandidateOutputPath(c, idx + 1, namingTemplate, folderFields),
      }))
      .filter(({ resolved }) => !kw || resolved.fullPreviewPath.toLowerCase().includes(kw));
  }, [candidates, namingTemplate, folderFields, extFilter]);

  const selectedBytes = useMemo(
    () => candidates.filter((c) => checkedIds.has(c.id)).reduce((s, c) => s + (c.size || 0), 0),
    [candidates, checkedIds]
  );

  const handlePickRecords = async () => {
    if (!context) return;
    try {
      const ids = await pickRecordsFromBitable(context.isDemoMode, tableId, viewId);
      setSelectedRecordIds(ids);
      setScope('selected');
      setStatusMsg({ kind: 'info', text: `已选择 ${ids.length} 条记录` });
    } catch (err) {
      setStatusMsg({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleStartDownload = async () => {
    if (!context) return;
    const chosen = candidates.filter((c) => checkedIds.has(c.id));
    if (chosen.length === 0) {
      setStatusMsg({ kind: 'warn', text: '请至少勾选一个要下载的文件' });
      return;
    }

    const activeMode: DownloadMode = !engine && mode !== 'browser_zip' ? 'browser_zip' : mode;

    setLoading(true);
    setStatusMsg(null);
    try {
      const items = await resolveFreshDownloadItems({
        isDemoMode: context.isDemoMode,
        tableId,
        candidates: chosen,
        namingTemplate,
        folderFields,
        onProgress: (done, total) => setResolvingProgress(`正在获取临时链接 ${done}/${total}...`),
      });
      setResolvingProgress('');

      if (items.length === 0) {
        throw new Error('未能获取到有效的附件临时下载链接');
      }

      const tableName = context.tables.find((t) => t.id === tableId)?.name || '飞书附件导出';

      if (activeMode === 'browser_zip') {
        const res = await downloadAsBrowserZip(items, `${tableName}.zip`, (p) => {
          setResolvingProgress(`浏览器打包下载中 ${p.done}/${p.total}...`);
        });
        setResolvingProgress('');
        if (res.failed.length > 0) {
          setStatusMsg({
            kind: 'warn',
            text: `ZIP 已生成，但 ${res.failed.length} 个文件失败：${res.failed[0].reason}`,
          });
        } else {
          setStatusMsg({ kind: 'ok', text: `浏览器已成功打包下载 ${res.done} 个文件！` });
        }
      } else {
        const job = await submitLocalJob(DEFAULT_LOCAL_SERVER, {
          title: tableName,
          mode: activeMode,
          conflictPolicy,
          items,
          excelColumns: metaFields.map((f) => f.name),
        });
        setStatusMsg({
          kind: 'ok',
          text: `已提交至本地高速引擎：${job.title}（${job.totalFiles} 个文件）`,
        });
      }
    } catch (err) {
      setResolvingProgress('');
      setStatusMsg({ kind: 'err', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setLoading(false);
    }
  };

  if (!context) {
    return (
      <div className="ext-shell">
        <div className="card">正在连接飞书多维表格环境...</div>
      </div>
    );
  }

  return (
    <div className="ext-shell">
      <header className="ext-header">
        <h1 className="ext-title">附件批量下载</h1>
        <div className="row" style={{ gap: 6 }}>
          {context.isDemoMode && <span className="pill pill-info">演示模式</span>}
          <span className={`pill ${engine ? 'pill-ok' : 'pill-warn'}`}>
            {engine ? `本地引擎 v${engine.version}` : '仅浏览器模式'}
          </span>
        </div>
      </header>

      {context.isDemoMode && (
        <div className="alert alert-info">
          当前运行在独立浏览器窗口（非飞书内嵌侧边栏），已自动加载演示表格数据以便完整体验功能；放入飞书多维表格插件即可读取真实表格。
        </div>
      )}

      {!engine && (
        <div className="alert alert-warn">
          未检测到本地高速引擎（127.0.0.1:19527）：当前可使用「浏览器 ZIP 打包」；如需下载 &gt;1GB 大文件、规避 CORS、按文件夹分类或导出图片 Excel，请先启动本地服务。
        </div>
      )}

      {statusMsg && (
        <div className={`alert alert-${statusMsg.kind === 'ok' ? 'ok' : statusMsg.kind === 'warn' ? 'warn' : statusMsg.kind === 'err' ? 'err' : 'info'}`}>
          {statusMsg.text}
        </div>
      )}

      <div className="card">
        <div className="grid-2">
          <div>
            <label className="section-label">数据表</label>
            <select value={tableId} onChange={(e) => void initBase(e.target.value)}>
              {context.tables.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="section-label">视图</label>
            <select value={viewId} onChange={(e) => setViewId(e.target.value)}>
              {context.views.map((v) => (
                <option key={v.id} value={v.id}>{v.name}</option>
              ))}
            </select>
          </div>
        </div>

        <div style={{ marginTop: 10 }}>
          <label className="section-label">记录范围</label>
          <div className="row">
            <button
              className={`chip ${scope === 'all' ? 'active' : ''}`}
              onClick={() => setScope('all')}
            >
              当前视图全部记录
            </button>
            <button
              className={`chip ${scope === 'selected' ? 'active' : ''}`}
              onClick={() => void handlePickRecords()}
            >
              选择指定记录 {scope === 'selected' ? `(${selectedRecordIds.length})` : ''}
            </button>
          </div>
        </div>

        <div style={{ marginTop: 10 }}>
          <label className="section-label">附件 / 链接字段</label>
          <div className="chip-list">
            {context.fields
              .filter((f) => f.isAttachment || f.isLinkCandidate)
              .map((f) => {
                const active = targetFieldIds.includes(f.id);
                return (
                  <button
                    key={f.id}
                    className={`chip ${active ? 'active' : ''}`}
                    onClick={() =>
                      setTargetFieldIds((prev) =>
                        prev.includes(f.id) ? prev.filter((id) => id !== f.id) : [...prev, f.id]
                      )
                    }
                  >
                    {f.name} {f.isAttachment ? '(附件)' : '(链接)'}
                  </button>
                );
              })}
          </div>
        </div>
      </div>

      <div className="card">
        <label className="section-label">文件命名模板（点击下方字段拼接）</label>
        <input
          type="text"
          value={namingTemplate}
          onChange={(e) => setNamingTemplate(e.target.value)}
          placeholder="{原文件名}"
        />
        <div className="chip-list">
          {['原文件名', '序号', '行号', ...metaFields.map((f) => f.name)].map((tok) => (
            <button
              key={tok}
              className="chip"
              onClick={() => setNamingTemplate((prev) => (prev ? `${prev}-{${tok}}` : `{${tok}}`))}
            >
              {`{${tok}}`}
            </button>
          ))}
        </div>

        <div style={{ marginTop: 10 }}>
          <label className="section-label">按字段生成分类文件夹（按点击顺序分层）</label>
          <div className="chip-list">
            {metaFields.map((f) => {
              const order = folderFields.indexOf(f.name);
              return (
                <button
                  key={f.id}
                  className={`chip ${order >= 0 ? 'active' : ''}`}
                  onClick={() =>
                    setFolderFields((prev) =>
                      prev.includes(f.name) ? prev.filter((x) => x !== f.name) : [...prev, f.name]
                    )
                  }
                >
                  {order >= 0 ? `${order + 1}. ${f.name}` : f.name}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid-2" style={{ marginTop: 10 }}>
          <div>
            <label className="section-label">下载输出方式</label>
            <select value={mode} onChange={(e) => setMode(e.target.value as DownloadMode)}>
              <option value="folder" disabled={!engine}>本地客户端 · 文件夹保存</option>
              <option value="zip" disabled={!engine}>本地客户端 · 流式 ZIP</option>
              <option value="excel_with_images" disabled={!engine}>本地客户端 · 图片嵌入 Excel</option>
              <option value="browser_zip">浏览器直接 ZIP 打包</option>
            </select>
          </div>
          <div>
            <label className="section-label">同名文件冲突</label>
            <select value={conflictPolicy} onChange={(e) => setConflictPolicy(e.target.value as ConflictPolicy)}>
              <option value="rename">自动重命名</option>
              <option value="overwrite">覆盖已有</option>
              <option value="skip">跳过已有</option>
            </select>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
          <strong>预览 ({checkedIds.size}/{candidates.length}) · {formatBytes(selectedBytes)}</strong>
          <div className="row" style={{ gap: 4 }}>
            <button className="btn btn-sm" onClick={() => setCheckedIds(new Set(candidates.map((c) => c.id)))}>
              <CheckSquare size={12} /> 全选
            </button>
            <button className="btn btn-sm" onClick={() => setCheckedIds(new Set())}>
              <Square size={12} /> 清空
            </button>
          </div>
        </div>
        <input
          type="text"
          value={extFilter}
          onChange={(e) => setExtFilter(e.target.value)}
          placeholder="筛选文件名或扩展名（如 .png / .pdf）"
          style={{ marginBottom: 8 }}
        />
        <div className="preview-list">
          {previewList.length === 0 ? (
            <div style={{ padding: 14, color: 'var(--muted)', textAlign: 'center' }}>暂无匹配的附件或链接</div>
          ) : (
            previewList.slice(0, 150).map(({ candidate, resolved }) => {
              const checked = checkedIds.has(candidate.id);
              return (
                <label key={candidate.id} className="preview-item" style={{ cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      setCheckedIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(candidate.id)) next.delete(candidate.id);
                        else next.add(candidate.id);
                        return next;
                      })
                    }
                  />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 500, wordBreak: 'break-all' }}>{resolved.fullPreviewPath}</div>
                    <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                      {candidate.fieldName} · {candidate.size ? formatBytes(candidate.size) : '外部链接'}
                    </div>
                  </div>
                </label>
              );
            })
          )}
        </div>

        <button
          className="btn btn-primary btn-block"
          style={{ marginTop: 10, padding: '10px 14px' }}
          disabled={loading || checkedIds.size === 0}
          onClick={() => void handleStartDownload()}
        >
          <Download size={15} />
          {resolvingProgress || (loading ? '处理中...' : `一键下载所选 (${checkedIds.size} 个文件)`)}
        </button>
      </div>

      {engine && localJobs.length > 0 && (
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
            <strong>本地客户端最近任务</strong>
            <a
              href={DEFAULT_LOCAL_SERVER}
              target="_blank"
              rel="noreferrer"
              style={{ fontSize: 12, color: 'var(--primary)', display: 'inline-flex', alignItems: 'center', gap: 3 }}
            >
              打开控制台 <ExternalLink size={12} />
            </a>
          </div>
          {localJobs.map((job) => {
            const pct = job.totalFiles > 0 ? Math.round(((job.completedFiles + job.failedFiles) / job.totalFiles) * 100) : 0;
            const running = ['pending', 'downloading', 'postprocessing'].includes(job.status);
            return (
              <div key={job.id} style={{ padding: '8px 0', borderTop: '1px solid var(--border)' }}>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span style={{ fontWeight: 600 }}>{job.title}</span>
                  <span style={{ fontSize: 11, color: 'var(--muted)' }}>
                    {job.completedFiles}/{job.totalFiles} {job.failedFiles ? `(失败 ${job.failedFiles})` : ''}
                  </span>
                </div>
                <div className="progress-track">
                  <div className="progress-bar" style={{ width: `${pct}%` }} />
                </div>
                <div className="row" style={{ gap: 6 }}>
                  {running && (
                    <button className="btn btn-sm" onClick={() => void cancelLocalJob(DEFAULT_LOCAL_SERVER, job.id)}>
                      <XCircle size={12} /> 取消
                    </button>
                  )}
                  {!running && job.failedFiles > 0 && (
                    <button className="btn btn-sm" onClick={() => void retryLocalJob(DEFAULT_LOCAL_SERVER, job.id)}>
                      <RotateCcw size={12} /> 重试失败
                    </button>
                  )}
                  <button className="btn btn-sm" onClick={() => void revealInFinder(DEFAULT_LOCAL_SERVER, job.outputPath)}>
                    <FolderOpen size={12} /> 在访达中打开
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div style={{ textAlign: 'center', color: 'var(--muted)', fontSize: 11, marginTop: 8 }}>
        <button className="btn btn-sm" onClick={() => void initBase(tableId)}>
          <RefreshCw size={11} /> 刷新表格结构
        </button>
      </div>
    </div>
  );
}
export default App;
