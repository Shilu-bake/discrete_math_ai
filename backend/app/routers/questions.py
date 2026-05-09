from fastapi import APIRouter, HTTPException
from typing import List
from ..models import Question, QuestionCreate, QuestionUpdate
import sqlite3
from ..config import settings
import uuid
from datetime import datetime
import json


router = APIRouter()


def get_db_connection():
    conn = sqlite3.connect(settings.database_url.replace("sqlite:///", ""))
    conn.row_factory = sqlite3.Row
    return conn


def ensure_question_columns(cursor):
    cursor.execute("PRAGMA table_info(questions)")
    columns = {row[1] for row in cursor.fetchall()}
    if "class_id" not in columns:
        cursor.execute("ALTER TABLE questions ADD COLUMN class_id TEXT")
    if "explanation" not in columns:
        cursor.execute("ALTER TABLE questions ADD COLUMN explanation TEXT")


def parse_question(row: sqlite3.Row) -> dict:
    question_dict = dict(row)
    if isinstance(question_dict.get('options'), str):
        question_dict['options'] = json.loads(question_dict['options'])
    return question_dict


@router.get("/", response_model=List[Question])
async def get_questions(class_id: str = None, topic: str = None, difficulty: str = None, limit: int = 100):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        ensure_question_columns(cursor)
        
        query = "SELECT * FROM questions WHERE 1=1"
        params = []

        if class_id:
            query += " AND class_id = ?"
            params.append(class_id)
        
        if topic:
            query += " AND topic = ?"
            params.append(topic)
        
        if difficulty:
            query += " AND difficulty = ?"
            params.append(difficulty)
        
        query += " ORDER BY created_at DESC LIMIT ?"
        params.append(limit)
        
        cursor.execute(query, params)
        rows = cursor.fetchall()
        
        return [Question(**parse_question(row)) for row in rows]
    
    finally:
        conn.close()


@router.get("/{question_id}", response_model=Question)
async def get_question(question_id: str):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        ensure_question_columns(cursor)
        cursor.execute("SELECT * FROM questions WHERE id = ?", (question_id,))
        row = cursor.fetchone()
        
        if not row:
            raise HTTPException(status_code=404, detail="题目不存在")
        
        return Question(**parse_question(row))
    
    finally:
        conn.close()


@router.get("/topic/{topic}", response_model=List[Question])
async def get_questions_by_topic(topic: str, limit: int = 20):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        ensure_question_columns(cursor)
        cursor.execute("""
            SELECT * FROM questions 
            WHERE topic = ? 
            ORDER BY created_at DESC 
            LIMIT ?
        """, (topic, limit))
        
        rows = cursor.fetchall()
        return [Question(**parse_question(row)) for row in rows]
    
    finally:
        conn.close()


@router.get("/random/{topic}", response_model=Question)
async def get_random_question(topic: str):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        ensure_question_columns(cursor)
        cursor.execute("""
            SELECT * FROM questions 
            WHERE topic = ? 
            ORDER BY RANDOM() 
            LIMIT 1
        """, (topic,))
        
        row = cursor.fetchone()
        
        if not row:
            raise HTTPException(status_code=404, detail="该主题下没有题目")
        
        return Question(**parse_question(row))
    
    finally:
        conn.close()


@router.post("/", response_model=Question)
async def create_question(question: QuestionCreate):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        ensure_question_columns(cursor)
        question_id = str(uuid.uuid4())
        
        options_json = json.dumps(question.options)
        
        cursor.execute("""
            INSERT INTO questions (id, text, options, correct_index, topic, difficulty, class_id, explanation)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """, (question_id, question.text, options_json, question.correct_index, 
              question.topic, question.difficulty.value, question.class_id, question.explanation))
        
        conn.commit()
        
        cursor.execute("SELECT * FROM questions WHERE id = ?", (question_id,))
        row = cursor.fetchone()
        
        return Question(**parse_question(row))
    
    finally:
        conn.close()


@router.post("/bulk", response_model=List[Question])
async def create_questions_bulk(items: List[QuestionCreate]):
    if len(items) == 0:
        raise HTTPException(status_code=400, detail="题目列表不能为空")
    if len(items) > 200:
        raise HTTPException(status_code=400, detail="单次最多导入 200 道题目")

    conn = get_db_connection()
    created: List[Question] = []

    try:
        cursor = conn.cursor()
        ensure_question_columns(cursor)
        for question in items:
            question_id = str(uuid.uuid4())
            options_json = json.dumps(question.options)
            cursor.execute("""
                INSERT INTO questions (id, text, options, correct_index, topic, difficulty, class_id, explanation)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """, (
                question_id,
                question.text,
                options_json,
                question.correct_index,
                question.topic,
                question.difficulty.value,
                question.class_id,
                question.explanation,
            ))
            cursor.execute("SELECT * FROM questions WHERE id = ?", (question_id,))
            row = cursor.fetchone()
            created.append(Question(**parse_question(row)))

        conn.commit()
        return created

    finally:
        conn.close()


@router.put("/{question_id}", response_model=Question)
async def update_question(question_id: str, question: QuestionUpdate):
    conn = get_db_connection()

    try:
        cursor = conn.cursor()
        ensure_question_columns(cursor)
        update_fields = []
        params = []
        update_data = {k: v for k, v in question.model_dump(exclude_unset=True).items() if v is not None}
        if not update_data:
            raise HTTPException(status_code=400, detail="没有提供更新数据")
        
        if 'options' in update_data:
            update_data['options'] = json.dumps(update_data['options'])
        
        if 'difficulty' in update_data:
            update_data['difficulty'] = update_data['difficulty'].value
        
        set_clause = ", ".join([f"{key} = ?" for key in update_data.keys()])
        values = list(update_data.values())
        
        cursor.execute(
            f"UPDATE questions SET {set_clause}, updated_at = ? WHERE id = ?",
            values + [datetime.now(), question_id],
        )
        
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="题目不存在")
        
        conn.commit()
        
        cursor.execute("SELECT * FROM questions WHERE id = ?", (question_id,))
        row = cursor.fetchone()
        
        return Question(**parse_question(row))
    
    finally:
        conn.close()


@router.delete("/{question_id}")
async def delete_question(question_id: str):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        cursor.execute("DELETE FROM questions WHERE id = ?", (question_id,))
        
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="题目不存在")
        
        conn.commit()
        return {"message": "题目删除成功"}
    
    finally:
        conn.close()
