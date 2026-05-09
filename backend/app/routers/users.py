from fastapi import APIRouter, HTTPException
from typing import List
from ..models import User, UserCreate, UserUpdate
import sqlite3
from ..config import settings
import uuid
from datetime import datetime


router = APIRouter()


def get_db_connection():
    conn = sqlite3.connect(settings.database_url.replace("sqlite:///", ""))
    conn.row_factory = sqlite3.Row
    return conn


@router.get("/me/{email}", response_model=dict)
async def get_current_user(email: str):
    """根据邮箱获取当前用户信息（包含学生或教师详细信息）"""
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        
        # 获取用户基本信息
        cursor.execute("SELECT * FROM users WHERE email = ?", (email,))
        user_row = cursor.fetchone()
        
        if not user_row:
            raise HTTPException(status_code=404, detail="用户不存在")
        
        user_data = dict(user_row)
        
        # 根据角色获取额外信息
        if user_data['role'] == 'student':
            cursor.execute("""
                SELECT s.*, c.name as class_name, c.invite_code 
                FROM students s 
                LEFT JOIN classes c ON s.class_id = c.id 
                WHERE s.user_id = ?
            """, (user_data['id'],))
            student_row = cursor.fetchone()
            
            if student_row:
                user_data['student_info'] = dict(student_row)
        
        elif user_data['role'] == 'teacher':
            cursor.execute("""
                SELECT c.* 
                FROM classes c 
                WHERE c.teacher_id = ?
            """, (user_data['id'],))
            classes_rows = cursor.fetchall()
            
            user_data['classes'] = [dict(row) for row in classes_rows]
        
        return user_data
    
    finally:
        conn.close()


@router.get("/", response_model=List[User])
async def get_users(role: str = None):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        if role:
            cursor.execute("SELECT * FROM users WHERE role = ?", (role,))
        else:
            cursor.execute("SELECT * FROM users")
        
        rows = cursor.fetchall()
        return [User(**dict(row)) for row in rows]
    
    finally:
        conn.close()


@router.get("/{user_id}", response_model=User)
async def get_user(user_id: str):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM users WHERE id = ?", (user_id,))
        row = cursor.fetchone()
        
        if not row:
            raise HTTPException(status_code=404, detail="用户不存在")
        
        return User(**dict(row))
    
    finally:
        conn.close()


@router.post("/", response_model=User)
async def create_user(user: UserCreate):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        user_id = str(uuid.uuid4())
        
        cursor.execute("""
            INSERT INTO users (id, name, email, role, avatar)
            VALUES (?, ?, ?, ?, ?)
        """, (user_id, user.name, user.email, user.role.value, user.avatar))
        
        conn.commit()
        
        cursor.execute("SELECT * FROM users WHERE id = ?", (user_id,))
        row = cursor.fetchone()
        
        return User(**dict(row))
    
    finally:
        conn.close()


@router.put("/{user_id}", response_model=User)
async def update_user(user_id: str, user: UserUpdate):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        
        update_data = {k: v for k, v in user.model_dump(exclude_unset=True).items() if v is not None}
        if not update_data:
            raise HTTPException(status_code=400, detail="没有提供更新数据")
        
        set_clause = ", ".join([f"{key} = ?" for key in update_data.keys()])
        values = list(update_data.values()) + [user_id]
        
        cursor.execute(f"UPDATE users SET {set_clause}, updated_at = ? WHERE id = ?", 
                      values + [datetime.now(), user_id])
        
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="用户不存在")
        
        conn.commit()
        
        cursor.execute("SELECT * FROM users WHERE id = ?", (user_id,))
        row = cursor.fetchone()
        
        return User(**dict(row))
    
    finally:
        conn.close()


@router.put("/me/{email}", response_model=dict)
async def update_current_user(email: str, request: dict):
    """根据邮箱更新当前用户信息"""
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        
        # 获取用户ID
        cursor.execute("SELECT id, role FROM users WHERE email = ?", (email,))
        user_row = cursor.fetchone()
        
        if not user_row:
            raise HTTPException(status_code=404, detail="用户不存在")
        
        user_id = user_row['id']
        role = user_row['role']
        
        # 更新用户基本信息
        update_fields = {}
        if 'name' in request:
            update_fields['name'] = request['name']
        if 'avatar' in request:
            update_fields['avatar'] = request['avatar']
        
        if update_fields:
            set_clause = ", ".join([f"{key} = ?" for key in update_fields.keys()])
            values = list(update_fields.values()) + [datetime.now(), user_id]
            
            cursor.execute(f"UPDATE users SET {set_clause}, updated_at = ? WHERE id = ?", values)
        
        # 如果是学生，更新学生信息
        if role == 'student' and 'student_info' in request:
            student_info = request['student_info']
            if 'student_id' in student_info:
                # 检查是否已有学生记录
                cursor.execute("SELECT id FROM students WHERE user_id = ?", (user_id,))
                existing_student = cursor.fetchone()
                
                if existing_student:
                    # 更新现有记录
                    cursor.execute(
                        "UPDATE students SET student_id = ? WHERE user_id = ?",
                        (student_info['student_id'], user_id)
                    )
                else:
                    # 创建新记录
                    cursor.execute(
                        "INSERT INTO students (id, user_id, student_id, class_id) VALUES (?, ?, ?, ?)",
                        (str(uuid.uuid4()), user_id, student_info['student_id'], None)
                    )
        
        conn.commit()
        
        # 返回更新后的用户信息
        cursor.execute("SELECT * FROM users WHERE id = ?", (user_id,))
        updated_user = dict(cursor.fetchone())
        
        if role == 'student':
            cursor.execute("""
                SELECT s.*, c.name as class_name, c.invite_code 
                FROM students s 
                LEFT JOIN classes c ON s.class_id = c.id 
                WHERE s.user_id = ?
            """, (user_id,))
            student_row = cursor.fetchone()
            if student_row:
                updated_user['student_info'] = dict(student_row)
        
        return updated_user
    
    finally:
        conn.close()


@router.delete("/{user_id}")
async def delete_user(user_id: str):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        cursor.execute("DELETE FROM users WHERE id = ?", (user_id,))
        
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="用户不存在")
        
        conn.commit()
        
        return {"message": "用户已删除"}
    
    finally:
        conn.close()


@router.get("/admin/teachers")
async def get_all_teachers():
    """获取所有教师列表（管理员用）"""
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        cursor.execute("""
            SELECT u.*,
                   COUNT(DISTINCT c.id) as primary_class_count,
                   COUNT(DISTINCT ct.class_id) as co_teaching_class_count
            FROM users u
            LEFT JOIN classes c ON u.id = c.teacher_id
            LEFT JOIN class_teachers ct ON u.id = ct.teacher_id
            WHERE u.role = 'teacher'
            GROUP BY u.id
            ORDER BY u.created_at DESC
        """)

        rows = cursor.fetchall()
        teachers = []
        for row in rows:
            teacher = dict(row)
            teachers.append({
                "id": teacher["id"],
                "name": teacher["name"],
                "email": teacher["email"],
                "teacherId": teacher.get("teacher_id", ""),
                "status": "active" if teacher["password_hash"] else "inactive",
                "createdAt": teacher["created_at"],
                "lastLogin": "从未",
                "classCount": teacher.get("primary_class_count", 0),
                "coTeachingCount": teacher.get("co_teaching_class_count", 0)
            })
        
        return teachers
    
    finally:
        conn.close()


@router.get("/admin/students")
async def get_all_students():
    """获取所有学生列表（管理员用）"""
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        cursor.execute("""
            SELECT u.*, s.student_id, s.progress, s.class_id, c.name as class_name
            FROM users u
            JOIN students s ON u.id = s.user_id
            LEFT JOIN classes c ON s.class_id = c.id
            WHERE u.role = 'student'
            ORDER BY u.created_at DESC
        """)
        
        rows = cursor.fetchall()
        students = []
        for row in rows:
            student = dict(row)
            students.append({
                "id": student["id"],
                "name": student["name"],
                "email": student["email"],
                "studentId": student.get("student_id", ""),
                "classId": student.get("class_id", ""),
                "className": student.get("class_name", "未分配"),
                "status": "active" if student["password_hash"] else "inactive",
                "createdAt": student["created_at"],
                "lastLogin": "从未",
                "progress": student.get("progress", 0)
            })
        
        return students
    
    finally:
        conn.close()


@router.post("/admin/teachers")
async def admin_create_teacher(request: dict):
    """管理员创建教师账号"""
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        
        # 检查邮箱是否已存在
        cursor.execute("SELECT * FROM users WHERE email = ?", (request["email"],))
        if cursor.fetchone():
            raise HTTPException(status_code=400, detail="邮箱已被注册")
        
        # 检查教师工号是否已存在
        cursor.execute("SELECT * FROM users WHERE teacher_id = ?", (request["teacherId"],))
        if cursor.fetchone():
            raise HTTPException(status_code=400, detail="教师工号已存在")
        
        import bcrypt
        user_id = str(uuid.uuid4())
        hashed_pwd = bcrypt.hashpw(request["password"].encode('utf-8'), bcrypt.gensalt()).decode('utf-8')
        
        cursor.execute(
            """INSERT INTO users (id, name, email, role, password_hash, plain_password, avatar, teacher_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (user_id, request["name"], request["email"], "teacher", hashed_pwd, request["password"],
             "https://picsum.photos/200/200?random=teacher", request["teacherId"])
        )
        conn.commit()

        return {"message": "教师账号创建成功", "id": user_id}
    
    finally:
        conn.close()


@router.post("/admin/students")
async def admin_create_student(request: dict):
    """管理员创建学生账号"""
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        
        # 检查邮箱是否已存在
        cursor.execute("SELECT * FROM users WHERE email = ?", (request["email"],))
        if cursor.fetchone():
            raise HTTPException(status_code=400, detail="邮箱已被注册")
        
        # 检查学号是否已存在
        cursor.execute("SELECT * FROM students WHERE student_id = ?", (request["studentId"],))
        if cursor.fetchone():
            raise HTTPException(status_code=400, detail="学号已存在")
        
        # 根据班级邀请码查找班级ID
        invite_code = request.get("classId")
        if not invite_code:
            raise HTTPException(status_code=400, detail="班级邀请码不能为空")
        
        cursor.execute("SELECT id FROM classes WHERE invite_code = ?", (invite_code,))
        class_row = cursor.fetchone()
        if not class_row:
            raise HTTPException(status_code=400, detail="班级邀请码不存在")
        
        class_id = class_row["id"]
        
        import bcrypt
        user_id = str(uuid.uuid4())
        student_record_id = str(uuid.uuid4())
        hashed_pwd = bcrypt.hashpw(request["password"].encode('utf-8'), bcrypt.gensalt()).decode('utf-8')
        
        # 创建用户
        cursor.execute(
            """INSERT INTO users (id, name, email, role, password_hash, plain_password, avatar)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (user_id, request["name"], request["email"], "student", hashed_pwd, request["password"],
             "https://picsum.photos/200/200?random=student")
        )
        
        # 创建学生记录
        cursor.execute(
            """INSERT INTO students (id, user_id, student_id, class_id, progress) 
               VALUES (?, ?, ?, ?, ?)""",
            (student_record_id, user_id, request["studentId"], class_id, 0)
        )
        
        conn.commit()
        
        return {"message": "学生账号创建成功", "id": user_id}
    
    finally:
        conn.close()


@router.delete("/admin/teachers/{user_id}")
async def admin_delete_teacher(user_id: str):
    """管理员删除教师账号"""
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        
        # 检查是否是教师
        cursor.execute("SELECT role FROM users WHERE id = ?", (user_id,))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="用户不存在")
        if row["role"] != "teacher":
            raise HTTPException(status_code=400, detail="该用户不是教师")
        
        # 删除用户（级联删除相关数据）
        cursor.execute("DELETE FROM users WHERE id = ?", (user_id,))
        conn.commit()
        
        return {"message": "教师账号已删除"}
    
    finally:
        conn.close()


@router.delete("/admin/students/{user_id}")
async def admin_delete_student(user_id: str):
    """管理员删除学生账号"""
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        
        # 检查是否是学生
        cursor.execute("SELECT role FROM users WHERE id = ?", (user_id,))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="用户不存在")
        if row["role"] != "student":
            raise HTTPException(status_code=400, detail="该用户不是学生")
        
        # 删除用户（级联删除相关数据）
        cursor.execute("DELETE FROM users WHERE id = ?", (user_id,))
        conn.commit()
        
        return {"message": "学生账号已删除"}
    
    finally:
        conn.close()


@router.post("/admin/batch-delete")
async def admin_batch_delete(request: dict):
    """管理员批量删除用户"""
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        user_ids = request.get("userIds", [])
        role = request.get("role")  # 'teacher' 或 'student'
        
        if not user_ids:
            raise HTTPException(status_code=400, detail="未选择用户")
        
        deleted_count = 0
        for user_id in user_ids:
            cursor.execute("SELECT role FROM users WHERE id = ?", (user_id,))
            row = cursor.fetchone()
            if row and row["role"] == role:
                cursor.execute("DELETE FROM users WHERE id = ?", (user_id,))
                deleted_count += 1
        
        conn.commit()
        
        return {"message": f"成功删除 {deleted_count} 个账号"}
    
    finally:
        conn.close()
