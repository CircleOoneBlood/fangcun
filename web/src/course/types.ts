export type Side = 'local' | 'remote';

export interface CourseStatus {
  repository: string | null;
  authenticated: boolean;
  selected: string[];
}

export interface CourseChange {
  key: string;
  scope: 'note' | 'page' | 'block';
  pageId?: string;
  blockId?: string;
  field: string;
  label: string;
  status: Side | 'both' | 'conflict';
  base: unknown;
  local: unknown;
  remote: unknown;
  basePresent: boolean;
  localPresent: boolean;
  remotePresent: boolean;
}

export interface CoursePage {
  id: string;
  title: string;
  blocks: {id: string; type?: string; title?: string}[];
}

export interface CourseNote {
  id: string;
  title: string;
  local: boolean;
  remote: boolean;
  pages?: CoursePage[];
  changes: CourseChange[];
}

export interface CoursePreview {
  repository: string;
  branch: string;
  head: string;
  revision: string;
  previewId: string;
  selected: string[];
  notes: CourseNote[];
}
