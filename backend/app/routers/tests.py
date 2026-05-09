import json
import random
import sqlite3
import uuid
from collections import defaultdict
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse

from ..config import settings
from ..models import TestCreate, TestUpdate
from .deepseek_ai import call_deepseek_api_stream, call_deepseek_api


router = APIRouter()


def get_db_connection():
    conn = sqlite3.connect(settings.database_url.replace("sqlite:///", ""))
    conn.row_factory = sqlite3.Row
    return conn


def ensure_test_tables(cursor: sqlite3.Cursor):
    cursor.executescript(
        """
        CREATE TABLE IF NOT EXISTS tests (
            id TEXT PRIMARY KEY,
            class_id TEXT NOT NULL,
            teacher_id TEXT NOT NULL,
            name TEXT NOT NULL,
            total_score REAL NOT NULL DEFAULT 100,
            pass_score REAL NOT NULL DEFAULT 60,
            timed_mode BOOLEAN NOT NULL DEFAULT 0,
            time_limit_minutes INTEGER,
            start_time TIMESTAMP,
            allow_retake BOOLEAN NOT NULL DEFAULT 0,
            random_order BOOLEAN NOT NULL DEFAULT 0,
            answer_release_mode TEXT NOT NULL DEFAULT 'immediate',
            is_published BOOLEAN NOT NULL DEFAULT 1,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS test_questions (
            id TEXT PRIMARY KEY,
            test_id TEXT NOT NULL,
            order_no INTEGER NOT NULL,
            question_type TEXT NOT NULL,
            text TEXT NOT NULL,
            options_json TEXT,
            correct_answer_json TEXT NOT NULL,
            score REAL NOT NULL DEFAULT 0,
            explanation TEXT,
            topic TEXT,
            difficulty TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS test_sessions (
            id TEXT PRIMARY KEY,
            test_id TEXT NOT NULL,
            student_id TEXT NOT NULL,
            student_number TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'in_progress',
            started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            expires_at TIMESTAMP,
            submitted_at TIMESTAMP,
            answers_json TEXT,
            score REAL,
            total_score REAL,
            correct_count INTEGER,
            total_count INTEGER,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS test_ai_analysis (
            id TEXT PRIMARY KEY,
            session_id TEXT NOT NULL,
            question_id TEXT NOT NULL,
            analysis_text TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(session_id, question_id)
        );

        CREATE TABLE IF NOT EXISTS test_comprehensive_analysis (
            id TEXT PRIMARY KEY,
            session_id TEXT NOT NULL,
            analysis_json TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(session_id)
        );
        """
    )


def ensure_question_columns(cursor: sqlite3.Cursor):
    cursor.execute("PRAGMA table_info(questions)")
    columns = {row[1] for row in cursor.fetchall()}
    if "class_id" not in columns:
        cursor.execute("ALTER TABLE questions ADD COLUMN class_id TEXT")
    if "explanation" not in columns:
        cursor.execute("ALTER TABLE questions ADD COLUMN explanation TEXT")


def parse_datetime(value: Any) -> Optional[datetime]:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value
    text = str(value).strip()
    if not text:
        return None
    text = text.replace("Z", "+00:00")
    try:
        return datetime.fromisoformat(text)
    except ValueError:
        try:
            return datetime.strptime(text, "%Y-%m-%d %H:%M:%S")
        except ValueError:
            return None


def dt_to_iso(value: Any) -> Optional[str]:
    dt = parse_datetime(value)
    return dt.isoformat() if dt else None


def now_like(dt: Optional[datetime]) -> datetime:
    if dt and dt.tzinfo is not None:
        return datetime.now(dt.tzinfo)
    return datetime.now()


def normalize_text(value: Any) -> str:
    return str(value if value is not None else "").strip().lower()


def normalize_set(value: Any) -> List[str]:
    if isinstance(value, list):
        return sorted({normalize_text(v) for v in value if normalize_text(v)})
    if value is None:
        return []
    text = normalize_text(value)
    return [text] if text else []


def calc_test_status(test_row: sqlite3.Row) -> str:
    start_dt = parse_datetime(test_row["start_time"])
    now = now_like(start_dt)

    if start_dt and now < start_dt:
        return "未开始"

    timed_mode = bool(test_row["timed_mode"])
    limit_minutes = test_row["time_limit_minutes"]
    if timed_mode and start_dt and limit_minutes:
        deadline = start_dt + timedelta(minutes=int(limit_minutes))
        if now >= deadline:
            return "已截止"

    return "进行中"


def get_test_questions(cursor: sqlite3.Cursor, test_id: str) -> List[Dict[str, Any]]:
    cursor.execute(
        """
        SELECT * FROM test_questions
        WHERE test_id = ?
        ORDER BY order_no ASC, created_at ASC
        """,
        (test_id,),
    )
    rows = cursor.fetchall()
    out: List[Dict[str, Any]] = []
    for row in rows:
        options = []
        if row["options_json"]:
            try:
                options = json.loads(row["options_json"])
            except Exception:
                options = []

        correct_answer: Any = None
        if row["correct_answer_json"]:
            try:
                correct_answer = json.loads(row["correct_answer_json"])
            except Exception:
                correct_answer = row["correct_answer_json"]

        out.append(
            {
                "id": row["id"],
                "order_no": row["order_no"],
                "question_type": row["question_type"],
                "text": row["text"],
                "options": options,
                "correct_answer": correct_answer,
                "score": float(row["score"] or 0),
                "explanation": row["explanation"],
                "topic": row["topic"],
                "difficulty": row["difficulty"],
            }
        )
    return out


def evaluate_answer(question: Dict[str, Any], user_answer: Any) -> bool:
    q_type = question["question_type"]
    correct = question["correct_answer"]

    if q_type in ("single", "judge"):
        return normalize_text(user_answer) == normalize_text(correct)

    if q_type == "multiple":
        return normalize_set(user_answer) == normalize_set(correct)

    if q_type == "blank":
        if isinstance(correct, list):
            return normalize_text(user_answer) in normalize_set(correct)
        return normalize_text(user_answer) == normalize_text(correct)

    if q_type == "short":
        user_text = normalize_text(user_answer)
        if not user_text:
            return False
        if isinstance(correct, list):
            keywords = normalize_set(correct)
            if not keywords:
                return False
            return all(k in user_text for k in keywords)
        key = normalize_text(correct)
        if not key:
            return False
        return key in user_text

    return False


def grade_submission(
    test_row: sqlite3.Row,
    questions: List[Dict[str, Any]],
    answers: Dict[str, Any],
) -> Dict[str, Any]:
    total_score = float(test_row["total_score"] or 0)
    obtained = 0.0
    correct_count = 0
    details: List[Dict[str, Any]] = []

    for q in questions:
        qid = q["id"]
        user_answer = answers.get(qid)
        is_correct = evaluate_answer(q, user_answer)
        awarded = float(q["score"] or 0) if is_correct else 0.0
        obtained += awarded
        if is_correct:
            correct_count += 1

        details.append(
            {
                "question_id": qid,
                "text": q["text"],
                "question_type": q["question_type"],
                "score": float(q["score"] or 0),
                "awarded_score": awarded,
                "user_answer": user_answer,
                "correct_answer": q["correct_answer"],
                "is_correct": is_correct,
                "explanation": q.get("explanation"),
                "topic": q.get("topic"),
            }
        )

    accuracy = (correct_count / len(questions) * 100) if questions else 0
    is_passed = obtained >= float(test_row["pass_score"] or 0)

    return {
        "score": round(obtained, 2),
        "total_score": total_score,
        "correct_count": correct_count,
        "total_count": len(questions),
        "accuracy": round(accuracy, 2),
        "is_passed": is_passed,
        "details": details,
    }


def get_student_pk(cursor: sqlite3.Cursor, student_number: str) -> str:
    cursor.execute("SELECT id FROM students WHERE student_id = ?", (student_number,))
    row = cursor.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="学生不存在")
    return row["id"]


def ensure_test_editable(test_row: sqlite3.Row):
    if calc_test_status(test_row) == "已截止":
        raise HTTPException(status_code=400, detail="测试已截止，不能再编辑")


@router.post("/")
async def create_test(payload: TestCreate):
    if not payload.questions:
        raise HTTPException(status_code=400, detail="请至少添加一道测试题")

    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        ensure_test_tables(cursor)

        test_id = str(uuid.uuid4())
        now = datetime.now().isoformat()

        cursor.execute(
            """
            INSERT INTO tests (
                id, class_id, teacher_id, name, total_score, pass_score,
                timed_mode, time_limit_minutes, start_time, allow_retake,
                random_order, answer_release_mode, is_published, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                test_id,
                payload.class_id,
                payload.teacher_id,
                payload.name,
                payload.total_score,
                payload.pass_score,
                int(payload.timed_mode),
                payload.time_limit_minutes,
                payload.start_time.isoformat() if payload.start_time else None,
                int(payload.allow_retake),
                int(payload.random_order),
                payload.answer_release_mode.value,
                int(payload.is_published),
                now,
                now,
            ),
        )

        score_sum = sum(float(q.score or 0) for q in payload.questions)
        default_score = (
            float(payload.total_score) / len(payload.questions)
            if payload.questions and score_sum <= 0
            else 0
        )

        for idx, q in enumerate(payload.questions, start=1):
            q_score = float(q.score or default_score)
            cursor.execute(
                """
                INSERT INTO test_questions (
                    id, test_id, order_no, question_type, text, options_json,
                    correct_answer_json, score, explanation, topic, difficulty, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    str(uuid.uuid4()),
                    test_id,
                    idx,
                    q.question_type.value,
                    q.text,
                    json.dumps(q.options or [], ensure_ascii=False),
                    json.dumps(q.correct_answer, ensure_ascii=False),
                    q_score,
                    q.explanation,
                    q.topic,
                    q.difficulty,
                    now,
                    now,
                ),
            )

        conn.commit()
        cursor.execute("SELECT * FROM tests WHERE id = ?", (test_id,))
        row = cursor.fetchone()
        return {
            **dict(row),
            "status": calc_test_status(row),
            "questions": get_test_questions(cursor, test_id),
        }
    finally:
        conn.close()


@router.post("/{test_id}/publish")
async def publish_test(test_id: str, request: Optional[Dict[str, Any]] = None):
    is_published = True
    if isinstance(request, dict) and "is_published" in request:
        value = request.get("is_published")
        if not isinstance(value, bool):
            raise HTTPException(status_code=400, detail="is_published 必须是布尔值")
        is_published = value

    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        ensure_test_tables(cursor)

        cursor.execute("SELECT * FROM tests WHERE id = ?", (test_id,))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="测试不存在")

        now = datetime.now().isoformat()
        cursor.execute(
            "UPDATE tests SET is_published = ?, updated_at = ? WHERE id = ?",
            (1 if is_published else 0, now, test_id),
        )
        conn.commit()

        cursor.execute("SELECT * FROM tests WHERE id = ?", (test_id,))
        updated = cursor.fetchone()
        return {
            "message": "发布状态已更新",
            **dict(updated),
            "status": calc_test_status(updated),
            "questions": get_test_questions(cursor, test_id),
        }
    finally:
        conn.close()


@router.post("/{test_id}/unpublish")
async def unpublish_test(test_id: str):
    return await publish_test(test_id, {"is_published": False})


@router.get("/class/{class_id}")
async def get_class_tests(class_id: str):
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        ensure_test_tables(cursor)
        cursor.execute(
            """
            SELECT t.*, COUNT(q.id) AS question_count
            FROM tests t
            LEFT JOIN test_questions q ON q.test_id = t.id
            WHERE t.class_id = ?
            GROUP BY t.id
            ORDER BY t.created_at DESC
            """,
            (class_id,),
        )
        rows = cursor.fetchall()
        return [
            {
                **dict(row),
                "status": calc_test_status(row),
                "question_count": int(row["question_count"] or 0),
            }
            for row in rows
        ]
    finally:
        conn.close()


@router.get("/class/{class_id}/mistakes")
async def get_class_mistakes(class_id: str):
    """
    获取班级错题汇总统计

    查询该班级所有学生在错题本中的题目，按题目分组统计每道题被多少学生加入错题本
    """
    conn = get_db_connection()
    try:
        cursor = conn.cursor()

        # 1. 获取该班级所有学生的 id
        cursor.execute(
            """
            SELECT s.id, u.name
            FROM students s
            JOIN users u ON s.user_id = u.id
            WHERE s.class_id = ?
            """,
            (class_id,),
        )
        students = {row["id"]: row["name"] for row in cursor.fetchall()}

        if not students:
            return {
                "mistakes": [],
                "total_mistake_count": 0,
                "unique_question_count": 0,
            }

        student_ids = list(students.keys())

        # 2. 获取这些学生的错题记录，关联题目表获取详情
        placeholders = ",".join(["?"] * len(student_ids))
        cursor.execute(
            f"""
            SELECT
                mn.question_id,
                q.text,
                q.topic,
                q.difficulty,
                mn.student_id,
                mn.source,
                mn.created_at
            FROM mistake_notebook mn
            JOIN questions q ON mn.question_id = q.id
            WHERE mn.student_id IN ({placeholders})
            ORDER BY mn.created_at DESC
            """,
            student_ids,
        )
        rows = cursor.fetchall()

        # 3. 按题目分组统计
        question_stats = defaultdict(lambda: {
            "text": "",
            "topic": "",
            "difficulty": "",
            "student_count": 0,
            "students": [],
            "sources": set(),
            "latest_created_at": None,
        })

        for row in rows:
            qid = row["question_id"]
            stats = question_stats[qid]
            stats["text"] = row["text"]
            stats["topic"] = row["topic"] or "未分类"
            stats["difficulty"] = row["difficulty"] or "未知"
            stats["student_count"] += 1
            stats["students"].append(students.get(row["student_id"], "未知学生"))
            if row["source"]:
                stats["sources"].add(row["source"])
            created_at = parse_datetime(row["created_at"])
            if created_at:
                if stats["latest_created_at"] is None or created_at > stats["latest_created_at"]:
                    stats["latest_created_at"] = created_at

        # 4. 转换为列表并排序（被加入次数多的排在前面）
        mistakes_list = []
        for qid, stats in question_stats.items():
            mistakes_list.append({
                "question_id": qid,
                "text": stats["text"],
                "topic": stats["topic"],
                "difficulty": stats["difficulty"],
                "student_count": stats["student_count"],
                "students": stats["students"],
                "sources": list(stats["sources"]),
                "latest_created_at": dt_to_iso(stats["latest_created_at"]),
            })

        # 按加入错题本人数降序排序，人数相同按最近加入时间排序
        def sort_key(x):
            count_key = -x["student_count"]
            time_str = x["latest_created_at"] or ""
            # 时间为空时排到最后
            time_key = 0 if time_str else 1
            return (count_key, time_key, time_str)

        mistakes_list.sort(key=sort_key)

        return {
            "mistakes": mistakes_list,
            "total_mistake_count": len(rows),  # 该班级错题总记录数
            "unique_question_count": len(mistakes_list),  # 涉及的不同题目数量
        }
    finally:
        conn.close()


@router.get("/{test_id}")
async def get_test_detail(test_id: str):
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        ensure_test_tables(cursor)
        cursor.execute("SELECT * FROM tests WHERE id = ?", (test_id,))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="测试不存在")

        return {
            **dict(row),
            "status": calc_test_status(row),
            "questions": get_test_questions(cursor, test_id),
        }
    finally:
        conn.close()


@router.put("/{test_id}")
async def update_test(test_id: str, payload: TestUpdate):
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        ensure_test_tables(cursor)

        cursor.execute("SELECT * FROM tests WHERE id = ?", (test_id,))
        test_row = cursor.fetchone()
        if not test_row:
            raise HTTPException(status_code=404, detail="测试不存在")

        ensure_test_editable(test_row)

        update_data = payload.model_dump(exclude_unset=True)
        if update_data:
            if "answer_release_mode" in update_data and update_data["answer_release_mode"] is not None:
                update_data["answer_release_mode"] = update_data["answer_release_mode"].value
            if "start_time" in update_data and update_data["start_time"] is not None:
                update_data["start_time"] = update_data["start_time"].isoformat()

            fields = [f"{k} = ?" for k in update_data.keys() if k != "questions"]
            values = [v for k, v in update_data.items() if k != "questions"]
            if fields:
                fields.append("updated_at = ?")
                values.append(datetime.now().isoformat())
                values.append(test_id)
                cursor.execute(
                    f"UPDATE tests SET {', '.join(fields)} WHERE id = ?",
                    tuple(values),
                )

        if payload.questions is not None:
            cursor.execute("DELETE FROM test_questions WHERE test_id = ?", (test_id,))
            now = datetime.now().isoformat()
            score_sum = sum(float(q.score or 0) for q in payload.questions)
            total_score = float(update_data.get("total_score") or test_row["total_score"] or 0)
            default_score = (total_score / len(payload.questions)) if payload.questions and score_sum <= 0 else 0

            for idx, q in enumerate(payload.questions, start=1):
                q_score = float(q.score or default_score)
                cursor.execute(
                    """
                    INSERT INTO test_questions (
                        id, test_id, order_no, question_type, text, options_json,
                        correct_answer_json, score, explanation, topic, difficulty, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        str(uuid.uuid4()),
                        test_id,
                        idx,
                        q.question_type.value,
                        q.text,
                        json.dumps(q.options or [], ensure_ascii=False),
                        json.dumps(q.correct_answer, ensure_ascii=False),
                        q_score,
                        q.explanation,
                        q.topic,
                        q.difficulty,
                        now,
                        now,
                    ),
                )

        conn.commit()
        cursor.execute("SELECT * FROM tests WHERE id = ?", (test_id,))
        row = cursor.fetchone()
        return {
            **dict(row),
            "status": calc_test_status(row),
            "questions": get_test_questions(cursor, test_id),
        }
    finally:
        conn.close()


@router.delete("/{test_id}")
async def delete_test(test_id: str):
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        ensure_test_tables(cursor)
        cursor.execute("DELETE FROM tests WHERE id = ?", (test_id,))
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="测试不存在")
        conn.commit()
        return {"message": "测试删除成功"}
    finally:
        conn.close()


@router.post("/{test_id}/republish")
async def republish_test(test_id: str, request: Dict[str, Any]):
    """
    再次发布已截止的测试

    允许教师为已截止的测试设置新的开始时间，测试内容保持不变
    """
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        ensure_test_tables(cursor)

        cursor.execute("SELECT * FROM tests WHERE id = ?", (test_id,))
        test_row = cursor.fetchone()
        if not test_row:
            raise HTTPException(status_code=404, detail="测试不存在")

        # 检查测试是否已截止
        status = calc_test_status(test_row)
        if status != "已截止":
            raise HTTPException(status_code=400, detail="只有已截止的测试才能再次发布")

        # 获取新的开始时间
        new_start_time = request.get("start_time")
        if not new_start_time:
            raise HTTPException(status_code=400, detail="请提供新的开始时间")

        # 验证时间格式
        start_dt = parse_datetime(new_start_time)
        if not start_dt:
            raise HTTPException(status_code=400, detail="无效的开始时间格式")

        now = now_like(start_dt)
        if start_dt < now:
            raise HTTPException(status_code=400, detail="开始时间不能早于当前时间")

        # 更新测试的开始时间
        cursor.execute(
            """
            UPDATE tests
            SET start_time = ?, updated_at = ?
            WHERE id = ?
            """,
            (new_start_time, datetime.now().isoformat(), test_id),
        )

        conn.commit()

        # 返回更新后的测试信息
        cursor.execute("SELECT * FROM tests WHERE id = ?", (test_id,))
        updated = cursor.fetchone()
        return {
            "message": "测试已再次发布",
            **dict(updated),
            "status": calc_test_status(updated),
            "questions": get_test_questions(cursor, test_id),
        }
    finally:
        conn.close()


@router.post("/{test_id}/duplicate")
async def duplicate_test(test_id: str):
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        ensure_test_tables(cursor)
        cursor.execute("SELECT * FROM tests WHERE id = ?", (test_id,))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="测试不存在")

        new_test_id = str(uuid.uuid4())
        now = datetime.now().isoformat()
        new_name = f"{row['name']}-副本"

        cursor.execute(
            """
            INSERT INTO tests (
                id, class_id, teacher_id, name, total_score, pass_score,
                timed_mode, time_limit_minutes, start_time, allow_retake,
                random_order, answer_release_mode, is_published, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                new_test_id,
                row["class_id"],
                row["teacher_id"],
                new_name,
                row["total_score"],
                row["pass_score"],
                row["timed_mode"],
                row["time_limit_minutes"],
                row["start_time"],
                row["allow_retake"],
                row["random_order"],
                row["answer_release_mode"],
                row["is_published"],
                now,
                now,
            ),
        )

        questions = get_test_questions(cursor, test_id)
        for q in questions:
            cursor.execute(
                """
                INSERT INTO test_questions (
                    id, test_id, order_no, question_type, text, options_json,
                    correct_answer_json, score, explanation, topic, difficulty, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    str(uuid.uuid4()),
                    new_test_id,
                    q["order_no"],
                    q["question_type"],
                    q["text"],
                    json.dumps(q["options"], ensure_ascii=False),
                    json.dumps(q["correct_answer"], ensure_ascii=False),
                    q["score"],
                    q["explanation"],
                    q["topic"],
                    q["difficulty"],
                    now,
                    now,
                ),
            )

        conn.commit()
        cursor.execute("SELECT * FROM tests WHERE id = ?", (new_test_id,))
        new_row = cursor.fetchone()
        return {
            **dict(new_row),
            "status": calc_test_status(new_row),
            "questions": get_test_questions(cursor, new_test_id),
        }
    finally:
        conn.close()


@router.get("/{test_id}/stats")
async def get_test_stats(test_id: str):
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        ensure_test_tables(cursor)
        cursor.execute("SELECT * FROM tests WHERE id = ?", (test_id,))
        test_row = cursor.fetchone()
        if not test_row:
            raise HTTPException(status_code=404, detail="测试不存在")

        questions = get_test_questions(cursor, test_id)

        cursor.execute(
            """
            SELECT * FROM test_sessions
            WHERE test_id = ? AND status IN ('submitted', 'auto_submitted')
            ORDER BY submitted_at DESC
            """,
            (test_id,),
        )
        sessions = cursor.fetchall()

        if not sessions:
            return {
                "average_score": 0,
                "highest_score": 0,
                "lowest_score": 0,
                "pass_rate": 0,
                "score_distribution": {
                    "0-59": 0,
                    "60-79": 0,
                    "80-89": 0,
                    "90-100": 0,
                },
                "question_accuracy": [
                    {
                        "question_id": q["id"],
                        "order_no": q["order_no"],
                        "text": q["text"],
                        "accuracy": 0,
                    }
                    for q in questions
                ],
            }

        scores = [float(s["score"] or 0) for s in sessions]
        total_score = float(test_row["total_score"] or 0)
        pass_score = float(test_row["pass_score"] or 0)

        pass_count = sum(1 for s in scores if s >= pass_score)

        distribution = {"0-59": 0, "60-79": 0, "80-89": 0, "90-100": 0}
        for s in scores:
            pct = (s / total_score * 100) if total_score > 0 else 0
            if pct < 60:
                distribution["0-59"] += 1
            elif pct < 80:
                distribution["60-79"] += 1
            elif pct < 90:
                distribution["80-89"] += 1
            else:
                distribution["90-100"] += 1

        correct_counter: Dict[str, int] = {q["id"]: 0 for q in questions}
        total_counter: Dict[str, int] = {q["id"]: 0 for q in questions}

        for row in sessions:
            answers_wrapper = {}
            if row["answers_json"]:
                try:
                    answers_wrapper = json.loads(row["answers_json"])
                except Exception:
                    answers_wrapper = {}
            answers = answers_wrapper.get("answers", {})
            for q in questions:
                qid = q["id"]
                if qid not in answers:
                    continue
                total_counter[qid] += 1
                if evaluate_answer(q, answers.get(qid)):
                    correct_counter[qid] += 1

        question_accuracy = []
        for q in questions:
            attempted = total_counter[q["id"]]
            acc = (correct_counter[q["id"]] / attempted * 100) if attempted > 0 else 0
            question_accuracy.append(
                {
                    "question_id": q["id"],
                    "order_no": q["order_no"],
                    "text": q["text"],
                    "accuracy": round(acc, 2),
                }
            )

        return {
            "average_score": round(sum(scores) / len(scores), 2),
            "highest_score": round(max(scores), 2),
            "lowest_score": round(min(scores), 2),
            "pass_rate": round(pass_count / len(scores) * 100, 2),
            "score_distribution": distribution,
            "question_accuracy": question_accuracy,
        }
    finally:
        conn.close()


@router.get("/student/pending/{student_number}")
async def get_student_pending_tests(student_number: str):
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        ensure_test_tables(cursor)

        student_pk = get_student_pk(cursor, student_number)
        cursor.execute("SELECT class_id FROM students WHERE id = ?", (student_pk,))
        student_row = cursor.fetchone()
        if not student_row or not student_row["class_id"]:
            return []

        class_id = student_row["class_id"]
        cursor.execute(
            """
            SELECT * FROM tests
            WHERE class_id = ? AND is_published = 1
            ORDER BY created_at DESC
            """,
            (class_id,),
        )
        tests = cursor.fetchall()

        result = []
        for t in tests:
            status = calc_test_status(t)
            cursor.execute(
                """
                SELECT * FROM test_sessions
                WHERE test_id = ? AND student_id = ?
                ORDER BY created_at DESC
                LIMIT 1
                """,
                (t["id"], student_pk),
            )
            latest = cursor.fetchone()
            has_submitted = bool(latest and latest["status"] in ("submitted", "auto_submitted"))
            can_retake = bool(t["allow_retake"])

            can_start = status == "进行中" and (can_retake or not has_submitted)

            result.append(
                {
                    **dict(t),
                    "status": status,
                    "has_submitted": has_submitted,
                    "can_start": can_start,
                    "latest_session_id": latest["id"] if latest else None,
                }
            )

        return result
    finally:
        conn.close()


@router.post("/{test_id}/start")
async def start_test(test_id: str, request: Dict[str, Any]):
    student_number = str(request.get("student_number") or "").strip()
    if not student_number:
        raise HTTPException(status_code=400, detail="缺少 student_number")

    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        ensure_test_tables(cursor)

        cursor.execute("SELECT * FROM tests WHERE id = ?", (test_id,))
        test_row = cursor.fetchone()
        if not test_row:
            raise HTTPException(status_code=404, detail="测试不存在")

        if not bool(test_row["is_published"]):
            raise HTTPException(status_code=400, detail="测试尚未发布")

        student_pk = get_student_pk(cursor, student_number)
        cursor.execute("SELECT class_id FROM students WHERE id = ?", (student_pk,))
        student_row = cursor.fetchone()
        if not student_row or not student_row["class_id"]:
            raise HTTPException(status_code=400, detail="学生未加入班级")
        if str(student_row["class_id"]) != str(test_row["class_id"]):
            raise HTTPException(status_code=403, detail="无权参加该班级测试")

        status = calc_test_status(test_row)
        if status == "未开始":
            raise HTTPException(status_code=400, detail="测试尚未开始")
        if status == "已截止":
            raise HTTPException(status_code=400, detail="测试已截止")

        cursor.execute(
            """
            SELECT * FROM test_sessions
            WHERE test_id = ? AND student_id = ?
            ORDER BY created_at DESC
            LIMIT 1
            """,
            (test_id, student_pk),
        )
        latest = cursor.fetchone()
        if latest and latest["status"] == "in_progress":
            return {
                "session_id": latest["id"],
                "status": latest["status"],
                "started_at": dt_to_iso(latest["started_at"]),
                "expires_at": dt_to_iso(latest["expires_at"]),
            }

        if latest and latest["status"] in ("submitted", "auto_submitted") and not bool(test_row["allow_retake"]):
            raise HTTPException(status_code=400, detail="该测试不允许重考")

        questions = get_test_questions(cursor, test_id)
        order = [q["id"] for q in questions]
        if bool(test_row["random_order"]):
            random.shuffle(order)

        now = datetime.now()
        expires_at = None
        if bool(test_row["timed_mode"]) and test_row["time_limit_minutes"]:
            expires_at = now + timedelta(minutes=int(test_row["time_limit_minutes"]))

        session_id = str(uuid.uuid4())
        answers_json = json.dumps({"answers": {}, "order": order}, ensure_ascii=False)

        cursor.execute(
            """
            INSERT INTO test_sessions (
                id, test_id, student_id, student_number, status,
                started_at, expires_at, answers_json, created_at, updated_at
            ) VALUES (?, ?, ?, ?, 'in_progress', ?, ?, ?, ?, ?)
            """,
            (
                session_id,
                test_id,
                student_pk,
                student_number,
                now.isoformat(),
                expires_at.isoformat() if expires_at else None,
                answers_json,
                now.isoformat(),
                now.isoformat(),
            ),
        )
        conn.commit()

        return {
            "session_id": session_id,
            "status": "in_progress",
            "started_at": now.isoformat(),
            "expires_at": expires_at.isoformat() if expires_at else None,
        }
    finally:
        conn.close()


def _submit_session(
    cursor: sqlite3.Cursor,
    session_row: sqlite3.Row,
    force_auto: bool = False,
) -> Dict[str, Any]:
    cursor.execute("SELECT * FROM tests WHERE id = ?", (session_row["test_id"],))
    test_row = cursor.fetchone()
    if not test_row:
        raise HTTPException(status_code=404, detail="测试不存在")

    questions = get_test_questions(cursor, session_row["test_id"])
    answers_wrapper: Dict[str, Any] = {}
    if session_row["answers_json"]:
        try:
            answers_wrapper = json.loads(session_row["answers_json"])
        except Exception:
            answers_wrapper = {}
    answers = answers_wrapper.get("answers", {})

    grade = grade_submission(test_row, questions, answers)
    submitted_at = datetime.now().isoformat()

    new_status = "auto_submitted" if force_auto else "submitted"
    cursor.execute(
        """
        UPDATE test_sessions
        SET status = ?, submitted_at = ?,
            score = ?, total_score = ?, correct_count = ?, total_count = ?,
            updated_at = ?
        WHERE id = ?
        """,
        (
            new_status,
            submitted_at,
            grade["score"],
            grade["total_score"],
            grade["correct_count"],
            grade["total_count"],
            submitted_at,
            session_row["id"],
        ),
    )

    return grade


@router.get("/sessions/{session_id}")
async def get_test_session(session_id: str, student_number: str):
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        ensure_test_tables(cursor)

        cursor.execute("SELECT * FROM test_sessions WHERE id = ?", (session_id,))
        session = cursor.fetchone()
        if not session:
            raise HTTPException(status_code=404, detail="测试会话不存在")

        if session["student_number"] != student_number:
            raise HTTPException(status_code=403, detail="无权访问该会话")

        force_auto = False
        expires_at = parse_datetime(session["expires_at"])
        if session["status"] == "in_progress" and expires_at and now_like(expires_at) >= expires_at:
            _submit_session(cursor, session, force_auto=True)
            conn.commit()
            cursor.execute("SELECT * FROM test_sessions WHERE id = ?", (session_id,))
            session = cursor.fetchone()

        cursor.execute("SELECT * FROM tests WHERE id = ?", (session["test_id"],))
        test_row = cursor.fetchone()
        questions = get_test_questions(cursor, session["test_id"])

        answers_wrapper: Dict[str, Any] = {}
        if session["answers_json"]:
            try:
                answers_wrapper = json.loads(session["answers_json"])
            except Exception:
                answers_wrapper = {}

        order = answers_wrapper.get("order") or [q["id"] for q in questions]
        by_id = {q["id"]: q for q in questions}
        ordered_questions = [by_id[qid] for qid in order if qid in by_id]

        remaining_seconds = None
        if session["status"] == "in_progress" and expires_at:
            remaining_seconds = max(0, int((expires_at - now_like(expires_at)).total_seconds()))

        safe_questions = [
            {
                "id": q["id"],
                "order_no": idx + 1,
                "question_type": q["question_type"],
                "text": q["text"],
                "options": q["options"],
                "score": q["score"],
                "topic": q["topic"],
                "difficulty": q["difficulty"],
            }
            for idx, q in enumerate(ordered_questions)
        ]

        return {
            "session": {
                "id": session["id"],
                "status": session["status"],
                "started_at": dt_to_iso(session["started_at"]),
                "expires_at": dt_to_iso(session["expires_at"]),
                "submitted_at": dt_to_iso(session["submitted_at"]),
                "remaining_seconds": remaining_seconds,
            },
            "test": {
                "id": test_row["id"],
                "name": test_row["name"],
                "total_score": test_row["total_score"],
                "pass_score": test_row["pass_score"],
                "timed_mode": bool(test_row["timed_mode"]),
                "time_limit_minutes": test_row["time_limit_minutes"],
            },
            "questions": safe_questions,
            "answers": answers_wrapper.get("answers", {}),
        }
    finally:
        conn.close()


@router.put("/sessions/{session_id}/autosave")
async def autosave_test_answers(session_id: str, request: Dict[str, Any]):
    student_number = str(request.get("student_number") or "").strip()
    answers = request.get("answers") or {}
    if not student_number:
        raise HTTPException(status_code=400, detail="缺少 student_number")
    if not isinstance(answers, dict):
        raise HTTPException(status_code=400, detail="answers 格式错误")

    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        ensure_test_tables(cursor)

        cursor.execute("SELECT * FROM test_sessions WHERE id = ?", (session_id,))
        session = cursor.fetchone()
        if not session:
            raise HTTPException(status_code=404, detail="测试会话不存在")
        if session["student_number"] != student_number:
            raise HTTPException(status_code=403, detail="无权保存该会话")
        if session["status"] != "in_progress":
            return {"message": "会话已提交，忽略暂存"}

        expires_at = parse_datetime(session["expires_at"])
        if expires_at and now_like(expires_at) >= expires_at:
            grade = _submit_session(cursor, session, force_auto=True)
            conn.commit()
            return {
                "message": "已超时，系统自动提交",
                "auto_submitted": True,
                "result": grade,
            }

        wrapper: Dict[str, Any] = {"answers": {}, "order": []}
        if session["answers_json"]:
            try:
                wrapper = json.loads(session["answers_json"])
            except Exception:
                wrapper = {"answers": {}, "order": []}

        merged = wrapper.get("answers", {})
        merged.update(answers)
        wrapper["answers"] = merged

        now = datetime.now().isoformat()
        cursor.execute(
            "UPDATE test_sessions SET answers_json = ?, updated_at = ? WHERE id = ?",
            (json.dumps(wrapper, ensure_ascii=False), now, session_id),
        )
        conn.commit()

        return {"message": "暂存成功", "auto_submitted": False}
    finally:
        conn.close()


@router.post("/sessions/{session_id}/submit")
async def submit_test(session_id: str, request: Dict[str, Any]):
    student_number = str(request.get("student_number") or "").strip()
    input_answers = request.get("answers")
    if not student_number:
        raise HTTPException(status_code=400, detail="缺少 student_number")

    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        ensure_test_tables(cursor)

        cursor.execute("SELECT * FROM test_sessions WHERE id = ?", (session_id,))
        session = cursor.fetchone()
        if not session:
            raise HTTPException(status_code=404, detail="测试会话不存在")
        if session["student_number"] != student_number:
            raise HTTPException(status_code=403, detail="无权提交该会话")

        if session["status"] in ("submitted", "auto_submitted"):
            return {
                "message": "该测试已提交",
                "score": session["score"],
                "total_score": session["total_score"],
                "is_passed": (session["score"] or 0) >= 0,
            }

        wrapper: Dict[str, Any] = {"answers": {}, "order": []}
        if session["answers_json"]:
            try:
                wrapper = json.loads(session["answers_json"])
            except Exception:
                wrapper = {"answers": {}, "order": []}

        if isinstance(input_answers, dict):
            merged = wrapper.get("answers", {})
            merged.update(input_answers)
            wrapper["answers"] = merged
            cursor.execute(
                "UPDATE test_sessions SET answers_json = ?, updated_at = ? WHERE id = ?",
                (json.dumps(wrapper, ensure_ascii=False), datetime.now().isoformat(), session_id),
            )
            cursor.execute("SELECT * FROM test_sessions WHERE id = ?", (session_id,))
            session = cursor.fetchone()

        force_auto = False
        expires_at = parse_datetime(session["expires_at"])
        if expires_at and now_like(expires_at) >= expires_at:
            force_auto = True

        grade = _submit_session(cursor, session, force_auto=force_auto)

        # 自动将错题加入错题本
        student_pk = get_student_pk(cursor, student_number)
        questions = get_test_questions(cursor, session["test_id"])
        test_row = cursor.execute("SELECT * FROM tests WHERE id = ?", (session["test_id"],)).fetchone()

        for detail in grade["details"]:
            if not detail["is_correct"]:
                # 找到对应的题目
                target = next((q for q in questions if q["id"] == detail["question_id"]), None)
                if not target:
                    continue

                # 准备选项和正确答案索引
                options = target["options"] if isinstance(target["options"], list) and len(target["options"]) >= 2 else ["正确", "错误"]
                correct_idx = 0
                if target["question_type"] in ("single", "judge") and target["correct_answer"] is not None:
                    norm = normalize_text(target["correct_answer"])
                    for idx, opt in enumerate(options):
                        if normalize_text(opt) == norm:
                            correct_idx = idx
                            break

                # 复制题目到 questions 表
                db_question_id = str(uuid.uuid4())
                cursor.execute(
                    """
                    INSERT INTO questions (id, text, options, correct_index, topic, difficulty, class_id, explanation)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        db_question_id,
                        target["text"],
                        json.dumps(options, ensure_ascii=False),
                        correct_idx,
                        target.get("topic") or "集合论",
                        (target.get("difficulty") or "medium"),
                        test_row["class_id"],
                        target.get("explanation"),
                    ),
                )

                # 检查是否已存在于错题本中
                cursor.execute(
                    """
                    SELECT id FROM mistake_notebook
                    WHERE student_id = ? AND question_id = ?
                    """,
                    (student_pk, db_question_id),
                )
                if not cursor.fetchone():
                    # 添加到错题本
                    cursor.execute(
                        """
                        INSERT INTO mistake_notebook (id, student_id, question_id, source)
                        VALUES (?, ?, ?, ?)
                        """,
                        (str(uuid.uuid4()), student_pk, db_question_id, "test"),
                    )

        conn.commit()

        return {
            "message": "提交成功",
            "auto_submitted": force_auto,
            "score": grade["score"],
            "total_score": grade["total_score"],
            "accuracy": grade["accuracy"],
            "is_passed": grade["is_passed"],
            "correct_count": grade["correct_count"],
            "total_count": grade["total_count"],
        }
    finally:
        conn.close()


@router.get("/sessions/{session_id}/report")
async def get_test_report(session_id: str, student_number: str):
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        ensure_test_tables(cursor)

        cursor.execute("SELECT * FROM test_sessions WHERE id = ?", (session_id,))
        session = cursor.fetchone()
        if not session:
            raise HTTPException(status_code=404, detail="测试会话不存在")
        if session["student_number"] != student_number:
            raise HTTPException(status_code=403, detail="无权查看该报告")

        if session["status"] == "in_progress":
            _submit_session(cursor, session, force_auto=False)
            conn.commit()
            cursor.execute("SELECT * FROM test_sessions WHERE id = ?", (session_id,))
            session = cursor.fetchone()

        cursor.execute("SELECT * FROM tests WHERE id = ?", (session["test_id"],))
        test_row = cursor.fetchone()
        questions = get_test_questions(cursor, session["test_id"])

        wrapper: Dict[str, Any] = {"answers": {}, "order": []}
        if session["answers_json"]:
            try:
                wrapper = json.loads(session["answers_json"])
            except Exception:
                wrapper = {"answers": {}, "order": []}

        grade = grade_submission(test_row, questions, wrapper.get("answers", {}))

        allow_show = False
        mode = str(test_row["answer_release_mode"] or "immediate")
        if mode == "immediate":
            allow_show = True
        elif mode == "after_deadline":
            start_dt = parse_datetime(test_row["start_time"])
            limit = test_row["time_limit_minutes"]
            if start_dt and limit:
                allow_show = now_like(start_dt) >= (start_dt + timedelta(minutes=int(limit)))
            else:
                allow_show = bool(session["submitted_at"])

        details = []
        for d in grade["details"]:
            details.append(
                {
                    "question_id": d["question_id"],
                    "text": d["text"],
                    "question_type": d["question_type"],
                    "score": d["score"],
                    "awarded_score": d["awarded_score"],
                    "user_answer": d["user_answer"],
                    "is_correct": d["is_correct"],
                    "correct_answer": d["correct_answer"] if allow_show else None,
                    "explanation": d["explanation"] if allow_show else None,
                    "topic": d["topic"],
                }
            )

        return {
            "session_id": session_id,
            "test": {
                "id": test_row["id"],
                "name": test_row["name"],
                "total_score": float(test_row["total_score"] or 0),
                "pass_score": float(test_row["pass_score"] or 0),
                "answer_release_mode": mode,
            },
            "summary": {
                "score": grade["score"],
                "total_score": grade["total_score"],
                "accuracy": grade["accuracy"],
                "is_passed": grade["is_passed"],
                "correct_count": grade["correct_count"],
                "total_count": grade["total_count"],
            },
            "details": details,
            "can_view_answer": allow_show,
        }
    finally:
        conn.close()


@router.get("/sessions/{session_id}/analysis-stream")
async def stream_wrong_analysis(session_id: str, student_number: str, question_id: str):
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        ensure_test_tables(cursor)

        cursor.execute("SELECT * FROM test_sessions WHERE id = ?", (session_id,))
        session = cursor.fetchone()
        if not session:
            raise HTTPException(status_code=404, detail="测试会话不存在")
        if session["student_number"] != student_number:
            raise HTTPException(status_code=403, detail="无权访问")

        cursor.execute(
            "SELECT * FROM test_ai_analysis WHERE session_id = ? AND question_id = ?",
            (session_id, question_id),
        )
        cached = cursor.fetchone()
        if cached:
            async def cached_gen():
                payload = json.dumps({"content": cached["analysis_text"], "type": "content"}, ensure_ascii=False)
                yield f"data: {payload}\n\n"
            return StreamingResponse(cached_gen(), media_type="text/event-stream")

        cursor.execute("SELECT * FROM tests WHERE id = ?", (session["test_id"],))
        test_row = cursor.fetchone()
        questions = get_test_questions(cursor, session["test_id"])
        target = next((q for q in questions if q["id"] == question_id), None)
        if not target:
            raise HTTPException(status_code=404, detail="题目不存在")

        wrapper: Dict[str, Any] = {"answers": {}}
        if session["answers_json"]:
            try:
                wrapper = json.loads(session["answers_json"])
            except Exception:
                wrapper = {"answers": {}}

        user_answer = (wrapper.get("answers") or {}).get(question_id)

        messages = [
            {
                "role": "system",
                "content": "你是离散数学老师。请输出中文，简洁分析学生错因，给出改进建议。",
            },
            {
                "role": "user",
                "content": (
                    f"测试：{test_row['name']}\n"
                    f"题目：{target['text']}\n"
                    f"题型：{target['question_type']}\n"
                    f"学生答案：{json.dumps(user_answer, ensure_ascii=False)}\n"
                    f"正确答案：{json.dumps(target['correct_answer'], ensure_ascii=False)}\n"
                    f"题目解析：{target.get('explanation') or '无'}\n"
                    "请先判断错误类型（概念混淆/计算错误/审题不清/知识漏洞等），"
                    "再给出2-3条针对性改进建议。"
                ),
            },
        ]

        deepseek_gen = await call_deepseek_api_stream(messages, temperature=0.3)

        async def wrapped_gen():
            chunks: List[str] = []
            async for line in deepseek_gen:
                if line.startswith("data: "):
                    try:
                        obj = json.loads(line[6:].strip())
                        if obj.get("content"):
                            chunks.append(str(obj["content"]))
                    except Exception:
                        pass
                yield line

            text = "".join(chunks).strip()
            if text:
                cursor.execute(
                    """
                    INSERT INTO test_ai_analysis (id, session_id, question_id, analysis_text, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    ON CONFLICT(session_id, question_id)
                    DO UPDATE SET analysis_text = excluded.analysis_text, updated_at = excluded.updated_at
                    """,
                    (
                        str(uuid.uuid4()),
                        session_id,
                        question_id,
                        text,
                        datetime.now().isoformat(),
                        datetime.now().isoformat(),
                    ),
                )
                conn.commit()

        return StreamingResponse(wrapped_gen(), media_type="text/event-stream")
    except HTTPException:
        raise
    finally:
        conn.close()


@router.post("/sessions/{session_id}/comprehensive-analysis")
async def comprehensive_analysis(session_id: str, request: Dict[str, Any]):
    student_number = str(request.get("student_number") or "").strip()
    if not student_number:
        raise HTTPException(status_code=400, detail="缺少学号")

    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        ensure_test_tables(cursor)

        cursor.execute("SELECT * FROM test_sessions WHERE id = ?", (session_id,))
        session = cursor.fetchone()
        if not session:
            raise HTTPException(status_code=404, detail="测试会话不存在")
        if session["student_number"] != student_number:
            raise HTTPException(status_code=403, detail="无权访问")

        if session["status"] not in ("submitted", "auto_submitted"):
            raise HTTPException(status_code=400, detail="测试尚未提交，无法分析")

        # Check cache
        cursor.execute(
            "SELECT * FROM test_comprehensive_analysis WHERE session_id = ?",
            (session_id,),
        )
        cached = cursor.fetchone()
        if cached:
            try:
                return json.loads(cached["analysis_json"])
            except Exception:
                pass

        cursor.execute("SELECT * FROM tests WHERE id = ?", (session["test_id"],))
        test_row = cursor.fetchone()
        questions = get_test_questions(cursor, session["test_id"])

        wrapper: Dict[str, Any] = {"answers": {}}
        if session["answers_json"]:
            try:
                wrapper = json.loads(session["answers_json"])
            except Exception:
                wrapper = {"answers": {}}

        grade = grade_submission(test_row, questions, wrapper.get("answers", {}))

        # Collect topic-level stats
        topic_stats: Dict[str, Dict[str, Any]] = {}
        for d in grade["details"]:
            topic = d.get("topic") or "未分类"
            if topic not in topic_stats:
                topic_stats[topic] = {"correct": 0, "wrong": 0, "total": 0, "wrong_questions": []}
            topic_stats[topic]["total"] += 1
            if d["is_correct"]:
                topic_stats[topic]["correct"] += 1
            else:
                topic_stats[topic]["wrong"] += 1
                topic_stats[topic]["wrong_questions"].append({
                    "text": d["text"],
                    "user_answer": d["user_answer"],
                    "correct_answer": d["correct_answer"],
                })

        # Collect historical sessions for this student on same class tests
        cursor.execute(
            """
            SELECT ts.id, ts.score, ts.total_score, ts.correct_count, ts.total_count,
                   ts.submitted_at, t.name as test_name
            FROM test_sessions ts
            JOIN tests t ON t.id = ts.test_id
            WHERE ts.student_number = ? AND ts.test_id = ? AND ts.status IN ('submitted','auto_submitted')
            ORDER BY ts.submitted_at DESC LIMIT 5
            """,
            (student_number, session["test_id"]),
        )
        history_rows = cursor.fetchall()
        history = [
            {
                "session_id": r["id"],
                "test_name": r["test_name"],
                "score": r["score"],
                "total_score": r["total_score"],
                "accuracy": round(r["correct_count"] / r["total_count"] * 100, 1) if r["total_count"] else 0,
                "submitted_at": r["submitted_at"],
            }
            for r in history_rows
        ]

        # Build topic summary text
        topic_lines = []
        for topic, stats in topic_stats.items():
            acc = round(stats["correct"] / stats["total"] * 100, 1) if stats["total"] else 0
            topic_lines.append(
                f"- {topic}: 正确 {stats['correct']}/{stats['total']}，正确率 {acc}%"
            )
            if stats["wrong_questions"]:
                for wq in stats["wrong_questions"][:3]:
                    topic_lines.append(f"  错题: {wq['text'][:60]}")
                    topic_lines.append(f"  学生答案: {json.dumps(wq['user_answer'], ensure_ascii=False)[:80]}")
                    topic_lines.append(f"  正确答案: {json.dumps(wq['correct_answer'], ensure_ascii=False)[:80]}")

        # Build time info
        time_info = ""
        if session["started_at"] and session["submitted_at"]:
            try:
                started = parse_datetime(session["started_at"])
                submitted = parse_datetime(session["submitted_at"])
                if started and submitted:
                    elapsed = int((submitted - started).total_seconds() // 60)
                    time_info = f"本次测试用时约 {elapsed} 分钟。"
            except Exception:
                pass

        history_text = ""
        if history:
            history_text = "历史测试记录:\n" + "\n".join(
                f"- {h['test_name']}: 得分 {h['score']}/{h['total_score']}，正确率 {h['accuracy']}%"
                for h in history
            )

        prompt = f"""你是一位专业的离散数学教师，请根据学生的测试数据生成综合分析报告。

测试名称：{test_row['name']}
得分：{grade['score']}/{grade['total_score']}
正确率：{grade['accuracy']}%
是否通过：{'是' if grade['is_passed'] else '否'}
{time_info}

各知识点答题情况：
{chr(10).join(topic_lines)}

{history_text}

请严格按照以下JSON格式输出分析结果（不要输出其他内容，直接输出JSON）：
{{
  "weak_points": [
    {{
      "topic": "知识点名称",
      "mastery_level": "低/中/较高",
      "accuracy": 0,
      "error_type": "错误类型（如概念混淆/计算错误/审题不清/知识漏洞）",
      "common_mistake": "该知识点的常见误区描述",
      "suggestion": "改进建议"
    }}
  ],
  "overall_assessment": "2-3句话的整体学情评估",
  "recommended_exercises": [
    {{
      "topic": "对应的知识点",
      "priority": "高/中/低",
      "question_text": "题目描述",
      "options": ["选项A", "选项B", "选项C", "选项D"],
      "correct_answer": "正确答案",
      "explanation": "简要解析"
    }}
  ]
}}

要求：
1. weak_points按掌握程度从低到高排序
2. 每个薄弱知识点推荐2-3道练习题
3. 推荐习题要紧扣学生的薄弱点，难度适中
4. 优先推荐错误率最高的知识点对应的习题"""

        messages = [
            {
                "role": "system",
                "content": "你是离散数学教学专家，擅长根据学生答题数据分析学情并给出针对性建议。请严格按JSON格式输出。",
            },
            {"role": "user", "content": prompt},
        ]

        try:
            raw = await call_deepseek_api(messages, temperature=0.3, max_tokens=3000)
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"AI分析调用失败: {str(e)}")

        # Parse AI response - extract JSON from possible markdown code blocks
        text = raw.strip()
        if text.startswith("```"):
            lines = text.split("\n")
            lines = [l for l in lines if not l.strip().startswith("```")]
            text = "\n".join(lines)

        try:
            analysis_data = json.loads(text)
        except json.JSONDecodeError:
            # Try to find JSON object in the text
            start = text.find("{")
            end = text.rfind("}") + 1
            if start >= 0 and end > start:
                try:
                    analysis_data = json.loads(text[start:end])
                except json.JSONDecodeError:
                    analysis_data = {
                        "weak_points": [],
                        "overall_assessment": text[:500],
                        "recommended_exercises": [],
                        "_raw": text,
                    }
            else:
                analysis_data = {
                    "weak_points": [],
                    "overall_assessment": text[:500],
                    "recommended_exercises": [],
                    "_raw": text,
                }

        result = {
            "session_id": session_id,
            "test_name": test_row["name"],
            "score": grade["score"],
            "total_score": grade["total_score"],
            "accuracy": grade["accuracy"],
            "weak_points": analysis_data.get("weak_points", []),
            "overall_assessment": analysis_data.get("overall_assessment", ""),
            "recommended_exercises": analysis_data.get("recommended_exercises", []),
        }

        # Cache the result
        cursor.execute(
            """
            INSERT INTO test_comprehensive_analysis (id, session_id, analysis_json, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(session_id)
            DO UPDATE SET analysis_json = excluded.analysis_json, updated_at = excluded.updated_at
            """,
            (
                str(uuid.uuid4()),
                session_id,
                json.dumps(result, ensure_ascii=False),
                datetime.now().isoformat(),
                datetime.now().isoformat(),
            ),
        )
        conn.commit()

        return result
    finally:
        conn.close()


@router.post("/sessions/{session_id}/add-to-mistakes")
async def add_to_mistake_book(session_id: str, request: Dict[str, Any]):
    student_number = str(request.get("student_number") or "").strip()
    question_id = str(request.get("question_id") or "").strip()
    if not student_number or not question_id:
        raise HTTPException(status_code=400, detail="缺少必要参数")

    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        ensure_test_tables(cursor)
        ensure_question_columns(cursor)

        student_pk = get_student_pk(cursor, student_number)

        cursor.execute("SELECT * FROM test_sessions WHERE id = ?", (session_id,))
        session = cursor.fetchone()
        if not session:
            raise HTTPException(status_code=404, detail="测试会话不存在")
        if session["student_id"] != student_pk:
            raise HTTPException(status_code=403, detail="无权操作")

        cursor.execute("SELECT * FROM tests WHERE id = ?", (session["test_id"],))
        test_row = cursor.fetchone()
        questions = get_test_questions(cursor, session["test_id"])
        target = next((q for q in questions if q["id"] == question_id), None)
        if not target:
            raise HTTPException(status_code=404, detail="题目不存在")

        options = target["options"] if isinstance(target["options"], list) and len(target["options"]) >= 2 else ["正确", "错误"]
        correct_idx = 0
        if target["question_type"] in ("single", "judge") and target["correct_answer"] is not None:
            norm = normalize_text(target["correct_answer"])
            for idx, opt in enumerate(options):
                if normalize_text(opt) == norm:
                    correct_idx = idx
                    break

        db_question_id = str(uuid.uuid4())
        cursor.execute(
            """
            INSERT INTO questions (id, text, options, correct_index, topic, difficulty, class_id, explanation)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                db_question_id,
                target["text"],
                json.dumps(options, ensure_ascii=False),
                correct_idx,
                target.get("topic") or "集合论",
                (target.get("difficulty") or "medium"),
                test_row["class_id"],
                target.get("explanation"),
            ),
        )

        # 检查是否已存在于错题本中
        cursor.execute(
            """
            SELECT id FROM mistake_notebook
            WHERE student_id = ? AND question_id = ?
            """,
            (student_pk, db_question_id),
        )
        if cursor.fetchone():
            return {"message": "该错题已在错题本中"}

        # 添加到错题本
        cursor.execute(
            """
            INSERT INTO mistake_notebook (id, student_id, question_id, source)
            VALUES (?, ?, ?, ?)
            """,
            (str(uuid.uuid4()), student_pk, db_question_id, "test"),
        )

        conn.commit()
        return {"message": "已加入错题本"}
    finally:
        conn.close()
