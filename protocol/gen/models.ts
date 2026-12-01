/* Generated from protocol/schema/workspaces.json. Do not edit. */

export interface FangcunProtocol {
  workspaces: Workspace[];
  activeId: string | null;
  missingWorkspaces?: {
    id: string;
    name: string;
    root: string;
    reason: string;
  }[];
  [k: string]: unknown;
}
/**
 * This interface was referenced by `FangcunProtocol`'s JSON-Schema
 * via the `definition` "Workspace".
 */
export interface Workspace {
  id: string;
  name: string;
  notes: Note[];
  root?: string;
  revision?: string;
  kind?: string;
  folders?: string[];
  activeNoteId?: string | null;
  openNoteIds?: string[];
  sidebarWidth?: number;
  updatedAt?: number;
  [k: string]: unknown;
}
/**
 * This interface was referenced by `FangcunProtocol`'s JSON-Schema
 * via the `definition` "Note".
 */
export interface Note {
  id: string;
  title: string;
  path?: string;
  pages: Page[];
  [k: string]: unknown;
}
/**
 * This interface was referenced by `FangcunProtocol`'s JSON-Schema
 * via the `definition` "Page".
 */
export interface Page {
  id: string;
  title: string;
  blocks: Block[];
  subtitle?: string;
  eyebrow?: string;
  [k: string]: unknown;
}
/**
 * This interface was referenced by `FangcunProtocol`'s JSON-Schema
 * via the `definition` "Block".
 */
export interface Block {
  id: string;
  type: "markdown" | "code" | "image" | "title";
  source: string;
  col: number;
  row: number;
  w: number;
  h: number;
  title?: string;
  caption?: string;
  figureLabel?: string;
  captionHidden?: boolean;
  locked?: boolean;
  subtitle?: string;
  eyebrow?: string;
  /**
   * Present Python output without its source; source is always preserved.
   */
  outputOnly?: boolean;
  [k: string]: unknown;
}
