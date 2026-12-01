#!/usr/bin/env python3
"""Install this Fangcun application's CLI for the current account."""
import argparse
import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / 'server/src'))

from fangcun_server.cli_install import install_cli

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--bin-dir', type=Path, help='默认为 ~/.local/bin')
args = parser.parse_args()
try:
    result = install_cli(root, args.bin_dir)
except (ValueError, OSError) as error:
    raise SystemExit(str(error)) from error
print(json.dumps(result, ensure_ascii=False))
