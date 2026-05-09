import os
import sqlite3
from typing import List, Dict

MAX_HISTORY_MESSAGES: int = int(os.getenv("MAX_HISTORY_MESSAGES", "20"))


def build_model_context(session_id: str, conn: sqlite3.Connection) -> List[Dict[str, str]]:
    """从数据库读取指定 session 最近 N 条消息，倒序取出后正序返回。

    返回值可直接拼接到发给 DeepSeek 的 messages 列表（system 提示词之后）。
    仅保留 role 为 user / assistant / system 且内容非空的消息。
    """
    max_window = max(1, MAX_HISTORY_MESSAGES)
    cursor = conn.cursor()
    cursor.execute(
        """
        SELECT role, content
        FROM chat_messages
        WHERE session_id = ?
        ORDER BY created_at DESC, id DESC
        LIMIT ?
        """,
        (session_id, max_window),
    )
    rows = cursor.fetchall()
    rows.reverse()

    messages: List[Dict[str, str]] = []
    for row in rows:
        role = (row["role"] or "").strip()
        content = (row["content"] or "").strip()
        if role in ("user", "assistant", "system") and content:
            messages.append({"role": role, "content": content})
    return messages
