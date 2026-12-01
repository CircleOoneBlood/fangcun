export type Side = 'local' | 'remote';
export type AuthMode = 'github' | 'anonymous' | 'token';
export interface GitHubAccount { available:boolean; login:string|null; profileUrl?:string }
export interface GitHubRepository { fullName:string; private:boolean; canPush:boolean }
export interface ConnectionInput {repository:string; authMode:AuthMode; token?:string; accountLogin?:string}

export interface CourseStatus {
  repository: string | null;
  authenticated: boolean;
  selected: string[];
  authMode?: AuthMode;
  login?:string|null;
  accountLogin?:string;
  needsReconnect?:boolean;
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
