"""Run this file with the staged interpreter to check relocation and notebook execution."""

import os
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import jsonschema
import starlette
import uvicorn
import websockets
from jupyter_client import KernelManager


def verify():
    for module in (jsonschema, starlette, uvicorn, websockets):
        if not Path(module.__file__).resolve().is_relative_to(Path(sys.prefix).resolve()):
            raise RuntimeError(f"{module.__name__} was loaded from outside the bundle")
    with TemporaryDirectory() as directory:
        manager = KernelManager(connection_file=str(Path(directory) / "kernel.json"))
        manager.kernel_spec.argv = [sys.executable, "-m", "ipykernel_launcher", "-f", "{connection_file}"]
        manager.start_kernel(cwd=directory, env={**os.environ, "MPLBACKEND": "Agg"})
        client = manager.client()
        try:
            client.start_channels()
            client.wait_for_ready(timeout=45)
            # Include a native NumPy operation, real Matplotlib PNG rendering,
            # and the Plotly figure model used in code blocks.
            code = f"""
import io, sys
from pathlib import Path
assert Path(sys.executable).resolve() == Path({sys.executable!r}).resolve()
import numpy as np
from matplotlib import pyplot as plt
from plotly.graph_objects import Figure, Scatter
assert np.dot([2, 3], [5, 7]) == 31
plt.plot([1, 3])
output = io.BytesIO()
plt.savefig(output, format='png')
assert output.getvalue().startswith(bytes.fromhex('89504e470d0a1a0a'))
assert Figure(Scatter(y=[1, 3])).to_plotly_json()['data'][0]['y'] == [1, 3]
"""
            reply = client.execute_interactive(code, timeout=45, allow_stdin=False)
            if reply["content"]["status"] != "ok":
                raise RuntimeError(f"Bundled kernel failed: {reply['content']}")
        finally:
            client.stop_channels()
            manager.shutdown_kernel(now=True)


if __name__ == "__main__":
    verify()
