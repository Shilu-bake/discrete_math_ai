from fastapi import APIRouter, HTTPException
from typing import Any, Dict, List, Optional
import sqlite3
import uuid
from datetime import datetime

from ..config import settings

router = APIRouter()


# ---------------------------------------------------------------------------
# 数据库连接辅助
# ---------------------------------------------------------------------------

def get_db_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(settings.database_url.replace("sqlite:///", ""))
    conn.row_factory = sqlite3.Row
    return conn


def _resolve_student_pk(cursor: sqlite3.Cursor, student_number: str) -> str:
    """通过学号查询学生的内部 UUID。"""
    cursor.execute("SELECT id FROM students WHERE student_id = ?", (student_number,))
    row = cursor.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="学生不存在")
    return row["id"]


# ---------------------------------------------------------------------------
# Session CRUD
# ---------------------------------------------------------------------------

@router.post("/")
async def create_session(request: dict):
    """创建新的对话 session。

    请求体:
        - student_number: str  学号
        - name: str            会话名称（可选，默认"新会话"）

    返回:
        { "session_id": "...", "name": "..." }
    """
    student_number: Optional[str] = request.get("student_number")
    name: str = request.get("name") or "新会话"

    if not student_number:
        raise HTTPException(status_code=400, detail="student_number 不能为空")

    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        student_pk = _resolve_student_pk(cursor, student_number)

        session_id = str(uuid.uuid4())
        now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        cursor.execute(
            """
            INSERT INTO chat_sessions (id, student_id, name, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (session_id, student_pk, name, now, now),
        )
        conn.commit()
        return {"session_id": session_id, "name": name, "created_at": now}
    finally:
        conn.close()


@router.get("/student/{student_number}")
async def list_sessions(student_number: str):
    """列出指定学生的所有对话 session（按最新更新时间倒序）。"""
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        student_pk = _resolve_student_pk(cursor, student_number)

        cursor.execute(
            """
            SELECT id, name, created_at, updated_at
            FROM chat_sessions
            WHERE student_id = ?
            ORDER BY updated_at DESC
            """,
            (student_pk,),
        )
        rows = cursor.fetchall()
        return [
            {
                "session_id": row["id"],
                "name": row["name"],
                "created_at": row["created_at"],
                "updated_at": row["updated_at"],
            }
            for row in rows
        ]
    finally:
        conn.close()


@router.delete("/{session_id}")
async def delete_session(session_id: str):
    """删除指定 session（级联删除其所有消息）。"""
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT id FROM chat_sessions WHERE id = ?", (session_id,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail="Session 不存在")

        cursor.execute("DELETE FROM chat_sessions WHERE id = ?", (session_id,))
        conn.commit()
        return {"message": "Session 已删除", "session_id": session_id}
    finally:
        conn.close()


@router.get("/{session_id}/messages")
async def get_session_messages(
    session_id: str,
    limit: int = 100,
    offset: int = 0,
):
    """获取指定 session 的消息列表（按时间正序）。"""
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT id FROM chat_sessions WHERE id = ?", (session_id,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail="Session 不存在")

        cursor.execute(
            """
            SELECT id, role, content, created_at
            FROM chat_messages
            WHERE session_id = ?
            ORDER BY created_at ASC, id ASC
            LIMIT ? OFFSET ?
            """,
            (session_id, limit, offset),
        )
        rows = cursor.fetchall()
        return [
            {
                "id": row["id"],
                "role": row["role"],
                "content": row["content"],
                "created_at": row["created_at"],
            }
            for row in rows
        ]
    finally:
        conn.close()


@router.delete("/{session_id}/messages")
async def clear_session_messages(session_id: str):
    """清空指定 session 的所有消息（保留 session 本身）。"""
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT id FROM chat_sessions WHERE id = ?", (session_id,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail="Session 不存在")

        cursor.execute("DELETE FROM chat_messages WHERE session_id = ?", (session_id,))
        deleted_count = cursor.rowcount
        conn.commit()
        return {"message": "消息已清空", "deleted_count": deleted_count}
    finally:
        conn.close()
