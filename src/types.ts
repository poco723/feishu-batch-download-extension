export type DownloadMode = 'folder' | 'zip' | 'excel_with_images' | 'browser_zip';
export type ConflictPolicy = 'rename' | 'overwrite' | 'skip';

export interface TableMetaItem {
  id: string;
  name: string;
}

export interface ViewMetaItem {
  id: string;
  name: string;
  type?: string;
}

export interface FieldMetaItem {
  id: string;
  name: string;
  type: number;
  isAttachment: boolean;
  isLinkCandidate: boolean;
}

export interface BaseContextState {
  isDemoMode: boolean;
  tables: TableMetaItem[];
  views: ViewMetaItem[];
  fields: FieldMetaItem[];
  activeTableId: string;
  activeViewId: string;
  selectedRecordIds: string[];
}

export interface CollectedFileCandidate {
  id: string;
  recordId: string;
  fieldId: string;
  fieldName: string;
  kind: 'attachment' | 'link';
  origName: string;
  size: number;
  mimeType?: string;
  token?: string;
  attachmentIndex?: number;
  directUrl?: string;
  rowIndex: number;
  rowLabel: string;
  rowData: Record<string, string>;
}

export interface ResolvedDownloadItem {
  id: string;
  url: string;
  fileName: string;
  relativeDir: string;
  fieldName: string;
  recordId: string;
  rowLabel: string;
  mimeType?: string;
  size: number;
  rowData: Record<string, string>;
}

export interface LocalJobRecord {
  id: string;
  title: string;
  mode: 'folder' | 'zip' | 'excel_with_images';
  saveDir: string;
  outputPath: string;
  status: 'pending' | 'downloading' | 'postprocessing' | 'completed' | 'partial_failed' | 'failed' | 'cancelled';
  totalFiles: number;
  completedFiles: number;
  failedFiles: number;
  totalBytes: number;
  downloadedBytes: number;
  errorMessage: string | null;
  createdAt: string;
}
