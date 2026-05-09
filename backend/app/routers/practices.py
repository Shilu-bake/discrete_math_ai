from fastapi import APIRouter, HTTPException
from typing import Optional, Dict, List
from ..models import StudentPractice, StudentPracticeCreate, PracticeResult
import sqlite3
from ..config import settings
import uuid
from datetime import datetime, timedelta


router = APIRouter()


def get_db_connection():
    conn = sqlite3.connect(settings.database_url.replace("sqlite:///", ""))
    conn.row_factory = sqlite3.Row
    return conn


def _resolve_student_pk(cursor: sqlite3.Cursor, student_number: str) -> str:
    cursor.execute(
        "SELECT id FROM students WHERE student_id = ?",
        (student_number,),
    )
    row = cursor.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="学生不存在")
    return row["id"]


def _get_latest_question_status(cursor: sqlite3.Cursor, student_pk: str) -> Dict[str, bool]:
    """Return latest correctness per question_id for a student.

    Result: {question_id: is_correct}
    """
    cursor.execute(
        """
        SELECT question_id, is_correct
        FROM student_practices
        WHERE student_id = ?
        ORDER BY timestamp DESC
        """,
        (student_pk,),
    )
    rows = cursor.fetchall()

    latest: Dict[str, bool] = {}
    for row in rows:
        qid = row["question_id"]
        if qid in latest:
            continue
        latest[qid] = bool(row["is_correct"])

    return latest


@router.get("/latest-status/{student_number}")
async def get_latest_status(student_number: str, topic: Optional[str] = None):
    """Get persisted practice status for wrong-question review and progress.

    - mistakeIds: questions whose latest attempt is incorrect
    - completedIds: questions whose latest attempt is correct
    If topic is provided, filter by question.topic.
    """
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        student_pk = _resolve_student_pk(cursor, student_number)

        latest = _get_latest_question_status(cursor, student_pk)
        if not latest:
            return {"mistakeIds": [], "completedIds": []}

        if topic:
            qids = list(latest.keys())
            placeholders = ",".join(["?"] * len(qids))
            cursor.execute(
                f"SELECT id FROM questions WHERE topic = ? AND id IN ({placeholders})",
                (topic, *qids),
            )
            allowed = {row["id"] for row in cursor.fetchall()}
        else:
            allowed = None

        mistake_ids: List[str] = []
        completed_ids: List[str] = []
        for qid, is_correct in latest.items():
            if allowed is not None and qid not in allowed:
                continue
            if is_correct:
                completed_ids.append(qid)
            else:
                mistake_ids.append(qid)

        return {"mistakeIds": mistake_ids, "completedIds": completed_ids}

    finally:
        conn.close()


@router.get("/progress-by-topic/{student_number}")
async def get_progress_by_topic(student_number: str):
    """Return per-topic progress computed from latest correctness per question.

    Result: { topic: { completed: int, total: int, progress: int } }
    """
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        student_pk = _resolve_student_pk(cursor, student_number)

        latest = _get_latest_question_status(cursor, student_pk)
        if not latest:
            cursor.execute("SELECT topic, COUNT(*) as total FROM questions GROUP BY topic")
            totals = cursor.fetchall()
            return {
                row["topic"]: {"completed": 0, "total": int(row["total"]), "progress": 0}
                for row in totals
            }

        cursor.execute("SELECT id, topic FROM questions")
        q_rows = cursor.fetchall()

        total_by_topic: Dict[str, int] = {}
        completed_by_topic: Dict[str, int] = {}

        for row in q_rows:
            topic = row["topic"]
            qid = row["id"]
            total_by_topic[topic] = total_by_topic.get(topic, 0) + 1
            is_correct = latest.get(qid)
            if is_correct is True:
                completed_by_topic[topic] = completed_by_topic.get(topic, 0) + 1

        result: Dict[str, Dict[str, int]] = {}
        for topic, total in total_by_topic.items():
            completed = completed_by_topic.get(topic, 0)
            progress = int(round((completed / total) * 100)) if total else 0
            result[topic] = {"completed": completed, "total": total, "progress": progress}

        return result

    finally:
        conn.close()


@router.get("/student/{student_id}", response_model=List[StudentPractice])
async def get_student_practices(student_id: str, limit: int = 50):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        cursor.execute("""
            SELECT * FROM student_practices 
            WHERE student_id = ? 
            ORDER BY timestamp DESC 
            LIMIT ?
        """, (student_id, limit))
        
        rows = cursor.fetchall()
        return [StudentPractice(**dict(row)) for row in rows]
    
    finally:
        conn.close()


@router.post("/submit-by-number", response_model=PracticeResult)
async def submit_answer_by_number(request: dict):
    """按学号提交答案并累计练习/正确率。

    request:
      - studentNumber: str  # students.student_id
      - questionId: str
      - selectedIndex: int
    """
    student_number = request.get("studentNumber")
    question_id = request.get("questionId")
    selected_index = request.get("selectedIndex")

    if not student_number or not question_id or selected_index is None:
        raise HTTPException(status_code=400, detail="缺少必要参数")
    if not isinstance(selected_index, int):
        raise HTTPException(status_code=400, detail="selectedIndex 必须为整数")

    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        student_pk = _resolve_student_pk(cursor, str(student_number))

        cursor.execute("SELECT * FROM questions WHERE id = ?", (question_id,))
        question_row = cursor.fetchone()
        if not question_row:
            raise HTTPException(status_code=404, detail="题目不存在")

        import json

        options = json.loads(question_row["options"])
        correct_index = question_row["correct_index"]

        is_correct = selected_index == correct_index
        correct_answer = options[correct_index]

        # 检查是否已存在相同 student_id + question_id 的记录
        cursor.execute(
            """
            SELECT id FROM student_practices
            WHERE student_id = ? AND question_id = ?
            """,
            (student_pk, question_id),
        )
        existing = cursor.fetchone()

        now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

        if existing:
            # 更新已有记录
            cursor.execute(
                """
                UPDATE student_practices
                SET selected_index = ?, is_correct = ?, timestamp = ?
                WHERE id = ?
                """,
                (selected_index, is_correct, now, existing["id"]),
            )
        else:
            # 插入新记录
            practice_id = str(uuid.uuid4())
            cursor.execute(
                """
                INSERT INTO student_practices (id, student_id, question_id, selected_index, is_correct, timestamp)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (practice_id, student_pk, question_id, selected_index, is_correct, now),
            )

        cursor.execute(
            """
            UPDATE students
            SET practice_count = practice_count + 1,
                accuracy = (
                    SELECT CAST(SUM(CASE WHEN is_correct = 1 THEN 1 ELSE 0 END) AS REAL)
                           / NULLIF(COUNT(*), 0)
                    FROM student_practices
                    WHERE student_id = ?
                )
            WHERE id = ?
            """,
            (student_pk, student_pk),
        )

        conn.commit()

        explanation = "回答正确！继续保持！" if is_correct else f"回答错误。正确答案是：{correct_answer}"
        return PracticeResult(
            is_correct=is_correct,
            correct_answer=correct_answer,
            explanation=explanation,
        )

    finally:
        conn.close()


@router.get("/accuracy-by-topic/{student_number}")
async def get_accuracy_by_topic(student_number: str):
    """按学号返回各知识点累计正确率（用于前端展示）。"""
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        student_pk = _resolve_student_pk(cursor, student_number)

        cursor.execute(
            """
            SELECT q.topic as topic,
                   SUM(CASE WHEN sp.is_correct = 1 THEN 1 ELSE 0 END) as correct,
                   COUNT(*) as total
            FROM student_practices sp
            JOIN questions q ON q.id = sp.question_id
            WHERE sp.student_id = ?
            GROUP BY q.topic
            """,
            (student_pk,),
        )
        rows = cursor.fetchall()
        return {row["topic"]: {"correct": row["correct"] or 0, "total": row["total"] or 0} for row in rows}

    finally:
        conn.close()


@router.post("/", response_model=StudentPractice)
async def create_student_practice(practice: StudentPracticeCreate):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        
        cursor.execute("SELECT * FROM questions WHERE id = ?", (practice.question_id,))
        question_row = cursor.fetchone()
        
        if not question_row:
            raise HTTPException(status_code=404, detail="题目不存在")
        
        import json
        options = json.loads(question_row['options'])
        correct_index = question_row['correct_index']
        
        is_correct = (practice.selected_index == correct_index)
        
        practice_id = str(uuid.uuid4())
        
        cursor.execute("""
            INSERT INTO student_practices (id, student_id, question_id, selected_index, is_correct)
            VALUES (?, ?, ?, ?, ?)
        """, (practice_id, practice.student_id, practice.question_id, 
              practice.selected_index, is_correct))
        
        conn.commit()
        
        cursor.execute("SELECT * FROM student_practices WHERE id = ?", (practice_id,))
        row = cursor.fetchone()
        
        cursor.execute("""
            UPDATE students 
            SET practice_count = practice_count + 1,
                questions_asked = questions_asked + 1,
                accuracy = (
                    SELECT CAST(COUNT(*) AS REAL) / (SELECT COUNT(*) FROM student_practices WHERE student_id = ?)
                    FROM student_practices 
                    WHERE student_id = ? AND is_correct = 1
                )
            WHERE id = ?
        """, (practice.student_id, practice.student_id, practice.student_id))
        
        conn.commit()
        
        return StudentPractice(**dict(row))
    
    finally:
        conn.close()


@router.post("/submit", response_model=PracticeResult)
async def submit_answer(student_id: str, question_id: str, selected_index: int):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        
        cursor.execute("SELECT * FROM questions WHERE id = ?", (question_id,))
        question_row = cursor.fetchone()
        
        if not question_row:
            raise HTTPException(status_code=404, detail="题目不存在")
        
        import json
        options = json.loads(question_row['options'])
        correct_index = question_row['correct_index']
        
        is_correct = (selected_index == correct_index)
        correct_answer = options[correct_index]
        
        practice_id = str(uuid.uuid4())
        
        cursor.execute("""
            INSERT INTO student_practices (id, student_id, question_id, selected_index, is_correct)
            VALUES (?, ?, ?, ?, ?)
        """, (practice_id, student_id, question_id, selected_index, is_correct))
        
        conn.commit()
        
        cursor.execute("""
            UPDATE students 
            SET practice_count = practice_count + 1,
                accuracy = (
                    SELECT CAST(COUNT(*) AS REAL) / (SELECT COUNT(*) FROM student_practices WHERE student_id = ?)
                    FROM student_practices 
                    WHERE student_id = ? AND is_correct = 1
                )
            WHERE id = ?
        """, (student_id, student_id, student_id))
        
        conn.commit()
        
        explanation = None
        if is_correct:
            explanation = "回答正确！继续保持！"
        else:
            explanation = f"回答错误。正确答案是：{correct_answer}"
        
        return PracticeResult(
            is_correct=is_correct,
            correct_answer=correct_answer,
            explanation=explanation
        )
    
    finally:
        conn.close()


@router.get("/stats/{student_id}")
async def get_student_practice_stats(student_id: str):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        
        cursor.execute("""
            SELECT 
                COUNT(*) as total_practices,
                SUM(CASE WHEN is_correct = 1 THEN 1 ELSE 0 END) as correct_count,
                AVG(CASE WHEN is_correct = 1 THEN 1.0 ELSE 0.0 END) as accuracy
            FROM student_practices 
            WHERE student_id = ?
        """, (student_id,))
        
        stats = cursor.fetchone()
        
        return {
            "total_practices": stats['total_practices'] or 0,
            "correct_count": stats['correct_count'] or 0,
            "accuracy": round((stats['accuracy'] or 0) * 100, 2)
        }
    
    finally:
        conn.close()


@router.delete("/{practice_id}")
async def delete_student_practice(practice_id: str):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        cursor.execute("DELETE FROM student_practices WHERE id = ?", (practice_id,))
        
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="练习记录不存在")
        
        conn.commit()
        return {"message": "练习记录删除成功"}
    
    finally:
        conn.close()


@router.get("/learning-progress/{class_id}")
async def get_learning_progress(class_id: str, period: str = "week", student_id: Optional[str] = None):
    """获取班级学生学习进度数据（习题完成数 + 问答次数），按时间维度聚合。

    period: week | month | semester
    student_id: 可选，筛选特定学生（students.id），不传则返回班级全部学生列表
    """
    if period not in ("week", "month", "semester"):
        raise HTTPException(status_code=400, detail="period 只能是 week/month/semester")

    conn = get_db_connection()
    try:
        cursor = conn.cursor()

        # Get students in this class
        cursor.execute(
            "SELECT s.id, s.student_id, u.name FROM students s JOIN users u ON u.id = s.user_id WHERE s.class_id = ?",
            (class_id,),
        )
        students = cursor.fetchall()
        if not students:
            return {"students": [], "labels": [], "data": {}}

        student_list = [{"id": r["id"], "student_number": r["student_id"], "name": r["name"]} for r in students]

        # Determine date range and labels
        now = datetime.now()
        if period == "week":
            # Monday of this week
            start = now - timedelta(days=now.weekday())
            start = start.replace(hour=0, minute=0, second=0, microsecond=0)
            labels = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]
            # date format for grouping: YYYY-MM-DD
            date_fmt = "%Y-%m-%d"
            # generate label->date mapping
            label_dates = [(start + timedelta(days=i)).strftime(date_fmt) for i in range(7)]
            start_str = start.strftime("%Y-%m-%d %H:%M:%S")
        elif period == "month":
            start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
            date_fmt = "%Y-%m-%d"
            # last day of month
            if now.month == 12:
                end = now.replace(year=now.year + 1, month=1, day=1) - timedelta(days=1)
            else:
                end = now.replace(month=now.month + 1, day=1) - timedelta(days=1)
            num_days = end.day
            labels = [f"{start.month}/{d}" for d in range(1, num_days + 1)]
            label_dates = [(start + timedelta(days=i)).strftime(date_fmt) for i in range(num_days)]
            start_str = start.strftime("%Y-%m-%d %H:%M:%S")
        else:  # semester
            # Approximate: from September of current academic year
            year = now.year
            if now.month < 9:
                year -= 1
            start = datetime(year, 9, 1)
            # Semester months: Sep, Oct, Nov, Dec, Jan, Feb, Mar, Apr, May, Jun, Jul, Aug
            semester_months = []
            y = year
            for m in range(9, 13):
                semester_months.append((y, m))
            y = year + 1
            for m in range(1, min(now.month + 2, 13)):
                semester_months.append((y, m))
            labels = [f"{m}月" for _, m in semester_months]
            date_fmt = "%Y-%m"
            label_dates = [f"{y}-{m:02d}" for y, m in semester_months]
            start_str = start.strftime("%Y-%m-%d %H:%M:%S")

        # Filter by student_id if provided
        target_student_pks = [s["id"] for s in student_list]
        if student_id:
            target_student_pks = [student_id]

        # Build result per student
        data: Dict[str, List[Dict[str, int]]] = {}
        for spk in target_student_pks:
            # Practice counts by time bucket
            cursor.execute(
                f"""
                SELECT strftime('{date_fmt}', timestamp) as dt, COUNT(*) as cnt
                FROM student_practices
                WHERE student_id = ? AND timestamp >= ?
                GROUP BY dt
                """,
                (spk, start_str),
            )
            practice_rows = cursor.fetchall()
            practice_map = {r["dt"]: r["cnt"] for r in practice_rows}

            # QA counts by time bucket
            cursor.execute(
                f"""
                SELECT strftime('{date_fmt}', created_at) as dt, COUNT(*) as cnt
                FROM qa_history
                WHERE student_id = ? AND created_at >= ?
                GROUP BY dt
                """,
                (spk, start_str),
            )
            qa_rows = cursor.fetchall()
            qa_map = {r["dt"]: r["cnt"] for r in qa_rows}

            # Build time series aligned to labels
            series = []
            for i, label in enumerate(labels):
                if period in ("week", "month"):
                    dt_key = label_dates[i] if i < len(label_dates) else ""
                else:
                    dt_key = label_dates[i] if i < len(label_dates) else ""
                series.append({
                    "label": label,
                    "practice_count": practice_map.get(dt_key, 0),
                    "qa_count": qa_map.get(dt_key, 0),
                })
            data[spk] = series

        return {
            "students": student_list,
            "labels": labels,
            "data": data,
        }

    finally:
        conn.close()
