"""Optional developer check. Requires an isolated environment with nbclient and ipykernel."""
from pathlib import Path
import shutil
import tempfile

import nbformat
from nbclient import NotebookClient


def main():
    source = Path(__file__).resolve().parents[1]
    nb = nbformat.read(source / "Orbita.ipynb", as_version=4)
    nbformat.validate(nb)
    assert all(not c.get("outputs") for c in nb.cells)
    with tempfile.TemporaryDirectory(prefix="orbita kernel ") as directory:
        root = Path(directory)
        (root / "sdk").mkdir()
        shutil.copy(source / "sdk/orbita.py", root / "sdk")
        shutil.copy(source / "Orbita.html", root)
        nb.cells.append(nbformat.v4.new_code_cell("""from pathlib import Path
assert not list(Path.cwd().glob('*.ndjson'))
assert not list(Path.cwd().glob('*.orbita.html'))
capture.save('example.ndjson')
capture.save('example.orbita.html')
"""))
        # Exercise the shipped cell in the same kernel, without repeating
        # the workload. Only the tag is filled in, as a notebook user would.
        recovery = next(c.source for c in nb.cells if c.id == "replay")
        for value in ("capture.tag", "'wrong'"):
            nb.cells.append(nbformat.v4.new_code_cell(
                recovery.replace('RESTORE_TAG = ""', 'RESTORE_TAG = ' + value)))
        nb.cells.append(nbformat.v4.new_code_cell("del capture, LIVE, WorkspaceTrace"))
        nb.cells.append(nbformat.v4.new_code_cell(recovery))
        client = NotebookClient(nb, timeout=45, kernel_name="python3",
                                resources={"metadata": {"path": str(root)}})
        # Exercise only this disposable manager. Never reconfigure an existing notebook.
        client.km = client.create_kernel_manager()
        if not hasattr(client.km, "transport_encryption"):
            raise RuntimeError("Use jupyter_client with CurveZMQ transport support")
        client.km.transport_encryption = "required"
        client.execute()
        replay = next(c for c in nb.cells if c.id == "capture")
        display = replay.outputs[0].data
        assert 'sandbox="allow-scripts"' in display["text/html"]
        assert "5 spans" in display["text/plain"]
        assert len(nb.cells[-4].outputs) == 1
        assert nb.cells[-4].outputs[0].data == display
        for cell, message in [(nb.cells[-3], "Different capture"), (nb.cells[-1], "No capture")]:
            assert len(cell.outputs) == 1
            assert cell.outputs[0].output_type == "stream" and message in cell.outputs[0].text
        assert len((root / "example.ndjson").read_text().splitlines()) == 5
        assert 'data-orbita-snapshot="' in (root / "example.orbita.html").read_text(encoding="utf-8")
        print("Kernel, inline display and explicit exports passed")


if __name__ == "__main__":
    main()
