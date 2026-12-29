import asyncio
import json
import os
from functools import partial
from pathlib import Path
import runpy
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from sdk.orbita import Trace, observe


class Adaptation(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="orbita # test ")
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.out = self.root / "test.ndjson"

    def rows(self):
        return [json.loads(line) for line in self.out.read_text().splitlines()]

    def test_scoped_relative_paths_and_same_basename(self):
        old = os.getcwd()
        self.addCleanup(os.chdir, old)
        os.chdir(self.root)
        for folder in ("a", "b"):
            Path(folder).mkdir()
            Path(folder, "core.py").write_text("def run(): return 42\n")
        with observe(self.out, {"a/core.py": ("read", "a-core.py"),
                                "b/core.py": ("work", "b-core.py")}):
            for folder in ("a", "b"):
                self.assertEqual(runpy.run_path(folder + "/core.py")["run"](), 42)
        rows = [r for r in self.rows() if r["name"] == "run"]
        self.assertEqual([(r["phase"], r["file"]) for r in rows],
                         [("read", "a-core.py"), ("work", "b-core.py")])
        self.assertNotIn(str(self.root), self.out.read_text())

    def test_module_objects_and_profiler_cleanup(self):
        def task():
            return 7
        with observe(self.out, {sys.modules[__name__]: "input"}):
            self.assertEqual(task(), 7)
        self.assertEqual(self.rows()[0]["name"], "task")
        self.assertIsNone(sys.getprofile())

    def test_concurrent_async_return_exception_and_cancellation(self):
        async def leaf(n):
            await asyncio.sleep(.005)
            if n == 1:
                raise ValueError("private message")
            if n == 2:
                raise asyncio.CancelledError
            return n

        async def branch(n):
            return await call(n)

        async def exercise():
            a, b, c = await asyncio.gather(*(parent(n) for n in range(3)), return_exceptions=True)
            self.assertEqual(a, 0)
            self.assertIsInstance(b, ValueError)
            self.assertIsInstance(c, asyncio.CancelledError)

        with Trace(self.out) as t:
            call = t.wrap(leaf, "read")
            parent = t.wrap(branch, "work")
            asyncio.run(exercise())
        rows = self.rows()
        self.assertEqual(len(rows), 6)
        for outer, child in zip(rows[::2], rows[1::2]):
            self.assertFalse(outer["after"])
            self.assertEqual(child["after"], [outer["id"]])
            self.assertEqual(child["status"], outer["status"])
        self.assertEqual([x["status"] for x in rows[::2]], ["ok", "error", "error"])
        self.assertNotIn("private", self.out.read_text())
        self.assertFalse(t.stopped)

    def test_partial_awaits_outcome_and_rejects_deferred_generators(self):
        async def convert(n):
            await asyncio.sleep(0)
            if n < 0:
                raise ValueError("private")
            return n * 2

        def stream(n):
            yield n

        with Trace(self.out) as t:
            with self.assertRaises(TypeError):
                t.wrap(partial(stream, 1))
            self.assertEqual(asyncio.run(t.wrap(partial(convert, 5))()), 10)
            with self.assertRaises(ValueError):
                asyncio.run(t.wrap(partial(convert, -1))())
        self.assertEqual([(r["name"], r["status"]) for r in self.rows()],
                         [("convert", "ok"), ("convert", "error")])

    def test_wrap_thread_isolation_and_receiver(self):
        class Adder:
            def __init__(self):
                self.start = 2

            def add(self, n):
                return self.start + n
        with Trace(self.out) as t, ThreadPoolExecutor(4) as pool:
            add = t.wrap(Adder().add)
            self.assertEqual(list(pool.map(add, range(50))), list(range(2, 52)))
        self.assertEqual(len(self.rows()), 50)
        self.assertTrue(all(not r["after"] for r in self.rows()))

    def test_wrapped_limit_and_after_close(self):
        def nested(x):
            return child(x)
        with Trace(self.out, limit=1) as t:
            child = t.wrap(abs)
            outer = t.wrap(nested)
            self.assertEqual(outer(-3), 3)
        self.assertTrue(t.stopped)
        self.assertEqual(outer(-9), 9)
        *spans, notice = self.rows()
        self.assertEqual(len(spans), 1)
        self.assertEqual(spans[0]["status"], "ok")
        self.assertEqual(notice, {"run":"Local","capture":"incomplete","records":1})

    def test_unsupported_shapes_and_incomplete_contexts(self):
        def stream():
            yield 1
        with Trace(self.out) as t:
            with self.assertRaises(TypeError):
                t.wrap(stream)
            with self.assertRaises(ValueError):
                t.wrap(abs, name="not;a;label")
            with self.assertRaises(ValueError):
                t.wrap(abs, phase="unknown")
        self.assertEqual(self.rows(), [])
