#!/usr/bin/env python3
"""Query an Android uiautomator dump (pure text analysis; no emulator needed).

  ui-node.py center <ui.xml> <exact text>   -> prints "x y" of the first node with that text/desc (case-insensitive), else exit 1
  ui-node.py text   <ui.xml> <substring>    -> exit 0 when any node text/desc contains the substring (case-insensitive)
  ui-node.py dump   <ui.xml>                -> prints every non-empty text/desc, one per line
"""
import re
import sys
import xml.etree.ElementTree as ET


def nodes(path):
    try:
        root = ET.parse(path).getroot()
    except (ET.ParseError, OSError):
        return []
    return list(root.iter("node"))


def values(node):
    return [v for v in ((node.get("text") or "").strip(), (node.get("content-desc") or "").strip()) if v]


def main(argv):
    if len(argv) < 3:
        return 2
    mode, path = argv[1], argv[2]
    if mode == "center" and len(argv) == 4:
        for node in nodes(path):
            if argv[3].lower() in (v.lower() for v in values(node)):
                m = re.match(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", node.get("bounds") or "")
                if m:
                    l, t, r, b = map(int, m.groups())
                    print((l + r) // 2, (t + b) // 2)
                    return 0
        return 1
    if mode == "text" and len(argv) == 4:
        needle = argv[3].lower()  # Android buttons render their labels in capitals
        return 0 if any(needle in v.lower() for n in nodes(path) for v in values(n)) else 1
    if mode == "dump":
        for node in nodes(path):
            for v in values(node):
                print(v)
        return 0
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
