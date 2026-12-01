import {useEffect, useRef, useState} from 'react';
import {ImageSquare} from '@phosphor-icons/react';
import {Modal} from './EditorChrome.jsx';
import './image-block.css';

import {clipboardImageFile, prepareImageFile, readNativeClipboardImage, usesNativeImageClipboard} from './image-clipboard.js';

export function ImageInsertDialog({initial, figureLabel, onClose, onInsert}) {
  const [picture, setPicture] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [over, setOver] = useState(false);
  const input = useRef(null);
  const pictureRef = useRef(null);
  const operation = useRef('');
  const mounted = useRef(false);
  const depth = useRef(0);
  const action = initial ? '替换图片' : '插入图片';
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
  const nativeClipboard = usesNativeImageClipboard();

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (pictureRef.current) URL.revokeObjectURL(pictureRef.current.url);
    };
  }, []);

  async function prepareImage(loadFile) {
    if (operation.current) return;
    operation.current = 'reading';
    setBusy('reading');
    setError('');
    let next;
    try {
      next = await prepareImageFile(await loadFile());
      if (!mounted.current) return;
      if (pictureRef.current) URL.revokeObjectURL(pictureRef.current.url);
      pictureRef.current = next;
      setPicture(next);
      next = undefined;
    } catch (cause) {
      if (mounted.current) {
        setError(typeof cause === 'string' ? cause : cause?.message || '无法读取图片。');
      }
    } finally {
      if (next) URL.revokeObjectURL(next.url);
      operation.current = '';
      if (mounted.current) setBusy('');
    }
  }

  useEffect(() => {
    function onPaste(event) {
      const file = clipboardImageFile(event.clipboardData);
      event.preventDefault();
      if (file) void prepareImage(() => file);
      else if (!operation.current) setError('剪贴板里没有图片。');
    }
    function onKeyDown(event) {
      if (!nativeClipboard || event.key.toLowerCase() !== 'v' || event.altKey || event.shiftKey) return;
      if (!(isMac ? event.metaKey : event.ctrlKey)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      void prepareImage(readNativeClipboardImage);
    }
    window.addEventListener('paste', onPaste);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [isMac, nativeClipboard]);

  async function insert() {
    if (!pictureRef.current || operation.current) return;
    operation.current = 'inserting';
    setBusy('inserting');
    setError('');
    try {
      await onInsert({
        source: pictureRef.current.url,
        width: pictureRef.current.width,
        height: pictureRef.current.height,
        title: initial ? (initial.title || initial.imageName || '') : pictureRef.current.name,
        figureLabel: initial?.figureLabel ?? figureLabel,
        showCaption: initial ? initial.showCaption !== false : false,
      });
    } catch {
      if (mounted.current) setError('图片保存失败，请重试。');
    } finally {
      operation.current = '';
      if (mounted.current) setBusy('');
    }
  }

  return <Modal title={action} onClose={() => { if (operation.current !== 'inserting') onClose(); }} className="image-insert-dialog">
    <button
      type="button"
      autoFocus
      className={`image-drop-area${over ? ' is-over' : ''}${picture ? ' has-picture' : ''}`}
      aria-label={picture ? '重新选择图片' : '选择图片文件'}
      aria-disabled={!!busy}
      onClick={() => { if (!operation.current) input.current.click(); }}
      onDragEnter={event => { event.preventDefault(); depth.current++; if (!operation.current) setOver(true); }}
      onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = operation.current ? 'none' : 'copy'; }}
      onDragLeave={() => { depth.current = Math.max(0, depth.current - 1); if (!depth.current) setOver(false); }}
      onDrop={event => {
        event.preventDefault();
        depth.current = 0;
        setOver(false);
        const file = clipboardImageFile(event.dataTransfer);
        if (file) void prepareImage(() => file);
        else if (!operation.current) setError('请拖入一张图片文件。');
      }}
    >
      {picture ? <img src={picture.url} alt="待插入的图片" draggable="false"/> : <>
        <ImageSquare size={25} aria-hidden="true"/>
        <span>{over ? '松开以导入图片' : '点击选择或拖入图片'}</span>
        <small>也可按 <kbd>{isMac ? '⌘ V' : 'Ctrl V'}</kbd> 粘贴</small>
      </>}
    </button>
    {error && <p className="dialog-error" role="alert">{error}</p>}
    <div className="image-dialog-footer">
      <span role="status">{busy === 'reading' ? '正在读取…' : busy === 'inserting' ? '正在保存…' : ''}</span>
      <button className="image-insert-submit" disabled={!picture || !!busy} onClick={insert}>{action}</button>
    </div>
    <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={event => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (file) void prepareImage(() => file);
    }}/>
  </Modal>;
}
