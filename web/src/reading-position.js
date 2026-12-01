// View-only state: never enters note contents, exports, or undo history.
export function createReadingMemory(storage) {
  const key = 'fangcun.reading-position.v1';
  let entries = {};
  try { entries = JSON.parse(storage?.getItem(key) || '{}'); } catch {}
  if (!entries || typeof entries !== 'object' || Array.isArray(entries)) entries = {};
  let timer;
  const identity = (workspaceId, noteId) => JSON.stringify([workspaceId, noteId]);
  const flush = () => {
    clearTimeout(timer);
    try { storage?.setItem(key, JSON.stringify(entries)); } catch { /* Reading can continue without persistence. */ }
  };
  return {
    get(workspaceId, note) {
      const saved = entries[identity(workspaceId, note.id)];
      const pageId = note.pages.find(page => page.id === saved?.pageId)?.id;
      return {pageId: pageId || note.pages[0]?.id, scrollTop: pageId && Number.isFinite(saved.scrollTop) ? Math.max(0, saved.scrollTop) : 0};
    },
    remember(workspaceId, noteId, pageId, scrollTop) {
      if (!pageId || noteId === 'empty') return;
      entries[identity(workspaceId, noteId)] = {pageId, scrollTop: Number.isFinite(scrollTop) ? Math.max(0, scrollTop) : 0, at: Date.now()};
      const ids = Object.keys(entries).sort((a,b) => (entries[b]?.at || 0) - (entries[a]?.at || 0));
      for (const id of ids.slice(200)) delete entries[id];
      clearTimeout(timer); timer = setTimeout(flush, 250);
    },
    flush,
  };
}
