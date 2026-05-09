from fastapi import APIRouter, HTTPException
import sqlite3
from ..config import settings
import uuid
from datetime import datetime
import bcrypt


router = APIRouter()


def get_db_connection():
    conn = sqlite3.connect(settings.database_url.replace("sqlite:///", ""))
    conn.row_factory = sqlite3.Row
    return conn


def hash_password(password: str) -> str:
    """哈希密码"""
    return bcrypt.hashpw(password.encode('utf-8'), bcrypt.gensalt()).decode('utf-8')

def verify_password(plain_password: str, hashed_password: str) -> bool:
    """验证密码"""
    try:
        return bcrypt.checkpw(
            plain_password.encode('utf-8'),
            hashed_password.encode('utf-8'),
        )
    except ValueError:
        # If the stored value isn't a valid bcrypt hash (e.g. legacy/bad data),
        # treat it as a password mismatch instead of crashing the whole request.
        return False


@router.post("/login")
async def login(request: dict):
    conn = get_db_connection()
    
    try:
        role = request.get('role')
        email = request.get('email')
        password = request.get('password')
        
        if not role or not email or not password:
            raise HTTPException(status_code=400, detail="缺少必要参数")
        
        cursor = conn.cursor()
        
        if role == 'teacher' or role == 'admin':
            cursor.execute("SELECT * FROM users WHERE role = ? AND email = ?", (role, email))
            user_row = cursor.fetchone()

            if not user_row:
                raise HTTPException(status_code=401, detail="用户不存在，请先注册")

            # 验证密码（密码错误时应返回错误）
            hashed_pwd = user_row['password_hash']
            if not hashed_pwd or not verify_password(password, hashed_pwd):
                raise HTTPException(status_code=401, detail="密码错误")
            
            user_data = dict(user_row)
            return {"id": user_data['id'], "email": user_data['email'], "name": user_data['name'], "role": user_data['role']}
        
        else:
            # 学生登录 - 支持学号或邮箱
            login_identifier = email  # 前端传来的可能是学号或邮箱
            
            # 先尝试用邮箱查找
            cursor.execute("SELECT * FROM users WHERE role = ? AND email = ?", (role, login_identifier))
            user_row = cursor.fetchone()
            
            # 如果没找到，尝试用学号查找
            if not user_row:
                cursor.execute("""
                    SELECT u.* FROM users u
                    JOIN students s ON u.id = s.user_id
                    WHERE u.role = ? AND s.student_id = ?
                """, (role, login_identifier))
                user_row = cursor.fetchone()
            
            if not user_row:
                raise HTTPException(status_code=401, detail="用户不存在，请检查学号/邮箱或先注册")
            
            # 验证密码
            hashed_pwd = user_row['password_hash']
            if hashed_pwd and not verify_password(password, hashed_pwd):
                raise HTTPException(status_code=401, detail="密码错误")
            
            user_data = dict(user_row)
            
            cursor.execute("SELECT * FROM students WHERE user_id = ?", (user_data['id'],))
            student_row = cursor.fetchone()
            student_info = dict(student_row) if student_row else {}
            
            class_info = None
            if student_info.get('class_id'):
                cursor.execute("SELECT * FROM classes WHERE id = ?", (student_info['class_id'],))
                class_row = cursor.fetchone()
                if class_row:
                    class_info = dict(class_row)
            
            return {
                "id": user_data['id'], 
                "email": user_data['email'], 
                "name": user_data['name'], 
                "role": user_data['role'],
                "student_info": student_info,
                "class_info": class_info
            }
    
    finally:
        conn.close()


@router.post("/register")
async def register(request: dict):
    conn = get_db_connection()
    
    try:
        role = request.get('role')
        email = request.get('email')
        password = request.get('password')
        name = request.get('name')
        teacherId = request.get('teacherId')
        inviteCode = request.get('inviteCode')
        studentId = request.get('studentId')
        
        if not role or not email or not password or not name:
            raise HTTPException(status_code=400, detail="缺少必要参数")
        
        cursor = conn.cursor()
        
        # 检查邮箱是否已存在
        cursor.execute("SELECT * FROM users WHERE email = ?", (email,))
        if cursor.fetchone():
            raise HTTPException(status_code=400, detail="邮箱已被注册")
        
        user_id = str(uuid.uuid4())
        hashed_pwd = hash_password(password)
        
        if role == 'teacher':
            # 教师注册
            if not teacherId:
                raise HTTPException(status_code=400, detail="请输入教师资格证编号")

            cursor.execute(
                "INSERT INTO users (id, name, email, role, password_hash, plain_password, avatar, teacher_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (user_id, name, email, role, hashed_pwd, password, "https://picsum.photos/200/200?random=teacher", teacherId)
            )
            conn.commit()
        
        else:
            # 学生注册 - 验证邀请码
            if not inviteCode or len(inviteCode) != 6:
                raise HTTPException(status_code=400, detail="请输入有效的6位邀请码")
            
            # 检查邀请码是否有效
            cursor.execute("SELECT * FROM classes WHERE invite_code = ?", (inviteCode,))
            class_row = cursor.fetchone()
            
            if not class_row:
                raise HTTPException(status_code=400, detail="邀请码无效，请检查后重试")
            
            class_id = class_row['id']
            
            # 创建用户
            cursor.execute(
                "INSERT INTO users (id, name, email, role, password_hash, plain_password, avatar) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (user_id, name, email, role, hashed_pwd, password, "https://picsum.photos/200/200?random=student")
            )
            conn.commit()
            
            # 创建学生记录，分配到正确的班级
            student_id = str(uuid.uuid4())
            student_number = studentId or f"2024{str(int(datetime.now().timestamp()) % 10000).zfill(4)}"
            cursor.execute(
                "INSERT INTO students (id, user_id, class_id, student_id, progress, questions_asked, practice_count, accuracy) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (student_id, user_id, class_id, student_number, 0, 0, 0, 0.0)
            )
            conn.commit()
        
        return {"message": "注册成功", "email": email}
    
    finally:
        conn.close()


@router.post("/logout")
async def logout():
    return {"message": "登出成功"}


@router.post("/change-password")
async def change_password(request: dict):
    """修改密码（学生/教师/管理员通用）"""
    conn = get_db_connection()

    try:
        email = request.get('email')
        old_password = request.get('oldPassword')
        new_password = request.get('newPassword')

        if not email or not old_password or not new_password:
            raise HTTPException(status_code=400, detail="缺少必要参数")

        cursor = conn.cursor()

        # 查询用户
        cursor.execute("SELECT * FROM users WHERE email = ?", (email,))
        user_row = cursor.fetchone()

        if not user_row:
            raise HTTPException(status_code=401, detail="用户不存在")

        # 验证旧密码
        hashed_pwd = user_row['password_hash']
        if not hashed_pwd or not verify_password(old_password, hashed_pwd):
            raise HTTPException(status_code=401, detail="旧密码错误")

        # 生成新密码的 hash
        new_hashed_pwd = hash_password(new_password)

        # 更新密码（同时更新 hash 和明文）
        cursor.execute(
            "UPDATE users SET password_hash = ?, plain_password = ?, updated_at = ? WHERE id = ?",
            (new_hashed_pwd, new_password, datetime.now(), user_row['id'])
        )
        conn.commit()

        return {"message": "密码修改成功"}

    finally:
        conn.close()
