"""Bind generated files to their content and serialize writers on this computer."""

from contextlib import contextmanager
import errno
import hashlib
import os
import time


def file_sha256(path):
    def signature(details):
        return details.st_dev, details.st_ino, details.st_size, details.st_mtime_ns, details.st_ctime_ns

    digest = hashlib.sha256()
    with path.open("rb") as stream:
        before = signature(os.fstat(stream.fileno()))
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
        after = signature(os.fstat(stream.fileno()))
    if before != after or after != signature(path.stat()):
        raise ValueError(f"读取时文件发生了变化，请等文件写完再试：{path.name}")
    return digest.hexdigest()


def require_sha256(path, expected, message):
    if not isinstance(expected, str) or len(expected) != 64 or file_sha256(path) != expected:
        raise ValueError(message)


@contextmanager
def file_lock(path, timeout=15):
    path.parent.mkdir(parents=True, exist_ok=True)
    # Keep the lock file itself in place so concurrent callers always lock the
    # same file. The OS releases the lock even if the writer exits unexpectedly.
    with path.open("a+b") as stream:
        if os.name == "nt":
            import msvcrt

            def lock():
                stream.seek(0)
                msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)

            def unlock():
                stream.seek(0)
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl

            def lock():
                fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)

            def unlock():
                fcntl.flock(stream.fileno(), fcntl.LOCK_UN)

        deadline = time.monotonic() + timeout
        while True:
            try:
                lock()
                break
            except OSError as error:
                if error.errno not in {errno.EACCES, errno.EAGAIN, errno.EDEADLK, errno.EWOULDBLOCK}:
                    raise
                if time.monotonic() >= deadline:
                    raise ValueError("另一个任务正在保存，请等它完成后再试。") from error
                time.sleep(0.05)
        try:
            yield
        finally:
            unlock()
