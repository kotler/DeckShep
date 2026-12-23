"""Metadata-only AT-SPI contract fixture. No desktop bus is opened."""
import importlib.util
from pathlib import Path

spec = importlib.util.spec_from_file_location(
    "desktop", Path(__file__).resolve().parents[2] / "native/omarchy-desktop.py"
)
desktop = importlib.util.module_from_spec(spec)
spec.loader.exec_module(desktop)
role = desktop.Atspi.Role
peer = ":1.100"


class Bus:
    def __init__(self, home, first, second):
        self.urls = {3: home, 5: first, 6: second}
        self.current = {5}
        self.foreign = False
        self.hidden = set()
        self.frames = [2]
        self.tree = {2: [3], 3: [4, 7, 8], 4: [5, 6]}
        self.roles = {2: role.FRAME, 3: role.DOCUMENT_WEB, 4: role.LANDMARK,
                      5: role.LINK, 6: role.LINK, 7: role.ARTICLE, 8: role.ENTRY}

    def process(self, name):
        return 101 if name == peer else 303

    def get(self, node, method, args=None, interface="Accessible"):
        bus, n = node
        if bus == "org.a11y.atspi.Registry":
            assert method == "GetChildren"
            return [(peer, 1), (":1.101", 9)]
        assert bus == peer
        if method == "GetChildren":
            if n == 1:
                return [(peer, i) for i in self.frames]
            # An attempt to read article contents, an editor or an unknown object fails the test.
            return [(peer if not self.foreign else ":1.102", i) for i in self.tree[n]]
        if method == "GetRole":
            return self.roles[n]
        if method == "GetState":
            flags = 0 if n in self.hidden else 1 << int(desktop.Atspi.StateType.VISIBLE)
            return [flags & 0xffffffff, flags >> 32]
        if method == "GetAttributes":
            return {"xml-roles": "navigation"} if n == 4 else {"current": "page" if n in self.current else "false"}
        if method == "GetAttributeValue":
            assert n in (3, 10) and args.unpack() == ("URI",) and interface == "Document"
        else:
            assert n in (5, 6) and method == "GetURI" and args.unpack() == (0,) and interface == "Hyperlink"
        return self.urls[n]


def refuses(fn):
    try:
        fn()
    except ValueError:
        return
    raise AssertionError("expected an ambiguous observation to refuse")


for provider, home, prefix, chat in [
    ("codex", "app://-/index.html", "app://-/local/", "a0000000-0000-4000-8000-00000000000"),
    ("claude", "https://claude.ai/epitaxy", "https://claude.ai/epitaxy/", "local_a000"),
]:
    a, b = chat + "1", chat + "2"
    bus = Bus(home, prefix + a, prefix + b)
    read = lambda: desktop.view(provider, 101, bus)
    assert read() == {"selected": a, "chats": [a, b]}
    bus.hidden.add(6)
    assert read() == {"selected": a, "chats": [a]}
    bus.hidden.clear()
    bus.roles[10] = role.DOCUMENT_WEB
    bus.tree[2].append(10)
    bus.urls[10] = "file:///fixture/shell.html"
    assert read() == {"selected": a, "chats": [a, b]}
    bus.urls[10] = prefix + b
    refuses(read)
    bus.tree[2].remove(10)
    bus.current.clear()
    bus.urls[3] = prefix + b
    assert read()["selected"] == b
    bus.current.add(5)
    refuses(read)
    bus.urls[3] = home
    bus.current.add(6)
    refuses(read)
    bus.current.clear()
    bus.urls[6] = prefix + b + "?prompt=example"
    assert read() == {"selected": None, "chats": [a]}
    bus.urls[3] = "https://example.invalid/"
    assert read() == {"selected": None, "chats": []}
    bus.foreign = True
    refuses(read)
    bus.foreign = False
    bus.frames.append(2)
    refuses(read)
    refuses(lambda: desktop.view(provider, 202, bus))

assert desktop.route("codex", "app://-/index.html#/local/" + "0" * 36) is None
assert desktop.route("codex", "app://-/local/a0000000-0000-4000-8000-000000000001?hostId=remote") is None
assert desktop.route("claude", "https://claude.ai/chat/local_123") is None
assert desktop.route("claude", "https://claude.ai@elsewhere.invalid/code/local_123") is None
