from fastapi import APIRouter, HTTPException
from typing import Optional
import sqlite3
import uuid
from datetime import datetime

from ..config import settings


router = APIRouter()


def get_db_connection():
    conn = sqlite3.connect(settings.database_url.replace("sqlite:///", ""))
    conn.row_factory = sqlite3.Row
    return conn


@router.get("/student/{student_number}")
async def get_student_progress(student_number: str, topic: Optional[str] = None):
    """获取学生练习进度（按 topic）。如果不传 topic，则返回该学生全部 topic 的进度字典。"""
    conn = get_db_connection()

    try:
        cursor = conn.cursor()
        if topic:
            cursor.execute(
                """
                SELECT topic, current_index
                FROM practice_progress
                WHERE student_number = ? AND topic = ?
                """,
                (student_number, topic),
            )
            row = cursor.fetchone()
            if not row:
                return {"topic": topic, "currentIndex": 0}
            return {"topic": row["topic"], "currentIndex": row["current_index"]}

        cursor.execute(
            """
            SELECT topic, current_index
            FROM practice_progress
            WHERE student_number = ?
            """,
            (student_number,),
        )
        rows = cursor.fetchall()
        return {row["topic"]: row["current_index"] for row in rows}

    finally:
        conn.close()


@router.put("/student/{student_number}")
async def upsert_student_progress(student_number: str, request: dict):
    """保存学生练习进度（upsert）。

    request:
      - topic: str
      - currentIndex: int
    """
    topic = request.get("topic")
    current_index = request.get("currentIndex")

    if not topic or not isinstance(topic, str):
        raise HTTPException(status_code=400, detail="topic 不能为空")
    if not isinstance(current_index, int) or current_index < 0:
        raise HTTPException(status_code=400, detail="currentIndex 必须是非负整数")

    conn = get_db_connection()

    try:
        cursor = conn.cursor()

        cursor.execute(
            """
            SELECT id FROM practice_progress
            WHERE student_number = ? AND topic = ?
            """,
            (student_number, topic),
        )
        row = cursor.fetchone()

        now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        if row:
            cursor.execute(
                """
                UPDATE practice_progress
                SET current_index = ?, updated_at = ?
                WHERE id = ?
                """,
                (current_index, now, row["id"]),
            )
        else:
            progress_id = str(uuid.uuid4())
            cursor.execute(
                """
                INSERT INTO practice_progress (id, student_number, topic, current_index, updated_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (progress_id, student_number, topic, current_index, now),
            )

        conn.commit()
        return {"message": "进度已保存", "topic": topic, "currentIndex": current_index}

    finally:
        conn.close()


@router.delete("/student/{student_number}")
async def clear_student_progress(student_number: str, topic: Optional[str] = None):
    """清除练习进度。

    - 不传 topic：清空该学生全部进度
    - 传 topic：仅清除该 topic
    """
    conn = get_db_connection()

    try:
        cursor = conn.cursor()
        if topic:
            cursor.execute(
                "DELETE FROM practice_progress WHERE student_number = ? AND topic = ?",
                (student_number, topic),
            )
        else:
            cursor.execute(
                "DELETE FROM practice_progress WHERE student_number = ?",
                (student_number,),
            )
        conn.commit()
        return {"message": "进度已清除"}

    finally:
        conn.close()
