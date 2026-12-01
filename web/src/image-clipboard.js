const supportedTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const maxImageBytes = 5 * 1024 * 1024;

export function clipboardImageFile(data) {
  for (const item of data?.items ?? []) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) return file;
    }
  }
  return Array.from(data?.files ?? []).find(file => file.type.startsWith('image/'));
}

export function usesNativeImageClipboard() {
  return Boolean(window.__TAURI_INTERNALS__) && /Linux/.test(navigator.platform);
}

export async function readNativeClipboardImage() {
  const {invoke} = await import('@tauri-apps/api/core');
  try {
    const bytes = new Uint8Array(await invoke('read_clipboard_image'));
    return new File([bytes], 'clipboard.png', {type: 'image/png'});
  } catch (error) {
    if (error === '剪贴板里没有图片。') return undefined;
    throw error;
  }
}

export function imageFileName(file) {
  const stem=(file.name||'').replace(/\.[^.]+$/, '').trim();
  return /^(clipboard|image|blob)$/i.test(stem) ? '' : stem;
}

export async function prepareImageFile(file) {
  if (!file) throw new Error('剪贴板里没有图片。');
  if (!supportedTypes.has(file.type)) throw new Error('请选择 PNG、JPG、WebP 或 GIF 图片。');
  if (file.size > maxImageBytes) throw new Error('图片需小于 5 MB。');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw new Error();
    return {url, name:imageFileName(file), width: image.naturalWidth, height: image.naturalHeight};
  } catch {
    URL.revokeObjectURL(url);
    throw new Error('无法读取这张图片。');
  }
}
