from fastapi import APIRouter, HTTPException
from typing import List
from ..models import Class, ClassCreate, ClassUpdate, ClassDetail, Student, User
import sqlite3
from ..config import settings
import uuid
from datetime import datetime


router = APIRouter()


def get_db_connection():
    conn = sqlite3.connect(settings.database_url.replace("sqlite:///", ""))
    conn.row_factory = sqlite3.Row
    return conn


def ensure_class_columns(cursor):
    cursor.execute("PRAGMA table_info(classes)")
    columns = {row[1] for row in cursor.fetchall()}
    if "semester" not in columns:
        cursor.execute("ALTER TABLE classes ADD COLUMN semester TEXT")
    if "class_code" not in columns:
        cursor.execute("ALTER TABLE classes ADD COLUMN class_code TEXT")


@router.get("/", response_model=List[Class])
async def get_classes(teacher_id: str = None):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        ensure_class_columns(cursor)
        
        if teacher_id:
            # 查询该教师直接管理或共同管理的所有班级
            cursor.execute("""
                SELECT DISTINCT c.* FROM classes c
                LEFT JOIN class_teachers ct ON c.id = ct.class_id
                WHERE c.teacher_id = ? OR ct.teacher_id = ?
            """, (teacher_id, teacher_id))
        else:
            cursor.execute("SELECT * FROM classes")
        rows = cursor.fetchall()
        
        classes = []
        for row in rows:
            class_dict = dict(row)
            cursor.execute("SELECT COUNT(*) FROM students WHERE class_id = ?", (row['id'],))
            count = cursor.fetchone()[0]
            class_dict['student_count'] = count
            
            cursor.execute("""
                SELECT AVG(accuracy) FROM students WHERE class_id = ?
            """, (row['id'],))
            avg_accuracy = cursor.fetchone()[0] or 0.0
            class_dict['average_score'] = avg_accuracy * 100
            
            classes.append(Class(**class_dict))
        
        return classes
    
    finally:
        conn.close()


@router.get("/{class_id}", response_model=ClassDetail)
async def get_class(class_id: str):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        ensure_class_columns(cursor)
        cursor.execute("SELECT * FROM classes WHERE id = ?", (class_id,))
        row = cursor.fetchone()
        
        if not row:
            raise HTTPException(status_code=404, detail="班级不存在")
        
        class_dict = dict(row)
        
        cursor.execute("""
            SELECT COUNT(*) FROM students WHERE class_id = ?
        """, (class_id,))
        count = cursor.fetchone()[0]
        class_dict['student_count'] = count
        
        cursor.execute("""
            SELECT AVG(accuracy) FROM students WHERE class_id = ?
        """, (class_id,))
        avg_accuracy = cursor.fetchone()[0] or 0.0
        class_dict['average_score'] = avg_accuracy * 100
        
        cursor.execute("""
            SELECT s.*, u.name, u.email, u.role, u.avatar
            FROM students s
            JOIN users u ON s.user_id = u.id
            WHERE s.class_id = ?
        """, (class_id,))
        student_rows = cursor.fetchall()
        
        students = []
        for student_row in student_rows:
            student_dict = dict(student_row)
            user_data = {
                'id': student_dict['user_id'],
                'name': student_dict.pop('name'),
                'email': student_dict.pop('email'),
                'role': student_dict.pop('role'),
                'avatar': student_dict.pop('avatar'),
                'created_at': datetime.now(),
                'updated_at': datetime.now()
            }
            student_dict['user'] = User(**user_data)
            students.append(Student(**student_dict))
        
        class_dict['students'] = students
        
        return ClassDetail(**class_dict)
    
    finally:
        conn.close()


@router.post("/", response_model=Class)
async def create_class(class_data: ClassCreate):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        ensure_class_columns(cursor)
        
        # 检查同一教师下是否已存在同名班级
        cursor.execute(
            "SELECT * FROM classes WHERE teacher_id = ? AND name = ?",
            (class_data.teacher_id, class_data.name)
        )
        existing_class = cursor.fetchone()
        
        if existing_class:
            raise HTTPException(status_code=400, detail="该教师下已存在同名班级")
        
        class_id = str(uuid.uuid4())
        
        import random
        import string
        chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
        invite_code = ''.join(random.choice(chars) for _ in range(6))
        
        cursor.execute("""
            INSERT INTO classes (id, name, teacher_id, invite_code, semester, class_code)
            VALUES (?, ?, ?, ?, ?, ?)
        """, (
            class_id,
            class_data.name,
            class_data.teacher_id,
            invite_code,
            class_data.semester,
            class_data.class_code,
        ))
        
        conn.commit()
        
        cursor.execute("SELECT * FROM classes WHERE id = ?", (class_id,))
        row = cursor.fetchone()
        
        class_dict = dict(row)
        class_dict['student_count'] = 0
        class_dict['average_score'] = 0.0
        
        return Class(**class_dict)
    
    finally:
        conn.close()


@router.put("/{class_id}", response_model=Class)
async def update_class(class_id: str, class_data: ClassUpdate):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        ensure_class_columns(cursor)
        
        update_data = {k: v for k, v in class_data.model_dump(exclude_unset=True).items() if v is not None}
        if not update_data:
            raise HTTPException(status_code=400, detail="没有提供更新数据")
        
        set_clause = ", ".join([f"{key} = ?" for key in update_data.keys()])
        values = list(update_data.values())
        
        cursor.execute(
            f"UPDATE classes SET {set_clause}, updated_at = ? WHERE id = ?",
            values + [datetime.now(), class_id],
        )
        
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="班级不存在")
        
        conn.commit()
        
        cursor.execute("SELECT * FROM classes WHERE id = ?", (class_id,))
        row = cursor.fetchone()
        
        class_dict = dict(row)
        cursor.execute("SELECT COUNT(*) FROM students WHERE class_id = ?", (class_id,))
        count = cursor.fetchone()[0]
        class_dict['student_count'] = count
        
        cursor.execute("""
            SELECT AVG(accuracy) FROM students WHERE class_id = ?
        """, (class_id,))
        avg_accuracy = cursor.fetchone()[0] or 0.0
        class_dict['average_score'] = avg_accuracy * 100
        
        return Class(**class_dict)
    
    finally:
        conn.close()


@router.delete("/{class_id}")
async def delete_class(class_id: str):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        cursor.execute("DELETE FROM classes WHERE id = ?", (class_id,))
        
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="班级不存在")
        
        conn.commit()
        return {"message": "班级删除成功"}
    
    finally:
        conn.close()


@router.post("/join/{invite_code}")
async def join_class(invite_code: str, user_id: str):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM classes WHERE invite_code = ?", (invite_code,))
        class_row = cursor.fetchone()
        
        if not class_row:
            raise HTTPException(status_code=404, detail="邀请码无效")
        
        class_id = class_row['id']
        
        cursor.execute("SELECT * FROM students WHERE user_id = ?", (user_id,))
        student_row = cursor.fetchone()
        
        if not student_row:
            raise HTTPException(status_code=404, detail="学生不存在")
        
        cursor.execute("""
            UPDATE students SET class_id = ? WHERE user_id = ?
        """, (class_id, user_id))

        conn.commit()
        return {"message": "加入班级成功"}

    finally:
        conn.close()


@router.put("/{class_id}/assign-teacher")
async def assign_teacher_to_class(class_id: str, request: dict):
    """管理员将班级分配给教师"""
    teacher_id = request.get("teacher_id")

    if not teacher_id:
        raise HTTPException(status_code=400, detail="缺少 teacher_id 参数")

    conn = get_db_connection()
    try:
        cursor = conn.cursor()

        # 检查班级是否存在
        cursor.execute("SELECT * FROM classes WHERE id = ?", (class_id,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail="班级不存在")

        # 检查教师是否存在且为教师角色
        cursor.execute("SELECT * FROM users WHERE id = ? AND role = 'teacher'", (teacher_id,))
        if not cursor.fetchone():
            raise HTTPException(status_code=400, detail="教师不存在或角色不正确")

        # 更新班级的 teacher_id
        cursor.execute("""
            UPDATE classes
            SET teacher_id = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        """, (teacher_id, class_id))

        conn.commit()
        return {"message": "班级分配成功", "class_id": class_id, "teacher_id": teacher_id}

    finally:
        conn.close()


@router.post("/{class_id}/co-teachers")
async def add_co_teacher(class_id: str, request: dict):
    """为班级添加共同管理教师"""
    teacher_id = request.get("teacher_id")
    added_by = request.get("added_by")

    if not teacher_id:
        raise HTTPException(status_code=400, detail="缺少 teacher_id 参数")

    conn = get_db_connection()
    try:
        cursor = conn.cursor()

        # 检查班级是否存在
        cursor.execute("SELECT * FROM classes WHERE id = ?", (class_id,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail="班级不存在")

        # 检查教师是否存在且为教师角色
        cursor.execute("SELECT * FROM users WHERE id = ? AND role = 'teacher'", (teacher_id,))
        if not cursor.fetchone():
            raise HTTPException(status_code=400, detail="教师不存在或角色不正确")

        # 检查是否已经是该班级的教师
        cursor.execute("""
            SELECT * FROM class_teachers
            WHERE class_id = ? AND teacher_id = ?
        """, (class_id, teacher_id))
        if cursor.fetchone():
            raise HTTPException(status_code=400, detail="该教师已经是班级的管理教师")

        # 添加到 class_teachers 表
        relation_id = str(uuid.uuid4())
        cursor.execute("""
            INSERT INTO class_teachers (id, class_id, teacher_id, is_primary, added_by, added_at)
            VALUES (?, ?, ?, FALSE, ?, CURRENT_TIMESTAMP)
        """, (relation_id, class_id, teacher_id, added_by))

        conn.commit()
        return {"message": "成功添加共同管理教师", "class_id": class_id, "teacher_id": teacher_id}

    finally:
        conn.close()


@router.delete("/{class_id}/co-teachers/{teacher_id}")
async def remove_co_teacher(class_id: str, teacher_id: str):
    """移除班级的共同管理教师（不能移除primary教师）"""
    conn = get_db_connection()
    try:
        cursor = conn.cursor()

        # 检查是否是primary教师
        cursor.execute("""
            SELECT is_primary FROM class_teachers
            WHERE class_id = ? AND teacher_id = ?
        """, (class_id, teacher_id))
        row = cursor.fetchone()

        if not row:
            raise HTTPException(status_code=404, detail="该教师不是此班级的管理教师")

        if row['is_primary']:
            raise HTTPException(status_code=400, detail="不能移除主教师，请先转移班级所有权")

        cursor.execute("""
            DELETE FROM class_teachers
            WHERE class_id = ? AND teacher_id = ?
        """, (class_id, teacher_id))

        conn.commit()
        return {"message": "成功移除共同管理教师"}

    finally:
        conn.close()


@router.get("/{class_id}/teachers")
async def get_class_teachers(class_id: str):
    """获取班级的所有管理教师列表"""
    conn = get_db_connection()
    try:
        cursor = conn.cursor()

        # 先获取主教师（从classes表）
        cursor.execute("""
            SELECT c.teacher_id as id, u.name, u.email, u.avatar, TRUE as is_primary, c.created_at as added_at
            FROM classes c
            JOIN users u ON c.teacher_id = u.id
            WHERE c.id = ?
        """, (class_id,))
        primary_teacher = cursor.fetchone()

        teachers = []
        if primary_teacher:
            teachers.append(dict(primary_teacher))

        # 再获取其他共同管理教师
        cursor.execute("""
            SELECT ct.teacher_id as id, u.name, u.email, u.avatar, ct.is_primary, ct.added_at
            FROM class_teachers ct
            JOIN users u ON ct.teacher_id = u.id
            WHERE ct.class_id = ? AND ct.is_primary = FALSE
            ORDER BY ct.added_at ASC
        """, (class_id,))

        co_teachers = [dict(row) for row in cursor.fetchall()]
        teachers.extend(co_teachers)

        return teachers

    finally:
        conn.close()
