from fastapi import APIRouter, HTTPException
from typing import Optional, List, Dict, Any
import sqlite3
import uuid

from ..config import settings
from datetime import datetime


router = APIRouter()


def get_db_connection():
    conn = sqlite3.connect(settings.database_url.replace("sqlite:///", ""))
    conn.row_factory = sqlite3.Row
    return conn


def resolve_student_pk(cursor: sqlite3.Cursor, student_number: str) -> str:
    cursor.execute("SELECT id FROM students WHERE student_id = ?", (student_number,))
    row = cursor.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="学生不存在")
    return row["id"]


@router.get("/student/{student_number}")
async def get_qa_history(
    student_number: str,
    mode: Optional[str] = None,
    limit: int = 50,
    offset: int = 0,
):
    """获取学生问答历史。

    mode:
      - ai: 智能问答
      - teacher: 人工问答（咨询老师）
      - 不传: 返回全部
    """
    if mode not in (None, "ai", "teacher"):
        raise HTTPException(status_code=400, detail="mode 只能是 ai 或 teacher")

    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        student_pk = resolve_student_pk(cursor, student_number)

        query = """
            SELECT id, mode, question_text, answer_text, related_id, created_at, updated_at
            FROM qa_history
            WHERE student_id = ?
        """
        params: List[Any] = [student_pk]
        if mode:
            query += " AND mode = ?"
            params.append(mode)

        query += " ORDER BY created_at DESC LIMIT ? OFFSET ?"
        params.extend([limit, offset])

        cursor.execute(query, params)
        rows = cursor.fetchall()

        result: List[Dict[str, Any]] = []
        for row in rows:
            result.append(
                {
                    "id": row["id"],
                    "mode": row["mode"],
                    "questionText": row["question_text"],
                    "answerText": row["answer_text"],
                    "relatedId": row["related_id"],
                    "createdAt": row["created_at"],
                    "updatedAt": row["updated_at"],
                }
            )

        return list(reversed(result))

    finally:
        conn.close()


@router.post("/student/{student_number}")
async def create_qa_history(student_number: str, request: dict):
    """新增一条问答历史（主要用于 AI 问答落库）。

    request:
      - mode: ai | teacher
      - questionText: str
      - answerText: str | None
      - relatedId: str | None
    """
    mode = request.get("mode")
    question_text = request.get("questionText")
    answer_text = request.get("answerText")
    related_id = request.get("relatedId")

    if mode not in ("ai", "teacher"):
        raise HTTPException(status_code=400, detail="mode 必须是 ai 或 teacher")
    if not question_text or not isinstance(question_text, str):
        raise HTTPException(status_code=400, detail="questionText 不能为空")

    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        student_pk = resolve_student_pk(cursor, student_number)

        qa_id = str(uuid.uuid4())
        now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        cursor.execute(
            """
            INSERT INTO qa_history (id, student_id, mode, question_text, answer_text, related_id, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (qa_id, student_pk, mode, question_text, answer_text, related_id, now, now),
        )

        # 同时递增学生的累计提问次数
        cursor.execute(
            "UPDATE students SET questions_asked = questions_asked + 1 WHERE id = ?",
            (student_pk,),
        )

        conn.commit()

        return {"id": qa_id, "message": "已记录"}

    finally:
        conn.close()


@router.patch("/{qa_id}")
async def update_qa_history(qa_id: str, request: dict):
    """更新问答历史（主要用于老师回复后补全 answerText）。"""
    answer_text = request.get("answerText")
    if answer_text is None or not isinstance(answer_text, str):
        raise HTTPException(status_code=400, detail="answerText 不能为空")

    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute(
            """
            UPDATE qa_history
            SET answer_text = ?, updated_at = ?
            WHERE id = ?
            """,
            (answer_text, datetime.now().strftime("%Y-%m-%d %H:%M:%S"), qa_id),
        )
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="记录不存在")
        conn.commit()
        return {"message": "已更新"}

    finally:
        conn.close()


@router.get("/stats/student/{student_number}")
async def get_qa_stats(student_number: str):
    """获取问答次数统计（从 students 表读取累计次数）。"""
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        student_pk = resolve_student_pk(cursor, student_number)

        # 从 students 表直接读取累计提问次数
        cursor.execute(
            "SELECT questions_asked FROM students WHERE id = ?",
            (student_pk,),
        )
        row = cursor.fetchone()
        total = int(row["questions_asked"]) if row and row["questions_asked"] else 0

        # 保持接口兼容，返回 total/ai/teacher 三个字段
        # 由于不再区分 AI/teacher 次数，ai 和 teacher 都返回 0 或 total
        return {
            "total": total,
            "ai": total,
            "teacher": 0,
        }

    finally:
        conn.close()


@router.delete("/student/{student_number}")
async def clear_qa_history(student_number: str, mode: Optional[str] = None):
    """清除学生的问答历史。

    mode:
      - ai: 只清除智能问答历史
      - teacher: 只清除人工问答历史
      - 不传: 清除全部历史
    """
    if mode not in (None, "ai", "teacher"):
        raise HTTPException(status_code=400, detail="mode 只能是 ai 或 teacher")

    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        student_pk = resolve_student_pk(cursor, student_number)

        query = "DELETE FROM qa_history WHERE student_id = ?"
        params: List[Any] = [student_pk]

        if mode:
            query += " AND mode = ?"
            params.append(mode)

        cursor.execute(query, params)
        deleted_count = cursor.rowcount
        conn.commit()

        return {"message": "历史记录已清除", "deletedCount": deleted_count}

    finally:
        conn.close()
