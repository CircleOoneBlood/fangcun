"""Short-lived CLI previews; explicit user exports stay at their chosen path."""
from datetime import datetime, timezone
from pathlib import Path
import re
import time
import uuid

TTL_SECONDS = 3600
PREVIEW = re.compile(r'[a-f0-9]{32}')


def preview_dir(data_dir):
    return Path(data_dir) / 'cli-previews'


def sweep_previews(data_dir):
    root = preview_dir(data_dir)
    if root.is_symlink() or not root.is_dir():
        return
    cutoff = time.time() - TTL_SECONDS
    for path in root.glob('*.png'):
        if not PREVIEW.fullmatch(path.stem):
            continue
        try:
            if path.lstat().st_mtime <= cutoff:
                path.unlink(missing_ok=True)
        except OSError:
            continue


def allocate_preview(data_dir):
    root = preview_dir(data_dir)
    root.mkdir(mode=0o700, exist_ok=True)
    if root.is_symlink() or not root.is_dir():
        raise ValueError('方寸临时预览目录不可用')
    return root / (uuid.uuid4().hex + '.png')


def preview_expiry(path):
    return datetime.fromtimestamp(path.stat().st_mtime + TTL_SECONDS, timezone.utc).isoformat()


def release_preview(data_dir, preview_id):
    if not PREVIEW.fullmatch(preview_id):
        raise ValueError('请使用 render 返回的 previewId')
    root = preview_dir(data_dir)
    if root.is_symlink():
        raise ValueError('方寸临时预览目录不可用')
    (root / (preview_id + '.png')).unlink(missing_ok=True)
    return {'released': True, 'previewId': preview_id}
