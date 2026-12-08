import { bitable, FieldType, IAttachmentField, IFieldMeta, IOpenAttachment } from '@lark-base-open/js-sdk';
import { BaseContextState, CollectedFileCandidate, FieldMetaItem, ResolvedDownloadItem } from '../types';
import { resolveCandidateOutputPath } from './naming';

const DEMO_TABLES = [{ id: 'tbl_demo_1', name: '设计素材与合同台账（演示表）' }];
const DEMO_VIEWS = [
  { id: 'vew_demo_1', name: '全部记录' },
  { id: 'vew_demo_2', name: '已审核素材' },
];
const DEMO_FIELDS: FieldMetaItem[] = [
  { id: 'fld_dept', name: '部门', type: FieldType.SingleSelect, isAttachment: false, isLinkCandidate: false },
  { id: 'fld_title', name: '素材名称', type: FieldType.Text, isAttachment: false, isLinkCandidate: true },
  { id: 'fld_att', name: '主图附件', type: FieldType.Attachment, isAttachment: true, isLinkCandidate: false },
  { id: 'fld_link', name: '外部下载链接', type: FieldType.Url, isAttachment: false, isLinkCandidate: true },
];

function createDemoSvgDataUrl(label: string, color: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="${color}"/><text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="22">${label}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const DEMO_CANDIDATES: CollectedFileCandidate[] = [
  {
    id: 'demo_1',
    recordId: 'recDemo01',
    fieldId: 'fld_att',
    fieldName: '主图附件',
    kind: 'attachment',
    origName: '春节海报_终稿.svg',
    size: 4280,
    mimeType: 'image/svg+xml',
    directUrl: createDemoSvgDataUrl('Demo Poster 01', '#1456f0'),
    rowIndex: 0,
    rowLabel: '春节主视觉',
    rowData: { 部门: '品牌设计', 素材名称: '春节主视觉', 外部下载链接: '' },
  },
  {
    id: 'demo_2',
    recordId: 'recDemo02',
    fieldId: 'fld_att',
    fieldName: '主图附件',
    kind: 'attachment',
    origName: '产品详情页Banner.svg',
    size: 5120,
    mimeType: 'image/svg+xml',
    directUrl: createDemoSvgDataUrl('Product Banner 02', '#0ea5e9'),
    rowIndex: 1,
    rowLabel: '详情页首图',
    rowData: { 部门: '电商运营', 素材名称: '详情页首图', 外部下载链接: '' },
  },
  {
    id: 'demo_3',
    recordId: 'recDemo03',
    fieldId: 'fld_link',
    fieldName: '外部下载链接',
    kind: 'link',
    origName: '标准合同模板.pdf',
    size: 184320,
    mimeType: 'application/pdf',
    directUrl: 'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf',
    rowIndex: 2,
    rowLabel: '合作协议模板',
    rowData: { 部门: '法务合规', 素材名称: '合作协议模板', 外部下载链接: 'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf' },
  },
];

function formatCellValue(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (Array.isArray(val)) {
    return val
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;
          if (typeof obj.text === 'string') return obj.text;
          if (typeof obj.name === 'string') return obj.name;
          if (typeof obj.link === 'string') return obj.link;
        }
        return '';
      })
      .filter(Boolean)
      .join(', ');
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (typeof obj.text === 'string') return obj.text.trim();
    if (typeof obj.link === 'string') return obj.link.trim();
    if (typeof obj.name === 'string') return obj.name.trim();
    if (typeof obj.full_address === 'string') return obj.full_address.trim();
  }
  return '';
}

function extractLinks(val: unknown): string[] {
  const out: string[] = [];
  const push = (s: string) => {
    const m = s.match(/https?:\/\/[^\s"'<>]+/g);
    if (m) out.push(...m);
  };
  if (typeof val === 'string') push(val);
  else if (Array.isArray(val)) {
    for (const item of val) {
      if (typeof item === 'string') push(item);
      else if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        if (typeof obj.link === 'string') push(obj.link);
        if (typeof obj.text === 'string') push(obj.text);
      }
    }
  } else if (val && typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (typeof obj.link === 'string') push(obj.link);
    if (typeof obj.text === 'string') push(obj.text);
  }
  return Array.from(new Set(out));
}

function mapFieldMeta(f: IFieldMeta): FieldMetaItem {
  return {
    id: f.id,
    name: f.name,
    type: f.type,
    isAttachment: f.type === FieldType.Attachment,
    isLinkCandidate: f.type === FieldType.Url || f.type === FieldType.Text,
  };
}

export async function isInFeishuBase(): Promise<boolean> {
  if (window.self === window.top && !window.location.search.includes('feishu=1')) {
    return false;
  }
  try {
    await Promise.race([
      bitable.base.getActiveTable(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 1500)),
    ]);
    return true;
  } catch {
    return false;
  }
}

export async function syncThemeAndEvents(
  onSelectionTableOrViewChange: (tableId?: string, viewId?: string) => void
): Promise<() => void> {
  const applyTheme = (theme: unknown) => {
    const mode = String(theme || '').toUpperCase() === 'DARK' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', mode);
  };

  try {
    const initialTheme = await bitable.bridge.getTheme();
    applyTheme(initialTheme);
  } catch {
    // ignore outside Feishu
  }

  const cleanups: Array<() => void> = [];
  try {
    const offTheme = bitable.bridge.onThemeChange((ev) => {
      applyTheme(ev?.data?.theme);
    });
    if (typeof offTheme === 'function') cleanups.push(offTheme);
  } catch {
    // ignore
  }

  try {
    const offSel = bitable.base.onSelectionChange((ev) => {
      const sel = ev?.data;
      if (sel?.tableId || sel?.viewId) {
        onSelectionTableOrViewChange(sel.tableId ?? undefined, sel.viewId ?? undefined);
      }
    });
    if (typeof offSel === 'function') cleanups.push(offSel);
  } catch {
    // ignore
  }

  return () => {
    for (const fn of cleanups) {
      try {
        fn();
      } catch {
        // ignore
      }
    }
  };
}

export async function loadBaseContext(tableIdOverride?: string): Promise<BaseContextState> {
  const inBase = await isInFeishuBase();
  if (!inBase) {
    return {
      isDemoMode: true,
      tables: DEMO_TABLES,
      views: DEMO_VIEWS,
      fields: DEMO_FIELDS,
      activeTableId: DEMO_TABLES[0].id,
      activeViewId: DEMO_VIEWS[0].id,
      selectedRecordIds: ['recDemo01'],
    };
  }

  const [tableMetaList, selection] = await Promise.all([
    bitable.base.getTableMetaList(),
    bitable.base.getSelection().catch(() => ({ tableId: null, viewId: null, recordId: null })),
  ]);

  const activeTable = tableIdOverride
    ? await bitable.base.getTableById(tableIdOverride)
    : await bitable.base.getActiveTable();
  const activeTableId = activeTable.id;

  const [viewMetaList, fieldMetaList] = await Promise.all([
    activeTable.getViewMetaList(),
    activeTable.getFieldMetaList(),
  ]);

  const activeViewId =
    selection?.tableId === activeTableId && selection?.viewId
      ? selection.viewId
      : viewMetaList[0]?.id ?? '';

  return {
    isDemoMode: false,
    tables: tableMetaList.map((t) => ({ id: t.id, name: t.name })),
    views: viewMetaList.map((v) => ({ id: v.id, name: v.name, type: String(v.type) })),
    fields: fieldMetaList.map(mapFieldMeta),
    activeTableId,
    activeViewId,
    selectedRecordIds: selection?.recordId ? [selection.recordId] : [],
  };
}

export async function pickRecordsFromBitable(isDemoMode: boolean, tableId: string, viewId: string): Promise<string[]> {
  if (isDemoMode) {
    return ['recDemo01', 'recDemo02'];
  }
  return bitable.ui.selectRecordIdList(tableId, viewId);
}

export async function collectCandidates(opts: {
  isDemoMode: boolean;
  tableId: string;
  viewId: string;
  fields: FieldMetaItem[];
  targetFieldIds: string[];
  scope: 'all' | 'selected';
  selectedRecordIds: string[];
}): Promise<CollectedFileCandidate[]> {
  const { isDemoMode, tableId, viewId, fields, targetFieldIds, scope, selectedRecordIds } = opts;
  const targetSet = new Set(targetFieldIds);

  if (isDemoMode) {
    return DEMO_CANDIDATES.filter((c) => {
      if (!targetSet.has(c.fieldId)) return false;
      if (scope === 'selected' && selectedRecordIds.length > 0) {
        return selectedRecordIds.includes(c.recordId);
      }
      return true;
    });
  }

  const table = await bitable.base.getTableById(tableId);
  const selectedSet = scope === 'selected' ? new Set(selectedRecordIds) : null;
  const metaFields = fields.filter((f) => !f.isAttachment);
  const fieldById = new Map(fields.map((f) => [f.id, f]));

  const allRecords: Array<{ recordId: string; fields: Record<string, unknown> }> = [];
  let pageToken: string | undefined;
  let hasMore = true;

  while (hasMore) {
    const res = await table.getRecords({
      pageSize: 500,
      viewId: viewId || undefined,
      pageToken,
    });
    for (const r of res.records) {
      if (!selectedSet || selectedSet.has(r.recordId)) {
        allRecords.push({ recordId: r.recordId, fields: r.fields as Record<string, unknown> });
      }
    }
    hasMore = Boolean(res.hasMore && res.pageToken);
    pageToken = res.pageToken;
  }

  const candidates: CollectedFileCandidate[] = [];
  let seq = 0;

  for (let rowIdx = 0; rowIdx < allRecords.length; rowIdx++) {
    const rec = allRecords[rowIdx];
    const rowData: Record<string, string> = {};
    for (const mf of metaFields) {
      rowData[mf.name] = formatCellValue(rec.fields[mf.id]);
    }
    const rowLabel = rowData[metaFields[0]?.name] || rec.recordId;

    for (const fId of targetFieldIds) {
      const fMeta = fieldById.get(fId);
      if (!fMeta) continue;
      const cell = rec.fields[fId];
      if (!cell) continue;

      if (fMeta.isAttachment && Array.isArray(cell)) {
        const attachments = cell as IOpenAttachment[];
        attachments.forEach((att, attIdx) => {
          seq++;
          candidates.push({
            id: `${rec.recordId}_${fId}_${attIdx}_${seq}`,
            recordId: rec.recordId,
            fieldId: fId,
            fieldName: fMeta.name,
            kind: 'attachment',
            origName: att.name || `attachment_${seq}`,
            size: att.size || 0,
            mimeType: att.type,
            token: att.token,
            attachmentIndex: attIdx,
            rowIndex: rowIdx,
            rowLabel,
            rowData,
          });
        });
      } else if (fMeta.isLinkCandidate) {
        const links = extractLinks(cell);
        for (const url of links) {
          seq++;
          let origName = `link_${seq}`;
          try {
            const u = new URL(url);
            const seg = u.pathname.split('/').filter(Boolean).pop();
            if (seg) origName = decodeURIComponent(seg);
          } catch {
            // ignore
          }
          candidates.push({
            id: `${rec.recordId}_${fId}_link_${seq}`,
            recordId: rec.recordId,
            fieldId: fId,
            fieldName: fMeta.name,
            kind: 'link',
            origName,
            size: 0,
            directUrl: url,
            rowIndex: rowIdx,
            rowLabel,
            rowData,
          });
        }
      }
    }
  }

  return candidates;
}

export async function resolveFreshDownloadItems(opts: {
  isDemoMode: boolean;
  tableId: string;
  candidates: CollectedFileCandidate[];
  namingTemplate: string;
  folderFields: string[];
  onProgress?: (done: number, total: number) => void;
}): Promise<ResolvedDownloadItem[]> {
  const { isDemoMode, tableId, candidates, namingTemplate, folderFields, onProgress } = opts;
  const resolved: ResolvedDownloadItem[] = new Array(candidates.length);

  if (isDemoMode) {
    candidates.forEach((c, idx) => {
      const out = resolveCandidateOutputPath(c, idx + 1, namingTemplate, folderFields);
      resolved[idx] = {
        id: c.id,
        url: c.directUrl || '',
        fileName: out.fileName,
        relativeDir: out.relativeDir,
        fieldName: c.fieldName,
        recordId: c.recordId,
        rowLabel: c.rowLabel,
        mimeType: c.mimeType,
        size: c.size,
        rowData: c.rowData,
      };
      onProgress?.(idx + 1, candidates.length);
    });
    return resolved.filter((r) => Boolean(r.url));
  }

  const table = await bitable.base.getTableById(tableId);
  const fieldCache = new Map<string, IAttachmentField>();

  // Group attachment requests by (fieldId, recordId) so we only call getAttachmentUrls once per cell
  const urlCellCache = new Map<string, Promise<string[]>>();
  const getCellUrls = (fieldId: string, recordId: string): Promise<string[]> => {
    const key = `${fieldId}|${recordId}`;
    let p = urlCellCache.get(key);
    if (!p) {
      p = (async () => {
        let field = fieldCache.get(fieldId);
        if (!field) {
          field = await table.getField<IAttachmentField>(fieldId);
          fieldCache.set(fieldId, field);
        }
        return field.getAttachmentUrls(recordId);
      })();
      urlCellCache.set(key, p);
    }
    return p;
  };

  let cursor = 0;
  let doneCount = 0;
  const workers = Math.min(6, Math.max(1, candidates.length));

  await Promise.all(
    Array.from({ length: workers }, async () => {
      while (true) {
        const idx = cursor++;
        if (idx >= candidates.length) return;
        const c = candidates[idx];
        const out = resolveCandidateOutputPath(c, idx + 1, namingTemplate, folderFields);

        let url = c.directUrl || '';
        if (c.kind === 'attachment') {
          try {
            const urls = await getCellUrls(c.fieldId, c.recordId);
            url = urls[c.attachmentIndex ?? 0] || '';
          } catch {
            url = '';
          }
        }

        if (url) {
          resolved[idx] = {
            id: c.id,
            url,
            fileName: out.fileName,
            relativeDir: out.relativeDir,
            fieldName: c.fieldName,
            recordId: c.recordId,
            rowLabel: c.rowLabel,
            mimeType: c.mimeType,
            size: c.size,
            rowData: c.rowData,
          };
        }
        doneCount++;
        onProgress?.(doneCount, candidates.length);
      }
    })
  );

  return resolved.filter(Boolean);
}
