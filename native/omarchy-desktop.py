"""Read conversation routes from one verified application's Linux accessibility tree."""
import json
import re
import sys
from urllib.parse import urlsplit

from gi import require_version

require_version("Atspi", "2.0")
from gi.repository import Atspi, Gio, GLib


CODEX = r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}"
CLAUDE = r"local_[A-Za-z0-9-]{1,64}"


def route(provider, url, link=False):
    if len(url) > 1024 or not url.isascii() or any(ord(c) <= 32 for c in url):
        return None
    if provider == "codex":
        if link and url.startswith("codex://threads/"):
            match = re.fullmatch(r"codex://threads/(" + CODEX + r")", url)
            return match[1] if match else None
        match = re.fullmatch(
            r"app://-/(?:index\.html#/|#/)?local/(" + CODEX + r")(?:\?hostId=local)?", url
        )
    else:
        if link and url.startswith("claude://code/continue?"):
            match = re.fullmatch(r"claude://code/continue\?session=(" + CLAUDE + r")", url)
            return match[1] if match else None
        match = re.fullmatch(
            r"https://claude\.ai/(?:epitaxy|claude-code-desktop|code)/(" + CLAUDE + r")", url
        )
    return match[1] if match else None


def app_shell(provider, url):
    if len(url) > 1024:
        return False
    parts = urlsplit(url)
    if parts.fragment:
        return False
    if provider == "codex":
        return (parts.scheme, parts.netloc) == ("app", "-") and parts.path in ("/", "/index.html")
    return (parts.scheme, parts.netloc) == ("https", "claude.ai") and parts.path in (
        "/epitaxy", "/code", "/claude-code-desktop"
    )


class Bus:
    def __init__(self):
        session = Gio.bus_get_sync(Gio.BusType.SESSION)
        address = self.call(session, "org.a11y.Bus", "/org/a11y/bus",
                            "org.a11y.Bus", "GetAddress")[0]
        flags = Gio.DBusConnectionFlags
        self.bus = Gio.DBusConnection.new_for_address_sync(
            address, flags.AUTHENTICATION_CLIENT | flags.MESSAGE_BUS_CONNECTION, None, None
        )

    @staticmethod
    def call(bus, name, path, interface, method, args=None):
        return bus.call_sync(name, path, interface, method, args, None,
                             Gio.DBusCallFlags.NONE, 200, None).unpack()

    def get(self, node, method, args=None, interface="Accessible"):
        return self.call(self.bus, *node, "org.a11y.atspi." + interface, method, args)[0]

    def process(self, name):
        return self.call(self.bus, "org.freedesktop.DBus", "/org/freedesktop/DBus",
                         "org.freedesktop.DBus", "GetConnectionUnixProcessID",
                         GLib.Variant("(s)", (name,)))[0]


def view(provider, pid, bus):
    root = ("org.a11y.atspi.Registry", "/org/a11y/atspi/accessible/root")
    apps = bus.get(root, "GetChildren")
    if len(apps) > 256:
        raise ValueError()
    matches = [a for a in apps if a[0].startswith(":") and bus.process(a[0]) == pid]
    if len(matches) != 1:
        raise ValueError()
    app = matches[0]
    role = Atspi.Role
    containers = {role.PANEL, role.ROOT_PANE, role.FILLER, role.SECTION,
                  role.SCROLL_PANE, role.SPLIT_PANE, role.EMBEDDED, role.INTERNAL_FRAME,
                  role.GROUPING, role.LAYERED_PANE}
    nav_containers = containers | {role.LIST, role.LIST_ITEM, role.TREE, role.TREE_ITEM,
                                   role.TOOL_BAR, role.LANDMARK}
    seen = set()
    documents = []

    def children(node):
        result = bus.get(node, "GetChildren")
        if len(result) > 256 or any(child[0] != app[0] for child in result):
            raise ValueError()
        return result

    def inspect(node):
        if node in seen or len(seen) >= 768:
            raise ValueError()
        seen.add(node)
        return bus.get(node, "GetRole")

    def visible(node):
        states = bus.get(node, "GetState")
        def has(state):
            index, bit = divmod(int(state), 32)
            return index < len(states) and states[index] & (1 << bit)
        return has(Atspi.StateType.VISIBLE) and not (
            has(Atspi.StateType.DEFUNCT) or has(Atspi.StateType.STALE)
        )

    # One compositor surface and one accessibility frame must agree on the main PID.
    frames = [n for n in children(app) if inspect(n) in (role.FRAME, role.WINDOW, role.DIALOG)]
    if len(frames) != 1:
        raise ValueError()
    pending = children(frames[0])
    while pending:
        node = pending.pop()
        kind = inspect(node)
        if kind == role.DOCUMENT_WEB:
            documents.append(node)
        elif kind in containers:
            pending.extend(children(node))
    if not documents or len(documents) > 12:
        raise ValueError()
    trusted = []
    for doc in documents:
        url = bus.get(doc, "GetAttributeValue", GLib.Variant("(s)", ("URI",)), "Document")
        if visible(doc) and (app_shell(provider, url) or route(provider, url)):
            trusted.append((doc, url))
    if not trusted:
        return {"selected": None, "chats": []}
    if len(trusted) != 1:
        raise ValueError()
    doc, url = trusted[0]

    selected = route(provider, url)
    current_links = set()
    chats = {}
    pending = [(n, False) for n in reversed(children(doc))]
    while pending:
        node, in_nav = pending.pop()
        kind = inspect(node)
        if kind == role.LANDMARK:
            attributes = bus.get(node, "GetAttributes")
            roles = attributes.get("xml-roles", "").split()
            if attributes.get("tag") == "nav" or "navigation" in roles:
                if not visible(node):
                    continue
                in_nav = True
            elif not in_nav:
                continue
        elif kind == role.LINK and in_nav:
            if not visible(node):
                continue
            uri = bus.get(node, "GetURI", GLib.Variant("(i)", (0,)), "Hyperlink")
            chat = route(provider, uri, link=True)
            if chat:
                chats[chat] = None
                if bus.get(node, "GetAttributes").get("current") == "page":
                    current_links.add(chat)
            continue
        elif kind not in (nav_containers if in_nav else containers):
            # Skip document bodies, articles, editors, nested documents and text nodes.
            continue
        pending.extend((child, in_nav) for child in reversed(children(node)))

    if len(chats) > 128 or len(current_links) > 1:
        raise ValueError()
    if current_links:
        current = current_links.pop()
        if selected and selected != current:
            raise ValueError()
        selected = current
    if selected:
        chats[selected] = None
    return {"selected": selected, "chats": list(chats)}


if __name__ == "__main__":
    try:
        provider, pid = sys.argv[1:]
        if provider not in ("codex", "claude") or not pid.isdecimal():
            raise ValueError()
        print(json.dumps(view(provider, int(pid), Bus())))
    except Exception:
        # Never print application data or bus errors.
        sys.exit(1)
