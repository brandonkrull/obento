"""Radicale sign-ins checked by Dovecot (module calendar; radicale.conf [auth] type = obento_dovecot_auth).

Radicale's own dovecot type waits for Dovecot to list its mechanisms first; Dovecot 2.4 waits for the client to
say its VERSION and CPID first (doc.dovecot.org, the auth protocol), so the two never meet. This speaks the
protocol in the right order, over Docker's network (the same auth service mail-send uses), with service=radicale,
so Dovecot applies its 'protocol radicale' rules (dovecot.conf: the calendar sync's <person>*calsync login).
"""
import base64
import itertools
import os
import socket

from radicale import auth
from radicale.log import logger

TIMEOUT = 10   # Dovecot answers a wrong password only after a delay


def lines(sock):
    """Dovecot's lines, as they arrive."""
    buffer = b""
    while True:
        while b"\n" in buffer:
            line, buffer = buffer.split(b"\n", 1)
            yield line.decode("utf-8", "replace").split("\t")
        chunk = sock.recv(4096)
        if not chunk:
            return
        buffer += chunk


class Auth(auth.BaseAuth):
    def __init__(self, configuration):
        super().__init__(configuration)
        self.address = (configuration.get("auth", "dovecot_host"), int(configuration.get("auth", "dovecot_port")))
        self.ids = itertools.count(1)

    def _login(self, login, password):
        if not login or not password or "\t" in login + password or "\n" in login + password:
            return ""
        request = next(self.ids)
        try:
            with socket.create_connection(self.address, timeout=TIMEOUT) as sock:
                sock.sendall(b"VERSION\t1\t2\nCPID\t%d\n" % os.getpid())
                answers = lines(sock)
                mechanisms = set()
                for parts in answers:
                    if parts[0] == "MECH":
                        mechanisms.add(parts[1].upper())
                    elif parts[0] == "DONE":
                        break
                else:
                    logger.error("Dovecot closed the sign-in connection during its greeting")
                    return ""
                if "PLAIN" not in mechanisms:
                    logger.error("Dovecot doesn't offer PLAIN sign-ins")
                    return ""
                response = base64.b64encode(b"\0" + login.encode() + b"\0" + password.encode())
                sock.sendall(b"AUTH\t%d\tPLAIN\tservice=radicale\tsecured\tresp=%s\n" % (request, response))
                for parts in answers:
                    if len(parts) > 1 and parts[1] == str(request):
                        return login if parts[0] == "OK" else ""
        except OSError as e:
            logger.error("Couldn't reach Dovecot to check a sign-in: %s", e)
        return ""
