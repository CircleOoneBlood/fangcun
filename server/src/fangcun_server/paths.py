"""Per-user runtime data for both desktop and CLI installations."""
import os
from pathlib import Path


def default_data_dir():
    if override := os.environ.get('FANGCUN_DATA_DIR'):
        return Path(override).expanduser()
    if os.name == 'nt':
        base = os.environ.get('LOCALAPPDATA') or Path.home() / 'AppData' / 'Local'
    else:
        base = os.environ.get('XDG_DATA_HOME') or Path.home() / '.local/share'
    return Path(base) / 'fangcun'
