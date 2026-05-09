-- 用户表
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT UNIQUE,
    role TEXT NOT NULL CHECK (
        role IN ('teacher', 'student', 'admin')
    ),
    password_hash TEXT,
    plain_password TEXT,  -- 明文密码（仅用于后台查看，有安全风险）
    avatar TEXT,
    teacher_id TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 班级表
CREATE TABLE IF NOT EXISTS classes (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    teacher_id TEXT NOT NULL,
    invite_code TEXT UNIQUE NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (teacher_id) REFERENCES users (id) ON DELETE CASCADE
);

-- 班级教师关联表（支持多教师共同管理）
CREATE TABLE IF NOT EXISTS class_teachers (
    id TEXT PRIMARY KEY,
    class_id TEXT NOT NULL,
    teacher_id TEXT NOT NULL,
    is_primary BOOLEAN DEFAULT FALSE,
    added_by TEXT,
    added_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (class_id) REFERENCES classes (id) ON DELETE CASCADE,
    FOREIGN KEY (teacher_id) REFERENCES users (id) ON DELETE CASCADE,
    UNIQUE(class_id, teacher_id)
);

-- 学生表
CREATE TABLE IF NOT EXISTS students (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    class_id TEXT,
    student_id TEXT UNIQUE,
    progress INTEGER DEFAULT 0 CHECK (
        progress >= 0
        AND progress <= 100
    ),
    questions_asked INTEGER DEFAULT 0,
    practice_count INTEGER DEFAULT 0,
    accuracy REAL DEFAULT 0.0 CHECK (
        accuracy >= 0
        AND accuracy <= 1
    ),
    last_login TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    FOREIGN KEY (class_id) REFERENCES classes (id) ON DELETE SET NULL
);

-- 知识节点表
CREATE TABLE IF NOT EXISTS knowledge_nodes (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    group_id INTEGER NOT NULL,
    description TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 知识关系表
CREATE TABLE IF NOT EXISTS knowledge_links (
    id TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    target TEXT NOT NULL,
    value INTEGER DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (source) REFERENCES knowledge_nodes (id) ON DELETE CASCADE,
    FOREIGN KEY (target) REFERENCES knowledge_nodes (id) ON DELETE CASCADE
);

-- 问题表
CREATE TABLE IF NOT EXISTS questions (
    id TEXT PRIMARY KEY,
    text TEXT NOT NULL,
    options TEXT NOT NULL,
    correct_index INTEGER NOT NULL,
    topic TEXT NOT NULL,
    difficulty TEXT DEFAULT 'medium' CHECK (
        difficulty IN ('easy', 'medium', 'hard')
    ),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 学生练习记录表
CREATE TABLE IF NOT EXISTS student_practices (
    id TEXT PRIMARY KEY,
    student_id TEXT NOT NULL,
    question_id TEXT NOT NULL,
    selected_index INTEGER NOT NULL,
    is_correct BOOLEAN NOT NULL,
    timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (student_id) REFERENCES students (id) ON DELETE CASCADE,
    FOREIGN KEY (question_id) REFERENCES questions (id) ON DELETE CASCADE
);

-- 学生错题本（记录学生从试卷中加入的错题）
CREATE TABLE IF NOT EXISTS mistake_notebook (
    id TEXT PRIMARY KEY,
    student_id TEXT NOT NULL,
    question_id TEXT NOT NULL,
    source TEXT DEFAULT 'test',  -- 来源：test(试卷)、practice(练习)等
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (student_id) REFERENCES students (id) ON DELETE CASCADE,
    FOREIGN KEY (question_id) REFERENCES questions (id) ON DELETE CASCADE,
    UNIQUE (student_id, question_id)
);

-- 学生练习进度表（按知识点保存当前位置，用于下次登录继续练习）
CREATE TABLE IF NOT EXISTS practice_progress (
    id TEXT PRIMARY KEY,
    student_number TEXT NOT NULL,
    topic TEXT NOT NULL,
    current_index INTEGER NOT NULL DEFAULT 0,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (student_number, topic)
);

-- 学生问答历史（智能问答/人工问答）
CREATE TABLE IF NOT EXISTS qa_history (
    id TEXT PRIMARY KEY,
    student_id TEXT NOT NULL,
    mode TEXT NOT NULL CHECK (mode IN ('ai', 'teacher')),
    question_text TEXT NOT NULL,
    answer_text TEXT,
    related_id TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (student_id) REFERENCES students (id)
);

-- AI 对话会话表（一个 session 对应学生的一次完整对话）
CREATE TABLE IF NOT EXISTS chat_sessions (
    id TEXT PRIMARY KEY,
    student_id TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '新会话',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (student_id) REFERENCES students (id) ON DELETE CASCADE
);

-- AI 对话消息表（session 内的逐条消息）
CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
    content TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (session_id) REFERENCES chat_sessions (id) ON DELETE CASCADE
);

-- 教师收到的问题表
CREATE TABLE IF NOT EXISTS teacher_questions (
    id TEXT PRIMARY KEY,
    student_id TEXT NOT NULL,
    text TEXT NOT NULL,
    status TEXT DEFAULT 'pending' CHECK (
        status IN ('pending', 'replied')
    ),
    reply TEXT,
    reply_timestamp TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (student_id) REFERENCES students (id) ON DELETE CASCADE
);

-- 文件夹表
CREATE TABLE IF NOT EXISTS folders (
    id TEXT PRIMARY KEY,
    class_id TEXT NOT NULL,
    teacher_id TEXT NOT NULL,
    name TEXT NOT NULL,
    parent_id TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (class_id) REFERENCES classes (id) ON DELETE CASCADE,
    FOREIGN KEY (teacher_id) REFERENCES users (id) ON DELETE CASCADE,
    FOREIGN KEY (parent_id) REFERENCES folders (id) ON DELETE SET NULL
);

-- 课件表
CREATE TABLE IF NOT EXISTS course_materials (
    id TEXT PRIMARY KEY,
    class_id TEXT NOT NULL,
    teacher_id TEXT NOT NULL,
    folder_id TEXT,
    title TEXT NOT NULL,
    filename TEXT NOT NULL,
    file_type TEXT NOT NULL,
    file_size INTEGER NOT NULL,
    file_data BLOB NOT NULL,
    storage_path TEXT,
    description TEXT,
    chapter TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (class_id) REFERENCES classes (id) ON DELETE CASCADE,
    FOREIGN KEY (teacher_id) REFERENCES users (id) ON DELETE CASCADE,
    FOREIGN KEY (folder_id) REFERENCES folders (id) ON DELETE SET NULL
);

-- 公告表
CREATE TABLE IF NOT EXISTS announcements (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    type TEXT DEFAULT 'info' CHECK (
        type IN (
            'urgent',
            'info',
            'maintenance'
        )
    ),
    target_audience TEXT DEFAULT 'all' CHECK (
        target_audience IN ('all', 'teachers', 'students')
    ),
    created_by TEXT NOT NULL,
    is_active BOOLEAN DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE CASCADE
);

-- 限时测试主表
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
    answer_release_mode TEXT NOT NULL DEFAULT 'immediate' CHECK (
        answer_release_mode IN (
            'immediate',
            'after_deadline',
            'never'
        )
    ),
    is_published BOOLEAN NOT NULL DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (class_id) REFERENCES classes (id) ON DELETE CASCADE,
    FOREIGN KEY (teacher_id) REFERENCES users (id) ON DELETE CASCADE
);

-- 测试题目表（支持多题型）
CREATE TABLE IF NOT EXISTS test_questions (
    id TEXT PRIMARY KEY,
    test_id TEXT NOT NULL,
    order_no INTEGER NOT NULL,
    question_type TEXT NOT NULL CHECK (
        question_type IN (
            'single',
            'multiple',
            'judge',
            'blank',
            'short'
        )
    ),
    text TEXT NOT NULL,
    options_json TEXT,
    correct_answer_json TEXT NOT NULL,
    score REAL NOT NULL DEFAULT 0,
    explanation TEXT,
    topic TEXT,
    difficulty TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (test_id) REFERENCES tests (id) ON DELETE CASCADE
);

-- 学生测试会话表（后端计时）
CREATE TABLE IF NOT EXISTS test_sessions (
    id TEXT PRIMARY KEY,
    test_id TEXT NOT NULL,
    student_id TEXT NOT NULL,
    student_number TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'in_progress' CHECK (
        status IN (
            'in_progress',
            'submitted',
            'auto_submitted',
            'expired'
        )
    ),
    started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMP,
    submitted_at TIMESTAMP,
    answers_json TEXT,
    score REAL,
    total_score REAL,
    correct_count INTEGER,
    total_count INTEGER,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (test_id) REFERENCES tests (id) ON DELETE CASCADE,
    FOREIGN KEY (student_id) REFERENCES students (id) ON DELETE CASCADE
);

-- 测试错题AI分析缓存
CREATE TABLE IF NOT EXISTS test_ai_analysis (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    question_id TEXT NOT NULL,
    analysis_text TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (session_id, question_id),
    FOREIGN KEY (session_id) REFERENCES test_sessions (id) ON DELETE CASCADE
);

-- 创建索引
CREATE INDEX IF NOT EXISTS idx_users_role ON users (role);

CREATE INDEX IF NOT EXISTS idx_students_class_id ON students (class_id);

CREATE INDEX IF NOT EXISTS idx_students_user_id ON students (user_id);

CREATE INDEX IF NOT EXISTS idx_questions_topic ON questions (topic);

CREATE INDEX IF NOT EXISTS idx_student_practices_student_id ON student_practices (student_id);

CREATE INDEX IF NOT EXISTS idx_student_practices_question_id ON student_practices (question_id);

CREATE INDEX IF NOT EXISTS idx_mistake_notebook_student_id ON mistake_notebook (student_id);

CREATE INDEX IF NOT EXISTS idx_mistake_notebook_question_id ON mistake_notebook (question_id);

CREATE INDEX IF NOT EXISTS idx_practice_progress_student_number ON practice_progress (student_number);

CREATE INDEX IF NOT EXISTS idx_practice_progress_topic ON practice_progress (topic);

CREATE INDEX IF NOT EXISTS idx_teacher_questions_student_id ON teacher_questions (student_id);

CREATE INDEX IF NOT EXISTS idx_teacher_questions_status ON teacher_questions (status);

CREATE INDEX IF NOT EXISTS idx_qa_history_student_id ON qa_history (student_id);

CREATE INDEX IF NOT EXISTS idx_qa_history_mode ON qa_history (mode);

CREATE INDEX IF NOT EXISTS idx_qa_history_created_at ON qa_history (created_at);

-- 为AI对话会话表和消息表创建索引
CREATE INDEX IF NOT EXISTS idx_chat_sessions_student_id ON chat_sessions (student_id);

CREATE INDEX IF NOT EXISTS idx_chat_sessions_updated_at ON chat_sessions (updated_at);

CREATE INDEX IF NOT EXISTS idx_chat_messages_session_id ON chat_messages (session_id, created_at);

CREATE INDEX IF NOT EXISTS idx_course_materials_class_id ON course_materials (class_id);

CREATE INDEX IF NOT EXISTS idx_course_materials_teacher_id ON course_materials (teacher_id);

CREATE INDEX IF NOT EXISTS idx_announcements_target_audience ON announcements (target_audience);

CREATE INDEX IF NOT EXISTS idx_announcements_is_active ON announcements (is_active);

CREATE INDEX IF NOT EXISTS idx_tests_class_id ON tests (class_id);

CREATE INDEX IF NOT EXISTS idx_tests_teacher_id ON tests (teacher_id);

CREATE INDEX IF NOT EXISTS idx_tests_start_time ON tests (start_time);

CREATE INDEX IF NOT EXISTS idx_test_questions_test_id ON test_questions (test_id);

CREATE INDEX IF NOT EXISTS idx_test_sessions_test_id ON test_sessions (test_id);

CREATE INDEX IF NOT EXISTS idx_test_sessions_student_id ON test_sessions (student_id);

CREATE INDEX IF NOT EXISTS idx_test_sessions_status ON test_sessions (status);

-- 知识图谱生成任务表（记录从课件生成知识图谱的任务状态）
CREATE TABLE IF NOT EXISTS knowledge_generation_tasks (
    id TEXT PRIMARY KEY,
    material_id TEXT NOT NULL,
    teacher_id TEXT NOT NULL,
    class_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (
        status IN ('pending', 'processing', 'completed', 'failed')
    ),
    error_message TEXT,
    neo4j_graph_id TEXT,
    node_count INTEGER DEFAULT 0,
    link_count INTEGER DEFAULT 0,
    started_at TIMESTAMP,
    completed_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (material_id) REFERENCES course_materials (id) ON DELETE CASCADE,
    FOREIGN KEY (teacher_id) REFERENCES users (id) ON DELETE CASCADE,
    FOREIGN KEY (class_id) REFERENCES classes (id) ON DELETE CASCADE
);

-- 课件与知识图谱映射表（记录哪些课件生成了哪些知识图谱节点）
CREATE TABLE IF NOT EXISTS material_knowledge_mappings (
    id TEXT PRIMARY KEY,
    material_id TEXT NOT NULL,
    task_id TEXT NOT NULL,
    node_id TEXT NOT NULL,
    node_label TEXT NOT NULL,
    relevance_score REAL DEFAULT 1.0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (material_id) REFERENCES course_materials (id) ON DELETE CASCADE,
    FOREIGN KEY (task_id) REFERENCES knowledge_generation_tasks (id) ON DELETE CASCADE,
    FOREIGN KEY (node_id) REFERENCES knowledge_nodes (id) ON DELETE CASCADE,
    UNIQUE (material_id, node_id)
);

-- 为知识图谱生成任务表创建索引
CREATE INDEX IF NOT EXISTS idx_knowledge_generation_tasks_material_id ON knowledge_generation_tasks (material_id);

CREATE INDEX IF NOT EXISTS idx_knowledge_generation_tasks_teacher_id ON knowledge_generation_tasks (teacher_id);

CREATE INDEX IF NOT EXISTS idx_knowledge_generation_tasks_class_id ON knowledge_generation_tasks (class_id);

CREATE INDEX IF NOT EXISTS idx_knowledge_generation_tasks_status ON knowledge_generation_tasks (status);

-- 为课件知识图谱映射表创建索引
CREATE INDEX IF NOT EXISTS idx_material_knowledge_mappings_material_id ON material_knowledge_mappings (material_id);

CREATE INDEX IF NOT EXISTS idx_material_knowledge_mappings_task_id ON material_knowledge_mappings (task_id);

CREATE INDEX IF NOT EXISTS idx_material_knowledge_mappings_node_id ON material_knowledge_mappings (node_id);