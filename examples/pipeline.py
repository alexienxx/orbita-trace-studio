"""Run with Python 3.11+ from a directory where you want the new trace."""
import asyncio
from pathlib import Path
import sys
import statistics

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "sdk"))
from orbita import Trace


async def main():
    async def read(values):
        await asyncio.sleep(.035)
        return summarize(values)

    async def batch():
        return await asyncio.gather(fetch([1, 2, 3]), fetch([6, 8, 10]))

    with Trace("pipeline.ndjson", run="PythonBatch") as trace:
        summarize = trace.wrap(statistics.mean, name="Mean", file="statistics.py")
        fetch = trace.wrap(read, "read")
        run = trace.wrap(batch, "input")
        if await run() != [2, 8]:
            raise RuntimeError("Unexpected computation")
    if trace.stopped:
        raise SystemExit("Capture incomplete")
    print("Open pipeline.ndjson in ORBITA")


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except FileExistsError:
        raise SystemExit("pipeline.ndjson exists. Use a fresh directory.") from None
