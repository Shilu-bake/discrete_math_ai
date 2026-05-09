from fastapi import APIRouter, HTTPException
from typing import List
from ..models import TeacherQuestion, TeacherQuestionCreate, TeacherQuestionUpdate, TeacherQuestionDetail
import sqlite3
from ..config import settings
import uuid
from datetime import datetime


router = APIRouter()


def get_db_connection():
    conn = sqlite3.connect(settings.database_url.replace("sqlite:///", ""))
    conn.row_factory = sqlite3.Row
    return conn


@router.get("/", response_model=List[TeacherQuestionDetail])
async def get_teacher_questions(status: str = None, limit: int = 100):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        
        query = """
            SELECT tq.*, s.id as student_id, u.name as student_name, u.avatar as student_avatar
            FROM teacher_questions tq
            JOIN students s ON tq.student_id = s.id
            JOIN users u ON s.user_id = u.id
            WHERE 1=1
        """
        params = []
        
        if status:
            query += " AND tq.status = ?"
            params.append(status)
        
        query += " ORDER BY tq.created_at DESC LIMIT ?"
        params.append(limit)
        
        cursor.execute(query, params)
        rows = cursor.fetchall()
        
        questions = []
        for row in rows:
            question_dict = dict(row)
            question_dict['student_name'] = question_dict.pop('student_name')
            question_dict['student_avatar'] = question_dict.pop('student_avatar')
            questions.append(TeacherQuestionDetail(**question_dict))
        
        return questions
    
    finally:
        conn.close()


@router.get("/{question_id}", response_model=TeacherQuestionDetail)
async def get_teacher_question(question_id: str):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        cursor.execute("""
            SELECT tq.*, s.id as student_id, u.name as student_name, u.avatar as student_avatar
            FROM teacher_questions tq
            JOIN students s ON tq.student_id = s.id
            JOIN users u ON s.user_id = u.id
            WHERE tq.id = ?
        """, (question_id,))
        
        row = cursor.fetchone()
        
        if not row:
            raise HTTPException(status_code=404, detail="问题不存在")
        
        question_dict = dict(row)
        question_dict['student_name'] = question_dict.pop('student_name')
        question_dict['student_avatar'] = question_dict.pop('student_avatar')
        
        return TeacherQuestionDetail(**question_dict)
    
    finally:
        conn.close()


@router.get("/student/{student_id}", response_model=List[TeacherQuestionDetail])
async def get_student_questions(student_id: str, limit: int = 50):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        
        # 支持通过学生表ID或学号查询
        actual_student_id = student_id
        # 先尝试通过学生表ID查询
        cursor.execute("SELECT id FROM students WHERE id = ?", (student_id,))
        if not cursor.fetchone():
            # 如果没找到，尝试通过学号查询
            cursor.execute("SELECT id FROM students WHERE student_id = ?", (student_id,))
            result = cursor.fetchone()
            if result:
                actual_student_id = result['id']
            else:
                return []
        
        cursor.execute("""
            SELECT tq.*, s.id as student_id, u.name as student_name, u.avatar as student_avatar
            FROM teacher_questions tq
            JOIN students s ON tq.student_id = s.id
            JOIN users u ON s.user_id = u.id
            WHERE tq.student_id = ?
            ORDER BY tq.created_at DESC
            LIMIT ?
        """, (actual_student_id, limit))
        
        rows = cursor.fetchall()
        
        questions = []
        for row in rows:
            question_dict = dict(row)
            question_dict['student_name'] = question_dict.pop('student_name')
            question_dict['student_avatar'] = question_dict.pop('student_avatar')
            questions.append(TeacherQuestionDetail(**question_dict))
        
        return questions
    
    finally:
        conn.close()


@router.post("/", response_model=TeacherQuestion)
async def create_teacher_question(question: TeacherQuestionCreate):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        
        # 支持通过学生表ID或学号查询学生
        student_row = None
        # 先尝试通过学生表ID查询
        cursor.execute("SELECT * FROM students WHERE id = ?", (question.student_id,))
        student_row = cursor.fetchone()
        
        # 如果没找到，尝试通过学号查询
        if not student_row:
            cursor.execute("SELECT * FROM students WHERE student_id = ?", (question.student_id,))
            student_row = cursor.fetchone()
        
        if not student_row:
            raise HTTPException(status_code=404, detail="学生不存在")
        
        # 使用学生表的实际ID
        actual_student_id = student_row['id']
        
        question_id = str(uuid.uuid4())
        
        now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        cursor.execute("""
            INSERT INTO teacher_questions (id, student_id, text, status, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
        """, (question_id, actual_student_id, question.text, 'pending', now, now))

        # 同步写入问答历史（人工问答）
        qa_id = str(uuid.uuid4())
        cursor.execute(
            """
            INSERT INTO qa_history (id, student_id, mode, question_text, answer_text, related_id, created_at, updated_at)
            VALUES (?, ?, 'teacher', ?, NULL, ?, ?, ?)
            """,
            (qa_id, actual_student_id, question.text, question_id, now, now),
        )
        
        conn.commit()
        
        cursor.execute("SELECT * FROM teacher_questions WHERE id = ?", (question_id,))
        row = cursor.fetchone()
        
        return TeacherQuestion(**dict(row))
    
    finally:
        conn.close()


@router.put("/{question_id}", response_model=TeacherQuestion)
async def update_teacher_question(question_id: str, question: TeacherQuestionUpdate):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        
        update_data = {k: v for k, v in question.model_dump(exclude_unset=True).items() if v is not None}
        if not update_data:
            raise HTTPException(status_code=400, detail="没有提供更新数据")
        
        if 'reply' in update_data:
            update_data['reply_timestamp'] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
            update_data['status'] = 'replied'
        
        if 'status' in update_data:
            # 如果是字符串就直接使用，否则转换为字符串
            update_data['status'] = str(update_data['status'])
        
        # 将 updated_at 也加入 update_data
        update_data['updated_at'] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        
        set_clause = ", ".join([f"{key} = ?" for key in update_data.keys()])
        values = list(update_data.values()) + [question_id]
        
        cursor.execute(f"UPDATE teacher_questions SET {set_clause} WHERE id = ?", 
                      values)
        
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="问题不存在")
        
        conn.commit()

        # 如果老师回复了，同步更新问答历史
        if 'reply' in update_data:
            cursor.execute(
                """
                UPDATE qa_history
                SET answer_text = ?, updated_at = ?
                WHERE mode = 'teacher' AND related_id = ?
                """,
                (update_data.get('reply'), datetime.now().strftime("%Y-%m-%d %H:%M:%S"), question_id),
            )
            conn.commit()
        
        cursor.execute("SELECT * FROM teacher_questions WHERE id = ?", (question_id,))
        row = cursor.fetchone()
        
        return TeacherQuestion(**dict(row))
    
    finally:
        conn.close()


@router.delete("/{question_id}")
async def delete_teacher_question(question_id: str):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        cursor.execute("DELETE FROM teacher_questions WHERE id = ?", (question_id,))
        
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="问题不存在")
        
        conn.commit()
        return {"message": "问题删除成功"}
    
    finally:
        conn.close()


@router.get("/stats/pending")
async def get_pending_questions_count():
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT COUNT(*) as count FROM teacher_questions WHERE status = 'pending'")
        result = cursor.fetchone()
        
        return {"pending_count": result['count']}
    
    finally:
        conn.close()
