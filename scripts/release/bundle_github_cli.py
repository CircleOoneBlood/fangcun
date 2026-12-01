"""Install GitHub's official CLI and its license into Fangcun's desktop resources."""
import argparse
import hashlib
import platform
import shutil
import subprocess
import tarfile
import tempfile
import zipfile
from pathlib import Path
from urllib.request import urlopen


VERSION = '2.106.0'
TARGETS = {
    'Linux': ('linux_amd64.tar.gz', 'a476449fa9625413c54a3734eded62e9e480e49f421ff08e7f3b3879c059a033'),
    'Windows': ('windows_amd64.zip', 'd406f442ca0baa3d3e9c695e9cded1aa48e67dad3294b8947e5ab84f980b4844'),
}


def unpack(archive, dest, system):
    suffix, sha256 = TARGETS[system]
    with archive.open('rb') as stream:
        if hashlib.file_digest(stream, 'sha256').hexdigest() != sha256:
            raise ValueError('GitHub CLI archive failed SHA-256 verification')
    dest.mkdir(parents=True, exist_ok=True)
    exe = 'gh.exe' if system == 'Windows' else 'gh'
    if system == 'Windows':
        with zipfile.ZipFile(archive) as package:
            for source, name in [('bin/gh.exe', exe), ('LICENSE', 'LICENSE')]:
                with package.open(source) as src, (dest / name).open('wb') as out:
                    shutil.copyfileobj(src, out)
    else:
        folder = f'gh_{VERSION}_{suffix.removesuffix(".tar.gz")}'
        with tarfile.open(archive, 'r:gz') as package:
            for source, name in [('bin/gh', exe), ('LICENSE', 'LICENSE')]:
                member = package.getmember(f'{folder}/{source}')
                if not member.isfile():
                    raise ValueError('Expected a regular file in the GitHub CLI archive')
                with package.extractfile(member) as src, (dest / name).open('wb') as out:
                    shutil.copyfileobj(src, out)
        (dest / exe).chmod(0o755)
    return dest / exe


def bundle(destination, archive=None):
    system = platform.system()
    if system not in TARGETS or platform.machine().lower() not in {'amd64', 'x86_64'}:
        raise ValueError('Use a supported native x64 desktop runner to package GitHub CLI')
    suffix, _ = TARGETS[system]
    with tempfile.TemporaryDirectory() as tmp:
        if archive is None:
            file = f'gh_{VERSION}_{suffix}'
            archive = Path(tmp) / file
            with urlopen(f'https://github.com/cli/cli/releases/download/v{VERSION}/{file}', timeout=120) as src, archive.open('wb') as out:
                shutil.copyfileobj(src, out)
        executable = unpack(archive, destination, system)
        version = subprocess.check_output([str(executable.resolve()), '--version'], text=True, timeout=15)
        if not version.startswith(f'gh version {VERSION} '):
            raise ValueError('The bundled GitHub CLI version does not match the archive')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('destination', type=Path)
    parser.add_argument('--archive', type=Path)
    args = parser.parse_args()
    bundle(args.destination, args.archive)
