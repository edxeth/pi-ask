#!/usr/bin/env python3
"""Run a command in a pty mirrored to this terminal; bytes written to FIFO are fed to it as input.

Usage: ptyinject.py FIFO -- command [args...]
A FIFO write that starts with b"\\0RESIZE <cols> <rows>" resizes the inner pty instead.
Used by the pi-ask live kit to send raw mouse and paste sequences that hc keys cannot express.
"""
import fcntl
import os
import select
import signal
import struct
import sys
import termios
import tty


def get_size(fd):
    try:
        rows, cols, _, _ = struct.unpack("HHHH", fcntl.ioctl(fd, termios.TIOCGWINSZ, b"\0" * 8))
        return rows, cols
    except OSError:
        return 24, 80


def set_size(fd, rows, cols):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))


def write_all(fd, data):
    view = memoryview(data)
    while view:
        try:
            written = os.write(fd, view)
        except BlockingIOError:
            select.select([], [fd], [])
            continue
        view = view[written:]


def main():
    fifo = sys.argv[1]
    cmd = sys.argv[3:] if sys.argv[2] == "--" else sys.argv[2:]
    if not os.path.exists(fifo):
        os.mkfifo(fifo)
    rows, cols = get_size(0)
    master, slave = os.openpty()
    set_size(slave, rows, cols)
    pid = os.fork()
    if pid == 0:
        os.close(master)
        os.setsid()
        fcntl.ioctl(slave, termios.TIOCSCTTY, 0)
        for fd in (0, 1, 2):
            os.dup2(slave, fd)
        if slave > 2:
            os.close(slave)
        os.execvp(cmd[0], cmd)
    os.close(slave)
    forced_size = [None]

    def on_winch(*_):
        if forced_size[0] is None:
            r, c = get_size(0)
            set_size(master, r, c)

    signal.signal(signal.SIGWINCH, on_winch)
    old = None
    if os.isatty(0):
        old = termios.tcgetattr(0)
        tty.setraw(0)
    fifo_fd = os.open(fifo, os.O_RDWR | os.O_NONBLOCK)
    try:
        while True:
            try:
                ready, _, _ = select.select([0, master, fifo_fd], [], [])
            except InterruptedError:
                continue
            if master in ready:
                try:
                    data = os.read(master, 65536)
                except OSError:
                    break
                if not data:
                    break
                write_all(1, data)
            if 0 in ready:
                data = os.read(0, 65536)
                if not data:
                    break
                write_all(master, data)
            if fifo_fd in ready:
                try:
                    data = os.read(fifo_fd, 65536)
                except BlockingIOError:
                    data = b""
                if data.startswith(b"\0RESIZE "):
                    parts = data[1:].split()
                    c, r = int(parts[1]), int(parts[2])
                    forced_size[0] = (r, c)
                    set_size(master, r, c)
                elif data:
                    write_all(master, data)
    finally:
        if old is not None:
            termios.tcsetattr(0, termios.TCSADRAIN, old)
    _, status = os.waitpid(pid, 0)
    sys.exit(os.waitstatus_to_exitcode(status))


main()
