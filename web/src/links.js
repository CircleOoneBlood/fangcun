const imagePrefix = '#fangcun/image/';

const assetPath = /^assets\/[a-f0-9]{24}\.(?:png|jpe?g|gif|webp)$/;
export function noteAssetPath(source) {
  const path = source.replace(/^\/api\/assets\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\//, 'assets/');
  return assetPath.test(path) ? path : undefined;
}

export function markdownImageLabel(label) {
  return label.replace(/[\\`*_{}\[\]<>~$|!&]/g, '\\$&').replace(/[\r\n]+/g, ' ');
}

export function imageReference(label, ids, source = '', distinguish = false) {
  const text = markdownImageLabel(label);
  const asset = noteAssetPath(source);
  if (asset) return `[${text}](${asset}${distinguish?'#'+encodeURIComponent(ids[3]):''})`;
  const route = ids.map(id => encodeURIComponent(id).replace(/[()]/g, char => '%' + char.charCodeAt(0).toString(16))).join('/');
  return `[${text}](${imagePrefix}${route})`;
}

export function linkKind(href) {
  const value = String(href || '').trim();
  if (!value || /[\u0000-\u001f]/.test(value)) return 'invalid';
  if (value.startsWith('#')) return 'anchor';
  if (/^(https?:|mailto:)/i.test(value)) return 'external';
  if (/^file:/i.test(value)) return 'file';
  if (/^[a-z][a-z\d+.-]*:/i.test(value) && !/\.[^/:]+:\d+(?::\d+)?$/.test(value)) return 'invalid';
  return value.startsWith('//') ? 'external' : 'file';
}

export function installLinkNavigation({root = document, baseDir, onError, openFile, openExternal, openImage = undefined, openAsset = undefined, captureOrigin = () => () => {}}) {
  const open = async (href, target) => {
    const kind = linkKind(href);
    const remember = captureOrigin();
    try {
      if (kind === 'invalid') throw new Error('无法打开此类型的链接');
      if (href.startsWith(imagePrefix)) {
        const ids = href.slice(imagePrefix.length).split('/').map(decodeURIComponent);
        if (ids.length !== 4 || ids.some(id => !id) || !openImage) throw new Error('图片引用无效');
        if (await openImage(...ids) === false) return;
      } else if (assetPath.test(href.split('#')[0]) && openAsset) {
        if (await openAsset(href) === false) return;
      } else if (kind === 'anchor') {
        const scope = target?.closest?.('.block') || root;
        const id = decodeURIComponent(href.slice(1));
        const destination = scope.querySelector(`[id="${CSS.escape(id)}"]`);
        if (!destination) throw new Error('未找到链接指向的位置');
        destination.scrollIntoView({block: 'center'});
      } else if (kind === 'file') await openFile(href, baseDir);
      else await openExternal(href.startsWith('//') ? 'https:' + href : href);
      remember();
    } catch (error) { onError(error instanceof Error ? error.message : String(error)); }
  };
  const click = event => {
    if (event.type === 'auxclick' ? event.button !== 1 : event.button !== 0) return;
    const link = event.target?.closest?.('a[href]');
    // Export downloads stay browser downloads, never native navigation.
    if (!link || link.hasAttribute('download')) return;
    event.preventDefault();
    open(link.getAttribute('href'), link);
  };
  const sourceLink = event => { event.preventDefault(); open(event.detail?.href, event.target); };
  // CodeMirror can replace the marked span when pointerdown moves the caret.
  // Resolve an explicit modifier-click before that DOM update consumes the click.
  const editorReference = event => {
    if (event.button !== 0 || !(event.ctrlKey || event.metaKey)) return;
    const link = event.target?.closest?.('[data-md-href]');
    if (!link || !(link.dataset.mdHref.startsWith(imagePrefix) || assetPath.test(link.dataset.mdHref.split('#')[0]))) return;
    event.preventDefault();
    event.stopPropagation();
    open(link.dataset.mdHref, link);
  };
  root.addEventListener('pointerdown', editorReference, true);
  root.addEventListener('click', click, true);
  root.addEventListener('auxclick', click, true);
  root.addEventListener('obsidian-open-link', sourceLink);
  return () => {
    root.removeEventListener('pointerdown', editorReference, true);
    root.removeEventListener('click', click, true);
    root.removeEventListener('auxclick', click, true);
    root.removeEventListener('obsidian-open-link', sourceLink);
  };
}

export async function openDesktopLink(target, baseDir) {
  if (!window.__TAURI_INTERNALS__) throw new Error('本地文件链接请在方寸桌面版中打开');
  const {invoke} = await import('@tauri-apps/api/core');
  await invoke('open_link', {target, baseDir: baseDir || null});
}
