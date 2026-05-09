from pydantic import BaseModel, Field
from typing import Optional, List, Dict, Union
from datetime import datetime
from enum import Enum


class Role(str, Enum):
    teacher = "teacher"
    student = "student"
    admin = "admin"


class Difficulty(str, Enum):
    easy = "easy"
    medium = "medium"
    hard = "hard"


class QuestionStatus(str, Enum):
    pending = "pending"
    replied = "replied"


class UserBase(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    email: Optional[str] = None
    role: Role
    avatar: Optional[str] = None


class UserCreate(UserBase):
    pass


class UserUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=100)
    email: Optional[str] = None
    avatar: Optional[str] = None


class User(UserBase):
    id: str
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


class StudentBase(BaseModel):
    student_id: Optional[str] = None
    progress: int = Field(default=0, ge=0, le=100)
    questions_asked: int = Field(default=0, ge=0)
    practice_count: int = Field(default=0, ge=0)
    accuracy: float = Field(default=0.0, ge=0.0, le=1.0)
    last_login: Optional[datetime] = None


class StudentCreate(StudentBase):
    user_id: str
    class_id: Optional[str] = None


class StudentUpdate(BaseModel):
    class_id: Optional[str] = None
    progress: Optional[int] = Field(None, ge=0, le=100)
    questions_asked: Optional[int] = Field(None, ge=0)
    practice_count: Optional[int] = Field(None, ge=0)
    accuracy: Optional[float] = Field(None, ge=0.0, le=1.0)
    last_login: Optional[datetime] = None


class Student(StudentBase):
    id: str
    user_id: str
    class_id: Optional[str] = None
    user: User
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


class ClassBase(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    teacher_id: str
    semester: Optional[str] = Field(None, max_length=50)
    class_code: Optional[str] = Field(None, max_length=50)


class ClassCreate(ClassBase):
    pass


class ClassUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=100)
    semester: Optional[str] = Field(None, max_length=50)
    class_code: Optional[str] = Field(None, max_length=50)


class Class(ClassBase):
    id: str
    invite_code: str
    student_count: int = 0
    average_score: float = 0.0
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


class ClassDetail(Class):
    students: List[Student] = []


class KnowledgeNodeBase(BaseModel):
    label: str = Field(..., min_length=1, max_length=2000)
    group_id: int
    description: Optional[str] = None


class KnowledgeNodeCreate(KnowledgeNodeBase):
    pass


class KnowledgeNodeUpdate(BaseModel):
    label: Optional[str] = Field(None, min_length=1, max_length=2000)
    group_id: Optional[int] = None
    description: Optional[str] = None


class KnowledgeNode(KnowledgeNodeBase):
    id: str
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


class KnowledgeLinkBase(BaseModel):
    source: str
    target: str
    value: int = Field(default=1, ge=1)


class KnowledgeLinkCreate(KnowledgeLinkBase):
    pass


class KnowledgeLinkUpdate(BaseModel):
    source: Optional[str] = None
    target: Optional[str] = None
    value: Optional[int] = Field(None, ge=1)


class KnowledgeLink(KnowledgeLinkBase):
    id: str
    created_at: datetime

    class Config:
        from_attributes = True


class KnowledgeGraphData(BaseModel):
    nodes: List[KnowledgeNode]
    links: List[KnowledgeLink]


class QuestionBase(BaseModel):
    text: str = Field(..., min_length=1)
    options: List[str] = Field(..., min_length=2)
    correct_index: int = Field(..., ge=0)
    topic: str = Field(..., min_length=1)
    difficulty: Difficulty = Difficulty.medium
    class_id: Optional[str] = None
    explanation: Optional[str] = None


class QuestionCreate(QuestionBase):
    pass


class QuestionUpdate(BaseModel):
    text: Optional[str] = Field(None, min_length=1)
    options: Optional[List[str]] = Field(None, min_length=2)
    correct_index: Optional[int] = Field(None, ge=0)
    topic: Optional[str] = Field(None, min_length=1)
    difficulty: Optional[Difficulty] = None
    class_id: Optional[str] = None
    explanation: Optional[str] = None


class Question(QuestionBase):
    id: str
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


class StudentPracticeBase(BaseModel):
    student_id: str
    question_id: str
    selected_index: int
    is_correct: bool


class StudentPracticeCreate(StudentPracticeBase):
    pass


class StudentPractice(StudentPracticeBase):
    id: str
    timestamp: datetime

    class Config:
        from_attributes = True


class TeacherQuestionBase(BaseModel):
    student_id: str
    text: str = Field(..., min_length=1)


class TeacherQuestionCreate(TeacherQuestionBase):
    pass


class TeacherQuestionUpdate(BaseModel):
    reply: Optional[str] = Field(None, min_length=1)
    status: Optional[QuestionStatus] = None


class TeacherQuestion(TeacherQuestionBase):
    id: str
    status: QuestionStatus
    reply: Optional[str] = None
    reply_timestamp: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


class TeacherQuestionDetail(TeacherQuestion):
    student_name: str
    student_avatar: Optional[str] = None


class LoginRequest(BaseModel):
    role: Role


class LoginResponse(BaseModel):
    user: User
    student: Optional[Student] = None
    class_info: Optional[Class] = None


class AIResponse(BaseModel):
    answer: str
    related_topic: Optional[str] = None


class PracticeResult(BaseModel):
    is_correct: bool
    correct_answer: str
    explanation: Optional[str] = None


class StudentStats(BaseModel):
    total_students: int
    average_progress: float
    average_accuracy: float
    total_questions_asked: int
    total_practices: int


class ClassStats(BaseModel):
    class_id: str
    class_name: str
    student_count: int
    average_score: float
    top_students: List[Student]


class TestQuestionType(str, Enum):
    single = "single"
    multiple = "multiple"
    judge = "judge"
    blank = "blank"
    short = "short"


class AnswerReleaseMode(str, Enum):
    immediate = "immediate"
    after_deadline = "after_deadline"
    never = "never"


class TestQuestionItem(BaseModel):
    id: Optional[str] = None
    question_type: TestQuestionType = TestQuestionType.single
    text: str = Field(..., min_length=1)
    options: Optional[List[str]] = None
    correct_answer: Optional[Union[str, int, List[str]]] = None
    score: float = Field(default=0, ge=0)
    explanation: Optional[str] = None
    topic: Optional[str] = None
    difficulty: Optional[str] = None


class TestBase(BaseModel):
    class_id: str
    teacher_id: str
    name: str = Field(..., min_length=1, max_length=200)
    total_score: float = Field(default=100, ge=0)
    pass_score: float = Field(default=60, ge=0)
    timed_mode: bool = False
    time_limit_minutes: Optional[int] = Field(default=None, ge=1)
    start_time: Optional[datetime] = None
    allow_retake: bool = False
    random_order: bool = False
    answer_release_mode: AnswerReleaseMode = AnswerReleaseMode.immediate
    is_published: bool = True


class TestCreate(TestBase):
    questions: List[TestQuestionItem] = Field(default_factory=list)


class TestUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    total_score: Optional[float] = Field(default=None, ge=0)
    pass_score: Optional[float] = Field(default=None, ge=0)
    timed_mode: Optional[bool] = None
    time_limit_minutes: Optional[int] = Field(default=None, ge=1)
    start_time: Optional[datetime] = None
    allow_retake: Optional[bool] = None
    random_order: Optional[bool] = None
    answer_release_mode: Optional[AnswerReleaseMode] = None
    is_published: Optional[bool] = None
    questions: Optional[List[TestQuestionItem]] = None


class Test(TestBase):
    id: str
    status: Optional[str] = None
    questions: List[TestQuestionItem] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class TestSession(BaseModel):
    id: str
    test_id: str
    student_id: str
    student_number: str
    status: str
    started_at: datetime
    expires_at: Optional[datetime] = None
    submitted_at: Optional[datetime] = None
    answers: Dict[str, Union[str, int, List[str]]] = Field(default_factory=dict)
    score: Optional[float] = None
    total_score: Optional[float] = None
    correct_count: Optional[int] = None
    total_count: Optional[int] = None


class TestStats(BaseModel):
    average_score: float
    highest_score: float
    lowest_score: float
    pass_rate: float
    score_distribution: Dict[str, int]
    question_accuracy: List[Dict[str, Union[str, int, float]]]
