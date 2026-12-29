"""Opt-in local tracing. Standard library only, no import-time hooks or writes."""
from collections import deque
from contextlib import contextmanager
from contextvars import ContextVar
from functools import partial, wraps
import inspect
import json
import os
from pathlib import Path
import re
import sys
import time
from threading import RLock


def _check(value, pattern):
    if not isinstance(value, str) or not re.fullmatch(pattern, value, re.ASCII):
        raise ValueError("Invalid trace label")
    return value


def _filename(value):
    return _check(Path(value).name, r"\w[\w.-]{0,79}")


def _identity(value):
    return _check(value, r"\w[\w-]{0,31}")


def _phase(value):
    return _check(value, "input|read|work|output|state")


class Trace:
    """One run in a new file. Write only technical labels and timings."""
    def __init__(self, path, run="Local", limit=1024):
        if Path(path).suffix not in (".ndjson", ".jsonl"):
            raise ValueError("Invalid extension")
        self._setup(run, limit)
        self._file = open(path, "xb", buffering=0, opener=lambda p, flags: os.open(p, flags, 0o600))
        self.start = time.perf_counter_ns()

    def _setup(self, run, limit):
        self.run = _identity(run)
        if type(limit) is not int or not 1 <= limit <= 1024:
            raise ValueError("Invalid limit")
        self.limit = limit
        self.lock = RLock()
        self._feed = None
        self._active = ContextVar("orbita_active", default=None)
        self._calls = deque()
        self._open_spans = 0
        self._had_error = False
        self._seq = 0
        self._truncated = False
        self.stopped = False
        self.ids = set()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        with self.lock:
            if self._calls or self._open_spans or self._truncated:
                self.stopped = True
                self._calls.clear()
            # A partial prefix can look perfectly healthy when read elsewhere.
            # Seal it without rewriting any already visible span or inventing one.
            if self.stopped and self.ids and not self._file.closed:
                notice = dict(run=self.run, capture="incomplete", records=len(self.ids))
                try:
                    self._file.write((json.dumps(notice, separators=(",", ":"))+"\n").encode("ascii"))
                except (OSError, ValueError):
                    pass  # stopped remains authoritative even if the device failed
            try:
                self._file.close()
            except OSError:
                self.stopped = True

    @contextmanager
    def _call(self, labels):
        with self.lock:
            if self._file.closed:
                record = None
            elif self.stopped or self._seq >= self.limit:
                self._truncated = True
                if not self._calls:
                    self.stopped = True
                record = None
            else:
                self._seq += 1
                parent = self._active.get()
                key = "wrap-" + str(self._seq)
                row = dict(labels, id=key, after=[parent] if parent else [])
                record = [row, time.perf_counter_ns(), None, None]
                self._calls.append(record)
                if self._feed:
                    self._feed.begin(record)
                token = self._active.set(key)
        if record is None:
            yield
            return
        status = "error"
        try:
            yield
            status = "ok"
        finally:
            end = time.perf_counter_ns()
            self._active.reset(token)
            # Children can finish first. Preserve entry order on disk.
            with self.lock:
                record[2:] = [end, status]
                if self._feed:
                    self._feed.changed.set()
                while self._calls and self._calls[0][2] is not None:
                    self._emit(*self._calls.popleft())
                if self._truncated and not self._calls:
                    self.stopped = True

    def wrap(self, fn, phase="work", *, name=None, file=None):
        """Return a measured callable without patching the original module."""
        # A partial's __call__ is synchronous even when its target is async.
        # Inspect the underlying callable but invoke the original binding.
        target = fn
        while isinstance(target, partial):
            target = target.func
        if not callable(target) or inspect.isclass(target):
            raise TypeError("Select a callable, not a class")
        if not inspect.isroutine(target):
            target = target.__call__
        if inspect.isgeneratorfunction(target) or inspect.isasyncgenfunction(target):
            raise TypeError("Use explicit spans for generators")
        label = name if name is not None else getattr(fn, "__name__", getattr(target, "__name__", None))
        if name is None and (not label or not re.fullmatch(r"[a-zA-Z0-9][\w .-]{0,47}", label, re.ASCII)):
            label = "Call"
        labels = dict(phase=_phase(phase), name=_check(label, r"[a-zA-Z0-9][\w .-]{0,47}"))
        code = getattr(target, "__code__", None)
        if file is not None:
            labels["file"] = _filename(file)
        elif code is not None and not code.co_filename.startswith("<"):
            labels["file"] = _filename(code.co_filename)
        if "file" in labels and code is not None and 1 <= code.co_firstlineno <= 10000000:
            labels["line"] = code.co_firstlineno
        if inspect.iscoroutinefunction(target):
            @wraps(fn)
            async def measured(*args, **kwargs):
                with self._call(labels):
                    return await fn(*args, **kwargs)
        else:
            @wraps(fn)
            def measured(*args, **kwargs):
                with self._call(labels):
                    return fn(*args, **kwargs)
        return measured

    def _emit(self, row, start, end, status):
        with self.lock:
            if self.stopped:
                return
            row.update(run=self.run, start=round((start-self.start)/1e6, 3),
                       ms=round((end-start)/1e6, 3), status=status)
            data = (json.dumps(row, separators=(",", ":"))+"\n").encode("ascii")
            if (len(data)>769 or row["start"]>86400000 or row["ms"]>86400000
                    or len(self.ids)>=self.limit or row["id"] in self.ids
                    or not self.ids.issuperset(row["after"])):
                self.stopped = True
                return
            try:
                if self._file.write(data) != len(data):
                    self.stopped = True
                    return
            except (OSError, ValueError):
                self.stopped = True
                return
            self.ids.add(row["id"])
            self._had_error |= status == "error"

    @contextmanager
    def span(self, key, name, phase="work", *, file=None, line=None, after=()):
        """Explicit boundaries. Use after only for previously finished operations."""
        refs = [_identity(item) for item in after]
        if len(set(refs)) != len(refs) or len(refs)>16 or isinstance(after, str):
            raise ValueError("Invalid references")
        row = dict(id=_identity(key), name=_check(name, r"[a-zA-Z0-9][\w .-]{0,47}"),
                   phase=_phase(phase), after=refs)
        if file:
            row["file"] = _filename(file)
        if line is not None:
            if not file or type(line) is not int or not 1 <= line <= 10000000:
                raise ValueError("Invalid line")
            row["line"] = line
        with self.lock:
            # Explicit dependencies must already have finished at entry.
            # Never publish an invalid edge to the live notebook preview.
            if not self._file.closed and not self.ids.issuperset(refs):
                self.stopped = True
            start = time.perf_counter_ns()
            recording = not self._file.closed and not self.stopped
            if recording:
                self._open_spans += 1
            live = self._feed if recording else None
            if live:
                record = [row, start, None, None]
                live.begin(record)
        status = "error"
        try:
            yield
            status = "ok"
        finally:
            end = time.perf_counter_ns()
            with self.lock:
                if live:
                    record[2:] = [end, status]
                    live.changed.set()
                if recording:
                    self._open_spans -= 1
                    if not self._file.closed:
                        self._emit(row, start, end, status)


class _NotebookFeed:
    """One IPython output, bounded snapshots, no kernel polling or listener."""
    def __init__(self, trace):
        from IPython import get_ipython
        from IPython.display import display
        from threading import Event, Thread

        if getattr(get_ipython(), "kernel", None) is None:
            raise RuntimeError("Live display needs a running IPython kernel")
        self.trace = trace
        self.records = []
        self.changed = Event()
        self.closed = Event()
        self.failed = False
        self.handle = display(self._frame([]), raw=True, display_id=True)
        if self.handle is None:
            raise RuntimeError("Notebook display IDs unavailable")
        self.worker = Thread(target=self._pump, name="OrbitaPreview", daemon=True)
        self.worker.start()

    def begin(self, record):
        # Called under the same lock as entry/exit. Reference the true start and
        # end even when an unfinished parent delays the ordered file flush.
        if len(self.records) < self.trace.limit:
            self.records.append(record)
        else:
            self.trace.stopped = True
        self.changed.set()

    def _pump(self):
        try:
            waiting = False
            while True:
                # Coalesce bursts. Refresh elapsed time at 1 Hz only while
                # work is outstanding. No idle polling or retained queue.
                changed = self.changed.wait(timeout=1 if waiting else None)
                if self.closed.is_set() or (changed and self.closed.wait(0.25)):
                    return
                with self.trace.lock:
                    if self.closed.is_set():
                        return
                    self.changed.clear()
                    rows = [tuple(record) for record in self.records]
                waiting = any(r[2] is None for r in rows)
                frame = self._frame(rows)
                if self.closed.is_set():
                    return
                self.handle.update(frame, raw=True)
        except Exception:
            self.failed = True

    def _frame(self, rows):
        from html import escape
        colors = {"input": "#0878dc", "read": "#008e9c", "work": "#7531e8",
                  "output": "#d16105", "state": "#c41b76"}
        stamp = time.perf_counter_ns()
        active = [i for i, record in enumerate(rows) if record[2] is None]
        errors = sum(r[3] == "error" for r in rows)
        total = len(rows)
        state = "Limit reached" if self.trace.stopped or self.trace._truncated else "Sample"
        elapsed = (stamp - self.trace.start) / 1e9
        summary = (f"{state} · {total} started · {len(active)} active · "
                   f"{total - len(active)} ended · {errors} errors · +{elapsed:.1f} s")
        # Show at most six nodes. Keep running ancestors in view without
        # synthesizing links between unrelated siblings or different roots.
        selected = set(active[-4:])
        for i in reversed(range(total)):
            if len(selected) == 6:
                break
            selected.add(i)
        indices = sorted(selected)
        spacing = min(222, 720 / max(1, len(indices)-1))
        xs = {rows[i][0]["id"]: 450 + (j-(len(indices)-1)/2)*spacing
              for j, i in enumerate(indices)}
        pipes, nodes = [], []
        for i in indices:
            row, start, end, status = rows[i]
            x = xs[row["id"]]
            tint = "#cd203f" if status == "error" else colors[row["phase"]]
            label = escape(row["name"])
            duration = ((stamp if end is None else end) - start) / 1e6
            caption = ("Active" if end is None else status.upper()) + f" · {duration:.1f} ms"
            for parent in row["after"]:
                if parent not in xs or parent == row["id"]:
                    continue
                a = xs[parent]
                h = 61 - abs(a-x)*.082
                path = f"M{a} 89 C{a} {h} {x} {h} {x} 89"
                pipes.append(f'<path d="{path}" stroke="#c1ccdc" stroke-width="10"/>'
                             f'<path d="{path}" stroke="#ffffff" stroke-width="7"/>'
                             f'<path d="{path}" stroke="{tint}" stroke-width="3" '
                             f'class="{"flow" if end is None else "done"}"/>')
            ring = "pulse" if end is None else "done"
            short = label if len(label) <= 16 else label[:15] + "…"
            nodes.append(f'<g transform="translate({x} 89)"><title>{label}</title>'
                         f'<circle r="26" fill="{tint}" opacity=".16" class="{ring}"/>'
                         f'<circle r="19" fill="white" stroke="{tint}" stroke-width="3"/>'
                         f'<text y="5" fill="{tint}" font-weight="700">{i+1}</text>'
                         f'<text y="46" font-weight="650">{short}</text>'
                         f'<text y="65" font-size="13" fill="#435271">{caption}</text></g>')
        # The transient frame is inert, with only escaped labels and SVG/CSS.
        panel = """<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy"
            content="default-src 'none';style-src 'unsafe-inline';base-uri 'none'">
            <style>body{margin:0;color:#192844;background:linear-gradient(145deg,#fff,#e6ebf4 70%,#fafcff);
            border:1px solid #c9d2dd;border-radius:16px;font:14px system-ui}
            header{padding:12px 16px 0;display:flex;justify-content:space-between;flex-wrap:wrap;
            color:#475673;font-variant-numeric:tabular-nums;gap:6px}
            strong{letter-spacing:.08em;color:#192844}
            strong:before{content:"";display:inline-block;width:10px;height:10px;
            margin-right:10px;border:3px solid #4d56db;border-radius:50%;vertical-align:-2px}
            svg{display:block;width:100%;max-height:172px;fill:#192844}
            .flow{stroke-dasharray:12 6;animation:trail 600ms linear 5}
            .pulse{animation:breathe 1s ease-in-out 3 alternate}
            @keyframes trail{to{stroke-dashoffset:-18}}@keyframes breathe{to{opacity:.42}}
            aside{padding:5px 16px 0;color:#7e4200;font-size:13px;animation:hold 3s step-end}
            @keyframes hold{from{visibility:hidden}to{visibility:visible}}
            @media(prefers-reduced-motion:reduce){.flow,.pulse{animation:none!important}}</style>"""
        panel += (f'<header><strong>ORBITA · {escape(self.trace.run)} · {self.trace.tag}</strong>{summary}</header>'
                  '<aside>Last sample only. Completion unconfirmed. Check the capture in the kernel.</aside>'
                  '<svg viewBox="0 0 900 175" text-anchor="middle"><g fill="none">'
                  + "".join(pipes) + '</g>' + "".join(nodes) + '</svg>')
        names = ", ".join(rows[i][0]["name"] for i in active[-4:])
        return {"text/plain": f"ORBITA · {self.trace.tag} · " + summary + (" · " + names if names else ""),
                "text/html": '<iframe title="ORBITA live" sandbox="" width="100%" height="276" '
                             'style="border:0" srcdoc="' + escape(panel, quote=True) + '"></iframe>'}

    def finish(self):
        self.closed.set()
        self.changed.set()
        self.worker.join(timeout=1)
        if self.worker.is_alive():
            self.trace.display_failed = True
            return
        self.trace.display_failed = self.failed
        try:
            self.handle.update(self.trace._terminal_data(), raw=True)
        except Exception:
            self.trace.display_failed = True


class WorkspaceTrace(Trace):
    """In memory by default. live=True publishes to the current notebook output."""
    def __init__(self, *, run="Workspace", limit=1024, live=False):
        from io import BytesIO
        self._setup(run, limit)
        self._file = BytesIO()
        self._data = None
        if type(live) is not bool:
            raise TypeError("Use a boolean for live display")
        self._live = live
        self._entered = False
        self._outcome = None
        # An ephemeral display label for comparing a saved frame with this
        # object. Never a lookup key, credential or stored trace field.
        self._tag = os.urandom(5).hex()
        self.display_failed = False
        self.start = time.perf_counter_ns()

    def __enter__(self):
        with self.lock:
            if self._entered or self._file.closed or self.ids or self._calls or self._open_spans:
                raise RuntimeError("Start a fresh workspace for each capture")
            self._entered = True
        if self._live:
            try:
                self._feed = _NotebookFeed(self)
            except Exception:
                # A headless job still owns its computation and its in-memory trace.
                # Never substitute a network connection or implicit file export.
                self.display_failed = True
            self.start = time.perf_counter_ns()
        return self

    @property
    def tag(self):
        return self._tag

    def __exit__(self, *exc):
        with self.lock:
            if self._file.closed:
                return
            feed, self._feed = self._feed, None
            self._data = self._file.getvalue()
            super().__exit__(*exc)
            if self.stopped:
                self._outcome = "Incomplete capture · a limit was reached or work is still open"
            elif exc[0] is not None:
                self._outcome = "Interrupted" if not issubclass(exc[0], Exception) else "Failed"
            elif not self.ids:
                self._outcome = "No measured calls"
            elif self._had_error:
                self._outcome = "Finished with recorded errors"
            else:
                self._outcome = "Finished"
        if feed:
            feed.finish()

    @property
    def status(self):
        """Read the status without exporting the trace or repeating work."""
        with self.lock:
            result = self._outcome or "Capture still open"
            return f"ORBITA · {self.tag} · {result} · {len(self.ids)} recorded"

    def _terminal_data(self):
        notice = self.status
        output = {"text/plain": notice, "text/html": "<strong>" + notice + "</strong>"}
        if self._outcome and self.ids and not self.stopped:
            try:
                replay = self._display_data()
            except Exception:
                self.display_failed = True
                output["text/html"] += "<p>Replay unavailable. Save .ndjson to inspect.</p>"
                output["text/plain"] += " · Replay unavailable. Save .ndjson to inspect."
            else:
                output["text/html"] += replay["text/html"]
                output["text/plain"] += " · " + replay["text/plain"]
        return output

    def recover(self, tag):
        """Redisplay this capture only if it matches the sampled run."""
        if not isinstance(tag, str) or tag != self.tag:
            raise ValueError("Different capture. Check the tag on the original sample.")
        from IPython.display import display
        display(self._terminal_data(), raw=True)

    def _snapshot(self):
        if self._data is None:
            raise RuntimeError("Finish the capture before exporting")
        if self.stopped or not self._data:
            raise RuntimeError("Empty or incomplete capture")
        return self._data

    @staticmethod
    def _template():
        viewer = Path(__file__).resolve().parent.parent / "Orbita.html"
        if not viewer.is_file():
            raise RuntimeError("Keep the SDK beside Orbita.html or save .ndjson instead")
        template = viewer.read_text(encoding="utf-8")
        marker = '<html lang="en">'
        if template.count(marker) != 1 or "data-orbita-snapshot" not in template:
            raise RuntimeError("Use the matching ORBITA viewer or save .ndjson instead")
        return template

    def _report(self, template=None):
        from base64 import b64encode
        encoded = b64encode(self._snapshot()).decode("ascii")
        if template is None:
            template = self._template()
        return template.replace('<html lang="en">', '<html lang="en" data-orbita-snapshot="' + encoded + '">')

    def show(self):
        """Show inside a trusted notebook. The notebook may save this output."""
        from IPython.display import display
        self._snapshot()
        display(self._terminal_data(), raw=True)

    def _display_data(self):
        from html import escape
        src = escape(self._report(), quote=True)
        return {"text/plain": f"ORBITA · {len(self.ids)} spans · save .ndjson for offline viewing",
                 "text/html": '<iframe title="ORBITA trace" sandbox="allow-scripts" '
                              'referrerpolicy="no-referrer" width="100%" height="760" '
                              'style="border:0" srcdoc="' + src + '"></iframe>'}

    def save(self, path):
        """Create a new data file or a standalone report. Never overwrite."""
        dest = Path(path)
        if dest.suffix == ".html":
            data = self._report().encode("utf-8")
        elif dest.suffix in (".ndjson", ".jsonl"):
            data = self._snapshot()
        else:
            raise ValueError("Use .ndjson, .jsonl or .html")
        with open(dest, "xb", opener=lambda p, flags: os.open(p, flags, 0o600)) as stream:
            stream.write(data)


@contextmanager
def observe(path, modules, *, run="Local", limit=1024):
    """Measure synchronous Python functions in selected source files on this thread.

    Pass a mapping from source paths to phases. Record call edges in memory in
    entry order, flush after observation. A return hook cannot certify success.
    """
    files = _selection(modules)
    with Trace(path, run, limit) as trace, _profile(trace, files):
        yield trace


def _selection(modules):
    monitor = getattr(sys, "monitoring", None)
    if sys.getprofile() is not None or (
        monitor is not None and monitor.get_tool(monitor.PROFILER_ID) is not None
    ):
        raise RuntimeError("An existing profiler is active")
    files = {}
    seen = set()
    for source, spec in modules.items():
        name = getattr(source, "__file__", None) if inspect.ismodule(source) else source
        if not name:
            raise ValueError("Select a Python source module")
        p = Path(name).resolve(strict=True)
        if isinstance(spec, tuple):
            phase, alias = spec
            label = _check(alias, r"\w[\w.-]{0,79}")
        else:
            phase, label = spec, _filename(p)
        resolved = os.path.normcase(str(p))
        if p.suffix != ".py" or not p.is_file() or label.casefold() in seen or resolved in files:
            raise ValueError("Use distinct sources and unique technical aliases")
        seen.add(label.casefold())
        entry = (label, _phase(phase))
        files[resolved] = entry
        files[os.path.normcase(os.path.abspath(name))] = entry
    if not files:
        raise ValueError("Select source files explicitly")
    return files


@contextmanager
def _profile(trace, files):
    rows, stack = [], []
    skip = inspect.CO_COROUTINE | inspect.CO_GENERATOR | inspect.CO_ASYNC_GENERATOR

    # Hot loops often stay in one unselected file. Retain at most the
    # last absolute filename, scoped to this observation. Relative names
    # must still resolve against the current working directory.
    last_file = last_entry = None

    def collect(frame, event, arg):
        nonlocal last_file, last_entry
        if event == "return":
            if stack and stack[-1][0] == id(frame):
                rows[stack.pop()[1]][2] = time.perf_counter_ns()
            return
        if event != "call" or trace.stopped:
            return
        code = frame.f_code
        if code.co_flags & skip:
            return
        filename = code.co_filename
        if filename == last_file:
            entry = last_entry
        elif filename.startswith("<"):
            return
        elif os.path.isabs(filename):
            last_file = filename
            entry = last_entry = files.get(os.path.normcase(filename))
        else:
            entry = files.get(os.path.normcase(os.path.abspath(filename)))
        if not entry:
            return
        if len(rows) >= trace.limit:
            trace.stopped = True
            return
        label, phase = entry
        name = code.co_name
        if name == "<module>":
            name = "Module " + label if len(label) <= 41 else "Module"
        elif not re.fullmatch(r"[a-zA-Z0-9][\w .-]{0,47}", name, re.ASCII):
            name = "Block-"+str(code.co_firstlineno)
        row = dict(id=str(len(rows)+1), name=name, file=label, phase=phase,
                   line=code.co_firstlineno, after=[str(stack[-1][1]+1)] if stack else [])
        stack.append((id(frame),len(rows)))
        rows.append([row,time.perf_counter_ns(),None])
    sys.setprofile(collect)
    try:
        yield trace
    finally:
        replaced = sys.getprofile() is not collect
        if not replaced:
            sys.setprofile(None)
        truncated = trace.stopped or bool(stack) or replaced
        trace.stopped = False
        for row, start, end in rows:
            if end is None:
                break
            trace._emit(row, start, end, "observed")
        trace.stopped |= truncated
