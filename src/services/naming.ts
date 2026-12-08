import { CollectedFileCandidate } from '../types';

const FORBIDDEN_RE = /[/\\:\*\?"<>|\x00-\x1f]/g;

export function sanitizeSegment(name: string, fallback = 'untitled'): string {
  const cleaned = (name ?? '')
    .trim()
    .replace(FORBIDDEN_RE, '_')
    .replace(/\s+/g, ' ')
    .replace(/^\.+|\.+$/g, '')
    .trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') return fallback;
  return cleaned.slice(0, 120);
}

export function renderTemplate(template: string, vars: Record<string, string>): string {
  if (!template) return '';
  return template.replace(/\{([^{}]+)\}/g, (_match, rawKey: string) => {
    const key = rawKey.trim();
    return vars[key] ?? '';
  });
}

export function resolveCandidateOutputPath(
  candidate: CollectedFileCandidate,
  seqIndex: number,
  namingTemplate: string,
  folderFields: string[]
): { relativeDir: string; fileName: string; fullPreviewPath: string } {
  const dotIdx = candidate.origName.lastIndexOf('.');
  const origBase = dotIdx > 0 ? candidate.origName.slice(0, dotIdx) : candidate.origName;
  const origExt = dotIdx > 0 ? candidate.origName.slice(dotIdx) : '';

  const vars: Record<string, string> = {
    ...candidate.rowData,
    原文件名: origBase,
    文件名: origBase,
    序号: String(seqIndex),
    行号: String(candidate.rowIndex + 1),
    字段名: candidate.fieldName,
    记录ID: candidate.recordId,
  };

  const templatedBase = namingTemplate.trim() ? renderTemplate(namingTemplate.trim(), vars) : origBase;
  const fileName = sanitizeSegment(`${templatedBase || origBase}${origExt}`);
  const relDirParts = folderFields
    .map((col) => sanitizeSegment(candidate.rowData[col] ?? '', ''))
    .filter(Boolean);
  const relativeDir = relDirParts.join('/');
  const fullPreviewPath = relativeDir ? `${relativeDir}/${fileName}` : fileName;

  return { relativeDir, fileName, fullPreviewPath };
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = bytes;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}
