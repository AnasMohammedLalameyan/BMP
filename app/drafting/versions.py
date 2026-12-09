"""Word-level difference between two versions of a document (wordDiff in app.js): an LCS over words and spaces,
returned as runs the screen colours (green added, red struck-through removed)."""
from __future__ import annotations

import re

MAX_TOKENS = 4000


def word_diff(old: str, new: str) -> dict:
    a = re.split(r"(\s+)", old or "")
    b = re.split(r"(\s+)", new or "")
    a = [x for x in a if x != ""]
    b = [x for x in b if x != ""]
    n, m = len(a), len(b)
    if n > MAX_TOKENS or m > MAX_TOKENS:
        return {"too_large": True, "runs": [], "added": 0, "removed": 0}
    dp = [[0] * (m + 1) for _ in range(n + 1)]
    for i in range(n - 1, -1, -1):
        ai, row, nxt = a[i], dp[i], dp[i + 1]
        for j in range(m - 1, -1, -1):
            row[j] = nxt[j + 1] + 1 if ai == b[j] else (nxt[j] if nxt[j] >= row[j + 1] else row[j + 1])
    runs: list[dict] = []

    def push(op, text):
        if runs and runs[-1]["op"] == op:
            runs[-1]["text"] += text
        else:
            runs.append({"op": op, "text": text})
    i = j = added = removed = 0
    while i < n and j < m:
        if a[i] == b[j]:
            push("same", a[i])
            i += 1
            j += 1
        elif dp[i + 1][j] >= dp[i][j + 1]:
            if a[i].strip():
                removed += 1
            push("del" if a[i].strip() else "same", a[i])
            i += 1
        else:
            if b[j].strip():
                added += 1
            push("ins" if b[j].strip() else "same", b[j])
            j += 1
    while i < n:
        if a[i].strip():
            removed += 1
        push("del" if a[i].strip() else "same", a[i])
        i += 1
    while j < m:
        if b[j].strip():
            added += 1
        push("ins" if b[j].strip() else "same", b[j])
        j += 1
    return {"too_large": False, "runs": runs, "added": added, "removed": removed}
