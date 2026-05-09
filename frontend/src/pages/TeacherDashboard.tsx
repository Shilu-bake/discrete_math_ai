import React, { useState, useEffect, useCallback } from "react";
import {
  Users,
  BookOpen,
  BarChart2,
  Plus,
  Upload,
  Bell,
  Settings,
  Search,
  MoreHorizontal,
  X,
  MessageCircle,
  Check,
  Reply,
  Download,
  Key,
  RotateCcw,
  Lock,
  LogOut,
  Info,
  Calendar,
  Trash2,
  FileText,
  Loader,
  ChevronDown,
  Save,
  Edit,
  RefreshCw,
  FolderPlus,
  ClipboardCheck,
  FileUp,
  AlertCircle,
  XCircle,
  CheckCircle,
} from "lucide-react";
import { Button } from "../components/Button";
import { Input } from "../components/Input";
import { ProfileEdit } from "../components/ProfileEdit";
import { MOCK_CLASSES, MOCK_TEACHER_QUESTIONS } from "../constants/constants";
import { ClassGroup, TeacherQuestion } from "../../types";
import { buildAvatarSvgDataUrl } from "../utils/avatar";
import * as XLSX from "xlsx";
import {
  formatFileSize,
  formatDateTime,
  getTaskStatusDisplay,
  fetchClassMistakes,
} from "../services/api";
import { API_BASE } from "../config";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ComposedChart,
  Line,
  Legend,
} from "recharts";

interface TeacherDashboardProps {
  user: any;
  onLogout: () => void;
}

const KNOWLEDGE_TOPICS = ["集合论", "图论", "逻辑", "代数结构", "组合数学"];
const SEMESTER_OPTIONS = [
  "2024-2025 第一学期",
  "2024-2025 第二学期",
  "2025-2026 第一学期",
  "2025-2026 第二学期",
  "2026-2027 第一学期",
  "2026-2027 第二学期",
];

type DifficultyLevel = "easy" | "medium" | "hard";

interface ParsedExerciseDraft {
  id: string;
  text: string;
  type: string;
  topic: string;
  options: string[];
  correctIndex: number;
  difficulty: DifficultyLevel;
}

interface SingleQuestionFormState {
  text: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  topic: string;
  difficulty: DifficultyLevel;
}

function newExerciseId(): string {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `ex-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function defaultOptionsForType(type: string): string[] {
  if (type === "判断题") return ["正确", "错误"];
  return ["选项 A", "选项 B", "选项 C", "选项 D"];
}

function getSemesterSortValue(semester?: string): number {
  if (!semester) return -1;
  const normalized = semester.trim();
  const match = normalized.match(/(\d{4})\s*-\s*(\d{4})\s*第([一二])学期/);
  if (!match) return -1;
  const startYear = Number(match[1]);
  const termValue = match[3] === "二" ? 2 : 1;
  return startYear * 10 + termValue;
}

function parseExercisesFromText(
  raw: string,
  fileName: string,
): ParsedExerciseDraft[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  const tryJson =
    trimmed.startsWith("[") || fileName.toLowerCase().endsWith(".json");
  if (tryJson) {
    try {
      const arr = JSON.parse(trimmed) as unknown;
      if (!Array.isArray(arr)) return [];
      return arr
        .map((item): ParsedExerciseDraft | null => {
          if (!item || typeof item !== "object") return null;
          const o = item as Record<string, unknown>;
          const text = String(o.text ?? "").trim();
          if (!text) return null;
          let options = Array.isArray(o.options)
            ? (o.options as unknown[])
              .map((x) => String(x).trim())
              .filter(Boolean)
            : defaultOptionsForType("选择题");
          if (options.length < 2) options = defaultOptionsForType("选择题");
          let correctIndex =
            typeof o.correct_index === "number" ? o.correct_index : 0;
          correctIndex = Math.min(
            Math.max(0, correctIndex),
            options.length - 1,
          );
          const topicRaw = String(o.topic ?? KNOWLEDGE_TOPICS[0]);
          const topic = KNOWLEDGE_TOPICS.includes(topicRaw)
            ? topicRaw
            : KNOWLEDGE_TOPICS[0];
          const d = String(o.difficulty ?? "medium");
          const difficulty = (
            ["easy", "medium", "hard"].includes(d) ? d : "medium"
          ) as DifficultyLevel;
          return {
            id: newExerciseId(),
            text,
            type: "选择题",
            topic,
            options,
            correctIndex,
            difficulty,
          };
        })
        .filter((x): x is ParsedExerciseDraft => x !== null);
    } catch {
      return [];
    }
  }

  const sep = "|||";
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const out: ParsedExerciseDraft[] = [];
  for (const line of lines) {
    if (line.startsWith("#")) continue;
    const parts = line.split(sep).map((p) => p.trim());
    const text = parts[0] || "";
    if (!text) continue;
    let options: string[];
    let correctIndex = 0;
    let topic = KNOWLEDGE_TOPICS[0];
    let difficulty: DifficultyLevel = "medium";

    if (parts.length >= 6) {
      const a = parts[1] || "";
      const b = parts[2] || "";
      const c = parts[3] || "";
      const d = parts[4] || "";
      options = [a, b, c, d].filter(Boolean);
      if (options.length < 2) options = defaultOptionsForType("选择题");
      const ci = parseInt(parts[5], 10);
      if (!Number.isNaN(ci)) correctIndex = ci;
      correctIndex = Math.min(Math.max(0, correctIndex), options.length - 1);
      if (parts[6] && KNOWLEDGE_TOPICS.includes(parts[6])) topic = parts[6];
      const dRaw = parts[7];
      if (dRaw && ["easy", "medium", "hard"].includes(dRaw)) {
        difficulty = dRaw as DifficultyLevel;
      }
    } else if (parts.length >= 2) {
      options = parts.slice(1).filter(Boolean);
      if (options.length < 2) options = defaultOptionsForType("选择题");
    } else {
      options = defaultOptionsForType("选择题");
    }

    out.push({
      id: newExerciseId(),
      text,
      type: "选择题",
      topic,
      options,
      correctIndex,
      difficulty,
    });
  }

  return out;
}

function draftToApiPayload(ex: ParsedExerciseDraft) {
  const opts =
    ex.type === "判断题"
      ? ["正确", "错误"]
      : ex.options.map((o) => o.trim()).filter(Boolean);
  const options = opts.length >= 2 ? opts : defaultOptionsForType(ex.type);
  const correctIndex = Math.min(
    Math.max(0, ex.correctIndex),
    options.length - 1,
  );
  return {
    text: ex.text.trim(),
    options,
    correct_index: correctIndex,
    topic: ex.topic,
    difficulty: ex.difficulty,
    explanation: null,
  };
}

function createEmptySingleQuestionForm(): SingleQuestionFormState {
  return {
    text: "",
    options: ["", "", "", ""],
    correctIndex: 0,
    explanation: "",
    topic: KNOWLEDGE_TOPICS[0],
    difficulty: "medium",
  };
}

async function readApiErrorMessage(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { detail?: unknown };
    if (typeof data.detail === "string") return data.detail;
    if (Array.isArray(data.detail))
      return data.detail
        .map((e: { msg?: string }) => e.msg || JSON.stringify(e))
        .join("; ");
    return response.statusText || "请求失败";
  } catch {
    return response.statusText || "请求失败";
  }
}

export const TeacherDashboard: React.FC<TeacherDashboardProps> = ({
  user,
  onLogout,
}) => {
  const [activeTab, setActiveTab] = useState<"classroom" | "profile">(
    "classroom",
  );
  const [classSubview, setClassSubview] = useState<
    "students" | "progress" | "resources" | "messages" | "questions" | "tests"
  >("students");
  const [selectedProgressStudentId, setSelectedProgressStudentId] = useState<string | null>(null);
  const [progressPeriod, setProgressPeriod] = useState<"week" | "month" | "semester">("week");
  const [progressData, setProgressData] = useState<any>(null);
  const [progressLoading, setProgressLoading] = useState(false);
  const [classes, setClasses] = useState<ClassGroup[]>([]);
  const [selectedClass, setSelectedClass] = useState<ClassGroup | null>(null);

  // Create Class Modal State
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [newClassName, setNewClassName] = useState("");
  const [newClassSemester, setNewClassSemester] = useState("");
  const [newClassCode, setNewClassCode] = useState("");
  const [copiedInviteCode, setCopiedInviteCode] = useState<string | null>(null);
  const sortedClasses = [...classes].sort((a, b) => {
    const semesterDiff = getSemesterSortValue(b.semester) - getSemesterSortValue(a.semester);
    if (semesterDiff !== 0) return semesterDiff;
    return a.name.localeCompare(b.name, "zh-CN");
  });

  // Reset Password Modal State (For students)
  const [isResetModalOpen, setIsResetModalOpen] = useState(false);
  const [resetSearchTerm, setResetSearchTerm] = useState("");

  // Change Password Modal State (For teacher)
  const [isChangePwdOpen, setIsChangePwdOpen] = useState(false);
  const [pwdForm, setPwdForm] = useState({ current: "", new: "", confirm: "" });

  // Announcements State
  const [announcements, setAnnouncements] = useState<any[]>([]);
  const [selectedAnnouncement, setSelectedAnnouncement] = useState<any>(null);

  // Profile Edit State
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [currentUser, setCurrentUser] = useState(user);
  const [userLoading, setUserLoading] = useState(true);

  // Questions Management State
  const [allQuestions, setAllQuestions] = useState<any[]>([]);
  const [questionsLoading, setQuestionsLoading] = useState(false);
  const [selectedQuestionTopic, setSelectedQuestionTopic] = useState<
    string | null
  >(null);
  const [editingQuestion, setEditingQuestion] = useState<any>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isSingleQuestionFormOpen, setIsSingleQuestionFormOpen] = useState(false);
  const [singleQuestionForm, setSingleQuestionForm] = useState<SingleQuestionFormState>(
    createEmptySingleQuestionForm(),
  );
  const [isSubmittingSingleQuestion, setIsSubmittingSingleQuestion] = useState(false);
  const [batchUploadFile, setBatchUploadFile] = useState<File | null>(null);
  const [batchUploadError, setBatchUploadError] = useState<string | null>(null);

  // Timed Tests State
  const [classTests, setClassTests] = useState<any[]>([]);
  const [testsLoading, setTestsLoading] = useState(false);
  const [isCreateTestOpen, setIsCreateTestOpen] = useState(false);
  const [isCreatingTest, setIsCreatingTest] = useState(false);
  const [selectedTestQuestionIds, setSelectedTestQuestionIds] = useState<string[]>([]);
  const [statsLoadingId, setStatsLoadingId] = useState<string | null>(null);
  const [publishLoadingId, setPublishLoadingId] = useState<string | null>(null);
  const [testStatsById, setTestStatsById] = useState<Record<string, any>>({});
  // Class Mistakes State
  const [classMistakes, setClassMistakes] = useState<any[]>([]);
  const [mistakesLoading, setMistakesLoading] = useState(false);
  const [mistakesError, setMistakesError] = useState<string | null>(null);
  const [classMistakeStats, setClassMistakeStats] = useState({
    total_mistake_count: 0,
    unique_question_count: 0,
  });
  // Republish Test State
  const [isRepublishModalOpen, setIsRepublishModalOpen] = useState(false);
  const [republishTestId, setRepublishTestId] = useState<string | null>(null);
  const [republishStartTime, setRepublishStartTime] = useState("");
  const [republishLoading, setRepublishLoading] = useState(false);
  const [testForm, setTestForm] = useState({
    name: "",
    total_score: 100,
    pass_score: 60,
    timed_mode: true,
    time_limit_minutes: 60,
    start_time: "",
    allow_retake: false,
    random_order: false,
    answer_release_mode: "immediate",
  });

  // 从API获取用户信息
  useEffect(() => {
    const fetchUserInfo = async () => {
      try {
        const response = await fetch(
          `${API_BASE}/api/users/me/${user.email}`,
        );
        if (response.ok) {
          const userData = await response.json();
          // 合并API返回的数据和现有的user数据
          setCurrentUser({
            ...user,
            name: userData.name || user.name,
            avatar: userData.avatar || user.avatar,
            email: userData.email || user.email,
            teacherId: userData.teacher_id || user.teacherId,
          });
        }
      } catch (error) {
        console.error("获取用户信息失败:", error);
      } finally {
        setUserLoading(false);
      }
    };

    if (user.email) {
      fetchUserInfo();
    }
  }, [user.email]);

  // 从API获取班级列表
  useEffect(() => {
    const fetchClasses = async () => {
      try {
        const response = await fetch(
          `${API_BASE}/api/classes?teacher_id=${currentUser.id}`,
        );
        if (response.ok) {
          const classesData = await response.json();
          const mappedClasses = classesData.map((cls: any) => ({
            ...cls,
            semester: cls.semester || cls.term || "",
            classCode: cls.class_code || cls.classCode || cls.code || "",
            studentCount: cls.student_count || 0,
            averageScore: cls.average_score || 0.0,
            inviteCode: cls.invite_code,
            students: [],
          }));
          setClasses(mappedClasses);
          if (mappedClasses.length > 0 && !selectedClass) {
            setSelectedClass(mappedClasses[0]);
          }
        }
      } catch (error) {
        console.error("获取班级列表失败:", error);
      }
    };

    if (currentUser.id) {
      fetchClasses();
    }
  }, [currentUser.id]);

  // 获取班级详细信息（包含学生列表）
  const fetchClassDetails = async (classId: string) => {
    try {
      const response = await fetch(
        `${API_BASE}/api/classes/${classId}`,
      );
      if (response.ok) {
        const classData = await response.json();
        const mappedClass = {
          ...classData,
          semester: classData.semester || classData.term || "",
          classCode: classData.class_code || classData.classCode || classData.code || "",
          studentCount: classData.student_count || 0,
          averageScore: classData.average_score || 0.0,
          inviteCode: classData.invite_code,
          students:
            classData.students?.map((s: any) => ({
              id: s.id,
              studentId: s.student_id,
              studentAvatar: s.user.avatar,
              name: s.user.name,
              progress: s.progress || 0,
              questionsAsked: s.questions_asked || 0,
              lastLogin: s.last_login,
            })) || [],
        };
        setSelectedClass(mappedClass);
        setClassSubview("students");
        setSelectedProgressStudentId(null);
      }
    } catch (error) {
      console.error("获取班级详情失败:", error);
    }
  };

  const handleSelectClass = (classId: string) => {
    const next = classes.find((cls) => cls.id === classId) || null;
    setSelectedClass(next);
    setClassSubview("students");
    setSelectedProgressStudentId(null);
    setCurrentFolderId(null);
    if (next) {
      fetchClassDetails(next.id);
    }
  };

  // Operation Menu State
  const [openActionMenuId, setOpenActionMenuId] = useState<string | null>(null);

  // Messages State
  const [questions, setQuestions] = useState<TeacherQuestion[]>(
    MOCK_TEACHER_QUESTIONS,
  );
  const [replyModalOpen, setReplyModalOpen] = useState(false);
  const [currentQuestion, setCurrentQuestion] =
    useState<TeacherQuestion | null>(null);
  const [replyText, setReplyText] = useState("");

  // 获取教师问题列表
  useEffect(() => {
    const fetchQuestions = async () => {
      try {
        const response = await fetch(
          `${API_BASE}/api/teacher-questions/`,
        );
        if (response.ok) {
          const questionsData = await response.json();
          const mappedQuestions = questionsData.map((q: any) => ({
            ...q,
            studentName: q.student_name || "匿名", // 这里的 key 要对应上 SQL 里的别名
            studentAvatar: q.student_avatar || "",
            timestamp: new Date(q.created_at).toLocaleString(),
            replyTimestamp: q.reply_timestamp
              ? new Date(q.reply_timestamp).toLocaleString()
              : undefined,
          }));
          setQuestions(mappedQuestions);
        }
      } catch (error) {
        console.error("获取问题列表失败:", error);
      }
    };

    fetchQuestions();
  }, []);

  // 获取所有习题列表
  const fetchAllQuestions = async () => {
    if (!selectedClass) {
      setAllQuestions([]);
      return;
    }
    setQuestionsLoading(true);
    try {
      const response = await fetch(
        `${API_BASE}/api/questions/?class_id=${selectedClass.id}`,
      );
      if (response.ok) {
        const data = await response.json();
        const mappedData = data.map((q: any) => ({
          ...q,
          correctIndex: q.correct_index,
        }));
        setAllQuestions(mappedData);
      }
    } catch (error) {
      console.error("获取习题列表失败:", error);
    } finally {
      setQuestionsLoading(false);
    }
  };

  useEffect(() => {
    if (classSubview === "questions" && selectedClass) {
      void fetchAllQuestions();
    }
  }, [classSubview, selectedClass?.id]);

  useEffect(() => {
    if (classSubview === "progress" && selectedClass) {
      void fetchLearningProgress(progressPeriod, selectedProgressStudentId);
    }
  }, [classSubview, selectedClass?.id, progressPeriod, selectedProgressStudentId]);

  const fetchLearningProgress = async (period: "week" | "month" | "semester", studentId?: string | null) => {
    if (!selectedClass) return;
    setProgressLoading(true);
    try {
      const params = new URLSearchParams({ period });
      if (studentId) params.set("student_id", studentId);
      const response = await fetch(
        `${API_BASE}/api/practices/learning-progress/${selectedClass.id}?${params.toString()}`,
      );
      if (!response.ok) {
        throw new Error(await readApiErrorMessage(response));
      }
      const data = await response.json();
      setProgressData(data);
    } catch (error) {
      console.error("获取学习进度失败:", error);
    } finally {
      setProgressLoading(false);
    }
  };

  const fetchClassTests = async () => {
    if (!selectedClass) {
      setClassTests([]);
      return;
    }
    setTestsLoading(true);
    try {
      const response = await fetch(`${API_BASE}/api/tests/class/${selectedClass.id}`);
      if (!response.ok) {
        throw new Error(await readApiErrorMessage(response));
      }
      setClassTests(await response.json());
    } catch (error) {
      console.error("获取测试列表失败:", error);
      alert(error instanceof Error ? error.message : "获取测试列表失败");
    } finally {
      setTestsLoading(false);
    }
  };

  const fetchClassMistakesData = async () => {
    if (!selectedClass) {
      setClassMistakes([]);
      return;
    }
    setMistakesLoading(true);
    setMistakesError(null);
    try {
      const data = await fetchClassMistakes(selectedClass.id);
      setClassMistakes(data.mistakes);
      setClassMistakeStats({
        total_mistake_count: data.total_mistake_count,
        unique_question_count: data.unique_question_count,
      });
    } catch (error) {
      console.error("获取班级错题统计失败:", error);
      setMistakesError(error instanceof Error ? error.message : "获取班级错题统计失败");
    } finally {
      setMistakesLoading(false);
    }
  };

  useEffect(() => {
    if (classSubview === "tests" && selectedClass) {
      void fetchClassTests();
      void fetchAllQuestions();
      void fetchClassMistakesData();
    }
  }, [classSubview, selectedClass?.id]);

  const resetTestForm = () => {
    setTestForm({
      name: "",
      total_score: 100,
      pass_score: 60,
      timed_mode: true,
      time_limit_minutes: 60,
      start_time: "",
      allow_retake: false,
      random_order: false,
      answer_release_mode: "immediate",
    });
    setSelectedTestQuestionIds([]);
  };

  const handleCreateTest = async () => {
    if (!selectedClass) {
      alert("请先选择班级");
      return;
    }
    if (!testForm.name.trim()) {
      alert("请输入测试名称");
      return;
    }
    if (selectedTestQuestionIds.length === 0) {
      alert("请至少选择一道题目");
      return;
    }

    const selectedQuestions = allQuestions.filter((q) => selectedTestQuestionIds.includes(q.id));
    const payload = {
      class_id: selectedClass.id,
      teacher_id: currentUser.id,
      name: testForm.name.trim(),
      total_score: Number(testForm.total_score) || 100,
      pass_score: Number(testForm.pass_score) || 60,
      timed_mode: Boolean(testForm.timed_mode),
      time_limit_minutes: testForm.timed_mode ? Number(testForm.time_limit_minutes) || 60 : null,
      start_time: testForm.start_time
        ? new Date(testForm.start_time).toISOString()
        : null,
      allow_retake: Boolean(testForm.allow_retake),
      random_order: Boolean(testForm.random_order),
      answer_release_mode: testForm.answer_release_mode,
      questions: selectedQuestions.map((q: any) => ({
        question_type: "single",
        text: q.text,
        options: Array.isArray(q.options) ? q.options : [],
        correct_answer: Array.isArray(q.options)
          ? q.options[q.correctIndex] ?? q.correctIndex
          : q.correctIndex,
        score: 0,
        explanation: q.explanation || null,
        topic: q.topic || null,
        difficulty: q.difficulty || null,
      })),
    };

    setIsCreatingTest(true);
    try {
      const response = await fetch(`${API_BASE}/api/tests/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        throw new Error(await readApiErrorMessage(response));
      }
      alert("测试创建成功");
      setIsCreateTestOpen(false);
      resetTestForm();
      await fetchClassTests();
    } catch (error) {
      console.error("创建测试失败:", error);
      alert(error instanceof Error ? error.message : "创建测试失败");
    } finally {
      setIsCreatingTest(false);
    }
  };

  const handleDeleteTest = async (testId: string) => {
    if (!confirm("确定删除该测试吗？")) return;
    try {
      const response = await fetch(`${API_BASE}/api/tests/${testId}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        throw new Error(await readApiErrorMessage(response));
      }
      await fetchClassTests();
    } catch (error) {
      console.error("删除测试失败:", error);
      alert(error instanceof Error ? error.message : "删除测试失败");
    }
  };

  const handleOpenRepublishModal = (testId: string) => {
    setRepublishTestId(testId);
    // 默认设置为当前时间
    const now = new Date();
    now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
    setRepublishStartTime(now.toISOString().slice(0, 16));
    setIsRepublishModalOpen(true);
  };

  const handleCloseRepublishModal = () => {
    setIsRepublishModalOpen(false);
    setRepublishTestId(null);
    setRepublishStartTime("");
    setRepublishLoading(false);
  };

  const handleRepublishTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!republishTestId || !republishStartTime) return;

    setRepublishLoading(true);
    try {
      const response = await fetch(
        `${API_BASE}/api/tests/${republishTestId}/republish`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ start_time: republishStartTime }),
        }
      );
      if (!response.ok) {
        throw new Error(await readApiErrorMessage(response));
      }
      alert("测试已再次发布成功！");
      handleCloseRepublishModal();
      await fetchClassTests();
    } catch (error) {
      console.error("再次发布测试失败:", error);
      alert(error instanceof Error ? error.message : "再次发布测试失败");
    } finally {
      setRepublishLoading(false);
    }
  };

  const handleLoadTestStats = async (testId: string) => {
    setStatsLoadingId(testId);
    try {
      const response = await fetch(`${API_BASE}/api/tests/${testId}/stats`);
      if (!response.ok) {
        throw new Error(await readApiErrorMessage(response));
      }
      const stats = await response.json();
      setTestStatsById((prev) => ({ ...prev, [testId]: stats }));
    } catch (error) {
      console.error("获取测试统计失败:", error);
      alert(error instanceof Error ? error.message : "获取测试统计失败");
    } finally {
      setStatsLoadingId(null);
    }
  };

  const handleTogglePublishTest = async (testId: string, isPublished: boolean) => {
    setPublishLoadingId(testId);
    try {
      const endpoint = isPublished ? "unpublish" : "publish";
      const response = await fetch(`${API_BASE}/api/tests/${testId}/${endpoint}`, {
        method: "POST",
      });
      if (!response.ok) {
        throw new Error(await readApiErrorMessage(response));
      }
      await fetchClassTests();
    } catch (error) {
      console.error("更新发布状态失败:", error);
      alert(error instanceof Error ? error.message : "更新发布状态失败");
    } finally {
      setPublishLoadingId(null);
    }
  };

  // 从API获取公告
  useEffect(() => {
    const fetchAnnouncements = async () => {
      try {
        const response = await fetch(
          `${API_BASE}/api/announcements?target_audience=teachers`,
        );
        if (response.ok) {
          const data = await response.json();
          setAnnouncements(data);
        }
      } catch (error) {
        console.error("获取公告失败:", error);
      }
    };

    fetchAnnouncements();
  }, []);

  // Resource Upload States
  const [isExerciseModalOpen, setIsExerciseModalOpen] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isImportingExercises, setIsImportingExercises] = useState(false);
  const [parsedExercises, setParsedExercises] = useState<ParsedExerciseDraft[]>(
    [],
  );

  // Course Materials States
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [isFolderModalOpen, setIsFolderModalOpen] = useState(false);
  const [isRenameFolderModalOpen, setIsRenameFolderModalOpen] = useState(false);
  const [selectedClassForUpload, setSelectedClassForUpload] = useState<
    string | null
  >(null);
  const [uploadForm, setUploadForm] = useState({
    title: "",
    description: "",
    chapter: "",
    folder_id: "",
    file: null as File | null,
  });
  const [materials, setMaterials] = useState<any[]>([]);
  const [folders, setFolders] = useState<any[]>([]);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [folderForm, setFolderForm] = useState({
    name: "",
    parent_id: "",
  });
  const [renameFolderForm, setRenameFolderForm] = useState({
    folderId: "",
    name: "",
  });
  const [isMaterialsLoading, setIsMaterialsLoading] = useState(false);

  // Fetch course materials for selected class
  useEffect(() => {
    const fetchMaterials = async () => {
      if (!selectedClass) {
        setMaterials([]);
        setFolders([]);
        setCurrentFolderId(null);
        return;
      }

      setCurrentFolderId(null);

      setIsMaterialsLoading(true);
      try {
        // Fetch materials
        const materialsResponse = await fetch(
          `${API_BASE}/api/materials/class/${selectedClass.id}`,
        );
        if (materialsResponse.ok) {
          const data = await materialsResponse.json();
          setMaterials(data);
        }

        // Fetch folders
        const foldersResponse = await fetch(
          `${API_BASE}/api/materials/folders/class/${selectedClass.id}`,
        );
        if (foldersResponse.ok) {
          const foldersData = await foldersResponse.json();
          setFolders(foldersData);
        }
      } catch (error) {
        console.error("获取文件失败:", error);
      } finally {
        setIsMaterialsLoading(false);
      }
    };

    fetchMaterials();
  }, [selectedClass]);

  useEffect(() => {
    if (!openActionMenuId) return;
    const onMouseDown = () => setOpenActionMenuId(null);
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [openActionMenuId]);

  // Create folder function
  const handleCreateFolder = async () => {
    if (!selectedClass || !folderForm.name.trim()) {
      alert("请选择班级并输入文件夹名称");
      return;
    }

    try {
      const formData = new FormData();
      formData.append("class_id", selectedClass.id);
      formData.append("teacher_id", currentUser.id);
      formData.append("name", folderForm.name.trim());
      if (folderForm.parent_id) {
        formData.append("parent_id", folderForm.parent_id);
      }

      const response = await fetch(
        `${API_BASE}/api/materials/folders`,
        {
          method: "POST",
          body: formData,
        },
      );

      if (response.ok) {
        // Refresh folders list
        const foldersResponse = await fetch(
          `${API_BASE}/api/materials/folders/class/${selectedClass.id}`,
        );
        if (foldersResponse.ok) {
          const foldersData = await foldersResponse.json();
          setFolders(foldersData);
        }
        setIsFolderModalOpen(false);
        setFolderForm({ name: "", parent_id: "" });
      } else {
        throw new Error(await readApiErrorMessage(response));
      }
    } catch (error) {
      console.error("创建文件夹失败:", error);
      alert(error instanceof Error ? error.message : "创建文件夹失败，请重试");
    }
  };

  //上传课件资料
  const handleMaterialUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClassForUpload) {
      alert("请选择要上传到的班级。");
      return;
    }
    if (!uploadForm.title.trim()) {
      alert("请填写文件标题。");
      return;
    }
    if (!uploadForm.file) {
      alert("请选择要上传的文件。");
      return;
    }

    const formData = new FormData();
    formData.append("class_id", selectedClassForUpload);
    formData.append("teacher_id", currentUser.id);
    formData.append("title", uploadForm.title);
    formData.append("description", uploadForm.description);
    formData.append("chapter", uploadForm.chapter);
    if (uploadForm.folder_id) {
      formData.append("folder_id", uploadForm.folder_id);
    }
    formData.append("file", uploadForm.file);

    try {
      const response = await fetch(`${API_BASE}/api/materials/`, {
        method: "POST",
        body: formData,
      });

      if (response.ok) {
        alert("文件上传成功！");
        setIsUploadModalOpen(false);
        setUploadForm({
          title: "",
          description: "",
          chapter: "",
          folder_id: "",
          file: null,
        });
        // Refresh materials list
        if (selectedClass && selectedClass.id === selectedClassForUpload) {
          const response = await fetch(
            `${API_BASE}/api/materials/class/${selectedClass.id}`,
          );
          if (response.ok) {
            const data = await response.json();
            setMaterials(data);
          }
        }
      } else {
        throw new Error(await readApiErrorMessage(response));
      }
    } catch (error) {
      console.error("上传失败:", error);
      alert(error instanceof Error ? error.message : "上传失败，请重试");
    }
  };

  const openFolderCreateModal = () => {
    if (!selectedClass) {
      alert("请先选择一个班级");
      return;
    }
    setFolderForm({ name: "", parent_id: "" });
    setIsFolderModalOpen(true);
  };

  const openMaterialUploadModal = () => {
    if (classes.length === 0) {
      alert("请先在上方创建班级，再上传课程资料。");
      return;
    }
    if (!currentFolderId) {
      alert("请先在左侧选择一个文件夹，再上传资料。");
      return;
    }
    setSelectedClassForUpload(selectedClass?.id ?? classes[0]?.id ?? null);
    setUploadForm((prev) => ({
      ...prev,
      folder_id: currentFolderId ?? "",
    }));
    setIsUploadModalOpen(true);
  };

  const getFolderPath = (folderId: string | null) => {
    if (!folderId) return [] as any[];
    const map = new Map(folders.map((f) => [f.id, f]));
    const path: any[] = [];
    let cur: any | undefined = map.get(folderId);
    const visited = new Set<string>();
    while (cur && !visited.has(cur.id)) {
      visited.add(cur.id);
      path.unshift(cur);
      cur = cur.parent_id ? map.get(cur.parent_id) : undefined;
    }
    return path;
  };

  const renderFolderTree = (parentId: string | null, depth: number) => {
    const children = folders
      .filter((f) => !f.parent_id)
      .sort((a, b) => (a.name || "").localeCompare(b.name || "", "zh-CN"));

    return children.map((folder) => (
      <button
        key={folder.id}
        type="button"
        onClick={() => setCurrentFolderId(folder.id)}
        className={`w-full text-left px-3 py-2 rounded-lg text-sm hover:bg-gray-50 ${currentFolderId === folder.id ? "bg-blue-50 text-blue-700" : "text-gray-700"}`}
      >
        {folder.name}
      </button>
    ));
  };

  const childFolders = selectedClass
    ? folders.filter((f) => !f.parent_id)
    : [];
  const childFiles = selectedClass
    ? materials.filter((m) => (currentFolderId ? m.folder_id === currentFolderId : !m.folder_id))
    : [];

  const handleMoveFolderPrompt = async (folderId: string) => {
    if (!selectedClass) return;
    const target = prompt("请输入目标文件夹ID（留空移动到根目录）：", "");
    if (target === null) return;
    try {
      const formData = new FormData();
      formData.append("teacher_id", currentUser.id);
      if (target.trim()) formData.append("parent_id", target.trim());
      const resp = await fetch(
        `${API_BASE}/api/materials/folders/${folderId}/move`,
        { method: "PUT", body: formData },
      );
      if (!resp.ok) throw new Error(await readApiErrorMessage(resp));
      if (selectedClass) {
        const foldersResponse = await fetch(
          `${API_BASE}/api/materials/folders/class/${selectedClass.id}`,
        );
        if (foldersResponse.ok) setFolders(await foldersResponse.json());
      }
    } catch (e) {
      alert(e instanceof Error ? e.message : "移动失败");
    }
  };

  const handleMoveFilePrompt = async (materialId: string) => {
    if (!selectedClass) return;
    const target = prompt("请输入目标文件夹ID（留空移动到根目录）：", "");
    if (target === null) return;
    try {
      const formData = new FormData();
      formData.append("teacher_id", currentUser.id);
      if (target.trim()) formData.append("folder_id", target.trim());
      const resp = await fetch(
        `${API_BASE}/api/materials/${materialId}/move`,
        { method: "PUT", body: formData },
      );
      if (!resp.ok) throw new Error(await readApiErrorMessage(resp));
      if (selectedClass) {
        const matsResp = await fetch(
          `${API_BASE}/api/materials/class/${selectedClass.id}`,
        );
        if (matsResp.ok) setMaterials(await matsResp.json());
      }
    } catch (e) {
      alert(e instanceof Error ? e.message : "移动失败");
    }
  };

  const handleRenameFilePrompt = async (m: any) => {
    const newTitle = prompt("请输入新标题：", m.title || "");
    if (newTitle === null) return;
    try {
      const formData = new FormData();
      formData.append("teacher_id", currentUser.id);
      formData.append("title", newTitle);
      const resp = await fetch(
        `${API_BASE}/api/materials/${m.id}/rename`,
        { method: "PUT", body: formData },
      );
      if (!resp.ok) throw new Error(await readApiErrorMessage(resp));
      if (selectedClass) {
        const matsResp = await fetch(
          `${API_BASE}/api/materials/class/${selectedClass.id}`,
        );
        if (matsResp.ok) setMaterials(await matsResp.json());
      }
    } catch (e) {
      alert(e instanceof Error ? e.message : "重命名失败");
    }
  };

  // Handle file selection
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      setUploadForm((prev) => ({ ...prev, file: e.target.files[0] }));
    }
  };

  //删除课件资料
  const handleDeleteMaterial = async (materialId: string) => {
    if (!confirm("确定要删除这个文件吗？")) return;

    try {
      const response = await fetch(
        `${API_BASE}/api/materials/${materialId}?teacher_id=${encodeURIComponent(currentUser.id)}`,
        { method: "DELETE" },
      );

      if (response.ok) {
        alert("文件删除成功！");
        // Refresh materials list
        if (selectedClass) {
          const response = await fetch(
            `${API_BASE}/api/materials/class/${selectedClass.id}`,
          );
          if (response.ok) {
            const data = await response.json();
            setMaterials(data);
          }
        }
      } else {
        throw new Error(await readApiErrorMessage(response));
      }
    } catch (error) {
      console.error("删除失败:", error);
      alert(error instanceof Error ? error.message : "删除失败，请重试");
    }
  };

  const handleRenameFolder = (folder: any) => {
    setRenameFolderForm({
      folderId: folder.id,
      name: folder.name,
    });
    setIsRenameFolderModalOpen(true);
  };

  const handleDeleteFolder = async (folderId: string) => {
    if (!confirm("确定要删除这个文件夹吗？文件夹内的文件将移到根目录。"))
      return;

    try {
      const response = await fetch(
        `${API_BASE}/api/materials/folders/${folderId}?teacher_id=${encodeURIComponent(currentUser.id)}`,
        { method: "DELETE" },
      );

      if (response.ok) {
        alert("文件夹删除成功！");
        // Refresh folders list
        if (selectedClass) {
          const foldersResponse = await fetch(
            `${API_BASE}/api/materials/folders/class/${selectedClass.id}`,
          );
          if (foldersResponse.ok) {
            const foldersData = await foldersResponse.json();
            setFolders(foldersData);
          }

          // Refresh materials list
          const materialsResponse = await fetch(
            `${API_BASE}/api/materials/class/${selectedClass.id}`,
          );
          if (materialsResponse.ok) {
            const materialsData = await materialsResponse.json();
            setMaterials(materialsData);
          }
        }
      } else {
        throw new Error(await readApiErrorMessage(response));
      }
    } catch (error) {
      console.error("删除失败:", error);
      alert(error instanceof Error ? error.message : "删除失败，请重试");
    }
  };

  const handleSaveFolderRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameFolderForm.name.trim()) {
      alert("请输入文件夹名称");
      return;
    }

    try {
      const formData = new FormData();
      formData.append("name", renameFolderForm.name);
      formData.append("teacher_id", currentUser.id);

      const response = await fetch(
        `${API_BASE}/api/materials/folders/${renameFolderForm.folderId}`,
        {
          method: "PUT",
          body: formData,
        },
      );

      if (response.ok) {
        alert("文件夹重命名成功！");
        setIsRenameFolderModalOpen(false);
        // Refresh folders list
        if (selectedClass) {
          const foldersResponse = await fetch(
            `${API_BASE}/api/materials/folders/class/${selectedClass.id}`,
          );
          if (foldersResponse.ok) {
            const foldersData = await foldersResponse.json();
            setFolders(foldersData);
          }
        }
      } else {
        throw new Error(await readApiErrorMessage(response));
      }
    } catch (error) {
      console.error("重命名失败:", error);
      alert(error instanceof Error ? error.message : "重命名失败，请重试");
    }
  };

  // 编辑习题
  const handleEditQuestion = (question: any) => {
    setEditingQuestion(question);
    setIsEditModalOpen(true);
  };

  // 保存编辑的习题
  const handleSaveQuestion = async () => {
    if (!editingQuestion) return;

    try {
      const response = await fetch(
        `${API_BASE}/api/questions/${editingQuestion.id}`,
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            text: editingQuestion.text,
            options: editingQuestion.options,
            correct_index: editingQuestion.correctIndex,
            topic: editingQuestion.topic,
            difficulty: editingQuestion.difficulty,
            class_id: selectedClass?.id,
            explanation: editingQuestion.explanation || null,
          }),
        },
      );

      if (response.ok) {
        alert("习题更新成功！");
        setIsEditModalOpen(false);
        fetchAllQuestions();
      } else {
        throw new Error(await readApiErrorMessage(response));
      }
    } catch (error) {
      console.error("更新习题失败:", error);
      alert(error instanceof Error ? error.message : "更新失败，请重试");
    }
  };

  // 删除习题
  const handleDeleteQuestion = async (questionId: string) => {
    if (!confirm("确定要删除这个习题吗？")) return;

    try {
      const response = await fetch(
        `${API_BASE}/api/questions/${questionId}`,
        { method: "DELETE" },
      );

      if (response.ok) {
        alert("习题删除成功！");
        fetchAllQuestions();
      } else {
        throw new Error(await readApiErrorMessage(response));
      }
    } catch (error) {
      console.error("删除习题失败:", error);
      alert(error instanceof Error ? error.message : "删除失败，请重试");
    }
  };

  const handleSingleQuestionOptionChange = (index: number, value: string) => {
    setSingleQuestionForm((prev) => {
      const nextOptions = [...prev.options];
      nextOptions[index] = value;
      return { ...prev, options: nextOptions };
    });
  };

  const handleCreateSingleQuestion = async () => {
    if (!selectedClass) {
      alert("请先选择班级");
      return;
    }

    const cleanedOptions = singleQuestionForm.options.map((option) => option.trim());
    if (!singleQuestionForm.text.trim()) {
      alert("请输入题干");
      return;
    }
    if (cleanedOptions.some((option) => !option)) {
      alert("请完整填写 A/B/C/D 四个选项");
      return;
    }

    setIsSubmittingSingleQuestion(true);
    try {
      const response = await fetch(`${API_BASE}/api/questions/`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text: singleQuestionForm.text.trim(),
          options: cleanedOptions,
          correct_index: singleQuestionForm.correctIndex,
          topic: singleQuestionForm.topic,
          difficulty: singleQuestionForm.difficulty,
          class_id: selectedClass.id,
          explanation: singleQuestionForm.explanation.trim() || null,
        }),
      });

      if (!response.ok) {
        throw new Error(await readApiErrorMessage(response));
      }

      alert("习题添加成功");
      setIsSingleQuestionFormOpen(false);
      setSingleQuestionForm(createEmptySingleQuestionForm());
      await fetchAllQuestions();
    } catch (error) {
      console.error("新增习题失败:", error);
      alert(error instanceof Error ? error.message : "新增习题失败，请重试");
    } finally {
      setIsSubmittingSingleQuestion(false);
    }
  };

  const downloadTemplate = () => {
    const rows = [
      {
        题干: "设 A={1,2}, B={2,3}，则 A∪B = ?",
        选项A: "{1,2}",
        选项B: "{2,3}",
        选项C: "{1,2,3}",
        选项D: "{1,3}",
        知识点: "集合论",
        难度: "medium",
        正确答案: "C",
        解析: "并集包含两个集合中的所有元素。",
      },
    ];
    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "习题模板");
    XLSX.writeFile(workbook, "习题导入模板.xlsx");
  };

  const handleBatchUploadFileChange = (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    setBatchUploadError(null);
    setBatchUploadFile(event.target.files?.[0] || null);
  };

  const handleBatchImport = async () => {
    if (!selectedClass) {
      setBatchUploadError("请先选择班级");
      return;
    }
    if (!batchUploadFile) {
      setBatchUploadError("请选择要导入的 Excel 或 CSV 文件");
      return;
    }

    setIsImportingExercises(true);
    setBatchUploadError(null);

    try {
      const buffer = await batchUploadFile.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: "array" });
      const sheetName = workbook.SheetNames[0];
      const sheet = workbook.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
        defval: "",
      });

      const payload = rows.map((row, index) => {
        const text = String(row["题干"] ?? "").trim();
        const options = ["选项A", "选项B", "选项C", "选项D"].map((key) =>
          String(row[key] ?? "").trim(),
        );
        const topicRaw = String(row["知识点"] ?? "").trim();
        const difficultyRaw = String(row["难度"] ?? "medium").trim().toLowerCase();
        const answer = String(row["正确答案"] ?? "").trim().toUpperCase();
        const explanation = String(row["解析"] ?? "").trim();
        const answerIndex = ["A", "B", "C", "D"].indexOf(answer);
        const topic = KNOWLEDGE_TOPICS.includes(topicRaw)
          ? topicRaw
          : KNOWLEDGE_TOPICS[0];
        const difficulty = ["easy", "medium", "hard"].includes(difficultyRaw)
          ? difficultyRaw
          : "medium";

        if (!text) {
          throw new Error(`第 ${index + 2} 行缺少题干`);
        }
        if (options.some((option) => !option)) {
          throw new Error(`第 ${index + 2} 行存在空选项`);
        }
        if (answerIndex < 0) {
          throw new Error(`第 ${index + 2} 行正确答案需为 A/B/C/D`);
        }

        return {
          text,
          options,
          correct_index: answerIndex,
          topic,
          difficulty,
          class_id: selectedClass.id,
          explanation: explanation || null,
        };
      });

      if (payload.length === 0) {
        throw new Error("文件中没有可导入的数据");
      }

      const response = await fetch(`${API_BASE}/api/questions/bulk`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        throw new Error(await readApiErrorMessage(response));
      }

      const created = (await response.json()) as unknown[];
      alert(`成功导入 ${created.length} 道习题`);
      setIsExerciseModalOpen(false);
      setBatchUploadFile(null);
      await fetchAllQuestions();
    } catch (error) {
      console.error("批量导入习题失败:", error);
      setBatchUploadError(
        error instanceof Error ? error.message : "批量导入失败，请重试",
      );
    } finally {
      setIsImportingExercises(false);
    }
  };

  //下载课件资料
  const handleDownloadMaterial = async (
    materialId: string,
    filename: string,
  ) => {
    try {
      const response = await fetch(
        `${API_BASE}/api/materials/${materialId}/download`,
      );

      if (!response.ok) {
        throw new Error(await readApiErrorMessage(response));
      }

      const blob = await response.blob();
      const objectUrl = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = filename || "资料文件";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(objectUrl);
    } catch (error) {
      console.error("下载失败:", error);
      alert(error instanceof Error ? error.message : "下载失败，请重试");
    }
  };

  const statsData = [
    { name: "集合论", correct: 85, total: 100 },
    { name: "图论", correct: 60, total: 100 },
    { name: "逻辑", correct: 92, total: 100 },
    { name: "代数", correct: 45, total: 100 },
  ];

  const generateInviteCode = () => {
    // Generate a random 6-character alphanumeric code
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let result = "";
    for (let i = 0; i < 6; i++) {
      result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
  };

  const handleCopyInviteCode = async (inviteCode: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(inviteCode);
      } else {
        const textArea = document.createElement("textarea");
        textArea.value = inviteCode;
        textArea.style.position = "fixed";
        textArea.style.opacity = "0";
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        const copied = document.execCommand("copy");
        document.body.removeChild(textArea);
        if (!copied) {
          throw new Error("复制失败");
        }
      }

      setCopiedInviteCode(inviteCode);
      window.setTimeout(() => {
        setCopiedInviteCode((current) =>
          current === inviteCode ? null : current,
        );
      }, 2000);
    } catch (error) {
      console.error("复制加课码失败:", error);
      alert("复制失败，请手动复制加课码");
    }
  };

  const handleCreateClass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newClassName.trim()) return;

    try {
      const response = await fetch(`${API_BASE}/api/classes/`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: newClassName,
          semester: newClassSemester,
          class_code: newClassCode,
          teacher_id: currentUser.id,
        }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(errorText || "创建班级失败");
      }

      const newClass = await response.json();
      const mappedClass = {
        ...newClass,
        semester: newClass.semester || newClassSemester,
        classCode: newClass.class_code || newClass.classCode || newClassCode,
        studentCount: newClass.student_count || 0,
        averageScore: newClass.average_score || 0.0,
        inviteCode: newClass.invite_code,
        students: [],
      };
      const updatedClasses = [...classes, mappedClass];
      setClasses(updatedClasses);
      setSelectedClass(mappedClass);
      setClassSubview("students");
      setNewClassName("");
      setNewClassSemester("");
      setNewClassCode("");
      setIsCreateModalOpen(false);
      alert("班级创建成功");
    } catch (error) {
      console.error("创建班级失败:", error);
      alert(error instanceof Error ? error.message : "创建班级失败，请重试");
    }
  };

  const handleExportList = () => {
    if (!selectedClass || selectedClass.students.length === 0) {
      alert("该班级暂无学生数据");
      return;
    }

    // Add BOM for Excel Chinese characters support
    const csvContent =
      "data:text/csv;charset=utf-8,\uFEFF" +
      "姓名,学号,进度,问答次数,最后登录\n" +
      selectedClass.students
        .map(
          (s) =>
            `${s.name},${s.studentId},${s.progress},${s.questionsAsked},${s.lastLogin}`,
        )
        .join("\n");

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute(
      "download",
      `${selectedClass?.name || "班级"}_学生名单.csv`,
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleResetPassword = (studentId: string, studentName: string) => {
    // In a real app, this would call an API
    if (
      confirm(
        `确定要将学生 ${studentName} (ID: ${studentId}) 的密码重置为 "123456" 吗？`,
      )
    ) {
      alert("密码已重置成功！");
      setOpenActionMenuId(null);
    }
  };

  const handleDeleteStudent = (studentId: string, studentName: string) => {
    if (confirm(`确定要将学生 ${studentName} 移出班级吗？此操作无法撤销。`)) {
      if (!selectedClass) return;
      // Update both local selectedClass state and main classes state
      const updatedStudents = selectedClass.students.filter(
        (s) => s.id !== studentId,
      );
      const updatedCount = selectedClass.studentCount - 1;

      const updatedClasses = classes.map((c) => {
        if (c.id === selectedClass.id) {
          return {
            ...c,
            students: updatedStudents,
            studentCount: updatedCount,
          };
        }
        return c;
      });

      setClasses(updatedClasses);
      setSelectedClass({
        ...selectedClass,
        students: updatedStudents,
        studentCount: updatedCount,
      });
      setOpenActionMenuId(null);
    }
  };

  const handleChangePassword = (e: React.FormEvent) => {
    e.preventDefault();
    if (pwdForm.new !== pwdForm.confirm) {
      alert("两次输入的密码不一致！");
      return;
    }
    if (pwdForm.new.length < 6) {
      alert("新密码长度不能少于6位！");
      return;
    }
    // API call would go here
    alert("密码修改成功！请重新登录。");
    setIsChangePwdOpen(false);
    setPwdForm({ current: "", new: "", confirm: "" });
    onLogout();
  };

  const openReplyModal = (q: TeacherQuestion) => {
    setCurrentQuestion(q);
    setReplyText("");
    setReplyModalOpen(true);
  };

  const handleSendReply = async () => {
    if (!currentQuestion || !replyText.trim()) return;

    try {
      const response = await fetch(
        `${API_BASE}/api/teacher-questions/${currentQuestion.id}`,
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            reply: replyText,
          }),
        },
      );

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.detail || "回复失败");
      }

      const updatedQuestion = await response.json();
      const updatedQuestions = questions.map((q) => {
        if (q.id === currentQuestion.id) {
          return {
            ...q,
            status: "replied" as const,
            reply: replyText,
            replyTimestamp: new Date().toLocaleString(),
          };
        }
        return q;
      });

      setQuestions(updatedQuestions);
      setReplyModalOpen(false);
      setCurrentQuestion(null);
      setReplyText("");
      alert("回复成功！");
    } catch (error) {
      console.error("回复失败:", error);
      alert(error instanceof Error ? error.message : "回复失败，请重试");
    }
  };

  // --- Resource Upload Handlers ---

  const handleCoursewareUpload = () => {
    openMaterialUploadModal();
  };

  const handleExerciseUpload = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".txt,.json,.csv,.doc,.docx,.pdf";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;

      setIsExerciseModalOpen(true);
      setIsAnalyzing(true);
      setParsedExercises([]);

      const run = async () => {
        try {
          const name = file.name.toLowerCase();
          let list: ParsedExerciseDraft[] = [];
          if (
            name.endsWith(".txt") ||
            name.endsWith(".csv") ||
            name.endsWith(".json")
          ) {
            const text = await file.text();
            list = parseExercisesFromText(text, file.name);
          } else {
            try {
              const text = await file.text();
              const sample = text.slice(0, 800);
              const looksText =
                sample.length > 10 &&
                !/[\u0000-\u0008]/.test(sample) &&
                /[\u4e00-\u9fff\s\w.,;:?'"()[\]{}]/.test(sample);
              if (looksText) list = parseExercisesFromText(text, file.name);
            } catch {
              /* 二进制文件 */
            }
          }
          setParsedExercises(list);
          if (list.length === 0) {
            alert(
              "未能从文件中解析出题目。请使用 UTF-8 文本：每行一题，或用 JSON 数组；详细格式见弹窗内说明。",
            );
          }
        } finally {
          setIsAnalyzing(false);
        }
      };
      void run();
    };
    input.click();
  };

  const updateExerciseType = (id: string, type: string) => {
    setParsedExercises((prev) =>
      prev.map((ex) => {
        if (ex.id !== id) return ex;
        const options =
          type === "判断题"
            ? ["正确", "错误"]
            : ex.options.length >= 2
              ? ex.options
              : defaultOptionsForType(type);
        return { ...ex, type, options, correctIndex: 0 };
      }),
    );
  };

  const updateExerciseTopic = (id: string, topic: string) => {
    setParsedExercises((prev) =>
      prev.map((ex) => (ex.id === id ? { ...ex, topic } : ex)),
    );
  };

  const updateExerciseText = (id: string, text: string) => {
    setParsedExercises((prev) =>
      prev.map((ex) => (ex.id === id ? { ...ex, text } : ex)),
    );
  };

  const updateExerciseOption = (id: string, index: number, value: string) => {
    setParsedExercises((prev) =>
      prev.map((ex) => {
        if (ex.id !== id) return ex;
        const next = [...ex.options];
        next[index] = value;
        return { ...ex, options: next };
      }),
    );
  };

  const updateExerciseCorrect = (id: string, correctIndex: number) => {
    setParsedExercises((prev) =>
      prev.map((ex) => (ex.id === id ? { ...ex, correctIndex } : ex)),
    );
  };

  const updateExerciseDifficulty = (
    id: string,
    difficulty: DifficultyLevel,
  ) => {
    setParsedExercises((prev) =>
      prev.map((ex) => (ex.id === id ? { ...ex, difficulty } : ex)),
    );
  };

  const confirmExerciseImport = async () => {
    const payload = parsedExercises.map(draftToApiPayload);
    const invalid = payload.find(
      (p) => !p.text || p.options.filter(Boolean).length < 2,
    );
    if (invalid) {
      alert("请确保每道题都有题干，且至少包含两个非空选项。");
      return;
    }

    setIsImportingExercises(true);
    try {
      const response = await fetch(`${API_BASE}/api/questions/bulk`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        throw new Error(await readApiErrorMessage(response));
      }
      const created = (await response.json()) as unknown[];
      alert(`成功导入 ${created.length} 道试题到题库。`);
      setIsExerciseModalOpen(false);
      setParsedExercises([]);
    } catch (error) {
      console.error("导入题库失败:", error);
      alert(error instanceof Error ? error.message : "导入失败，请重试");
    } finally {
      setIsImportingExercises(false);
    }
  };

  const renderClassManagement = () => (
    <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden h-[500px] flex flex-col">
      <div className="p-4 border-b border-gray-100 flex justify-between items-center shrink-0">
        <h3 className="font-bold text-lg text-gray-800">
          {selectedClass
            ? `${selectedClass.name} - 学生列表`
            : "请选择一个班级"}
        </h3>
        {selectedClass && (
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={handleExportList}
              className="flex items-center gap-1"
            >
              <Download className="w-4 h-4" /> 导出名单
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setIsResetModalOpen(true)}
              className="flex items-center gap-1"
            >
              <Key className="w-4 h-4" /> 批量重置密码
            </Button>
          </div>
        )}
      </div>
      <div className="flex-1 min-h-0 overflow-auto">
        {selectedClass ? (
          <table className="w-full text-sm text-left">
            <thead className="bg-gray-50 text-gray-500">
              <tr>
                <th className="px-6 py-3">姓名</th>
                <th className="px-6 py-3">学号</th>
                <th className="px-6 py-3">进度</th>
                <th className="px-6 py-3">问答次数</th>
                <th className="px-6 py-3">最后登录</th>
                <th className="px-6 py-3 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {selectedClass.students.length > 0 ? (
                selectedClass.students.map((student) => (
                  <tr key={student.id} className="hover:bg-gray-50">
                    <td className="px-6 py-4 font-medium flex items-center gap-3">
                      {student.avatar ? (
                        <img
                          src={student.avatar}
                          alt={student.name}
                          className="w-8 h-8 rounded-full object-cover border border-gray-200"
                        />
                      ) : (
                        <div className="w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center text-gray-500 font-bold text-xs">
                          {student.name[0]}
                        </div>
                      )}
                      {student.name}
                    </td>
                    <td className="px-6 py-4 text-gray-500">
                      {student.studentId}
                    </td>
                    <td className="px-6 py-4">
                      <div className="w-full bg-gray-200 rounded-full h-2.5 max-w-[100px]">
                        <div
                          className="bg-blue-600 h-2.5 rounded-full"
                          style={{ width: `${student.progress}%` }}
                        ></div>
                      </div>
                    </td>
                    <td className="px-6 py-4 text-gray-500">
                      {student.questionsAsked}
                    </td>
                    <td className="px-6 py-4 text-gray-500">
                      {student.lastLogin}
                    </td>
                    <td className="px-6 py-4 text-right relative">
                      <div className="inline-flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setSelectedProgressStudentId(student.id);
                            setClassSubview("progress");
                          }}
                        >
                          查看进度
                        </Button>
                        <button
                          className={`text-gray-400 hover:text-blue-600 p-1 rounded-md transition-colors ${openActionMenuId === student.id ? "bg-gray-100 text-blue-600" : ""}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenActionMenuId(
                              openActionMenuId === student.id
                                ? null
                                : student.id,
                            );
                          }}
                        >
                          <MoreHorizontal className="w-5 h-5" />
                        </button>
                      </div>
                      {openActionMenuId === student.id && (
                        <div className="absolute right-6 top-8 z-20 w-36 bg-white rounded-lg shadow-xl border border-gray-100 py-1 text-left animate-in fade-in zoom-in-95 duration-100 origin-top-right">
                          <button
                            className="w-full px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 flex items-center gap-2"
                            onClick={() =>
                              handleResetPassword(student.id, student.name)
                            }
                          >
                            <RotateCcw className="w-4 h-4 text-gray-500" />{" "}
                            重置密码
                          </button>
                          <button
                            className="w-full px-4 py-2 text-sm text-red-600 hover:bg-red-50 flex items-center gap-2"
                            onClick={() =>
                              handleDeleteStudent(student.id, student.name)
                            }
                          >
                            <Trash2 className="w-4 h-4" /> 移出班级
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td
                    colSpan={6}
                    className="px-6 py-12 text-center text-gray-400"
                  >
                    <div className="flex flex-col items-center justify-center">
                      <Users className="w-12 h-12 text-gray-200 mb-2" />
                      <p>暂无学生加入</p>
                      <p className="text-xs mt-1">
                        请将邀请码{" "}
                        <span className="font-mono font-bold text-blue-600">
                          {selectedClass.inviteCode}
                        </span>{" "}
                        分享给学生
                      </p>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        ) : (
          <div className="flex flex-col items-center justify-center py-12 text-gray-400">
            <Users className="w-12 h-12 text-gray-200 mb-2" />
            <p>请从上方选择一个班级查看学生列表</p>
          </div>
        )}
      </div>
    </div>
  );

  // Helper function to group and sort materials by chapter and time
  const getGroupedMaterials = () => {
    const grouped = materials.reduce(
      (acc, material) => {
        const chapter = material.chapter || "未分类";
        if (!acc[chapter]) {
          acc[chapter] = [];
        }
        acc[chapter].push(material);
        return acc;
      },
      {} as Record<string, any[]>,
    );

    Object.keys(grouped).forEach((chapter) => {
      grouped[chapter].sort(
        (a, b) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      );
    });

    return Object.entries(grouped).sort(([a], [b]) => {
      if (a === "未分类") return 1;
      if (b === "未分类") return -1;
      return a.localeCompare(b, "zh-CN");
    }) as [string, any[]][];
  };

  const renderResources = () => (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden h-[500px] flex flex-col">
        <div className="px-5 py-4 border-b border-gray-100 bg-gradient-to-r from-blue-50/70 to-white shrink-0">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div>
              <h3 className="font-bold text-lg text-gray-800">资源管理</h3>
            </div>
            <div className="flex gap-2">
              <Button
                onClick={openMaterialUploadModal}
                size="sm"
                className="flex items-center gap-2"
              >
                <Upload className="w-4 h-4" /> 上传资料
              </Button>
              <Button
                variant="outline"
                onClick={() => setIsFolderModalOpen(true)}
                size="sm"
                className="flex items-center gap-2"
              >
                <FolderPlus className="w-4 h-4" /> 新建文件夹
              </Button>
            </div>
          </div>
          {selectedClass && (
            <div className="mt-2 flex flex-wrap gap-2 text-xs">
              <div className="px-2.5 py-1 rounded-full bg-white border border-blue-100 text-gray-600">
                <span className="font-semibold text-blue-600">{selectedClass.name}</span>
              </div>
              <div className="px-2.5 py-1 rounded-full bg-white border border-gray-200 text-gray-600">
                文件夹 {childFolders.length}
              </div>
              <div className="px-2.5 py-1 rounded-full bg-white border border-gray-200 text-gray-600">
                文件总数 {materials.length}
              </div>
              <div className="px-2.5 py-1 rounded-full bg-white border border-gray-200 text-gray-600">
                当前文件夹文件 {currentFolderId ? childFiles.length : 0}
              </div>
            </div>
          )}
        </div>

        <div className="p-4 flex-1 min-h-0 overflow-hidden">
          {!selectedClass ? (
            <div className="h-full border border-dashed border-gray-200 rounded-xl p-10 text-center text-sm text-gray-400 flex items-center justify-center">
              请先选择一个班级，再开始管理课程资料。
            </div>
          ) : isMaterialsLoading ? (
            <div className="h-full flex items-center justify-center text-sm text-gray-500">加载中…</div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 h-full min-h-0">
              <aside className="xl:col-span-3 space-y-4 min-h-0">
                <div className="border border-gray-100 rounded-xl p-3 bg-gray-50/60 h-full flex flex-col min-h-0">
                  <div className="flex items-center justify-between mb-2 shrink-0">
                    <div className="text-sm font-semibold text-gray-700">文件夹</div>
                    <span className="text-xs text-gray-400">一级目录</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCurrentFolderId(null)}
                    className={`w-full text-left px-3 py-2 rounded-lg text-sm hover:bg-gray-50 bg-white border shrink-0 ${currentFolderId === null ? "border-blue-200 bg-blue-50 text-blue-700" : "border-gray-200 text-gray-700"}`}
                  >
                    根目录
                  </button>
                  <div className="mt-2 space-y-1 flex-1 min-h-0 overflow-y-auto scrollbar-hide">
                    {renderFolderTree(null, 0)}
                  </div>
                </div>
              </aside>

              <section className="xl:col-span-9 border border-gray-100 rounded-xl p-4 h-full flex flex-col min-h-0">
                <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 pb-3 border-b border-gray-100 shrink-0">
                  <div>
                    <div className="text-xs uppercase tracking-wide text-gray-400">当前工作区</div>
                    <div className="text-base font-semibold text-gray-800 mt-1">
                      {currentFolderId
                        ? folders.find((f) => f.id === currentFolderId)?.name || "未命名文件夹"
                        : "未选择文件夹"}
                    </div>
                    <div className="text-xs text-gray-500 mt-1">
                      {currentFolderId
                        ? "查看、下载、移动、重命名和删除文件夹内的文件。"
                        : "请先从左侧选择一个文件夹，再开始上传和管理文件。"}
                    </div>
                  </div>
                  {currentFolderId && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleMoveFolderPrompt(currentFolderId)}
                        className="px-2.5 py-2 text-sm rounded-lg border border-gray-200 text-gray-700 hover:text-blue-600 hover:border-blue-200 transition-colors"
                        title="移动当前文件夹"
                      >
                        <RefreshCw className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const cur = folders.find((f) => f.id === currentFolderId);
                          if (cur) handleRenameFolder(cur);
                        }}
                        className="px-2.5 py-2 text-sm rounded-lg border border-gray-200 text-gray-700 hover:text-blue-600 hover:border-blue-200 transition-colors"
                        title="重命名当前文件夹"
                      >
                        <Edit className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteFolder(currentFolderId)}
                        className="px-2.5 py-2 text-sm rounded-lg border border-gray-200 text-gray-700 hover:text-red-600 hover:border-red-200 transition-colors"
                        title="删除当前文件夹"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>

                <div className="mt-3 space-y-3 flex-1 min-h-0 flex flex-col">
                  <div className="font-bold text-gray-700 flex items-center gap-2 text-sm shrink-0">
                    <FileText className="w-4 h-4 text-gray-600" /> 文件列表
                  </div>
                  {!currentFolderId ? (
                    <div className="text-sm text-gray-400 border border-dashed border-gray-200 rounded-lg p-10 text-center flex-1 min-h-0 flex items-center justify-center">
                      请先在左侧选择一个文件夹，然后在该文件夹内上传和管理文件。
                    </div>
                  ) : childFiles.length === 0 ? (
                    <div className="text-sm text-gray-400 border border-dashed border-gray-200 rounded-lg p-10 text-center flex-1 min-h-0 flex items-center justify-center">
                      当前文件夹暂无文件，你可以点击右上角“上传资料”开始添加。
                    </div>
                  ) : (
                    <ul className="divide-y divide-gray-100 border border-gray-100 rounded-xl overflow-y-auto flex-1 min-h-0">
                      {childFiles.map((m) => (
                        <li
                          key={m.id}
                          className="py-4 px-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-white hover:bg-gray-50 transition-colors"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="font-medium text-gray-800">{m.title}</div>
                            <div className="text-xs text-gray-500 mt-1">
                              {m.filename} · {m.file_size >= 1024 * 1024
                                ? `${(m.file_size / (1024 * 1024)).toFixed(2)} MB`
                                : `${(m.file_size / 1024).toFixed(1)} KB`} · {new Date(m.created_at).toLocaleString()}
                            </div>
                          </div>
                          <div className="flex items-center gap-4 shrink-0 text-sm">
                            <button
                              type="button"
                              onClick={() => handleDownloadMaterial(m.id, m.filename)}
                              className="text-blue-600 hover:underline"
                            >
                              下载
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMoveFilePrompt(m.id)}
                              className="text-gray-700 hover:underline"
                            >
                              移动
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRenameFilePrompt(m)}
                              className="text-gray-700 hover:underline"
                            >
                              重命名
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteMaterial(m.id)}
                              className="text-red-600 hover:underline"
                            >
                              删除
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>
            </div>
          )}
        </div>
      </div>

    </div>
  );

  const renderProgress = () => {
    const students = progressData?.students || [];
    const chartData = (() => {
      if (!progressData?.data) return [];
      // If a specific student is selected, use their data; otherwise aggregate all
      const targetKey = selectedProgressStudentId;
      if (targetKey && progressData.data[targetKey]) {
        return progressData.data[targetKey];
      }
      // Aggregate all students
      const labels = progressData.labels || [];
      return labels.map((label: string, i: number) => {
        let totalPractice = 0;
        let totalQa = 0;
        for (const key of Object.keys(progressData.data)) {
          const series = progressData.data[key];
          if (series && series[i]) {
            totalPractice += series[i].practice_count || 0;
            totalQa += series[i].qa_count || 0;
          }
        }
        return { label, practice_count: totalPractice, qa_count: totalQa };
      });
    })();

    const periodButtons: { key: "week" | "month" | "semester"; label: string }[] = [
      { key: "week", label: "本周" },
      { key: "month", label: "本月" },
      { key: "semester", label: "本学期" },
    ];

    return (
      <div className="space-y-4">
        {/* Controls bar */}
        <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-200 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <BarChart2 className="w-5 h-5 text-blue-600" />
            <h3 className="font-bold text-gray-800">学习进度看板</h3>
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            {/* Period toggle */}
            <div className="flex bg-gray-100 rounded-lg p-1">
              {periodButtons.map((pb) => (
                <button
                  key={pb.key}
                  onClick={() => setProgressPeriod(pb.key)}
                  className={`px-3 py-1.5 rounded-md text-sm font-medium transition-all ${progressPeriod === pb.key
                    ? "bg-white shadow text-blue-600"
                    : "text-gray-500 hover:text-gray-700"
                    }`}
                >
                  {pb.label}
                </button>
              ))}
            </div>
            {/* Student selector */}
            <select
              className="px-3 py-1.5 rounded-lg border border-gray-200 text-sm bg-white text-gray-700 focus:ring-2 focus:ring-blue-500 focus:outline-none"
              value={selectedProgressStudentId || ""}
              onChange={(e) => setSelectedProgressStudentId(e.target.value || null)}
            >
              <option value="">全班概况</option>
              {students.map((s: any) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.student_number})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Summary cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-200">
            <div className="text-gray-500 text-sm">班级人数</div>
            <div className="text-2xl font-bold text-gray-900 mt-1">
              {students.length}
            </div>
          </div>
          <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-200">
            <div className="text-gray-500 text-sm">
              {progressPeriod === "week" ? "本周" : progressPeriod === "month" ? "本月" : "本学期"}习题
            </div>
            <div className="text-2xl font-bold text-blue-600 mt-1">
              {chartData.reduce((sum: number, d: any) => sum + (d.practice_count || 0), 0)}
            </div>
          </div>
          <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-200">
            <div className="text-gray-500 text-sm">
              {progressPeriod === "week" ? "本周" : progressPeriod === "month" ? "本月" : "本学期"}问答
            </div>
            <div className="text-2xl font-bold text-green-600 mt-1">
              {chartData.reduce((sum: number, d: any) => sum + (d.qa_count || 0), 0)}
            </div>
          </div>
          <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-200">
            <div className="text-gray-500 text-sm">日均习题</div>
            <div className="text-2xl font-bold text-orange-500 mt-1">
              {chartData.length > 0
                ? (chartData.reduce((sum: number, d: any) => sum + (d.practice_count || 0), 0) / chartData.length).toFixed(1)
                : "0"}
            </div>
          </div>
        </div>

        {/* Dual-axis chart */}
        <div className="bg-white p-5 rounded-xl shadow-sm border border-gray-200">
          <h4 className="font-bold text-gray-800 mb-4">
            {selectedProgressStudentId
              ? `${students.find((s: any) => s.id === selectedProgressStudentId)?.name || "学生"} · `
              : "全班 · "}
            习题完成数 & 问答次数
          </h4>
          {progressLoading ? (
            <div className="flex items-center justify-center h-80 text-gray-400">
              <div className="w-8 h-8 border-3 border-blue-200 border-t-blue-600 rounded-full animate-spin mr-3"></div>
              加载中...
            </div>
          ) : chartData.length === 0 ? (
            <div className="flex items-center justify-center h-80 text-gray-400">
              暂无数据
            </div>
          ) : (
            <div className={`overflow-x-auto ${progressPeriod !== "week" ? "pb-2" : ""}`}>
              <div style={{ minWidth: progressPeriod === "week" ? "100%" : progressPeriod === "month" ? `${Math.max(chartData.length * 40, 600)}px` : "100%" }}>
                <ResponsiveContainer width="100%" height={360}>
                  <ComposedChart data={chartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f0f0f0" />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 12, fill: "#6b7280" }}
                      axisLine={{ stroke: "#e5e7eb" }}
                    />
                    <YAxis
                      yAxisId="left"
                      tick={{ fontSize: 12, fill: "#3b82f6" }}
                      axisLine={{ stroke: "#3b82f6" }}
                      label={{ value: "习题数", angle: -90, position: "insideLeft", style: { fill: "#3b82f6", fontSize: 12 } }}
                    />
                    <YAxis
                      yAxisId="right"
                      orientation="right"
                      tick={{ fontSize: 12, fill: "#10b981" }}
                      axisLine={{ stroke: "#10b981" }}
                      label={{ value: "问答数", angle: 90, position: "insideRight", style: { fill: "#10b981", fontSize: 12 } }}
                    />
                    <Tooltip
                      contentStyle={{
                        borderRadius: "8px",
                        border: "1px solid #e5e7eb",
                        boxShadow: "0 2px 8px rgba(0,0,0,0.08)",
                      }}
                      formatter={(value: number, name: string) => [
                        name === "习题完成数" ? `${value} 题` : `${value} 次`,
                        name,
                      ]}
                    />
                    <Legend
                      wrapperStyle={{ fontSize: 13, paddingTop: 8 }}
                    />
                    <Bar
                      yAxisId="left"
                      dataKey="practice_count"
                      name="习题完成数"
                      fill="#3b82f6"
                      radius={[4, 4, 0, 0]}
                      barSize={progressPeriod === "week" ? 32 : progressPeriod === "month" ? 12 : 40}
                    />
                    <Line
                      yAxisId="right"
                      type="monotone"
                      dataKey="qa_count"
                      name="问答次数"
                      stroke="#10b981"
                      strokeWidth={2}
                      dot={{ r: 4, fill: "#10b981" }}
                      activeDot={{ r: 6 }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </div>

        {/* Student list with quick stats */}
        {!selectedProgressStudentId && students.length > 0 && (
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
            <div className="p-4 border-b border-gray-100 font-bold text-gray-800 flex items-center gap-2">
              <Users className="w-5 h-5 text-blue-600" /> 学生列表
            </div>
            <div className="divide-y divide-gray-100 max-h-[300px] overflow-y-auto">
              {students.map((s: any) => {
                const series = progressData?.data?.[s.id] || [];
                const totalPractice = series.reduce((sum: number, d: any) => sum + (d.practice_count || 0), 0);
                const totalQa = series.reduce((sum: number, d: any) => sum + (d.qa_count || 0), 0);
                return (
                  <div
                    key={s.id}
                    className="flex items-center justify-between px-4 py-3 hover:bg-blue-50/50 cursor-pointer transition-colors"
                    onClick={() => setSelectedProgressStudentId(s.id)}
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-full bg-blue-100 text-blue-600 flex items-center justify-center font-bold text-sm">
                        {s.name.charAt(0)}
                      </div>
                      <div>
                        <div className="text-sm font-medium text-gray-800">{s.name}</div>
                        <div className="text-xs text-gray-400">{s.student_number}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-4 text-xs">
                      <span className="text-blue-600 font-medium">{totalPractice} 题</span>
                      <span className="text-green-600 font-medium">{totalQa} 问</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Back to class overview when viewing individual student */}
        {selectedProgressStudentId && (
          <div className="flex justify-center">
            <Button
              variant="outline"
              onClick={() => setSelectedProgressStudentId(null)}
              className="flex items-center gap-2"
            >
              查看全班概况
            </Button>
          </div>
        )}
      </div>
    );
  };

  const renderMessages = () => (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row gap-6 h-[500px]">
        {/* Question List */}
        <div className="flex-1 bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden flex flex-col">
          <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50 shrink-0">
            <h3 className="font-bold text-gray-800 flex items-center gap-2">
              <MessageCircle className="w-5 h-5 text-blue-600" />
              学生留言
            </h3>
            <div className="flex gap-2">
              <span className="px-3 py-1 bg-orange-100 text-orange-600 text-xs rounded-full font-bold">
                待回复: {questions.filter((q) => q.status === "pending").length}
              </span>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-2">
            {questions.length === 0 ? (
              <div className="text-center text-gray-400 py-10">暂无留言</div>
            ) : (
              questions.map((q) => (
                <div
                  key={q.id}
                  className="p-4 rounded-lg border border-gray-100 hover:border-blue-200 hover:shadow-sm transition-all bg-white group"
                >
                  <div className="flex justify-between items-start mb-2">
                    <div className="flex items-center gap-2">
                      <img
                        src={q.studentAvatar}
                        className="w-8 h-8 rounded-full bg-gray-200"
                        alt=""
                      />
                      <div>
                        <div className="font-bold text-sm text-gray-800">
                          {q.studentName}
                        </div>
                        <div className="text-xs text-gray-400">
                          {q.timestamp}
                        </div>
                      </div>
                    </div>
                    {q.status === "replied" ? (
                      <span className="px-2 py-1 bg-green-50 text-green-600 text-xs rounded border border-green-100 flex items-center gap-1">
                        <Check className="w-3 h-3" /> 已回复
                      </span>
                    ) : (
                      <Button
                        size="sm"
                        onClick={() => openReplyModal(q)}
                        className="text-xs h-8"
                      >
                        <Reply className="w-3 h-3 mr-1" /> 回复
                      </Button>
                    )}
                  </div>
                  <div className="pl-10">
                    <p className="text-gray-700 text-sm mb-3">{q.text}</p>
                    {q.reply && (
                      <div className="bg-gray-50 p-3 rounded-lg text-sm border-l-4 border-blue-400">
                        <div className="flex items-center gap-2 mb-1">
                          <span className="font-bold text-blue-600 text-xs">
                            我的回复
                          </span>
                          <span className="text-xs text-gray-400">
                            {q.replyTimestamp}
                          </span>
                        </div>
                        <p className="text-gray-600">{q.reply}</p>
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );

  const renderProfile = () => {
    // 如果正在编辑，显示编辑界面
    if (isEditingProfile) {
      return (
        <div className="w-full">
          <ProfileEdit
            user={currentUser}
            role="teacher"
            onSave={(updatedUser) => {
              setCurrentUser(updatedUser);
              setIsEditingProfile(false);
            }}
            onCancel={() => setIsEditingProfile(false)}
          />
        </div>
      );
    }

    return (
      <div className="w-full space-y-2">
        <div className="bg-white p-8 rounded-xl shadow-sm border border-gray-200 flex flex-col md:flex-row items-center gap-8 min-h-[260px]">
          <div className="relative">
            <img
              src={currentUser.avatar}
              className="w-24 h-24 rounded-full bg-gray-200 border-4 border-blue-50"
              alt="Avatar"
            />
          </div>
          <div className="flex-1 text-center md:text-left">
            <div className="flex items-center justify-center md:justify-start gap-3 mb-2">
              <h2 className="text-2xl font-bold text-gray-800">
                {currentUser.name}
              </h2>
              <button
                onClick={() => setIsEditingProfile(true)}
                className="bg-blue-100 hover:bg-blue-200 text-blue-600 p-2 rounded-full transition-colors"
                title="编辑个人资料"
              >
                <Edit className="w-4 h-4" />
              </button>
            </div>
            <div className="flex flex-col md:flex-row gap-2 md:gap-4 mt-1 text-gray-500 text-sm items-center md:items-start">
              <span>角色: 教师</span>
              <span className="hidden md:inline">|</span>
              <span>邮箱: {currentUser.email || "wang@school.edu"}</span>
              <span className="hidden md:inline">|</span>
              <span>工号: {currentUser.teacherId || currentUser.id}</span>
            </div>
            <div className="flex gap-8 mt-6 justify-center md:justify-start">
              <div className="text-center">
                <div className="font-bold text-2xl text-blue-600">
                  {classes.length}
                </div>
                <div className="text-xs text-gray-400 uppercase tracking-wide">
                  执教班级
                </div>
              </div>
              <div className="text-center border-l border-gray-100 pl-8">
                <div className="font-bold text-2xl text-green-600">
                  {questions.length}
                </div>
                <div className="text-xs text-gray-400 uppercase tracking-wide">
                  解答问题
                </div>
              </div>
            </div>
          </div>
          <div className="flex flex-col gap-3 w-full md:w-auto">
            <Button
              onClick={() => setIsChangePwdOpen(true)}
              variant="outline"
              className="flex items-center justify-center gap-2"
            >
              <Lock className="w-4 h-4" /> 修改密码
            </Button>
            <Button
              onClick={onLogout}
              variant="ghost"
              className="text-red-500 hover:bg-red-50 hover:text-red-600 flex items-center justify-center gap-2"
            >
              <LogOut className="w-4 h-4" /> 退出登录
            </Button>
          </div>
        </div>

        <div className="w-full bg-white p-8 rounded-[1.5rem] shadow-sm border border-slate-200 min-h-[400px] flex flex-col">
          <h3 className="text-xl font-extrabold text-slate-800 mb-6 flex items-center gap-3 tracking-tight">
            <div className="p-2 bg-[#2B5BFF]/10 rounded-xl">
              <Bell className="w-6 h-6 text-[#2B5BFF]" />
            </div>
            系统公告
          </h3>

          <div className="flex-1 space-y-4 overflow-y-auto pr-2 scrollbar-hide">
            {announcements.length === 0 ? (
              <div className="h-full min-h-[200px] flex flex-col items-center justify-center text-sm font-medium text-slate-400 bg-slate-50/80 rounded-2xl border-2 border-dashed border-slate-200">
                <Bell className="w-8 h-8 text-slate-300 mb-3 opacity-50" />
                暂无公告
              </div>
            ) : (
              announcements.map((announcement) => (
                <div
                  key={announcement.id}
                  onClick={() => setSelectedAnnouncement(announcement)}
                  className="flex items-start gap-4 p-5 bg-white rounded-2xl border border-slate-100 hover:border-[#2B5BFF]/30 hover:shadow-md cursor-pointer transition-all duration-300 group hover:-translate-y-1 relative overflow-hidden"
                >
                  {/* 左侧科技感悬浮光标线 */}
                  <div className="absolute left-0 top-0 bottom-0 w-1 bg-[#2B5BFF] opacity-0 group-hover:opacity-100 transition-opacity duration-300"></div>

                  {/* 状态指示灯 */}
                  <div
                    className={`w-3 h-3 mt-1.5 rounded-full shrink-0 shadow-sm ${announcement.type === "urgent"
                      ? "bg-[#FF6B8B] shadow-[#FF6B8B]/40"
                      : announcement.type === "maintenance"
                        ? "bg-[#FF7A45] shadow-[#FF7A45]/40"
                        : "bg-[#2B5BFF] shadow-[#2B5BFF]/40"
                      }`}
                  ></div>

                  <div className="flex-1 min-w-0">
                    <div className="flex justify-between items-start gap-4 mb-2">
                      <div className="text-base font-bold text-slate-800 group-hover:text-[#2B5BFF] transition-colors truncate">
                        {announcement.title}
                      </div>
                      <span className="text-[11px] font-mono font-bold text-slate-400 bg-slate-50 px-2 py-1 rounded-md shrink-0 border border-slate-100">
                        {announcement.createdAt}
                      </span>
                    </div>
                    <div className="text-sm font-medium text-slate-500 line-clamp-1 leading-relaxed">
                      {announcement.content}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    );
  };

  const renderQuestions = () => {
    if (!selectedClass) {
      return (
        <div className="bg-white rounded-xl shadow-sm border border-dashed border-gray-200 p-12 text-center text-gray-400">
          请先选择一个班级，再管理该班级下的习题。
        </div>
      );
    }

    // 获取所有唯一的知识点
    const uniqueTopics = Array.from(
      new Set(allQuestions.map((q: any) => q.topic)),
    );

    // 按知识点筛选习题
    const filteredQuestions = selectedQuestionTopic
      ? allQuestions.filter((q: any) => q.topic === selectedQuestionTopic)
      : allQuestions;

    return (
      <div className="space-y-6">
        <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-200 h-[500px] flex flex-col min-h-0">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-6 shrink-0">
            <div>
              <h3 className="font-bold text-lg text-gray-800 mb-2">习题管理</h3>
              <p className="text-gray-500">查看和管理当前班级习题，按知识点分类</p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <Button
                size="sm"
                variant="outline"
                onClick={() => setIsSingleQuestionFormOpen((prev) => !prev)}
                className="flex items-center gap-2"
              >
                <Plus className="w-4 h-4" /> 单题上传
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setBatchUploadError(null);
                  setBatchUploadFile(null);
                  setIsExerciseModalOpen(true);
                }}
                className="flex items-center gap-2"
              >
                <Upload className="w-4 h-4" /> 批量上传
              </Button>
              <Button
                size="sm"
                onClick={fetchAllQuestions}
                disabled={questionsLoading}
                className="flex items-center gap-2"
              >
                <RefreshCw className="w-4 h-4" />
                {questionsLoading ? "加载中..." : "刷新习题"}
              </Button>
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden pr-1">
            {isSingleQuestionFormOpen && (
              <div className="mb-6 rounded-xl border border-blue-100 bg-blue-50/50 p-4 space-y-4">
                <div className="grid grid-cols-1 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      题干
                    </label>
                    <textarea
                      value={singleQuestionForm.text}
                      onChange={(e) =>
                        setSingleQuestionForm((prev) => ({ ...prev, text: e.target.value }))
                      }
                      rows={3}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    />
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {singleQuestionForm.options.map((option, index) => (
                      <div key={index}>
                        <label className="block text-sm font-medium text-gray-700 mb-1">
                          选项 {String.fromCharCode(65 + index)}
                        </label>
                        <Input
                          value={option}
                          onChange={(e) =>
                            handleSingleQuestionOptionChange(index, e.target.value)
                          }
                          className="w-full"
                        />
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">
                        正确答案
                      </label>
                      <select
                        value={singleQuestionForm.correctIndex}
                        onChange={(e) =>
                          setSingleQuestionForm((prev) => ({
                            ...prev,
                            correctIndex: Number(e.target.value),
                          }))
                        }
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                      >
                        {singleQuestionForm.options.map((_, index) => (
                          <option key={index} value={index}>
                            {String.fromCharCode(65 + index)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">
                        知识点
                      </label>
                      <select
                        value={singleQuestionForm.topic}
                        onChange={(e) =>
                          setSingleQuestionForm((prev) => ({ ...prev, topic: e.target.value }))
                        }
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                      >
                        {KNOWLEDGE_TOPICS.map((topic) => (
                          <option key={topic} value={topic}>
                            {topic}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">
                        难度
                      </label>
                      <select
                        value={singleQuestionForm.difficulty}
                        onChange={(e) =>
                          setSingleQuestionForm((prev) => ({
                            ...prev,
                            difficulty: e.target.value as DifficultyLevel,
                          }))
                        }
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                      >
                        <option value="easy">简单</option>
                        <option value="medium">中等</option>
                        <option value="hard">困难</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">
                      解析（可选）
                    </label>
                    <textarea
                      value={singleQuestionForm.explanation}
                      onChange={(e) =>
                        setSingleQuestionForm((prev) => ({
                          ...prev,
                          explanation: e.target.value,
                        }))
                      }
                      rows={2}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setIsSingleQuestionFormOpen(false);
                        setSingleQuestionForm(createEmptySingleQuestionForm());
                      }}
                    >
                      取消
                    </Button>
                    <Button
                      size="sm"
                      onClick={handleCreateSingleQuestion}
                      disabled={isSubmittingSingleQuestion}
                    >
                      {isSubmittingSingleQuestion ? "提交中..." : "确认添加"}
                    </Button>
                  </div>
                </div>
              </div>
            )}

            <div className="mb-6">
              <label className="block text-sm font-medium text-gray-700 mb-2">
                按知识点筛选
              </label>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => setSelectedQuestionTopic(null)}
                  className={`px-4 py-2 rounded-full text-sm font-medium transition-all ${selectedQuestionTopic === null
                    ? "bg-blue-600 text-white"
                    : "bg-gray-100 text-gray-700 hover:bg-gray-200"
                    }`}
                >
                  全部
                </button>
                {uniqueTopics.map((topic) => (
                  <button
                    key={topic}
                    onClick={() => setSelectedQuestionTopic(topic)}
                    className={`px-4 py-2 rounded-full text-sm font-medium transition-all ${selectedQuestionTopic === topic
                      ? "bg-blue-600 text-white"
                      : "bg-gray-100 text-gray-700 hover:bg-gray-200"
                      }`}
                  >
                    {topic}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-gray-50 text-gray-500">
                  <tr>
                    <th className="px-6 py-3">题号</th>
                    <th className="px-6 py-3">题目</th>
                    <th className="px-6 py-3">知识点</th>
                    <th className="px-6 py-3">难度</th>
                    <th className="px-6 py-3">正确答案</th>
                    <th className="px-6 py-3 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {questionsLoading ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-6 py-12 text-center text-gray-400"
                      >
                        加载中...
                      </td>
                    </tr>
                  ) : filteredQuestions.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-6 py-12 text-center text-gray-400"
                      >
                        暂无习题
                      </td>
                    </tr>
                  ) : (
                    filteredQuestions.map((question: any, index: number) => (
                      <tr key={question.id} className="hover:bg-gray-50">
                        <td className="px-6 py-4 font-mono font-bold text-gray-700">
                          {index + 1}
                        </td>
                        <td className="px-6 py-4">
                          <div className="font-medium text-gray-900">
                            {question.text}
                          </div>
                          <div className="mt-2 text-sm text-gray-500">
                            {question.options.map(
                              (option: string, idx: number) => (
                                <div
                                  key={idx}
                                  className="flex items-center gap-2"
                                >
                                  <span className="font-mono">
                                    {String.fromCharCode(65 + idx)}.
                                  </span>
                                  <span>{option}</span>
                                </div>
                              ),
                            )}
                          </div>
                        </td>
                        <td className="px-6 py-4 text-gray-500">
                          {question.topic}
                        </td>
                        <td className="px-6 py-4">
                          <span
                            className={`px-2 py-1 rounded-full text-xs font-medium ${question.difficulty === "easy"
                              ? "bg-green-100 text-green-800"
                              : question.difficulty === "medium"
                                ? "bg-yellow-100 text-yellow-800"
                                : "bg-red-100 text-red-800"
                              }`}
                          >
                            {question.difficulty === "easy"
                              ? "简单"
                              : question.difficulty === "medium"
                                ? "中等"
                                : "困难"}
                          </span>
                        </td>
                        <td className="px-6 py-4">
                          <span className="font-mono font-bold text-green-600">
                            {String.fromCharCode(65 + question.correctIndex)}
                          </span>
                        </td>
                        <td className="px-6 py-4 text-right">
                          <div className="flex gap-2 justify-end">
                            <button
                              onClick={() => handleEditQuestion(question)}
                              className="text-blue-600 hover:text-blue-800 text-sm"
                            >
                              编辑
                            </button>
                            <button
                              onClick={() => handleDeleteQuestion(question.id)}
                              className="text-red-600 hover:text-red-800 text-sm"
                            >
                              删除
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    );
  };

  const renderTests = () => {
    if (!selectedClass) {
      return (
        <div className="bg-white rounded-xl shadow-sm border border-dashed border-gray-200 p-12 text-center text-gray-400">
          请先选择一个班级，再管理测试。
        </div>
      );
    }

    const selectedQuestions = allQuestions.filter((q: any) =>
      selectedTestQuestionIds.includes(q.id),
    );

    return (
      <div className="space-y-6">
        <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-200 space-y-5">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div>
              <h3 className="font-bold text-lg text-gray-800">限时测试管理</h3>
              <p className="text-sm text-gray-500">创建、删除测试并查看成绩统计</p>
            </div>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" onClick={fetchClassTests}>
                刷新列表
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  setIsCreateTestOpen((prev) => !prev);
                  if (!isCreateTestOpen) {
                    void fetchAllQuestions();
                  }
                }}
              >
                {isCreateTestOpen ? "收起创建" : "新建测试"}
              </Button>
            </div>
          </div>

          {isCreateTestOpen && (
            <div className="border border-blue-100 bg-blue-50/40 rounded-xl p-4 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="md:col-span-2">
                  <label className="text-sm text-gray-600">测试名称</label>
                  <Input
                    value={testForm.name}
                    onChange={(e) =>
                      setTestForm((prev) => ({ ...prev, name: e.target.value }))
                    }
                    placeholder="例如：集合论单元测验"
                  />
                </div>
                <div>
                  <label className="text-sm text-gray-600">开始时间（可空）</label>
                  <input
                    type="datetime-local"
                    value={testForm.start_time}
                    onChange={(e) =>
                      setTestForm((prev) => ({ ...prev, start_time: e.target.value }))
                    }
                    className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm"
                  />
                </div>
                <div>
                  <label className="text-sm text-gray-600">总分</label>
                  <Input
                    type="number"
                    value={String(testForm.total_score)}
                    onChange={(e) =>
                      setTestForm((prev) => ({
                        ...prev,
                        total_score: Number(e.target.value) || 0,
                      }))
                    }
                  />
                </div>
                <div>
                  <label className="text-sm text-gray-600">及格线</label>
                  <Input
                    type="number"
                    value={String(testForm.pass_score)}
                    onChange={(e) =>
                      setTestForm((prev) => ({
                        ...prev,
                        pass_score: Number(e.target.value) || 0,
                      }))
                    }
                  />
                </div>
                <div>
                  <label className="text-sm text-gray-600">答案公布时机</label>
                  <select
                    value={testForm.answer_release_mode}
                    onChange={(e) =>
                      setTestForm((prev) => ({
                        ...prev,
                        answer_release_mode: e.target.value,
                      }))
                    }
                    className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm bg-white"
                  >
                    <option value="immediate">立即公布</option>
                    <option value="after_deadline">截止后公布</option>
                    <option value="never">不公布</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <label className="flex items-center gap-2 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    checked={testForm.timed_mode}
                    onChange={(e) =>
                      setTestForm((prev) => ({
                        ...prev,
                        timed_mode: e.target.checked,
                      }))
                    }
                  />
                  限时测试
                </label>
                <label className="flex items-center gap-2 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    checked={testForm.allow_retake}
                    onChange={(e) =>
                      setTestForm((prev) => ({
                        ...prev,
                        allow_retake: e.target.checked,
                      }))
                    }
                  />
                  允许重考
                </label>
                <label className="flex items-center gap-2 text-sm text-gray-700">
                  <input
                    type="checkbox"
                    checked={testForm.random_order}
                    onChange={(e) =>
                      setTestForm((prev) => ({
                        ...prev,
                        random_order: e.target.checked,
                      }))
                    }
                  />
                  题目随机顺序
                </label>
                {testForm.timed_mode && (
                  <div>
                    <label className="text-sm text-gray-600">限时（分钟）</label>
                    <Input
                      type="number"
                      value={String(testForm.time_limit_minutes)}
                      onChange={(e) =>
                        setTestForm((prev) => ({
                          ...prev,
                          time_limit_minutes: Number(e.target.value) || 1,
                        }))
                      }
                    />
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <div className="text-sm text-gray-700 font-medium">选择题目（来自当前班级习题）</div>
                <div className="max-h-48 overflow-y-auto bg-white border border-gray-200 rounded-lg divide-y divide-gray-100">
                  {allQuestions.length === 0 ? (
                    <div className="p-4 text-sm text-gray-400">
                      暂无可用习题，请先在“习题管理”中上传
                    </div>
                  ) : (
                    allQuestions.map((q: any) => {
                      const checked = selectedTestQuestionIds.includes(q.id);
                      return (
                        <label
                          key={q.id}
                          className="flex items-start gap-3 p-3 text-sm hover:bg-gray-50 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedTestQuestionIds((prev) => [...prev, q.id]);
                              } else {
                                setSelectedTestQuestionIds((prev) =>
                                  prev.filter((id) => id !== q.id),
                                );
                              }
                            }}
                          />
                          <div>
                            <div className="font-medium text-gray-800 line-clamp-1">{q.text}</div>
                            <div className="text-xs text-gray-500">{q.topic || "未分类"}</div>
                          </div>
                        </label>
                      );
                    })
                  )}
                </div>
                <div className="text-xs text-gray-500">已选择 {selectedQuestions.length} 题</div>
              </div>

              <div className="flex items-center justify-end gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setIsCreateTestOpen(false);
                    resetTestForm();
                  }}
                >
                  取消
                </Button>
                <Button
                  size="sm"
                  onClick={handleCreateTest}
                  disabled={isCreatingTest}
                >
                  {isCreatingTest ? "创建中..." : "创建并发布"}
                </Button>
              </div>
            </div>
          )}
        </div>

        <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-200">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-gray-50 text-gray-500">
                <tr>
                  <th className="px-4 py-3">名称</th>
                  <th className="px-4 py-3">状态</th>
                  <th className="px-4 py-3">题数</th>
                  <th className="px-4 py-3">限时</th>
                  <th className="px-4 py-3">总分/及格</th>
                  <th className="px-4 py-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {testsLoading ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-gray-400">
                      加载中...
                    </td>
                  </tr>
                ) : classTests.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-gray-400">
                      暂无测试
                    </td>
                  </tr>
                ) : (
                  classTests.map((t) => (
                    <React.Fragment key={t.id}>
                      <tr className="hover:bg-gray-50 align-top">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-gray-800">{t.name}</div>
                          <div className="text-xs text-gray-500 mt-1">
                            创建于 {t.created_at ? new Date(t.created_at).toLocaleString() : "-"}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div>{t.status || "-"}</div>
                          <div className={`mt-1 text-xs ${t.is_published ? "text-green-600" : "text-gray-400"}`}>
                            {t.is_published ? "已发布" : "未发布"}
                          </div>
                        </td>
                        <td className="px-4 py-3">{t.question_count ?? 0}</td>
                        <td className="px-4 py-3">
                          {t.timed_mode ? `${t.time_limit_minutes || "-"} 分钟` : "不限时"}
                        </td>
                        <td className="px-4 py-3">{t.total_score}/{t.pass_score}</td>
                        <td className="px-4 py-3">
                          <div className="flex justify-end gap-3 text-xs">
                            <button
                              className="text-blue-600 hover:text-blue-800"
                              onClick={() => void handleLoadTestStats(t.id)}
                            >
                              {statsLoadingId === t.id ? "加载统计..." : "查看统计"}
                            </button>
                            {t.status === "已截止" && (
                              <button
                                className="text-purple-600 hover:text-purple-800 font-medium"
                                onClick={() => handleOpenRepublishModal(t.id)}
                              >
                                再次发布
                              </button>
                            )}
                            <button
                              className={t.is_published ? "text-amber-600 hover:text-amber-800" : "text-emerald-600 hover:text-emerald-800"}
                              onClick={() => void handleTogglePublishTest(t.id, Boolean(t.is_published))}
                              disabled={publishLoadingId === t.id}
                            >
                              {publishLoadingId === t.id
                                ? "处理中..."
                                : t.is_published
                                  ? "撤回发布"
                                  : "发布"}
                            </button>
                            <button
                              className="text-red-600 hover:text-red-800"
                              onClick={() => void handleDeleteTest(t.id)}
                            >
                              删除
                            </button>
                          </div>
                        </td>
                      </tr>
                      {testStatsById[t.id] && (
                        <tr>
                          <td colSpan={6} className="px-4 pb-4">
                            <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                              <div>
                                平均分：<span className="font-semibold">{testStatsById[t.id].average_score}</span>
                              </div>
                              <div>
                                最高分：<span className="font-semibold">{testStatsById[t.id].highest_score}</span>
                              </div>
                              <div>
                                最低分：<span className="font-semibold">{testStatsById[t.id].lowest_score}</span>
                              </div>
                              <div>
                                及格率：<span className="font-semibold">{testStatsById[t.id].pass_rate}%</span>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* 班级错题统计区域 */}
        <div className="mt-8 bg-white p-6 rounded-xl shadow-sm border border-gray-200">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="font-bold text-lg text-gray-800 flex items-center gap-2">
                <XCircle className="w-5 h-5 text-red-500" />
                班级错题统计
              </h3>
              <p className="text-sm text-gray-500">
                该班级学生加入错题本的题目汇总（共 {classMistakeStats.unique_question_count} 道不同的题，总计 {classMistakeStats.total_mistake_count} 条记录）
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void fetchClassMistakesData()}
              disabled={mistakesLoading}
            >
              {mistakesLoading ? "加载中..." : "刷新"}
            </Button>
          </div>

          {mistakesError && (
            <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-600">
              {mistakesError}
            </div>
          )}

          {mistakesLoading ? (
            <div className="py-8 text-center text-gray-400">
              <RefreshCw className="w-8 h-8 mx-auto mb-2 animate-spin" />
              <p>加载错题统计中...</p>
            </div>
          ) : classMistakes.length > 0 ? (
            <div className="space-y-3 max-h-[500px] overflow-y-auto">
              {classMistakes.map((mistake) => (
                <div
                  key={mistake.question_id}
                  className="border border-gray-200 rounded-lg p-4 hover:border-red-300 hover:bg-red-50/20 transition-colors"
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-gray-800 mb-2 line-clamp-2">
                        {mistake.text}
                      </div>
                      <div className="flex items-center flex-wrap gap-3 text-sm text-gray-500">
                        <span className="px-2 py-0.5 bg-blue-50 text-blue-600 rounded text-xs">
                          {mistake.topic || "未分类"}
                        </span>
                        <span className="text-xs">
                          难度: {mistake.difficulty || "未知"}
                        </span>
                        {mistake.sources && mistake.sources.length > 0 && (
                          <span className="text-xs">
                            来源: {mistake.sources.join(", ")}
                          </span>
                        )}
                        <span className="text-xs text-gray-400">
                          最近加入: {mistake.latest_created_at
                            ? new Date(mistake.latest_created_at).toLocaleString("zh-CN")
                            : "未知"}
                        </span>
                      </div>
                      {/* 显示学生列表（折叠显示） */}
                      {mistake.students && mistake.students.length > 0 && (
                        <div className="mt-2 text-xs text-gray-500">
                          <span className="font-medium">涉及学生: </span>
                          <span className="text-gray-600">{mistake.students.slice(0, 5).join(", ")}</span>
                          {mistake.students.length > 5 && (
                            <span className="text-gray-400"> 等共 {mistake.students.length} 人</span>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="text-2xl font-bold text-red-500">{mistake.student_count}</div>
                      <div className="text-xs text-gray-500">人加入错题本</div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-center py-8 text-gray-400">
              <CheckCircle className="w-12 h-12 mx-auto text-green-200 mb-3" />
              <p className="text-sm">暂无错题记录，该班级学生表现很好！</p>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-[#FBFBF9] font-geometric text-[#1E293B] selection:bg-[#2B5BFF]/20">
      {/* 顶部导航栏 */}
      <header className="sticky top-0 z-30 bg-white/60 backdrop-blur-md border-b border-white/50 shadow-sm">
        <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#2B5BFF] to-[#00C9A7] flex items-center justify-center text-white shadow-lg shadow-[#2B5BFF]/20">
              <span className="font-bold text-sm">T</span>
            </div>
            <span className="font-bold text-lg tracking-tight">教师工作台</span>
          </div>

          {/* 左侧：主导航模块 */}
          <div className="flex bg-slate-50/80 p-1.5 rounded-2xl border border-slate-100 shadow-inner">
            <button
              onClick={() => {
                setActiveTab("classroom");
                setClassSubview("students");
              }}
              className={`px-5 py-2 rounded-xl text-sm font-bold transition-all duration-300 flex items-center gap-2 active:scale-95 ${activeTab === "classroom"
                ? "bg-[#2B5BFF] text-white shadow-md shadow-[#2B5BFF]/30"
                : "text-slate-500 hover:bg-white hover:text-slate-800 hover:shadow-sm border border-transparent"
                }`}
            >
              <Users className="w-4 h-4" /> 班级管理
            </button>
          </div>

          {/* 右侧：消息与个人中心模块 */}
          <div className="flex items-center gap-5">
            <button
              onClick={() => {
                setActiveTab("classroom");
                setClassSubview("messages");
              }}
              className="relative p-2.5 bg-white hover:bg-slate-50 text-slate-400 hover:text-[#2B5BFF] transition-all duration-300 rounded-xl border border-slate-200 shadow-sm hover:shadow-md hover:-translate-y-0.5 active:scale-95"
            >
              <Bell className="w-5 h-5" />
              {questions.filter((q) => q.status === "pending").length > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2.5 h-2.5 bg-[#FF6B8B] rounded-full border-2 border-white animate-pulse shadow-sm shadow-[#FF6B8B]/50"></span>
              )}
            </button>
            <div
              className="flex items-center gap-3 cursor-pointer group bg-white hover:bg-slate-50 p-1.5 pr-4 rounded-full border border-slate-200 shadow-sm hover:shadow-md transition-all duration-300 hover:-translate-y-0.5 active:scale-95"
              onClick={() => setActiveTab("profile")}
            >
              <img
                src={
                  currentUser.avatar ||
                  buildAvatarSvgDataUrl({
                    name: currentUser.name || "教师",
                    seed: `${currentUser.id || ""}:${currentUser.email || ""}`,
                    size: 128,
                  })
                }
                alt=""
                className="w-9 h-9 rounded-full border-2 border-white shadow-sm group-hover:scale-105 transition-transform duration-300 object-cover"
              />
              <span className="text-sm font-bold text-slate-700 group-hover:text-[#2B5BFF] hidden sm:inline transition-colors">
                {currentUser.name}
              </span>
            </div>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-[1400px] mx-auto relative z-10 pt-6 pb-12 px-4">
        {activeTab === "profile" ? (
          <div className="max-w-4xl mx-auto">{renderProfile()}</div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-[280px_minmax(0,1fr)] gap-6 items-start">

            {/* 左侧侧边栏：班级列表 */}
            <aside className="bg-white rounded-[1.5rem] shadow-sm border border-slate-200 flex flex-col h-[calc(100vh-120px)] sticky top-[96px] overflow-hidden">
              {/* 侧边栏头部 - 科技感小点缀 */}
              <div className="p-5 border-b border-slate-100 bg-slate-50/50 shrink-0 flex items-center gap-3">
                <div className="w-1.5 h-5 bg-[#2B5BFF] rounded-full shadow-[0_0_8px_rgba(43,91,255,0.4)]"></div>
                <div className="text-lg font-extrabold text-slate-800 tracking-wide">
                  班级管理
                </div>
              </div>

              <div className="p-4 flex-1 overflow-y-auto scrollbar-hide space-y-3">
                {sortedClasses.map((cls) => (
                  <button
                    key={cls.id}
                    type="button"
                    onClick={() => handleSelectClass(cls.id)}
                    className={`w-full text-left rounded-2xl p-4 transition-all duration-300 border relative overflow-hidden group ${selectedClass?.id === cls.id
                      ? "bg-[#2B5BFF]/5 border-[#2B5BFF] shadow-sm shadow-[#2B5BFF]/10 translate-x-1"
                      : "bg-white border-slate-100 hover:border-[#2B5BFF]/40 hover:shadow-md hover:-translate-y-0.5"
                      }`}
                  >
                    <div className="flex items-start justify-between gap-2 mb-2 relative z-10">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 mb-2">
                          <div className="text-[11px] font-bold text-slate-400 bg-slate-100/80 w-max px-2 py-0.5 rounded-md tracking-wide">
                            {cls.semester || "未设置学期"}
                          </div>
                          {!cls.isPrimaryTeacher && (
                            <span className="text-[10px] font-bold text-purple-600 bg-purple-50 px-2 py-0.5 rounded-md border border-purple-100">
                              共同管理
                            </span>
                          )}
                        </div>
                        <div className={`font-bold text-base truncate transition-colors ${selectedClass?.id === cls.id ? "text-[#2B5BFF]" : "text-slate-800 group-hover:text-[#2B5BFF]"}`}>
                          {cls.name}
                        </div>
                      </div>
                      {selectedClass?.id === cls.id && (
                        <span className="shrink-0 px-2.5 py-1 rounded-full text-[11px] font-bold bg-gradient-to-r from-[#2B5BFF] to-[#00C9A7] text-white shadow-sm">
                          当前
                        </span>
                      )}
                    </div>

                    <div className="text-sm text-slate-500 font-medium mb-3 relative z-10">
                      班级编号：{cls.classCode || "未设置"}
                    </div>

                    <div className="flex items-center justify-between text-sm pt-3 border-t border-slate-100 relative z-10">
                      <div className="text-slate-500 flex items-center gap-2">
                        加课码 <span className="font-mono font-bold text-[#2B5BFF] bg-[#2B5BFF]/10 px-2 py-0.5 rounded-lg border border-[#2B5BFF]/20">{cls.inviteCode}</span>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleCopyInviteCode(cls.inviteCode);
                        }}
                        className={`text-xs font-bold transition-colors ${copiedInviteCode === cls.inviteCode ? "text-[#00C9A7]" : "text-[#2B5BFF] hover:underline"}`}
                      >
                        {copiedInviteCode === cls.inviteCode ? "已复制 ✓" : "复制"}
                      </button>
                    </div>
                    <div className="mt-2 text-[11px] font-bold text-slate-400 relative z-10">
                      成员数：{cls.studentCount} 人
                    </div>
                  </button>
                ))}
                {classes.length === 0 && (
                  <div className="rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50 p-8 flex flex-col items-center text-center text-sm text-slate-400">
                    <Users className="w-8 h-8 text-slate-300 mb-2" />
                    <p>暂无班级数据</p>
                    <p className="text-xs mt-1">请点击右侧按钮新建</p>
                  </div>
                )}
              </div>
            </aside>

            {/* 右侧内容区 */}
            <section className="space-y-5 min-w-0">

              {/* 顶部操作条：明亮、清晰的模块划分 */}
              <div className="bg-white rounded-[1.5rem] shadow-sm border border-slate-200 p-5 flex flex-col gap-4 sticky top-[96px] z-30">

                {/* 标题行 */}
                <div>
                  <h2 className="text-xl font-extrabold text-slate-800 tracking-tight flex items-center gap-2">
                    {selectedClass ? (
                      <>
                        <div className="w-2.5 h-2.5 rounded-full bg-[#00C9A7]"></div>
                        {selectedClass.name} 工作台
                        {!selectedClass.isPrimaryTeacher && (
                          <span className="text-xs font-medium text-purple-600 bg-purple-50 px-2 py-0.5 rounded-md border border-purple-100">
                            共同管理
                          </span>
                        )}
                      </>
                    ) : (
                      "班级工作台"
                    )}
                  </h2>
                </div>

                {/* 标签页与按钮行 */}
                <div className="flex items-center justify-between gap-4 flex-wrap">

                  {/* 灵动的胶囊式标签页 */}
                  <div className="flex bg-slate-50/80 p-1.5 rounded-xl border border-slate-100 overflow-x-auto scrollbar-hide shadow-inner">
                    {[
                      { id: "students", label: "学生列表" },
                      { id: "progress", label: "学生进度" },
                      { id: "resources", label: "课程资源" },
                      { id: "questions", label: "习题管理" },
                      { id: "tests", label: "限时测试", icon: <ClipboardCheck className="w-4 h-4 mr-1.5 inline-block" /> },
                      { id: "messages", label: "学生提问" }
                    ].map(tab => (
                      <button
                        key={tab.id}
                        onClick={() => setClassSubview(tab.id as any)}
                        className={`px-4 py-2 rounded-lg text-sm font-bold transition-all duration-300 whitespace-nowrap flex items-center ${classSubview === tab.id
                          ? "bg-[#2B5BFF] text-white shadow-md shadow-[#2B5BFF]/30 scale-100"
                          : "text-slate-500 hover:bg-white hover:text-slate-800 border border-transparent scale-95 hover:scale-100 hover:shadow-sm"
                          }`}
                      >
                        {tab.icon} {tab.label}
                      </button>
                    ))}
                  </div>

                  {/* 新建班级按钮 - 强科技感主操作 */}
                  <Button
                    onClick={() => setIsCreateModalOpen(true)}
                    className="bg-gradient-to-r from-[#2B5BFF] to-[#00C9A7] hover:opacity-90 text-white shadow-lg shadow-[#2B5BFF]/20 rounded-xl font-bold px-6 py-2.5 flex items-center gap-2 border-none transition-transform active:scale-95"
                  >
                    <Plus className="w-4 h-4" /> 新建班级
                  </Button>
                </div>
              </div>

              {/* 动态渲染子模块区 */}
              {!selectedClass ? (
                <div className="bg-white rounded-[1.5rem] shadow-sm border border-slate-200 p-20 flex flex-col items-center justify-center text-slate-400">
                  <div className="w-20 h-20 bg-slate-50 border border-slate-100 rounded-full flex items-center justify-center mb-5 shadow-sm">
                    <Users className="w-10 h-10 text-[#2B5BFF]/40" />
                  </div>
                  <p className="text-lg font-bold text-slate-500 tracking-wide">请先从左侧选取目标班级</p>
                  <p className="text-sm font-medium mt-2 text-slate-400">选择班级后即可管理学生、资源与测试</p>
                </div>
              ) : (
                <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
                  {classSubview === "students" && renderClassManagement()}
                  {classSubview === "progress" && renderProgress()}
                  {classSubview === "resources" && renderResources()}
                  {classSubview === "messages" && renderMessages()}
                  {classSubview === "questions" && renderQuestions()}
                  {classSubview === "tests" && renderTests()}
                </div>
              )}
            </section>
          </div>
        )}
      </main>

      {/* Create Class Modal */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden animate-in fade-in zoom-in duration-200">
            <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50">
              <h3 className="font-bold text-gray-800">新建班级</h3>
              <button
                onClick={() => setIsCreateModalOpen(false)}
                className="text-gray-400 hover:text-gray-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateClass} className="p-6 space-y-4">
              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">
                  班级名称
                </label>
                <Input
                  autoFocus
                  placeholder="例如：离散数学三班"
                  value={newClassName}
                  onChange={(e) => setNewClassName(e.target.value)}
                  className="w-full"
                />
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">
                  学期
                </label>
                <select
                  value={newClassSemester}
                  onChange={(e) => setNewClassSemester(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                >
                  <option value="">请选择学期</option>
                  {SEMESTER_OPTIONS.map((semester) => (
                    <option key={semester} value={semester}>
                      {semester}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">
                  班级编号
                </label>
                <Input
                  placeholder="例如：22003102"
                  value={newClassCode}
                  onChange={(e) => setNewClassCode(e.target.value)}
                  className="w-full"
                />
              </div>

              <div className="bg-blue-50 p-3 rounded-lg text-sm text-blue-700 flex flex-col gap-1">
                <span className="font-bold">系统将自动生成邀请码</span>
                <span className="opacity-80">
                  创建后请将邀请码分享给学生，学生凭码加入班级。
                </span>
              </div>

              <div className="flex gap-3 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  fullWidth
                  onClick={() => {
                    setIsCreateModalOpen(false);
                    setNewClassName("");
                    setNewClassSemester("");
                    setNewClassCode("");
                  }}
                >
                  取消
                </Button>
                <Button type="submit" fullWidth disabled={!newClassName.trim()}>
                  确认创建
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {isEditModalOpen && editingQuestion && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl overflow-hidden animate-in fade-in zoom-in duration-200">
            <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50">
              <h3 className="font-bold text-gray-800">编辑习题</h3>
              <button
                onClick={() => setIsEditModalOpen(false)}
                className="text-gray-400 hover:text-gray-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4 max-h-[70vh] overflow-y-auto">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  题目
                </label>
                <textarea
                  value={editingQuestion.text}
                  onChange={(e) =>
                    setEditingQuestion({
                      ...editingQuestion,
                      text: e.target.value,
                    })
                  }
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  rows={3}
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  选项
                </label>
                {editingQuestion.options.map((option: string, idx: number) => (
                  <div key={idx} className="mb-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono w-6">
                        {String.fromCharCode(65 + idx)}.
                      </span>
                      <input
                        type="text"
                        value={option}
                        onChange={(e) => {
                          const newOptions = [...editingQuestion.options];
                          newOptions[idx] = e.target.value;
                          setEditingQuestion({
                            ...editingQuestion,
                            options: newOptions,
                          });
                        }}
                        className="flex-1 px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                      />
                    </div>
                  </div>
                ))}
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  正确答案
                </label>
                <select
                  value={editingQuestion.correctIndex}
                  onChange={(e) =>
                    setEditingQuestion({
                      ...editingQuestion,
                      correctIndex: parseInt(e.target.value),
                    })
                  }
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                >
                  {editingQuestion.options.map((option: string, idx: number) => (
                    <option key={idx} value={idx}>
                      {String.fromCharCode(65 + idx)}. {option}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  知识点
                </label>
                <select
                  value={editingQuestion.topic}
                  onChange={(e) =>
                    setEditingQuestion({
                      ...editingQuestion,
                      topic: e.target.value,
                    })
                  }
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                >
                  {KNOWLEDGE_TOPICS.map((topic) => (
                    <option key={topic} value={topic}>
                      {topic}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  难度
                </label>
                <select
                  value={editingQuestion.difficulty}
                  onChange={(e) =>
                    setEditingQuestion({
                      ...editingQuestion,
                      difficulty: e.target.value,
                    })
                  }
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                >
                  <option value="easy">简单</option>
                  <option value="medium">中等</option>
                  <option value="hard">困难</option>
                </select>
              </div>
            </div>
            <div className="p-6 border-t border-gray-200 flex justify-end gap-3">
              <button
                onClick={() => setIsEditModalOpen(false)}
                className="px-4 py-2 border border-gray-300 rounded-lg text-gray-700 hover:bg-gray-50"
              >
                取消
              </button>
              <button
                onClick={handleSaveQuestion}
                className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
              >
                保存
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Exercise Analysis Modal */}
      {isExerciseModalOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl overflow-hidden animate-in fade-in zoom-in duration-200 flex flex-col">
            <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50 shrink-0">
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-gray-800">批量上传习题</h3>
              </div>
              <button
                onClick={() => {
                  setIsExerciseModalOpen(false);
                  setBatchUploadFile(null);
                  setBatchUploadError(null);
                }}
                className="text-gray-400 hover:text-gray-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 bg-gray-50">
              <div className="bg-blue-50 border border-blue-100 p-4 rounded-lg text-sm text-blue-800 flex items-start gap-2">
                <Info className="w-4 h-4 mt-0.5 shrink-0" />
                <div className="space-y-2">
                  <p>请按模板格式准备 Excel 文件。</p>
                  <p className="text-xs leading-relaxed text-blue-900/80">
                    难度请填写 <span className="font-semibold">easy / medium / hard</span>；
                    知识点需填写：
                    <span className="font-semibold">
                      集合论 / 图论 / 逻辑 / 代数结构 / 组合数学
                    </span>
                    。
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={downloadTemplate}
                    className="flex items-center gap-2"
                  >
                    <Download className="w-4 h-4" /> 下载模板
                  </Button>
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">
                  选择文件
                </label>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={handleBatchUploadFileChange}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm bg-white"
                />
                {batchUploadFile && (
                  <p className="text-xs text-gray-500">已选择：{batchUploadFile.name}</p>
                )}
                {batchUploadError && (
                  <p className="text-sm text-red-600">{batchUploadError}</p>
                )}
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setIsExerciseModalOpen(false);
                    setBatchUploadFile(null);
                    setBatchUploadError(null);
                  }}
                >
                  取消
                </Button>
                <Button
                  type="button"
                  onClick={handleBatchImport}
                  disabled={isImportingExercises}
                  className="flex items-center gap-2"
                >
                  {isImportingExercises ? (
                    <>
                      <Loader className="w-4 h-4 animate-spin" /> 上传并导入中...
                    </>
                  ) : (
                    "上传并导入"
                  )}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Reset Password Modal (For Students) */}
      {isResetModalOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg overflow-hidden animate-in fade-in zoom-in duration-200 flex flex-col max-h-[80vh]">
            <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50 shrink-0">
              <h3 className="font-bold text-gray-800 flex items-center gap-2">
                <Key className="w-4 h-4 text-blue-600" />
                重置学生密码
              </h3>
              <button
                onClick={() => setIsResetModalOpen(false)}
                className="text-gray-400 hover:text-gray-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 border-b border-gray-100 bg-white">
              <Input
                placeholder="搜索姓名或学号..."
                icon={<Search className="w-4 h-4" />}
                value={resetSearchTerm}
                onChange={(e) => setResetSearchTerm(e.target.value)}
              />
            </div>

            <div className="overflow-y-auto p-0 flex-1">
              {!selectedClass || selectedClass.students.length === 0 ? (
                <div className="p-8 text-center text-gray-400">
                  班级暂无学生
                </div>
              ) : (
                <div className="divide-y divide-gray-100">
                  {selectedClass.students
                    .filter(
                      (s) =>
                        s.name.includes(resetSearchTerm) ||
                        s.studentId?.includes(resetSearchTerm),
                    )
                    .map((student) => (
                      <div
                        key={student.id}
                        className="p-4 flex items-center justify-between hover:bg-gray-50 transition-colors"
                      >
                        <div className="flex items-center gap-3">
                          {student.avatar ? (
                            <img
                              src={student.avatar}
                              alt={student.name}
                              className="w-8 h-8 rounded-full object-cover border border-gray-200"
                            />
                          ) : (
                            <div className="w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center text-gray-500 font-bold text-xs">
                              {student.name[0]}
                            </div>
                          )}
                          <div>
                            <div className="font-medium text-gray-900">
                              {student.name}
                            </div>
                            <div className="text-xs text-gray-500">
                              {student.studentId}
                            </div>
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-xs h-8"
                          onClick={() =>
                            handleResetPassword(student.id, student.name)
                          }
                        >
                          <RotateCcw className="w-3 h-3 mr-1" /> 重置
                        </Button>
                      </div>
                    ))}
                </div>
              )}
            </div>

            <div className="p-4 border-t border-gray-100 bg-gray-50 text-xs text-gray-500 text-center shrink-0">
              重置后的默认密码为：
              <span className="font-mono font-bold text-gray-800">123456</span>
            </div>
          </div>
        </div>
      )}

      {/* Change Password Modal (For Teacher) */}
      {isChangePwdOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden animate-in fade-in zoom-in duration-200">
            <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50">
              <h3 className="font-bold text-gray-800 flex items-center gap-2">
                <Lock className="w-4 h-4 text-blue-600" /> 修改密码
              </h3>
              <button
                onClick={() => setIsChangePwdOpen(false)}
                className="text-gray-400 hover:text-gray-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleChangePassword} className="p-6 space-y-4">
              <Input
                type="password"
                label="当前密码"
                value={pwdForm.current}
                onChange={(e) =>
                  setPwdForm({ ...pwdForm, current: e.target.value })
                }
                required
              />
              <Input
                type="password"
                label="新密码"
                value={pwdForm.new}
                onChange={(e) =>
                  setPwdForm({ ...pwdForm, new: e.target.value })
                }
                required
                placeholder="至少6位"
              />
              <Input
                type="password"
                label="确认新密码"
                value={pwdForm.confirm}
                onChange={(e) =>
                  setPwdForm({ ...pwdForm, confirm: e.target.value })
                }
                required
                error={
                  pwdForm.confirm && pwdForm.new !== pwdForm.confirm
                    ? "两次密码不一致"
                    : ""
                }
              />
              <div className="flex gap-3 pt-4">
                <Button
                  type="button"
                  variant="outline"
                  fullWidth
                  onClick={() => setIsChangePwdOpen(false)}
                >
                  取消
                </Button>
                <Button
                  type="submit"
                  fullWidth
                  disabled={
                    !pwdForm.current || !pwdForm.new || !pwdForm.confirm
                  }
                >
                  确认修改
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Announcement Modal */}
      {selectedAnnouncement && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl overflow-hidden animate-in fade-in zoom-in duration-200">
            <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50">
              <h3 className="font-bold text-gray-800 flex items-center gap-2">
                <Bell className="w-5 h-5 text-blue-600" /> 公告详情
              </h3>
              <button
                onClick={() => setSelectedAnnouncement(null)}
                className="text-gray-400 hover:text-gray-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6">
              <div className="flex items-center gap-3 mb-4">
                <span
                  className={`px-3 py-1 rounded-full text-xs font-medium ${selectedAnnouncement.type === "urgent"
                    ? "bg-red-100 text-red-600"
                    : selectedAnnouncement.type === "maintenance"
                      ? "bg-orange-100 text-orange-600"
                      : "bg-blue-100 text-blue-600"
                    }`}
                >
                  {selectedAnnouncement.type === "urgent"
                    ? "紧急"
                    : selectedAnnouncement.type === "maintenance"
                      ? "维护"
                      : "通知"}
                </span>
                <span className="text-gray-400 text-xs flex items-center gap-1">
                  <Calendar className="w-3 h-3" />{" "}
                  {selectedAnnouncement.createdAt}
                </span>
              </div>
              <h2 className="text-2xl font-bold text-gray-800 mb-4">
                {selectedAnnouncement.title}
              </h2>
              <div className="prose prose max-w-none text-gray-700">
                <p className="whitespace-pre-wrap leading-relaxed">
                  {selectedAnnouncement.content}
                </p>
              </div>
              <div className="mt-6 pt-4 border-t border-gray-100 flex items-center justify-between">
                <div className="text-sm text-gray-500">
                  <span className="mr-4">
                    发布人: {selectedAnnouncement.createdBy}
                  </span>
                </div>
                <Button onClick={() => setSelectedAnnouncement(null)}>
                  关闭
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Reply Modal */}
      {replyModalOpen && currentQuestion && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg overflow-hidden animate-in fade-in zoom-in duration-200">
            <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50">
              <h3 className="font-bold text-gray-800">回复学生</h3>
              <button
                onClick={() => setReplyModalOpen(false)}
                className="text-gray-400 hover:text-gray-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6">
              <div className="bg-gray-50 p-4 rounded-xl mb-4 border border-gray-100">
                <div className="flex items-center gap-2 mb-2">
                  <img
                    src={currentQuestion.studentAvatar}
                    className="w-6 h-6 rounded-full"
                    alt=""
                  />
                  <span className="font-bold text-sm text-gray-700">
                    {currentQuestion.studentName}
                  </span>
                  <span className="text-xs text-gray-400">
                    {currentQuestion.timestamp}
                  </span>
                </div>
                <p className="text-sm text-gray-600">{currentQuestion.text}</p>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">
                  你的回复
                </label>
                <textarea
                  rows={5}
                  className="w-full rounded-xl border border-gray-300 p-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent resize-none"
                  placeholder="请输入解答..."
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                />
              </div>

              <div className="flex gap-3 pt-4">
                <Button
                  variant="outline"
                  fullWidth
                  onClick={() => setReplyModalOpen(false)}
                >
                  取消
                </Button>
                <Button
                  fullWidth
                  onClick={handleSendReply}
                  disabled={!replyText.trim()}
                >
                  发送回复
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Create Folder Modal */}
      {isFolderModalOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden animate-in fade-in zoom-in duration-200">
            <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50">
              <h3 className="font-bold text-gray-800">新建文件夹</h3>
              <button
                onClick={() => {
                  setIsFolderModalOpen(false);
                  setFolderForm({ name: "", parent_id: "" });
                }}
                className="text-gray-400 hover:text-gray-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">
                  文件夹名称
                </label>
                <Input
                  autoFocus
                  placeholder="请输入文件夹名称"
                  value={folderForm.name}
                  onChange={(e) =>
                    setFolderForm((prev) => ({
                      ...prev,
                      name: e.target.value,
                    }))
                  }
                  className="w-full"
                />
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">
                  文件夹层级
                </label>
                <div className="w-full px-3 py-2 border border-gray-200 rounded-md text-sm bg-gray-50 text-gray-500">
                  仅支持一级文件夹，新建后将显示在左侧列表中。
                </div>
              </div>

              <div className="flex gap-3 pt-4">
                <Button
                  type="button"
                  variant="secondary"
                  fullWidth
                  onClick={() => {
                    setIsFolderModalOpen(false);
                    setFolderForm({ name: "", parent_id: "" });
                  }}
                >
                  取消
                </Button>
                <Button
                  type="button"
                  fullWidth
                  onClick={handleCreateFolder}
                  disabled={!folderForm.name.trim()}
                >
                  创建
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Rename Folder Modal */}
      {isRenameFolderModalOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden animate-in fade-in zoom-in duration-200">
            <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50">
              <h3 className="font-bold text-gray-800">重命名文件夹</h3>
              <button
                onClick={() => {
                  setIsRenameFolderModalOpen(false);
                  setRenameFolderForm({ folderId: "", name: "" });
                }}
                className="text-gray-400 hover:text-gray-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveFolderRename} className="p-6 space-y-4">
              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">
                  文件夹名称
                </label>
                <Input
                  autoFocus
                  placeholder="请输入新的文件夹名称"
                  value={renameFolderForm.name}
                  onChange={(e) =>
                    setRenameFolderForm((prev) => ({
                      ...prev,
                      name: e.target.value,
                    }))
                  }
                  className="w-full"
                  required
                />
              </div>

              <div className="flex gap-3 pt-4">
                <Button
                  type="button"
                  variant="secondary"
                  fullWidth
                  onClick={() => {
                    setIsRenameFolderModalOpen(false);
                    setRenameFolderForm({ folderId: "", name: "" });
                  }}
                >
                  取消
                </Button>
                <Button
                  type="submit"
                  fullWidth
                  disabled={!renameFolderForm.name.trim()}
                >
                  保存
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Upload Course Material Modal */}
      {isUploadModalOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden animate-in fade-in zoom-in duration-200">
            <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50">
              <h3 className="font-bold text-gray-800">上传课程资料</h3>
              <button
                onClick={() => {
                  setIsUploadModalOpen(false);
                  setUploadForm({
                    title: "",
                    description: "",
                    chapter: "",
                    folder_id: "",
                    file: null,
                  });
                }}
                className="text-gray-400 hover:text-gray-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleMaterialUpload} className="p-6 space-y-4">
              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">
                  所属班级
                </label>
                <select
                  value={selectedClassForUpload ?? ""}
                  onChange={(e) =>
                    setSelectedClassForUpload(e.target.value || null)
                  }
                  className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                  required
                >
                  <option value="" disabled>
                    请选择班级
                  </option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">
                  所属文件夹（可选）
                </label>
                <select
                  value={uploadForm.folder_id || ""}
                  onChange={(e) =>
                    setUploadForm((prev) => ({
                      ...prev,
                      folder_id: e.target.value || "",
                    }))
                  }
                  className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                >
                  <option value="">根目录</option>
                  {folders.map((folder) => (
                    <option key={folder.id} value={folder.id}>
                      {folder.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">
                  资料标题
                </label>
                <Input
                  autoFocus
                  placeholder="例如：集合论基础"
                  value={uploadForm.title}
                  onChange={(e) =>
                    setUploadForm((prev) => ({
                      ...prev,
                      title: e.target.value,
                    }))
                  }
                  className="w-full"
                />
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">
                  描述（可选）
                </label>
                <textarea
                  placeholder="请输入文件描述..."
                  value={uploadForm.description}
                  onChange={(e) =>
                    setUploadForm((prev) => ({
                      ...prev,
                      description: e.target.value,
                    }))
                  }
                  className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  rows={3}
                />
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">
                  所属章节（可选）
                </label>
                <Input
                  placeholder="例如：第一章 集合论"
                  value={uploadForm.chapter}
                  onChange={(e) =>
                    setUploadForm((prev) => ({
                      ...prev,
                      chapter: e.target.value,
                    }))
                  }
                  className="w-full"
                />
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">
                  选择文件
                </label>
                <input
                  type="file"
                  onChange={handleFileChange}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  accept=".pdf,.ppt,.pptx,.docx,.doc"
                />
                {uploadForm.file && (
                  <div className="mt-2 text-xs text-gray-500">
                    已选择: {uploadForm.file.name} (
                    {(uploadForm.file.size / 1024 / 1024).toFixed(2)} MB)
                  </div>
                )}
              </div>

              <div className="flex gap-3 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => {
                    setIsUploadModalOpen(false);
                    setUploadForm({
                      title: "",
                      description: "",
                      chapter: "",
                      folder_id: "",
                      file: null,
                    });
                  }}
                >
                  取消
                </Button>
                <Button
                  type="submit"
                  className="flex-1"
                  disabled={
                    !selectedClassForUpload ||
                    !uploadForm.title.trim() ||
                    !uploadForm.file
                  }
                >
                  上传
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Republish Test Modal */}
      {isRepublishModalOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden animate-in fade-in zoom-in duration-200">
            <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50">
              <h3 className="font-bold text-gray-800 flex items-center gap-2">
                <RefreshCw className="w-5 h-5 text-purple-600" />
                再次发布测试
              </h3>
              <button
                onClick={handleCloseRepublishModal}
                className="text-gray-400 hover:text-gray-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleRepublishTest} className="p-6 space-y-4">
              <div className="bg-purple-50 p-3 rounded-lg text-sm text-purple-700 mb-2">
                <p>该测试已截止，您可以设置新的开始时间重新发布。测试内容保持不变。</p>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">
                  新的开始时间 <span className="text-red-500">*</span>
                </label>
                <input
                  type="datetime-local"
                  value={republishStartTime}
                  onChange={(e) => setRepublishStartTime(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-purple-500"
                  required
                  min={new Date().toISOString().slice(0, 16)}
                />
                <p className="text-xs text-gray-500">
                  设置测试开始的时间，学生可以在此时间后参加考试
                </p>
              </div>

              <div className="flex gap-3 pt-4">
                <Button
                  type="button"
                  variant="outline"
                  fullWidth
                  onClick={handleCloseRepublishModal}
                >
                  取消
                </Button>
                <Button
                  type="submit"
                  fullWidth
                  disabled={!republishStartTime || republishLoading}
                  className="bg-purple-600 hover:bg-purple-700"
                >
                  {republishLoading ? "发布中..." : "再次发布"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
