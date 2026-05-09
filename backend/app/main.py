from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from contextlib import asynccontextmanager
import sqlite3
from pathlib import Path
from .config import settings
from .routers import auth, users, classes, knowledge, questions, practices, teacher_questions, materials, announcements, deepseek_ai, practice_progress, qa_history, tests, chat_sessions


@asynccontextmanager
async def lifespan(app: FastAPI):
    startup_db()
    yield
    shutdown_db()


def startup_db():
    db_path = Path(settings.database_url.replace("sqlite:///", ""))
    db_path.parent.mkdir(parents=True, exist_ok=True)
    
    conn = sqlite3.connect(settings.database_url.replace("sqlite:///", ""))
    conn.row_factory = sqlite3.Row

    # 在执行完整 schema 前，先删除与新 schema 不兼容的旧表，
    # 避免 CREATE TABLE IF NOT EXISTS 跳过重建导致索引/列缺失报错。
    _pre_migrate_drop_incompatible(conn)

    schema_path = Path(__file__).resolve().parent / "core" / "schema.sql"
    with open(schema_path, "r", encoding="utf-8") as f:
        schema = f.read()
    
    conn.executescript(schema)
    conn.commit()

    _migrate_schema(conn)

    _ensure_admin_user(conn)
    conn.close()


def _pre_migrate_drop_incompatible(conn: sqlite3.Connection) -> None:
    """在 executescript 之前删除与新 schema 不兼容的旧版本表。

    只删除确认缺少必要列的表，有数据的业务表不在此处理范围内。
    """
    cursor = conn.cursor()

    # chat_messages：新 schema 要求有 session_id 列
    cursor.execute("PRAGMA table_info(chat_messages)")
    cols = {row[1] for row in cursor.fetchall()}
    if cols and "session_id" not in cols:
        # 旧表结构不兼容，删除后由 executescript 重建
        cursor.execute("DROP TABLE IF EXISTS chat_messages")
        conn.commit()

    # ai_chat_history：旧表已从 schema 中移除，若还存在则删除以保持干净
    cursor.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='ai_chat_history'"
    )
    if cursor.fetchone():
        cursor.execute("DROP TABLE IF EXISTS ai_chat_history")
        # 删除旧索引（若存在）
        cursor.execute("DROP INDEX IF EXISTS idx_ai_chat_history_student_id")
        cursor.execute("DROP INDEX IF EXISTS idx_ai_chat_history_created_at")
        conn.commit()


def _migrate_schema(conn: sqlite3.Connection) -> None:
    cursor = conn.cursor()

    cursor.execute("PRAGMA table_info(course_materials)")
    cols = {row[1] for row in cursor.fetchall()}
    if "storage_path" not in cols:
        cursor.execute("ALTER TABLE course_materials ADD COLUMN storage_path TEXT")
        conn.commit()

    # 迁移：为 users 表添加 plain_password 列（如果不存在）
    cursor.execute("PRAGMA table_info(users)")
    cols = {row[1] for row in cursor.fetchall()}
    if "plain_password" not in cols:
        cursor.execute("ALTER TABLE users ADD COLUMN plain_password TEXT")
        conn.commit()


def _ensure_admin_user(conn: sqlite3.Connection) -> None:
    if not settings.admin_email or not settings.admin_password:
        return

    cursor = conn.cursor()
    cursor.execute(
        "SELECT id FROM users WHERE role = 'admin' AND email = ?",
        (settings.admin_email,),
    )
    if cursor.fetchone():
        return

    import uuid
    import bcrypt

    user_id = str(uuid.uuid4())
    hashed_pwd = bcrypt.hashpw(
        settings.admin_password.encode("utf-8"),
        bcrypt.gensalt(),
    ).decode("utf-8")

    cursor.execute(
        """
        INSERT INTO users (id, name, email, role, password_hash, plain_password, avatar)
        VALUES (?, ?, ?, 'admin', ?, ?, ?)
        """,
        (
            user_id,
            "管理员",
            settings.admin_email,
            hashed_pwd,
            settings.admin_password,
            "https://picsum.photos/200/200?random=admin",
        ),
    )
    conn.commit()


def shutdown_db():
    pass


app = FastAPI(
    title="离散数学AI助教 API",
    description="为离散数学AI助教应用提供后端服务",
    version="1.0.0",
    lifespan=lifespan
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Session-Id"],
)

app.include_router(auth.router, prefix="/api/auth", tags=["认证"])
app.include_router(users.router, prefix="/api/users", tags=["用户"])
app.include_router(classes.router, prefix="/api/classes", tags=["班级"])
app.include_router(knowledge.router, prefix="/api/knowledge", tags=["知识图谱"])
app.include_router(questions.router, prefix="/api/questions", tags=["题目"])
app.include_router(practices.router, prefix="/api/practices", tags=["练习"])
app.include_router(practice_progress.router, prefix="/api/practice-progress", tags=["练习进度"])
app.include_router(qa_history.router, prefix="/api/qa-history", tags=["问答历史"])
app.include_router(chat_sessions.router, prefix="/api/chat-sessions", tags=["AI对话会话"])
app.include_router(teacher_questions.router, prefix="/api/teacher-questions", tags=["教师问题"])
app.include_router(materials.router, prefix="/api/materials", tags=["课件"])
app.include_router(announcements.router, prefix="/api/announcements", tags=["公告"])
app.include_router(deepseek_ai.router, prefix="/api/ai", tags=["AI助手"])
app.include_router(tests.router, prefix="/api/tests", tags=["限时测试"])


@app.get("/")
async def root():
    return {"message": "离散数学AI助教 API", "version": "1.0.0"}


@app.get("/health")
async def health_check():
    return {"status": "healthy"}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=8000)
