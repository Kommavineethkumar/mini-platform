#!/usr/bin/env python3
"""Tiny PTY bridge for the dev host: python3 pty-helper.py <cols> <rows> <cwd> <shell> [args...]
stdin/stdout = terminal bytes; fd 3 = control lines "cols rows\\n" (window size changes)."""
import fcntl, os, pty, select, signal, struct, sys, termios

cols, rows, cwd, shell = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3], sys.argv[4]
args = sys.argv[5:]
pid, fd = pty.fork()
if pid == 0:
    os.chdir(cwd)
    os.environ.setdefault("TERM", "xterm-256color")
    os.execvp(shell, [shell] + args)

def setsize(c, r):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", r, c, 0, 0))

setsize(cols, rows)
ctl = os.fdopen(3, "rb", buffering=0)
buf = b""
status = 0
while True:
    try:
        r, _, _ = select.select([fd, 0, 3], [], [])
    except InterruptedError:
        continue
    if fd in r:
        try:
            data = os.read(fd, 65536)
        except OSError:
            data = b""
        if not data:
            break
        os.write(1, data)
    if 0 in r:
        data = os.read(0, 65536)
        if not data:
            os.kill(pid, signal.SIGHUP)
        else:
            os.write(fd, data)
    if 3 in r:
        chunk = ctl.read(4096)
        if chunk:
            buf += chunk
            while b"\n" in buf:
                line, buf = buf.split(b"\n", 1)
                try:
                    c, rr = line.split()
                    setsize(int(c), int(rr))
                    os.kill(pid, signal.SIGWINCH)
                except Exception:
                    pass
try:
    _, st = os.waitpid(pid, 0)
    status = os.waitstatus_to_exitcode(st)
except Exception:
    pass
sys.exit(status if status >= 0 else 128 - status)
