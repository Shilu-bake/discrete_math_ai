import React, { useState, useRef, useEffect } from "react";
import {
  Home,
  MessageSquare,
  PenTool,
  User,
  Send,
  ChevronRight,
  Clock,
  CheckCircle,
  Network,
  LogOut,
  Sparkles,
  School,
  AlertCircle,
  XCircle,
  ArrowLeft,
  PieChart,
  Target,
  Lock,
  X,
  Bell,
  Calendar,
  Edit,
  BookOpen,
  Download,
  Folder,
  FolderPlus,
  FileText,
  Loader,
  RefreshCw,
  Search,
} from "lucide-react";
import { Button } from "../components/Button";
import { Input } from "../components/Input";
import { KnowledgeGraph } from "../components/KnowledgeGraph";
import { ProfileEdit } from "../components/ProfileEdit";
import { MOCK_TEACHER_QUESTIONS } from "../constants/constants";
import { Student, TeacherQuestion, KnowledgeGraphData } from "../../types";
import { fetchKnowledgeGraphData, changePassword } from "../services/api";
import { API_BASE } from "../config";
import ReactMarkdown from "react-markdown";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css"; // 必须引入 CSS 样式

interface StudentDashboardProps {
  user: Student;
  onLogout: () => void;
}

// 本地聊天消息类型定义
interface ChatMessage {
  id: string;
  role: "user" | "model";
  text: string;
  timestamp: Date;
  relatedTopic?: string;
}

export const StudentDashboard: React.FC<StudentDashboardProps> = ({
  user,
  onLogout,
}) => {
  const [activeTab, setActiveTab] = useState<
    "home" | "qa" | "practice" | "tests" | "materials" | "graph" | "profile"
  >("home");
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "0",
      role: "model",
      text: "你好！我是你的离散数学智能助手。有什么我可以帮你的吗？",
      timestamp: new Date(),
    },
  ]);
  const [inputMessage, setInputMessage] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // QA Mode: 'ai' or 'teacher'
  const [qaMode, setQaMode] = useState<"ai" | "teacher">("ai");
  const [qaStats, setQaStats] = useState<{ total: number; ai: number; teacher: number }>({
    total: 0,
    ai: 0,
    teacher: 0,
  });
  const [myQuestions, setMyQuestions] = useState<TeacherQuestion[]>(
    MOCK_TEACHER_QUESTIONS.filter((q) => q.studentId === "s1"), // Mock filter for current user
  );

  // Practice State
  const [selectedTopic, setSelectedTopic] = useState<string | null>(null);
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [showAnswer, setShowAnswer] = useState(false);
  const [score, setScore] = useState(0);
  const [mistakeIds, setMistakeIds] = useState<string[]>([]);
  const [completedIds, setCompletedIds] = useState<string[]>([]);
  const [questions, setQuestions] = useState<any[]>([]);
  const [questionsLoading, setQuestionsLoading] = useState(false);
  const [topics, setTopics] = useState<string[]>([]);
  const [practiceProgress, setPracticeProgress] = useState<{
    [key: string]: number;
  }>({}); // 存储每个topic的进度

  // Accuracy State
  const [accuracyData, setAccuracyData] = useState<{
    [key: string]: {
      correct: number;
      total: number;
    };
  }>({});

  // Knowledge Graph State
  const [graphData, setGraphData] = useState<KnowledgeGraphData>({ nodes: [], links: [] });
  const [graphLoading, setGraphLoading] = useState(false);

  // Knowledge Graph Search State
  const [searchQuery, setSearchQuery] = useState('');
  const [searchNodeId, setSearchNodeId] = useState<string | null>(null);
  const [searchResult, setSearchResult] = useState<'found' | 'not-found' | null>(null);

  const fetchLatestPracticeStatus = async () => {
    try {
      if (!user.studentId) return;
      const response = await fetch(
        `${API_BASE}/api/practices/latest-status/${user.studentId}`,
      );
      if (!response.ok) return;
      const data = await response.json();
      if (data && typeof data === "object") {
        if (Array.isArray(data.mistakeIds)) setMistakeIds(data.mistakeIds);
        if (Array.isArray(data.completedIds)) setCompletedIds(data.completedIds);
      }
    } catch (error) {
      console.error("获取错题/已掌握记录失败:", error);
    }
  };

  const fetchQaStats = async () => {
    try {
      if (!user.studentId) return;
      const response = await fetch(
        `${API_BASE}/api/qa-history/stats/student/${user.studentId}`,
      );
      if (!response.ok) return;
      const data = await response.json();
      if (data && typeof data === "object") {
        setQaStats({
          total: Number(data.total) || 0,
          ai: Number(data.ai) || 0,
          teacher: Number(data.teacher) || 0,
        });
      }
    } catch (error) {
      console.error("获取问答次数失败:", error);
    }
  };

  const fetchQaHistory = async (mode: "ai" | "teacher") => {
    try {
      if (!user.studentId) return;

      if (mode === "ai") {
        // AI模式：从 ai_chat_history 表获取对话上下文
        const response = await fetch(
          `${API_BASE}/api/ai-chat-history/student/${user.studentId}?limit=100`,
        );
        if (!response.ok) return;
        const data = await response.json();
        if (!Array.isArray(data)) return;

        const restored: ChatMessage[] = [
          {
            id: "0",
            role: "model",
            text: "你好！我是你的离散数学智能助手。有什么我可以帮你的吗？",
            timestamp: new Date(),
          },
        ];

        data.forEach((item: any) => {
          const createdAt = item?.createdAt ? new Date(item.createdAt) : new Date();
          restored.push({
            id: item.id,
            role: item.role,
            text: String(item.text || ""),
            timestamp: createdAt,
            relatedTopic: item.relatedTopic,
          });
        });

        setMessages(restored);
      } else {
        // 老师模式：继续从 qa_history 获取
        const response = await fetch(
          `${API_BASE}/api/qa-history/student/${user.studentId}?mode=${mode}&limit=50`,
        );
        if (!response.ok) return;
        const data = await response.json();
        if (!Array.isArray(data)) return;
        // 老师模式不恢复消息列表，只用于展示历史记录
      }
    } catch (error) {
      console.error("获取问答历史失败:", error);
    }
  };

  const fetchAccuracyByTopic = async () => {
    try {
      if (!user.studentId) return;
      const response = await fetch(
        `${API_BASE}/api/practices/accuracy-by-topic/${user.studentId}`,
      );
      if (!response.ok) return;
      const data = await response.json();
      if (data && typeof data === "object") {
        setAccuracyData(data);
      }
    } catch (error) {
      console.error("获取正确率统计失败:", error);
    }
  };

  const fetchPracticeProgress = async () => {
    try {
      if (!user.studentId) return;
      const response = await fetch(
        `${API_BASE}/api/practice-progress/student/${user.studentId}`,
      );
      if (!response.ok) return;
      const data = await response.json();
      if (data && typeof data === "object") {
        setPracticeProgress(data);
      }
    } catch (error) {
      console.error("获取练习进度失败:", error);
    }
  };

  const savePracticeProgress = async (topic: string, index: number) => {
    try {
      if (!user.studentId) return;
      await fetch(
        `${API_BASE}/api/practice-progress/student/${user.studentId}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ topic, currentIndex: index }),
        },
      );
    } catch (error) {
      console.error("保存练习进度失败:", error);
    }
  };

  const clearPracticeProgress = async (topic: string) => {
    try {
      if (!user.studentId) return;
      await fetch(
        `${API_BASE}/api/practice-progress/student/${user.studentId}?topic=${encodeURIComponent(topic)}`,
        {
          method: "DELETE",
        },
      );
    } catch (error) {
      console.error("清除练习进度失败:", error);
    }
  };

  // AI Explanation State
  const [aiExplanation, setAiExplanation] = useState<string>("");
  const [isExplaining, setIsExplaining] = useState(false);

  // Change Password Modal State
  const [isChangePwdOpen, setIsChangePwdOpen] = useState(false);
  const [pwdForm, setPwdForm] = useState({ current: "", new: "", confirm: "" });

  // Announcements State
  const [announcements, setAnnouncements] = useState<any[]>([]);
  const [selectedAnnouncement, setSelectedAnnouncement] = useState<any>(null);

  // Profile Edit State
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [currentUser, setCurrentUser] = useState<Student>(user);
  const [userLoading, setUserLoading] = useState(true);

  // Course Materials State
  const [materials, setMaterials] = useState<any[]>([]);
  const [folders, setFolders] = useState<any[]>([]);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [isMaterialsLoading, setIsMaterialsLoading] = useState(false);
  const [pendingTests, setPendingTests] = useState<any[]>([]);
  const [pendingTestsLoading, setPendingTestsLoading] = useState(false);
  const [testView, setTestView] = useState<"list" | "taking" | "report">("list");
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [activeTestSessionData, setActiveTestSessionData] = useState<any>(null);
  const [testAnswers, setTestAnswers] = useState<Record<string, any>>({});
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);
  const [testReport, setTestReport] = useState<any>(null);
  const [analysisByQuestion, setAnalysisByQuestion] = useState<Record<string, string>>({});
  const [analysisLoadingByQuestion, setAnalysisLoadingByQuestion] = useState<Record<string, boolean>>({});
  const [comprehensiveAnalysis, setComprehensiveAnalysis] = useState<any>(null);
  const [comprehensiveAnalysisLoading, setComprehensiveAnalysisLoading] = useState(false);
  const autosaveTimerRef = useRef<number | null>(null);

  const readApiErrorMessage = async (response: Response): Promise<string> => {
    try {
      const data = await response.json();
      if (typeof data?.detail === "string") return data.detail;
      return response.statusText || "请求失败";
    } catch {
      return response.statusText || "请求失败";
    }
  };

  const studentNumber = currentUser.studentId || user.studentId;

  const fetchPendingTests = async () => {
    if (!studentNumber) return;
    setPendingTestsLoading(true);
    try {
      const response = await fetch(
        `${API_BASE}/api/tests/student/pending/${encodeURIComponent(studentNumber)}`,
      );
      if (!response.ok) {
        throw new Error(await readApiErrorMessage(response));
      }
      const data = await response.json();
      setPendingTests(Array.isArray(data) ? data : []);
    } catch (error) {
      console.error("获取待完成测试失败:", error);
    } finally {
      setPendingTestsLoading(false);
    }
  };

  const loadTestReport = async (sessionId: string) => {
    if (!studentNumber) return;
    const response = await fetch(
      `${API_BASE}/api/tests/sessions/${sessionId}/report?student_number=${encodeURIComponent(studentNumber)}`,
    );
    if (!response.ok) {
      throw new Error(await readApiErrorMessage(response));
    }
    const data = await response.json();
    setActiveSessionId(sessionId);
    setTestReport(data);
    setTestView("report");
    setActiveTestSessionData(null);
    setRemainingSeconds(null);
    setAnalysisByQuestion({});
    setAnalysisLoadingByQuestion({});
    setComprehensiveAnalysis(null);
    setComprehensiveAnalysisLoading(false);
  };

  const loadTestSession = async (sessionId: string) => {
    if (!studentNumber) return;
    const response = await fetch(
      `${API_BASE}/api/tests/sessions/${sessionId}?student_number=${encodeURIComponent(studentNumber)}`,
    );
    if (!response.ok) {
      throw new Error(await readApiErrorMessage(response));
    }
    const data = await response.json();
    if (["submitted", "auto_submitted"].includes(data?.session?.status)) {
      await loadTestReport(sessionId);
      return;
    }

    setActiveSessionId(sessionId);
    setActiveTestSessionData(data);
    setTestAnswers(data.answers || {});
    setRemainingSeconds(
      typeof data?.session?.remaining_seconds === "number"
        ? data.session.remaining_seconds
        : null,
    );
    setTestReport(null);
    setAnalysisByQuestion({});
    setAnalysisLoadingByQuestion({});
    setTestView("taking");
  };

  const handleStartTest = async (testId: string) => {
    if (!studentNumber) {
      alert("未获取到学号，请稍后重试");
      return;
    }
    try {
      const response = await fetch(`${API_BASE}/api/tests/${testId}/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ student_number: studentNumber }),
      });
      if (!response.ok) {
        throw new Error(await readApiErrorMessage(response));
      }
      const data = await response.json();
      await loadTestSession(data.session_id);
    } catch (error) {
      console.error("开始测试失败:", error);
      alert(error instanceof Error ? error.message : "开始测试失败");
    }
  };

  const submitCurrentTest = async () => {
    if (!activeSessionId || !studentNumber) return;
    try {
      const response = await fetch(
        `${API_BASE}/api/tests/sessions/${activeSessionId}/submit`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            student_number: studentNumber,
            answers: testAnswers,
          }),
        },
      );
      if (!response.ok) {
        throw new Error(await readApiErrorMessage(response));
      }
      await loadTestReport(activeSessionId);
      await fetchPendingTests();
    } catch (error) {
      console.error("提交测试失败:", error);
      alert(error instanceof Error ? error.message : "提交测试失败");
    }
  };

  const streamQuestionAnalysis = async (questionId: string) => {
    if (!activeSessionId || !studentNumber) return;
    setAnalysisLoadingByQuestion((prev) => ({ ...prev, [questionId]: true }));
    setAnalysisByQuestion((prev) => ({ ...prev, [questionId]: "" }));
    try {
      const response = await fetch(
        `${API_BASE}/api/tests/sessions/${activeSessionId}/analysis-stream?student_number=${encodeURIComponent(studentNumber)}&question_id=${encodeURIComponent(questionId)}`,
      );
      if (!response.ok || !response.body) {
        throw new Error(await readApiErrorMessage(response));
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";
      let text = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split("\n\n");
        buffer = chunks.pop() || "";

        for (const chunk of chunks) {
          if (!chunk.startsWith("data: ")) continue;
          const raw = chunk.slice(6);
          try {
            const obj = JSON.parse(raw);
            if (obj?.content) {
              text += String(obj.content);
              setAnalysisByQuestion((prev) => ({ ...prev, [questionId]: text }));
            }
          } catch {
            // ignore bad chunks
          }
        }
      }
    } catch (error) {
      console.error("获取AI分析失败:", error);
      setAnalysisByQuestion((prev) => ({
        ...prev,
        [questionId]: "分析获取失败，请稍后重试",
      }));
    } finally {
      setAnalysisLoadingByQuestion((prev) => ({ ...prev, [questionId]: false }));
    }
  };

  const fetchComprehensiveAnalysis = async (forceRefresh: boolean = false) => {
    if (!activeSessionId || !studentNumber) return;
    setComprehensiveAnalysisLoading(true);
    setComprehensiveAnalysis(null);
    try {
      const response = await fetch(
        `${API_BASE}/api/tests/sessions/${activeSessionId}/comprehensive-analysis`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ student_number: studentNumber, force_refresh: forceRefresh }),
        },
      );
      if (!response.ok) {
        throw new Error(await readApiErrorMessage(response));
      }
      const data = await response.json();
      setComprehensiveAnalysis(data);
    } catch (error) {
      console.error("获取综合分析失败:", error);
      alert(error instanceof Error ? error.message : "AI综合分析获取失败");
    } finally {
      setComprehensiveAnalysisLoading(false);
    }
  };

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
      link.download = filename || "课程资料";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(objectUrl);
    } catch (error) {
      console.error("下载课件失败:", error);
      alert(error instanceof Error ? error.message : "下载失败，请重试");
    }
  };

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
            studentId: userData.student_info?.student_id || user.studentId,
            className: userData.student_info?.class_name || user.className,
            classId: userData.student_info?.class_id || user.classId,
          });

          // 如果后端返回了学号/学号变化，重新拉取练习进度
          const studentNumber = userData.student_info?.student_id || user.studentId;
          if (studentNumber) {
            fetchPracticeProgress();
          }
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

  // 从数据库读取练习进度
  useEffect(() => {
    fetchPracticeProgress();
  }, [user.studentId]);

  useEffect(() => {
    void fetchPendingTests();
  }, [studentNumber]);

  // 从数据库读取错题/已掌握记录
  useEffect(() => {
    fetchLatestPracticeStatus();
  }, [user.studentId]);

  // 从数据库读取问答次数、问答历史
  useEffect(() => {
    fetchQaStats();
    fetchQaHistory("ai");
  }, [user.studentId]);

  useEffect(() => {
    fetchQaStats();
    if (qaMode === "ai") {
      fetchQaHistory("ai");
    }
  }, [qaMode, user.studentId]);

  // 获取学生的问题列表
  useEffect(() => {
    const fetchQuestions = async () => {
      try {
        const response = await fetch(
          `${API_BASE}/api/teacher-questions/student/${user.studentId}`,
        );
        if (response.ok) {
          const questionsData = await response.json();
          const mappedQuestions = questionsData.map((q: any) => ({
            ...q,
            timestamp: new Date(q.created_at).toLocaleString(),
            replyTimestamp: q.reply_timestamp
              ? new Date(q.reply_timestamp).toLocaleString()
              : undefined,
          }));
          setMyQuestions(mappedQuestions);
        }
      } catch (error) {
        console.error("获取问题列表失败:", error);
      }
    };

    if (user.studentId) {
      fetchQuestions();
    }
  }, [user.studentId]);

  // 从API获取公告
  useEffect(() => {
    const fetchAnnouncements = async () => {
      try {
        const response = await fetch(
          `${API_BASE}/api/announcements?target_audience=students`,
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

  // 从本地存储加载正确率数据
  useEffect(() => {
    const loadData = () => {
      try {
        // 加载正确率数据
        const savedAccuracy = localStorage.getItem(
          `accuracyData_${user.email}`,
        );
        if (savedAccuracy) {
          setAccuracyData(JSON.parse(savedAccuracy));
        }
      } catch (error) {
        console.error("加载数据失败:", error);
      }
    };

    loadData();
  }, [user.email]);

  // 从数据库加载累计正确率数据
  useEffect(() => {
    fetchAccuracyByTopic();
  }, [user.studentId]);

  // 从API获取习题列表
  useEffect(() => {
    const fetchQuestions = async () => {
      setQuestionsLoading(true);
      try {
        const response = await fetch(`${API_BASE}/api/questions/`);
        if (response.ok) {
          const data = await response.json();
          const mappedData = data.map((q: any) => ({
            ...q,
            correctIndex: q.correct_index,
          }));
          setQuestions(mappedData);
          const uniqueTopics = Array.from(
            new Set(mappedData.map((q: any) => q.topic)),
          ) as string[];
          setTopics(uniqueTopics);
        }
      } catch (error) {
        console.error("获取习题失败:", error);
      } finally {
        setQuestionsLoading(false);
      }
    };

    fetchQuestions();
  }, []);

  // 保存练习进度到数据库
  useEffect(() => {
    try {
      if (selectedTopic !== null) {
        setPracticeProgress((prev) => ({
          ...prev,
          [selectedTopic]: currentQuestionIndex,
        }));
        void savePracticeProgress(selectedTopic, currentQuestionIndex);
      }
    } catch (error) {
      console.error("保存练习进度失败:", error);
    }
  }, [selectedTopic, currentQuestionIndex, user.studentId]);

  // 保存正确率数据到本地存储
  useEffect(() => {
    try {
      localStorage.setItem(
        `accuracyData_${user.email}`,
        JSON.stringify(accuracyData),
      );
    } catch (error) {
      console.error("保存正确率数据失败:", error);
    }
  }, [accuracyData, user.email]);

  // 获取班级课件列表
  useEffect(() => {
    const fetchMaterials = async () => {
      if (!currentUser.classId) return;

      setIsMaterialsLoading(true);
      try {
        // Fetch materials
        const materialsResponse = await fetch(
          `${API_BASE}/api/materials/class/${currentUser.classId}`,
        );
        if (materialsResponse.ok) {
          const data = await materialsResponse.json();
          setMaterials(data);
        }

        // Fetch folders
        const foldersResponse = await fetch(
          `${API_BASE}/api/materials/folders/class/${currentUser.classId}`,
        );
        if (foldersResponse.ok) {
          const foldersData = await foldersResponse.json();
          setFolders(foldersData);
        }
      } catch (error) {
        console.error("获取课件失败:", error);
      } finally {
        setIsMaterialsLoading(false);
      }
    };

    if (currentUser.classId) {
      fetchMaterials();
    }
  }, [currentUser.classId]);

  // 加载知识图谱数据
  useEffect(() => {
    loadGraphData();
  }, []);

  useEffect(() => {
    if (activeTab === "tests") {
      void fetchPendingTests();
    }
  }, [activeTab]);

  useEffect(() => {
    if (testView !== "taking" || !activeSessionId || !studentNumber) return;

    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
    }
    autosaveTimerRef.current = window.setTimeout(async () => {
      try {
        await fetch(
          `${API_BASE}/api/tests/sessions/${activeSessionId}/autosave`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              student_number: studentNumber,
              answers: testAnswers,
            }),
          },
        );
      } catch (error) {
        console.error("测试暂存失败:", error);
      }
    }, 700);

    return () => {
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
      }
    };
  }, [testAnswers, testView, activeSessionId, studentNumber]);

  useEffect(() => {
    if (testView !== "taking" || remainingSeconds === null) return;
    const timer = window.setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev === null) return null;
        return Math.max(0, prev - 1);
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [testView, activeSessionId, remainingSeconds !== null]);

  useEffect(() => {
    if (testView === "taking" && remainingSeconds === 0) {
      void submitCurrentTest();
    }
  }, [remainingSeconds, testView]);

  const navItems = [
    { id: "home", label: "首页", icon: Home },
    { id: "qa", label: "智能问答", icon: MessageSquare },
    { id: "practice", label: "专项练习", icon: PenTool },
    { id: "tests", label: "限时测试", icon: Clock },
    { id: "materials", label: "课程资料", icon: BookOpen },
    { id: "graph", label: "知识图谱", icon: Network },
    { id: "profile", label: "个人中心", icon: User },
  ] as const;

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages, activeTab, qaMode]);

  // 清除 AI 对话上下文（同时清除数据库历史记录）
  const handleClearContext = () => {
    // 重置 session ID，下一条消息将自动创建新 session
    setCurrentSessionId(null);
    setMessages([
      {
        id: "0",
        role: "model",
        text: "新对话已开始。我是你的离散数学智能助手，有什么我可以帮你的吗？",
        timestamp: new Date(),
      },
    ]);
  };

  const handleSendMessage = async () => {
    if (!inputMessage.trim() || isLoading) return;

    if (qaMode === "ai") {
      const userMsg: ChatMessage = {
        id: Date.now().toString(),
        role: "user",
        text: inputMessage,
        timestamp: new Date(),
      };

      setMessages((prev) => [...prev, userMsg]);
      setInputMessage("");
      setIsLoading(true);

      const aiMsg: ChatMessage = {
        id: (Date.now() + 1).toString(),
        role: "model",
        text: "", // 初始为空，稍后会被一个字一个字填满
        timestamp: new Date(),
      };

      setMessages((prev) => [...prev, aiMsg]);

      try {
        // 使用 chat-with-rag 端点强制启用知识图谱 RAG
        // 若检索不到相关知识，会自动退回普通 AI 模式
        const requestBody: Record<string, unknown> = {
          message: userMsg.text,
          student_number: user.studentId,
        };
        if (currentSessionId) {
          requestBody.session_id = currentSessionId;
        }

        const response = await fetch(`${API_BASE}/api/ai/chat-with-rag`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(requestBody),
        });

        // 从响应头捕获后端分配的 session ID（新建或已有）
        const returnedSessionId = response.headers.get("X-Session-Id");
        if (returnedSessionId && returnedSessionId !== currentSessionId) {
          setCurrentSessionId(returnedSessionId);
        }

        if (!response.ok) {
          // 如果后端没走流式，直接返回了 4xx 或 5xx 错误
          const errorData = await response.json().catch(() => ({}));
          throw new Error(
            errorData.detail || `请求失败，状态码: ${response.status}`,
          );
        }

        if (!response.body)
          throw new Error("ReadableStream not supported in this browser.");

        // 开始读取流
        const reader = response.body.getReader();
        const decoder = new TextDecoder("utf-8");

        let accumulatedText = ""; // 用于拼接完整的 AI 回复
        let buffer = ""; // 用于处理被网络截断的半截 JSON 字符串

        while (true) {
          const { done, value } = await reader.read();
          if (done) break; // 读取完毕，退出循环

          // 将二进制数据解码为文本，并拼接到 buffer 中
          buffer += decoder.decode(value, { stream: true });

          // SSE 协议是以连续的两个换行符 \n\n 作为消息分割的
          const parts = buffer.split("\n\n");

          // 最后一个元素可能是不完整的数据块，留到下一次循环处理
          buffer = parts.pop() || "";

          for (const part of parts) {
            if (part.startsWith("data: ")) {
              const dataStr = part.substring(6); // 截掉前缀 "data: "

              if (dataStr === "[DONE]") {
                continue; // 结束信号
              }

              try {
                const data = JSON.parse(dataStr);

                // 如果后端传来了错误信息
                if (data.error) {
                  throw new Error(data.error);
                }

                // 处理 RAG 元数据（后端通知使用了知识图谱）
                if (data.type === "meta" && data.rag_enabled) {
                  console.log("[RAG] AI回答已参考课件知识图谱:", data.message);
                  // 可选：在UI上显示RAG状态提示
                  // 例如：在消息旁边添加一个标签 "基于知识图谱"
                }

                // 如果包含内容，则拼接到总文本中
                if (data.content) {
                  accumulatedText += data.content;

                  // 实时更新 React 状态，触发页面重新渲染
                  setMessages((prev) =>
                    prev.map((msg) =>
                      msg.id === aiMsg.id
                        ? { ...msg, text: accumulatedText }
                        : msg,
                    ),
                  );
                }
              } catch (e) {
                // 忽略 JSON 解析错误，通常是因为数据块异常，等下一个块过来就好
                console.warn("数据块解析跳过:", e, part);
              }
            }
          }
        }

        // AI 完整回答结束后写入 qa_history 用于统计
        if (user.studentId) {
          await fetch(
            `${API_BASE}/api/qa-history/student/${user.studentId}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                mode: "ai",
                questionText: userMsg.text,
                answerText: accumulatedText,
              }),
            },
          );
          fetchQaStats();
        }
      } catch (error) {
        console.error("AI 请求失败:", error);
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === aiMsg.id
              ? {
                ...msg,
                text:
                  msg.text +
                  "\n\n**[系统提示：网络连接异常，回答已中断，请重试]**",
              }
              : msg,
          ),
        );
      } finally {
        setIsLoading(false); // 关闭加载动画
      }
    } else {
      // Ask Teacher
      try {
        const response = await fetch(
          `${API_BASE}/api/teacher-questions/`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              student_id: user.studentId,
              text: inputMessage,
            }),
          },
        );

        if (!response.ok) {
          const error = await response.json();
          throw new Error(error.detail || "发送失败");
        }

        const newQuestion = await response.json();
        const questionWithDetails: TeacherQuestion = {
          ...newQuestion,
          studentName: currentUser.name,
          studentAvatar: currentUser.avatar,
          timestamp: new Date().toLocaleString(),
        };
        setMyQuestions((prev) => [questionWithDetails, ...prev]);
        setInputMessage("");
        alert("已发送给老师，请耐心等待回复。");

        // 老师问答在后端创建问题时会同步写入 qa_history，这里只刷新次数
        fetchQaStats();
      } catch (error) {
        console.error("发送问题失败:", error);
        alert(error instanceof Error ? error.message : "发送失败，请重试");
      }
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pwdForm.new !== pwdForm.confirm) {
      alert("两次输入的密码不一致！");
      return;
    }
    if (pwdForm.new.length < 6) {
      alert("新密码长度不能少于6位！");
      return;
    }

    try {
      const email = currentUser.email || user.email;
      if (!email) {
        alert("无法获取用户邮箱，请重新登录后重试。");
        return;
      }

      await changePassword(email, pwdForm.current, pwdForm.new);
      alert("密码修改成功！请重新登录。");
      setIsChangePwdOpen(false);
      setPwdForm({ current: "", new: "", confirm: "" });
      onLogout();
    } catch (error: any) {
      alert(error.message || "修改密码失败，请检查旧密码是否正确。");
    }
  };

  const handleOptionSelect = (index: number) => {
    if (showAnswer) return;
    setSelectedOption(index);
  };

  // Get current list of questions based on selected topic
  const getQuestions = () => {
    if (!selectedTopic) return [];
    return questions.filter((q) => q.topic === selectedTopic);
  };

  const handleSubmitAnswer = () => {
    if (selectedOption === null) return;
    setShowAnswer(true);

    const currentQuestions = getQuestions();
    const currentQ = currentQuestions[currentQuestionIndex];
    const isCorrect = selectedOption === currentQ.correctIndex;

    // 将本次练习结果写入数据库，用于累计练习/正确率
    if (user.studentId) {
      void fetch(`${API_BASE}/api/practices/submit-by-number`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentNumber: user.studentId,
          questionId: currentQ.id,
          selectedIndex: selectedOption,
        }),
      }).then(() => {
        // 重新拉取累计正确率（确保跨登录一致）
        fetchAccuracyByTopic();
      });
    }

    if (isCorrect) {
      setScore((s) => s + 1);
      // Remove from mistakes if answered correctly
      setMistakeIds((prev) => prev.filter((id) => id !== currentQ.id));
      // Add to completed
      setCompletedIds((prev) => [...new Set([...prev, currentQ.id])]);
    } else {
      // Add to mistakes if answered incorrectly
      setMistakeIds((prev) => {
        if (prev.includes(currentQ.id)) return prev;
        return [...prev, currentQ.id];
      });
    }

    // accuracyData 由后端累计统计为准（避免仅存本地导致重登丢失）
  };

  const nextQuestion = () => {
    const currentQuestions = getQuestions();
    if (currentQuestionIndex < currentQuestions.length - 1) {
      setCurrentQuestionIndex((prev) => prev + 1);
      setSelectedOption(null);
      setShowAnswer(false);
      setAiExplanation("");
    } else {
      alert(
        `本章节练习结束！得分：${score}/${currentQuestions.length}`,
      );
      // 练习完成，清空该知识点的进度
      if (selectedTopic) {
        const newProgress = { ...practiceProgress };
        delete newProgress[selectedTopic];
        setPracticeProgress(newProgress);
        void clearPracticeProgress(selectedTopic);
      }
      // Return to topic selection
      setSelectedTopic(null);
      setCurrentQuestionIndex(0);
      setSelectedOption(null);
      setShowAnswer(false);
      setScore(0);
      setAiExplanation("");
    }
  };

  const handleRetryMistake = (questionId: string) => {
    const question = questions.find((q) => q.id === questionId);
    if (question) {
      // Switch to practice tab
      setActiveTab("practice");
      // Set topic
      setSelectedTopic(question.topic);
      // Find index within that topic
      const topicQuestions = questions.filter(
        (q) => q.topic === question.topic,
      );
      const index = topicQuestions.findIndex((q) => q.id === questionId);

      setCurrentQuestionIndex(index !== -1 ? index : 0);
      setSelectedOption(null);
      setShowAnswer(false);
    }
  };

  const getAIExplanation = async () => {
    const currentQuestions = getQuestions();
    const currentQ = currentQuestions[currentQuestionIndex];

    if (!currentQ) return;

    setIsExplaining(true);
    setAiExplanation(""); // 清空之前的解释，准备迎接流式数据

    try {
      const response = await fetch(
        `${API_BASE}/api/ai/explain-question`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            question_text: currentQ.text,
            options: currentQ.options,
            correct_answer: currentQ.correctIndex,
            topic: currentQ.topic,
          }),
        },
      );

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.detail || "AI解释生成失败");
      }

      if (!response.body) throw new Error("浏览器不支持流式读取");

      // 开始读取流
      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");

      let accumulatedExplanation = ""; // 用于拼接完整的解释内容
      let buffer = ""; // 处理被网络截断的数据包

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        // 解码并存入 buffer
        buffer += decoder.decode(value, { stream: true });

        // 按 SSE 协议的空行分割
        const parts = buffer.split("\n\n");
        buffer = parts.pop() || ""; // 保留最后可能不完整的部分

        for (const part of parts) {
          if (part.startsWith("data: ")) {
            const dataStr = part.substring(6);

            if (dataStr === "[DONE]") {
              continue;
            }

            try {
              const data = JSON.parse(dataStr);

              if (data.error) {
                throw new Error(data.error);
              }

              if (data.content) {
                accumulatedExplanation += data.content;
                // 实时更新状态，触发 UI 渲染
                setAiExplanation(accumulatedExplanation);
              }
            } catch (e) {
              console.warn("解析数据块跳过:", e, part);
            }
          }
        }
      }
    } catch (error) {
      console.error("获取AI解释失败:", error);
      // 采用平滑降级，保留已生成的内容，追加错误提示
      setAiExplanation(
        (prev) =>
          prev + "\n\n**[系统提示：网络连接异常，解释生成中断，请重试]**",
      );
    } finally {
      setIsExplaining(false);
    }
  };
  // Calculate overall accuracy
  const getOverallAccuracy = () => {
    let totalCorrect = 0;
    let totalQuestions = 0;

    Object.values(accuracyData).forEach(
      (data: { correct: number; total: number }) => {
        totalCorrect += data.correct;
        totalQuestions += data.total;
      },
    );

    if (totalQuestions === 0) return 0;
    return Math.round((totalCorrect / totalQuestions) * 100);
  };

  // Calculate accuracy for a specific topic
  const getTopicAccuracy = (topic: string) => {
    const data = accuracyData[topic];
    if (!data || data.total === 0) return 0;
    return Math.round((data.correct / data.total) * 100);
  };

  // Get topics sorted by accuracy (lowest first for improvement)
  const getWeakestTopics = () => {
    return topics
      .map((topic) => ({
        topic,
        accuracy: getTopicAccuracy(topic),
        correct:
          (accuracyData[topic] as { correct: number; total: number })
            ?.correct || 0,
        total:
          (accuracyData[topic] as { correct: number; total: number })?.total ||
          0,
      }))
      .filter((item) => item.total > 0)
      .sort((a, b) => a.accuracy - b.accuracy)
      .slice(0, 3);
  };

  const renderHome = () => {
    const mistakes = questions.filter((q) => mistakeIds.includes(q.id));

    return (
      <div className="w-full space-y-2 pb-20 md:pb-0">
        {/* 问候卡片 - 晨光微渐变与科技留白 */}
        <div className="w-full bg-gradient-to-r from-[#F8FAFF] to-[#F2FCFA] p-6 md:p-8 rounded-[1.5rem] border border-white shadow-[0_8px_30px_rgb(0,0,0,0.04)] flex flex-col md:flex-row justify-between items-start md:items-center gap-6 relative overflow-hidden group">

          {/* 背景科技感柔光点缀 */}
          <div className="absolute right-0 top-0 w-64 h-64 bg-gradient-to-bl from-[#2B5BFF]/10 to-transparent rounded-full blur-3xl pointer-events-none group-hover:scale-110 transition-transform duration-700"></div>

          <div className="relative z-10">
            <h2 className="text-2xl md:text-3xl font-extrabold text-slate-800 tracking-tight">
              你好，{currentUser.name}同学！
            </h2>
            <p className="text-sm font-medium text-slate-500 mt-2">
              今天也要继续加油学习离散数学哦。
            </p>
          </div>

          <div className="hidden md:block relative z-10">
            <Button
              onClick={() => setActiveTab("qa")}
              className="group relative flex items-center gap-2 bg-gradient-to-r from-[#2B5BFF] to-[#00C9A7] bg-[length:200%_auto] hover:bg-right text-white shadow-lg shadow-[#2B5BFF]/30 hover:shadow-[#00C9A7]/40 rounded-xl font-extrabold px-7 py-3 border-none transition-all duration-500 hover:-translate-y-1 active:scale-95 overflow-hidden"
            >
              {/* 科技感表面流光划过（Hover时触发） */}
              <div className="absolute inset-0 -translate-x-full group-hover:translate-x-[100%] bg-gradient-to-r from-transparent via-white/25 to-transparent transition-transform duration-1000 ease-in-out pointer-events-none"></div>

              {/* 灵动星光图标 */}
              <Sparkles className="w-4 h-4 relative z-10 group-hover:scale-110 group-hover:rotate-12 transition-transform duration-300" />

              {/* 文字层 */}
              <span className="relative z-10 tracking-wide">AI 答疑</span>
            </Button>
          </div>
        </div>

        {/* 待完成测试 */}
        <div className="bg-white p-5 rounded-xl shadow-sm border border-gray-200/60">
          <h3 className="font-bold text-gray-800 mb-3 flex items-center gap-2">
            <Clock className="w-5 h-5 text-blue-500" /> 待完成测试
          </h3>
          {pendingTests.length > 0 ? (
            <div className="space-y-2">
              {pendingTests.slice(0, 3).map((t) => (
                <div
                  key={t.id}
                  className="flex items-center justify-between p-3 bg-gray-50 rounded-lg border border-gray-100 hover:border-blue-200 transition-colors"
                >
                  <div>
                    <div className="font-medium text-gray-800 text-sm">{t.name}</div>
                    <div className="text-xs text-gray-500 mt-0.5">
                      {t.timed_mode ? `${t.time_limit_minutes || 0} 分钟限时` : "不限时"} · 总分 {t.total_score}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    onClick={() => void handleStartTest(t.id)}
                    disabled={!t.can_start}
                  >
                    {t.can_start ? "开始" : t.has_submitted ? "已完成" : "不可开始"}
                  </Button>
                </div>
              ))}
              {pendingTests.length > 3 && (
                <Button size="sm" variant="outline" className="w-full" onClick={() => setActiveTab("tests")}>
                  查看全部 {pendingTests.length} 个测试
                </Button>
              )}
            </div>
          ) : (
            <p className="text-sm text-gray-400 text-center py-4">当前暂无待完成测试</p>
          )}
        </div>

        {/* 错题复习模块 */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-200/60 overflow-hidden">
          <div className="p-4 border-b border-gray-100 font-bold text-gray-800 flex items-center justify-between">
            <span className="flex items-center gap-2">
              <XCircle className="w-5 h-5 text-red-500" /> 错题复习
            </span>
            <span className="text-xs text-gray-400 font-normal">
              共 {mistakeIds.length} 条
            </span>
          </div>
          <div className="p-4">
            {mistakes.length === 0 ? (
              <div className="py-6 text-center text-gray-400">
                <CheckCircle className="w-10 h-10 mx-auto text-green-200 mb-2" />
                <p className="text-sm">太棒了！暂无错题</p>
              </div>
            ) : (
              <div className="space-y-2 max-h-[280px] overflow-y-auto">
                {mistakes.map((q, idx) => (
                  <div
                    key={q.id}
                    className="flex items-center justify-between p-3 bg-gray-50 rounded-lg border border-gray-100 hover:border-blue-200 hover:bg-blue-50/30 transition-colors group"
                  >
                    <div className="flex-1 min-w-0">
                      <div className="text-xs text-blue-600 font-bold mb-0.5">
                        {q.topic}
                      </div>
                      <div className="text-sm text-gray-700 line-clamp-1">
                        {q.text}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-xs h-7 ml-2 shrink-0"
                      onClick={() => handleRetryMistake(q.id)}
                    >
                      重练
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* 正确率统计模块 */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-200/60 overflow-hidden">
          <div className="p-4 border-b border-gray-100 font-bold text-gray-800 flex items-center justify-between">
            <span className="flex items-center gap-2">
              <Target className="w-5 h-5 text-green-500" /> 正确率统计
            </span>
            <span className="text-xs text-gray-400 font-normal">
              整体: {getOverallAccuracy()}%
            </span>
          </div>
          <div className="p-4 space-y-3">
            {/* 整体正确率进度条 */}
            <div>
              <div className="flex justify-between text-sm mb-1">
                <span className="text-gray-600">整体正确率</span>
                <span className={`font-bold ${getOverallAccuracy() >= 80 ? "text-green-600" : getOverallAccuracy() >= 60 ? "text-yellow-600" : "text-red-600"}`}>
                  {getOverallAccuracy()}%
                </span>
              </div>
              <div className="w-full bg-gray-100 rounded-full h-3">
                <div
                  className={`h-3 rounded-full transition-all duration-1000 ${getOverallAccuracy() >= 80 ? "bg-green-500" : getOverallAccuracy() >= 60 ? "bg-yellow-500" : "bg-red-500"}`}
                  style={{ width: `${getOverallAccuracy()}%` }}
                ></div>
              </div>
            </div>

            {/* 各知识点正确率（按正确率从低到高排序） */}
            <div className="space-y-2 max-h-[260px] overflow-y-auto">
              {topics
                .map((topic) => {
                  const accuracy = getTopicAccuracy(topic);
                  const topicData = accuracyData[topic] as { correct: number; total: number };
                  const total = topicData?.total || 0;
                  if (total === 0) return null;
                  return { topic, accuracy, total, correct: topicData?.correct || 0 };
                })
                .filter(Boolean)
                .sort((a: any, b: any) => a.accuracy - b.accuracy)
                .map((item: any) => (
                  <div
                    key={item.topic}
                    className="flex items-center gap-3 p-2 rounded-lg hover:bg-gray-50 cursor-pointer transition-colors"
                    onClick={() => {
                      setActiveTab("practice");
                      setSelectedTopic(item.topic);
                    }}
                  >
                    <div className="flex-1 min-w-0">
                      <div className="flex justify-between items-center mb-1">
                        <span className="text-sm font-medium text-gray-700 truncate">{item.topic}</span>
                        <span className={`text-xs font-bold ml-2 ${item.accuracy >= 80 ? "text-green-600" : item.accuracy >= 60 ? "text-yellow-600" : "text-red-600"}`}>
                          {item.accuracy}%
                        </span>
                      </div>
                      <div className="w-full bg-gray-100 rounded-full h-1.5">
                        <div
                          className={`h-1.5 rounded-full transition-all duration-1000 ${item.accuracy >= 80 ? "bg-green-500" : item.accuracy >= 60 ? "bg-yellow-500" : "bg-red-500"}`}
                          style={{ width: `${item.accuracy}%` }}
                        ></div>
                      </div>
                    </div>
                    <span className="text-xs text-gray-400 shrink-0">{item.correct}/{item.total}题</span>
                  </div>
                ))}

              {topics.every((topic) => !(accuracyData[topic] as { total: number })?.total) && (
                <div className="py-6 text-center text-gray-400">
                  <Target className="w-10 h-10 mx-auto text-gray-200 mb-2" />
                  <p className="text-sm">还没有练习数据</p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  };

  const renderQA = () => (
    <div className="flex flex-col h-full bg-white rounded-lg border border-gray-200/60 overflow-hidden">
      {/* Header with Switcher */}
      <div className="bg-blue-50 p-4 border-b border-blue-100 flex items-center justify-between shrink-0">
        <div className="flex bg-white p-1 rounded-lg border border-blue-100 shadow-sm">
          <button
            onClick={() => setQaMode("ai")}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-md text-sm font-medium transition-all ${qaMode === "ai" ? "bg-blue-600 text-white shadow" : "text-gray-500 hover:bg-gray-50"}`}
          >
            <Sparkles className="w-4 h-4" />
            AI 助手
            <span className="text-xs opacity-80">({qaStats.ai})</span>
          </button>
          <button
            onClick={() => setQaMode("teacher")}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-md text-sm font-medium transition-all ${qaMode === "teacher" ? "bg-blue-600 text-white shadow" : "text-gray-500 hover:bg-gray-50"}`}
          >
            <School className="w-4 h-4" />
            咨询老师
          </button>
        </div>
        {qaMode === "ai" && (
          <div className="flex items-center gap-2">
            <button
              onClick={handleClearContext}
              className="flex items-center gap-1 px-2 py-1 text-xs text-gray-500 hover:text-red-500 hover:bg-red-50 rounded-md transition-colors border border-transparent hover:border-red-100"
              title="清除对话上下文"
            >
              <X className="w-3 h-3" />
              清除上下文
            </button>
            <span className="text-xs text-blue-400 bg-white px-2 py-0.5 rounded-full border border-blue-100 hidden sm:block">
              DeepSeek
            </span>
          </div>
        )}
      </div>

      {/* AI Chat View */}
      {qaMode === "ai" ? (
        <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-gray-50 scrollbar-thin scrollbar-thumb-gray-300 scrollbar-track-transparent">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
            >
              <div
                className={`max-w-[85%] md:max-w-[70%] rounded-2xl p-4 shadow-sm text-sm leading-relaxed ${msg.role === "user"
                  ? "bg-blue-600 text-white rounded-tr-none"
                  : "bg-white text-gray-800 rounded-tl-none border border-gray-100"
                  }`}
              >
                {/* 修改后的 AI 回复渲染部分 */}
                {msg.role === "model" ? (
                  <div className="markdown-container">
                    {/* 1. 用 div 包裹，将 className 移到这里 */}
                    <div className="prose prose-sm max-w-none prose-blue prose-p:leading-relaxed">
                      <ReactMarkdown
                        // 2. 使用 as any 避开复杂的插件类型检查（这是最快速稳定的做法）
                        remarkPlugins={[remarkMath as any]}
                        rehypePlugins={[rehypeKatex as any]}
                      >
                        {/* 3. 这里的清洗逻辑保持不变 */}
                        {msg.text
                          .replace(/\\\[/g, "$$$$")
                          .replace(/\\\]/g, "$$$$")
                          .replace(/\\\(/g, "$")
                          .replace(/\\\)/g, "$")}
                      </ReactMarkdown>
                    </div>
                  </div>
                ) : (
                  <div className="whitespace-pre-wrap">{msg.text}</div>
                )}
              </div>
            </div>
          ))}
          {isLoading && (
            <div className="flex justify-start">
              <div className="bg-white p-3 rounded-2xl rounded-tl-none border border-gray-100 flex gap-1">
                <div className="w-2 h-2 bg-gray-400 rounded-full animate-bounce"></div>
                <div
                  className="w-2 h-2 bg-gray-400 rounded-full animate-bounce"
                  style={{ animationDelay: "0.1s" }}
                ></div>
                <div
                  className="w-2 h-2 bg-gray-400 rounded-full animate-bounce"
                  style={{ animationDelay: "0.2s" }}
                ></div>
              </div>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>
      ) : (
        /* Teacher Q&A View */
        <div className="flex-1 overflow-y-auto p-4 bg-gray-50 scrollbar-thin scrollbar-thumb-gray-300 scrollbar-track-transparent">
          <div className="w-full space-y-3">
            {myQuestions.length === 0 ? (
              <div className="text-center text-gray-400 py-10">
                <p>还没有向老师提问哦</p>
                <p className="text-sm">有不懂的难题，可以随时留言</p>
              </div>
            ) : (
              myQuestions.map((q) => (
                <div
                  key={q.id}
                  className="bg-white p-5 rounded-xl border border-gray-100 shadow-sm"
                >
                  <div className="flex justify-between items-start mb-2">
                    <span className="bg-blue-50 text-blue-700 text-xs px-2 py-1 rounded font-bold">
                      我的提问
                    </span>
                    <span className="text-xs text-gray-400">{q.timestamp}</span>
                  </div>
                  <p className="text-gray-800 text-sm mb-4">{q.text}</p>

                  {q.status === "replied" ? (
                    <div className="bg-green-50 p-4 rounded-lg border border-green-100 relative">
                      <div className="absolute top-0 left-4 -translate-y-1/2 bg-white text-green-600 text-xs px-2 border border-green-200 rounded-full flex items-center gap-1">
                        <CheckCircle className="w-3 h-3" /> 老师回复
                      </div>
                      <p className="text-gray-700 text-sm mt-1">{q.reply}</p>
                      <div className="text-right mt-2 text-xs text-green-600/60">
                        {q.replyTimestamp}
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-orange-500 text-xs bg-orange-50 px-3 py-2 rounded-lg inline-flex">
                      <Clock className="w-3 h-3" /> 等待老师回复中...
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Input Area */}
      <div className="p-4 bg-white border-t border-gray-100 shrink-0">
        <div className="relative flex items-center max-w-4xl mx-auto w-full">
          <input
            type="text"
            value={inputMessage}
            onChange={(e) => setInputMessage(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleSendMessage()}
            placeholder={
              qaMode === "ai"
                ? "输入你的问题，AI 实时解答..."
                : "给老师留言，描述你的疑问..."
            }
            className="w-full bg-gray-100 text-gray-800 rounded-full pl-5 pr-12 py-3 focus:outline-none focus:ring-2 focus:ring-blue-500 transition-all border border-transparent focus:bg-white"
          />
          <button
            onClick={handleSendMessage}
            disabled={!inputMessage.trim() || isLoading}
            className={`absolute right-2 p-2 rounded-full text-white transition-colors disabled:opacity-50 ${qaMode === "ai" ? "bg-blue-600 hover:bg-blue-700" : "bg-green-600 hover:bg-green-700"}`}
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  const renderPractice = () => {
    // If no topic selected, show topic selection screen
    if (!selectedTopic) {
      if (questionsLoading) {
        return (
          <div className="h-full flex items-center justify-center">
            <div className="text-gray-500">加载习题中...</div>
          </div>
        );
      }

      if (questions.length === 0) {
        return (
          <div className="h-full flex items-center justify-center">
            <div className="text-gray-500">暂无习题，请等待教师添加</div>
          </div>
        );
      }

      return (
        <div className="h-full overflow-y-auto scrollbar-hide pb-20 md:pb-0">
          <div className="w-full space-y-3">
            <div className="bg-white p-5 rounded-lg border border-gray-200/60 text-center md:text-left flex flex-col md:flex-row justify-between items-center gap-4">
              <div>
                <h2 className="text-2xl font-bold text-gray-800 mb-2">
                  专项练习
                </h2>
                <p className="text-gray-500">
                  选择一个知识点开始强化训练，薄弱环节逐个击破。
                </p>
              </div>
              <div className="bg-blue-50 w-16 h-16 rounded-full flex items-center justify-center text-blue-600">
                <Target className="w-8 h-8" />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {topics
                .filter((topic) => topic) // Filter out any empty topics
                .map((topic) => {
                  const totalQuestions = questions.filter(
                    (q) => q.topic === topic,
                  ).length;
                  const completedCount = questions.filter(
                    (q) => q.topic === topic && completedIds.includes(q.id),
                  ).length;
                  const progress = Math.round((completedCount / totalQuestions) * 100) || 0;

                  return (
                    <div
                      key={topic}
                      onClick={() => {
                        setSelectedTopic(topic);
                        // 从上次练习的地方继续
                        const savedProgress = practiceProgress[topic] ?? 0;
                        setCurrentQuestionIndex(savedProgress);
                        setSelectedOption(null);
                        setShowAnswer(false);
                        setScore(0);
                      }}
                      className="bg-white p-5 rounded-xl border border-gray-200 hover:border-blue-400 hover:shadow-md transition-all cursor-pointer group"
                    >
                      <div className="flex justify-between items-center mb-3">
                        <h3 className="font-bold text-lg text-gray-800 group-hover:text-blue-600 transition-colors">
                          {topic}
                        </h3>
                        <div className="flex items-center gap-2">
                          {practiceProgress[topic] &&
                            practiceProgress[topic] > 0 && (
                              <span className="text-xs bg-blue-100 text-blue-700 px-2 py-1 rounded-full">
                                继续练习
                              </span>
                            )}
                          <PieChart className="w-5 h-5 text-gray-300 group-hover:text-blue-400" />
                        </div>
                      </div>
                      <div className="space-y-2">
                        <div className="flex justify-between text-xs text-gray-500">
                          <span>掌握进度</span>
                          <span>
                            {completedCount}/{totalQuestions}
                          </span>
                        </div>
                        <div className="w-full bg-gray-100 rounded-full h-2">
                          <div
                            className={`h-2 rounded-full transition-all duration-1000 ${progress === 100 ? "bg-green-500" : "bg-blue-600"}`}
                            style={{ width: `${progress}%` }}
                          ></div>
                        </div>
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
      );
    }

    // Question View
    const currentQuestions = getQuestions();
    const question = currentQuestions[currentQuestionIndex];
    if (!question) return <div>No questions</div>;

    const isMistake = mistakeIds.includes(question.id);

    return (
      <div className="h-full overflow-y-auto scrollbar-hide">
        <div className="w-full space-y-3 pb-20 md:pb-0">
          <div
            className="flex items-center gap-2 mb-2 text-gray-500 hover:text-blue-600 cursor-pointer w-fit"
            onClick={() => setSelectedTopic(null)}
          >
            <ArrowLeft className="w-4 h-4" />
            <span className="text-sm">返回练习列表</span>
          </div>

          <div className="bg-white p-5 md:p-6 rounded-lg border border-gray-200/60 relative overflow-hidden">
            {isMistake && (
              <div className="absolute top-0 right-0 bg-red-100 text-red-600 text-xs px-3 py-1 rounded-bl-xl font-bold border-l border-b border-red-200">
                错题复习
              </div>
            )}
            <div className="flex justify-between items-center mb-6">
              <span className="text-sm font-bold text-blue-600 bg-blue-50 px-3 py-1 rounded-full">
                {question.topic}
              </span>
              <div className="flex items-center gap-4">
                <span className="text-gray-400 text-sm">
                  进度: {currentQuestionIndex + 1}/{currentQuestions.length}
                </span>
                {currentQuestionIndex > 0 && (
                  <button
                    onClick={() => {
                      if (confirm("确定要重新开始练习吗？")) {
                        setCurrentQuestionIndex(0);
                        setSelectedOption(null);
                        setShowAnswer(false);
                        setScore(0);
                        // 清空进度
                        const newProgress = { ...practiceProgress };
                        delete newProgress[selectedTopic!];
                        setPracticeProgress(newProgress);
                        void clearPracticeProgress(selectedTopic!);
                      }
                    }}
                    className="text-xs text-red-600 hover:text-red-800 font-medium"
                  >
                    重新开始
                  </button>
                )}
              </div>
            </div>

            <h3 className="text-xl md:text-2xl font-bold text-gray-900 mb-8 leading-relaxed">
              {currentQuestionIndex + 1}. {question.text}
            </h3>

            <div className="space-y-3">
              {question.options.map((option, idx) => {
                let statusClass =
                  "border-gray-200 hover:border-blue-400 hover:bg-blue-50";
                if (showAnswer) {
                  if (idx === question.correctIndex)
                    statusClass =
                      "border-green-500 bg-green-50 text-green-700 font-medium";
                  else if (idx === selectedOption)
                    statusClass = "border-red-500 bg-red-50 text-red-700";
                  else statusClass = "border-gray-200 opacity-50";
                } else if (selectedOption === idx) {
                  statusClass =
                    "border-blue-600 bg-blue-50 ring-1 ring-blue-600";
                }

                return (
                  <div
                    key={idx}
                    onClick={() => handleOptionSelect(idx)}
                    className={`p-4 border rounded-xl cursor-pointer transition-all flex items-center gap-3 ${statusClass}`}
                  >
                    <div
                      className={`w-6 h-6 rounded-full border flex items-center justify-center text-xs shrink-0 ${showAnswer && idx === question.correctIndex
                        ? "border-green-600 bg-green-600 text-white"
                        : showAnswer && idx === selectedOption
                          ? "border-red-500 bg-red-500 text-white"
                          : selectedOption === idx
                            ? "border-blue-600 bg-blue-600 text-white"
                            : "border-gray-400 text-gray-500"
                        }`}
                    >
                      {String.fromCharCode(65 + idx)}
                    </div>
                    <span className="text-base">{option}</span>
                  </div>
                );
              })}
            </div>

            <div className="mt-8 pt-6 border-t border-gray-100 flex justify-end gap-3">
              {!showAnswer ? (
                <Button
                  onClick={handleSubmitAnswer}
                  disabled={selectedOption === null}
                  fullWidth={false}
                  className="w-full md:w-auto px-8"
                >
                  提交答案
                </Button>
              ) : (
                <div className="flex flex-col md:flex-row gap-3 w-full md:w-auto">
                  <Button
                    onClick={nextQuestion}
                    fullWidth={false}
                    className="w-full md:w-auto px-8"
                  >
                    {currentQuestionIndex === questions.length - 1
                      ? "完成章节"
                      : "下一题"}
                  </Button>
                  <Button
                    onClick={getAIExplanation}
                    disabled={isExplaining}
                    variant="outline"
                    fullWidth={false}
                    className="w-full md:w-auto px-8 flex items-center gap-2"
                  >
                    {isExplaining ? (
                      <>
                        <div className="w-4 h-4 border-2 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
                        AI解释中...
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4" />
                        AI解释
                      </>
                    )}
                  </Button>
                </div>
              )}
            </div>

            {aiExplanation && (
              <div className="mt-6 p-4 bg-blue-50 border border-blue-200 rounded-xl">
                <div className="flex items-start gap-2 mb-2">
                  <Sparkles className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
                  <h4 className="font-bold text-gray-800">AI 解释</h4>
                </div>

                {/* 修改点：将原有的 whitespace-pre-wrap 替换为 ReactMarkdown */}
                <div className="markdown-container prose prose-sm max-w-none prose-blue">
                  <ReactMarkdown
                    remarkPlugins={[remarkMath as any]}
                    rehypePlugins={[rehypeKatex as any]}
                  >
                    {/* 对解释内容也进行 LaTeX 定界符清洗 */}
                    {aiExplanation
                      .replace(/\\\[/g, "$$$$")
                      .replace(/\\\]/g, "$$$$")
                      .replace(/\\\(/g, "$")
                      .replace(/\\\)/g, "$")}
                  </ReactMarkdown>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  // 加载知识图谱数据
  const loadGraphData = async () => {
    setGraphLoading(true);
    try {
      const data = await fetchKnowledgeGraphData();
      setGraphData(data);
    } catch (err) {
      console.error("Failed to load knowledge graph:", err);
    } finally {
      setGraphLoading(false);
    }
  };

  // 搜索知识图谱节点
  const handleSearch = () => {
    if (!searchQuery.trim()) return;

    // 在 nodes 中查找匹配的节点（支持部分匹配，不区分大小写）
    const matchedNode = graphData.nodes.find(node =>
      node.label.toLowerCase().includes(searchQuery.toLowerCase())
    );

    if (matchedNode) {
      setSearchNodeId(matchedNode.id);
      setSearchResult('found');
    } else {
      setSearchResult('not-found');
      setTimeout(() => setSearchResult(null), 2000);
    }
  };

  // 清除搜索
  const clearSearch = () => {
    setSearchQuery('');
    setSearchNodeId(null);
    setSearchResult(null);
  };

  const renderGraph = () => (
    <div className="flex flex-col h-full bg-white rounded-lg border border-gray-200/60 overflow-hidden">
      <div className="bg-white p-4 border-b border-gray-200 flex justify-between items-center shrink-0">
        <h3 className="font-bold text-gray-800 flex items-center gap-2">
          <Network className="w-5 h-5 text-blue-600" />
          知识图谱
          {graphLoading && <Loader className="w-4 h-4 animate-spin text-blue-600" />}
        </h3>
        <div className="flex items-center gap-2">
          {/* 搜索框 */}
          <div className="relative flex items-center gap-1">
            <div className="relative">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
                placeholder="搜索知识点..."
                className="w-40 px-3 py-1.5 pl-8 pr-7 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
              />
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
              {searchQuery && (
                <button
                  onClick={clearSearch}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 hover:bg-gray-100 rounded transition-colors"
                >
                  <X className="w-3.5 h-3.5 text-gray-400" />
                </button>
              )}
            </div>
            <button
              onClick={handleSearch}
              disabled={!searchQuery.trim()}
              className="p-1.5 rounded-lg bg-blue-50 text-blue-600 hover:bg-blue-100 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              title="搜索"
            >
              <Search className="w-4 h-4" />
            </button>
            {searchResult === 'not-found' && (
              <span className="text-xs text-red-500 whitespace-nowrap">未找到</span>
            )}
          </div>

          <span className="text-xs text-gray-500 bg-gray-100 px-2 py-1 rounded">
            {graphData.nodes.length > 0
              ? `${graphData.nodes.length} 节点 · ${graphData.links.length} 关系`
              : "暂无数据"}
          </span>
          <button
            onClick={loadGraphData}
            disabled={graphLoading}
            className="p-1.5 rounded hover:bg-gray-100 transition-colors"
            title="刷新"
          >
            <RefreshCw className={`w-4 h-4 text-gray-500 ${graphLoading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>
      <div className="flex-1 relative bg-gray-50 overflow-hidden">
        {graphData.nodes.length > 0 ? (
          <KnowledgeGraph
            data={graphData}
            searchNodeId={searchNodeId}
            onSearchResult={(found, node) => {
              if (!found) setSearchResult('not-found');
            }}
            onNodeClick={(node) =>
              alert(`[${node.label}]\n\n${node.description || "暂无描述"}`)
            }
          />
        ) : (
          <div className="flex items-center justify-center h-full text-gray-400">
            <div className="text-center">
              <Network className="w-12 h-12 mx-auto mb-2 opacity-30" />
              <p>暂无知识图谱数据</p>
              <p className="text-sm mt-1">请联系教师生成知识图谱</p>
            </div>
          </div>
        )}
        {graphData.nodes.length > 0 && (
          <div className="absolute bottom-4 right-4 bg-white/95 backdrop-blur p-3 rounded-xl shadow-lg border border-gray-100 text-xs text-gray-600 z-10">
            <div className="font-bold mb-2 text-gray-900">图例</div>
            <div className="flex items-center gap-2 mb-1.5">
              <span className="w-2 h-2 rounded-full bg-blue-500"></span> 模块 1
            </div>
            <div className="flex items-center gap-2 mb-1.5">
              <span className="w-2 h-2 rounded-full bg-green-500"></span> 模块 2
            </div>
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-yellow-500"></span> 模块 3
            </div>
          </div>
        )}
      </div>
    </div>
  );

  const renderProfile = () => {
    // 如果正在编辑，显示编辑界面
    if (isEditingProfile) {
      return (
        <div className="pb-20 md:pb-0 w-full">
          <ProfileEdit
            user={currentUser}
            role="student"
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
      <div className="w-full flex flex-col gap-6 pb-20 md:pb-0 h-full">
        {/* 个人资料主卡片 - 全宽 */}
        <div className="w-full bg-white rounded-[1.5rem] shadow-sm border border-slate-200 p-6 md:p-8 flex flex-col md:flex-row items-center md:items-start gap-8 relative overflow-hidden">

          {/* 背景科技光晕装饰 */}
          <div className="absolute top-0 right-0 w-64 h-64 bg-gradient-to-bl from-[#2B5BFF]/5 to-transparent rounded-full blur-3xl pointer-events-none"></div>

          <div className="shrink-0 relative group">
            {/* 头像悬浮时的呼吸科技光晕 */}
            <div className="absolute inset-0 bg-[#2B5BFF] rounded-full blur-[20px] opacity-0 group-hover:opacity-20 transition-opacity duration-500"></div>
            <img
              src={currentUser.avatar}
              className="relative w-28 h-28 rounded-full border-4 border-white shadow-md object-cover group-hover:scale-105 transition-transform duration-500"
              alt=""
            />
          </div>

          <div className="flex-1 min-w-0 text-center md:text-left relative z-10">
            <div className="flex items-center justify-center md:justify-start gap-4 mb-3">
              <h2 className="text-3xl font-extrabold text-slate-800 tracking-tight">
                {currentUser.name}
              </h2>
              <button
                onClick={() => setIsEditingProfile(true)}
                className="bg-slate-50 hover:bg-[#2B5BFF] text-slate-400 hover:text-white p-2.5 rounded-xl transition-all duration-300 border border-slate-100 hover:border-transparent shadow-sm hover:shadow-md active:scale-95"
                title="编辑个人资料"
              >
                <Edit className="w-4 h-4" />
              </button>
            </div>
            <span className="bg-slate-50 border border-slate-100 px-3 py-1.5 rounded-lg text-[14px] font-bold font-sans tracking-wide text-slate-700 shadow-sm">
              <span className="text-[#2B5BFF] mr-1">学号:</span> {currentUser.studentId || "未设置"}
            </span>
            <span className="bg-slate-50 border border-slate-100 px-3 py-1.5 rounded-lg text-[14px] font-bold font-sans tracking-wide text-slate-700 shadow-sm">
              <span className="text-[#00C9A7] mr-1">班级:</span> {currentUser.className || "未分配"}
            </span>

            {/* 数据看板网格 */}
            <div className="grid grid-cols-3 gap-6 md:gap-12 border-t border-slate-100 pt-6 mt-4">
              <div className="text-center md:text-left group cursor-default">
                <div className="text-3xl font-extrabold text-slate-800 group-hover:text-[#2B5BFF] transition-colors">
                  {qaStats.total}
                </div>
                <div className="text-[11px] text-slate-400 mt-1.5 font-bold uppercase tracking-widest">累计问答</div>
              </div>
              <div className="text-center md:text-left border-l border-slate-100 pl-6 md:pl-12 group cursor-default">
                <div className="text-3xl font-extrabold text-slate-800 group-hover:text-[#00C9A7] transition-colors">
                  {completedIds.length}
                </div>
                <div className="text-[11px] text-slate-400 mt-1.5 font-bold uppercase tracking-widest">累计练习</div>
              </div>
              <div className="text-center md:text-left border-l border-slate-100 pl-6 md:pl-12 group cursor-default">
                <div className="text-3xl font-extrabold text-slate-800 group-hover:text-[#FF7A45] transition-colors">
                  {getOverallAccuracy()}%
                </div>
                <div className="text-[11px] text-slate-400 mt-1.5 font-bold uppercase tracking-widest">正确率</div>
              </div>
            </div>
          </div>

          <div className="flex md:flex-col items-center gap-3 shrink-0 md:self-start md:pt-2 relative z-10 w-full md:w-auto">
            <button
              onClick={() => setIsChangePwdOpen(true)}
              className="flex-1 md:flex-none flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl font-bold bg-white border border-slate-200 hover:border-[#2B5BFF] hover:text-[#2B5BFF] text-slate-600 text-sm shadow-sm transition-all duration-300 active:scale-95"
            >
              <Lock className="w-4 h-4" /> 修改密码
            </button>
            <button
              onClick={onLogout}
              className="flex-1 md:flex-none flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl font-bold bg-[#FF6B8B]/5 hover:bg-[#FF6B8B] text-[#FF6B8B] hover:text-white border border-transparent text-sm shadow-sm transition-all duration-300 active:scale-95"
            >
              <LogOut className="w-4 h-4" /> 退出登录
            </button>
          </div>
        </div>
        {/* 系统公告 */}
        <div className="bg-white p-5 rounded-xl shadow-sm border border-gray-200/60 flex-1 min-h-0 flex flex-col">
          <h3 className="font-bold text-gray-800 mb-4 flex items-center gap-2">
            <Bell className="w-5 h-5 text-blue-600" /> 系统公告
          </h3>
          <div className="space-y-3 flex-1 overflow-y-auto pr-2">
            {announcements.length === 0 ? (
              <div className="text-sm text-gray-500 text-center py-4">
                暂无公告
              </div>
            ) : (
              announcements.map((announcement) => (
                <div
                  key={announcement.id}
                  onClick={() => setSelectedAnnouncement(announcement)}
                  className="flex items-start gap-3 p-3 bg-gray-50 rounded-lg hover:bg-blue-50 cursor-pointer transition-all border border-transparent hover:border-blue-100 group"
                >
                  <div
                    className={`w-2 h-2 mt-2 rounded-full shrink-0 ${announcement.type === "urgent" ? "bg-red-500" : announcement.type === "maintenance" ? "bg-orange-500" : "bg-blue-500"}`}
                  ></div>
                  <div className="flex-1">
                    <div className="flex justify-between items-start">
                      <div className="text-sm font-bold text-gray-800 group-hover:text-blue-700">
                        {announcement.title}
                      </div>
                      <span className="text-xs text-gray-400">
                        {announcement.createdAt}
                      </span>
                    </div>
                    <div className="text-xs text-gray-500 mt-1 line-clamp-1">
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

  const formatRemainingTime = (seconds: number | null) => {
    if (seconds === null) return "--:--";
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  const renderTestAnswerInput = (q: any) => {
    const val = testAnswers[q.id];

    if (q.question_type === "multiple") {
      const arr = Array.isArray(val) ? val : [];
      return (
        <div className="space-y-2">
          {(q.options || []).map((opt: string, idx: number) => {
            const checked = arr.includes(opt) || arr.includes(idx);
            return (
              <label key={idx} className="flex items-center gap-2 text-sm text-gray-700">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => {
                    const next = [...arr];
                    const key = opt;
                    if (e.target.checked) {
                      if (!next.includes(key)) next.push(key);
                    } else {
                      const pos = next.indexOf(key);
                      if (pos >= 0) next.splice(pos, 1);
                    }
                    setTestAnswers((prev) => ({ ...prev, [q.id]: next }));
                  }}
                />
                <span>
                  {String.fromCharCode(65 + idx)}. {opt}
                </span>
              </label>
            );
          })}
        </div>
      );
    }

    if (q.question_type === "single" || q.question_type === "judge") {
      return (
        <div className="space-y-2">
          {(q.options || []).map((opt: string, idx: number) => (
            <label key={idx} className="flex items-center gap-2 text-sm text-gray-700">
              <input
                type="radio"
                name={`test-q-${q.id}`}
                checked={val === opt || val === idx}
                onChange={() => setTestAnswers((prev) => ({ ...prev, [q.id]: opt }))}
              />
              <span>
                {String.fromCharCode(65 + idx)}. {opt}
              </span>
            </label>
          ))}
        </div>
      );
    }

    return (
      <textarea
        value={typeof val === "string" ? val : ""}
        onChange={(e) => setTestAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
        rows={3}
        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500"
        placeholder="请输入答案"
      />
    );
  };

  const renderTests = () => {
    if (testView === "taking" && activeTestSessionData) {
      const questions = activeTestSessionData.questions || [];
      return (
        <div className="space-y-4 pb-20 md:pb-0">
          <div className="bg-white rounded-xl border border-gray-200 p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-bold text-lg text-gray-800">{activeTestSessionData?.test?.name}</h3>
              <p className="text-sm text-gray-500">
                总分 {activeTestSessionData?.test?.total_score} · 及格线 {activeTestSessionData?.test?.pass_score}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {activeTestSessionData?.test?.timed_mode && (
                <span className="px-3 py-1 rounded-full text-sm bg-red-50 text-red-600 border border-red-200">
                  倒计时 {formatRemainingTime(remainingSeconds)}
                </span>
              )}
              <Button size="sm" variant="outline" onClick={() => setTestView("list")}>
                返回列表
              </Button>
              <Button size="sm" onClick={() => void submitCurrentTest()}>
                提交测试
              </Button>
            </div>
          </div>

          <div className="space-y-3">
            {questions.map((q: any, index: number) => (
              <div key={q.id} className="bg-white rounded-xl border border-gray-200 p-4 space-y-3">
                <div className="text-sm text-gray-500">
                  第 {index + 1} 题 · {q.score} 分
                </div>
                <div className="font-medium text-gray-800">{q.text}</div>
                {renderTestAnswerInput(q)}
              </div>
            ))}
          </div>
        </div>
      );
    }

    if (testView === "report" && testReport) {
      const details = Array.isArray(testReport.details) ? testReport.details : [];
      const summary = testReport.summary || {};
      return (
        <div className="space-y-4 pb-20 md:pb-0">
          <div className="bg-white rounded-xl border border-gray-200 p-5">
            <div className="flex items-center justify-between flex-wrap gap-3">
              <div>
                <h3 className="font-bold text-lg text-gray-800">{testReport?.test?.name} · 成绩报告</h3>
                <p className="text-sm text-gray-500">
                  得分 {summary.score}/{summary.total_score} · 正确率 {summary.accuracy}%
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`px-3 py-1 rounded-full text-sm ${summary.is_passed ? "bg-green-50 text-green-600 border border-green-200" : "bg-red-50 text-red-600 border border-red-200"}`}
                >
                  {summary.is_passed ? "已通过" : "未通过"}
                </span>
                <Button size="sm" variant="outline" onClick={() => setTestView("list")}>
                  返回列表
                </Button>
              </div>
            </div>
          </div>

          <div className="space-y-3">
            {details.map((d: any, index: number) => (
              <div key={d.question_id} className="bg-white rounded-xl border border-gray-200 p-4 space-y-3">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="text-sm text-gray-500">
                    第 {index + 1} 题 · 得分 {d.awarded_score}/{d.score}
                  </div>
                  <span
                    className={`text-xs px-2 py-1 rounded-full ${d.is_correct ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"}`}
                  >
                    {d.is_correct ? "正确" : "错误"}
                  </span>
                </div>
                <div className="font-medium text-gray-800">{d.text}</div>
                <div className="text-sm text-gray-600">你的答案：{String(d.user_answer ?? "未作答")}</div>
                {testReport.can_view_answer && (
                  <div className="text-sm text-green-700">正确答案：{String(d.correct_answer ?? "-")}</div>
                )}

                {!d.is_correct && (
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void streamQuestionAnalysis(d.question_id)}
                      >
                        {analysisLoadingByQuestion[d.question_id] ? "分析中..." : "AI错因分析"}
                      </Button>
                    </div>
                    {analysisByQuestion[d.question_id] && (
                      <div className="text-sm text-gray-700 bg-gray-50 border border-gray-200 rounded-lg p-3 whitespace-pre-wrap">
                        {analysisByQuestion[d.question_id]}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* AI 综合分析区域 */}
          <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <h4 className="font-bold text-gray-800 flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-blue-600" />
                AI 综合分析
              </h4>
              <div className="flex items-center gap-2">
                {comprehensiveAnalysis && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void fetchComprehensiveAnalysis(true)}
                    disabled={comprehensiveAnalysisLoading}
                  >
                    重新生成
                  </Button>
                )}
                <Button
                  size="sm"
                  onClick={() => void fetchComprehensiveAnalysis(false)}
                  disabled={comprehensiveAnalysisLoading}
                >
                  {comprehensiveAnalysisLoading ? (
                    <span className="flex items-center gap-2">
                      <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
                      AI 分析中...
                    </span>
                  ) : comprehensiveAnalysis ? (
                    "查看分析"
                  ) : (
                    "生成综合分析"
                  )}
                </Button>
              </div>
            </div>

            {comprehensiveAnalysisLoading && !comprehensiveAnalysis && (
              <div className="flex flex-col items-center justify-center py-8 text-gray-400">
                <div className="w-10 h-10 border-3 border-blue-200 border-t-blue-600 rounded-full animate-spin mb-3"></div>
                <p className="text-sm">AI 正在分析你的测试数据...</p>
                <p className="text-xs text-gray-300 mt-1">通常需要 10-30 秒</p>
              </div>
            )}

            {comprehensiveAnalysis && (
              <div className="space-y-4">
                {/* 整体评估 */}
                {comprehensiveAnalysis.overall_assessment && (
                  <div className="bg-blue-50/40 border border-blue-100 rounded-lg p-4">
                    <h5 className="font-bold text-gray-800 mb-2">整体学情评估</h5>
                    <p className="text-sm text-gray-700 leading-relaxed">
                      {comprehensiveAnalysis.overall_assessment}
                    </p>
                  </div>
                )}

                {/* 薄弱知识点 */}
                {Array.isArray(comprehensiveAnalysis.weak_points) && comprehensiveAnalysis.weak_points.length > 0 && (
                  <div>
                    <h5 className="font-bold text-gray-800 mb-3">薄弱知识点</h5>
                    <div className="space-y-3">
                      {comprehensiveAnalysis.weak_points.map((wp: any, idx: number) => {
                        const levelColor: Record<string, string> = {
                          "低": "bg-red-100 text-red-700 border-red-200",
                          "中": "bg-yellow-100 text-yellow-700 border-yellow-200",
                          "较高": "bg-green-100 text-green-700 border-green-200",
                        };
                        const tagClass = levelColor[wp.mastery_level] || "bg-gray-100 text-gray-700 border-gray-200";
                        return (
                          <div key={idx} className="border border-gray-200 rounded-lg p-4 space-y-2">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-bold text-gray-800">{wp.topic}</span>
                              <span className={`text-xs px-2 py-0.5 rounded-full border ${tagClass}`}>
                                掌握程度：{wp.mastery_level}
                              </span>
                              {typeof wp.accuracy === "number" && (
                                <span className="text-xs text-gray-500">正确率 {wp.accuracy}%</span>
                              )}
                            </div>
                            {wp.error_type && (
                              <div className="text-sm text-gray-600">
                                <span className="font-medium">错误类型：</span>{wp.error_type}
                              </div>
                            )}
                            {wp.common_mistake && (
                              <div className="text-sm text-gray-600">
                                <span className="font-medium">常见误区：</span>{wp.common_mistake}
                              </div>
                            )}
                            {wp.suggestion && (
                              <div className="text-sm text-blue-700 bg-blue-50/30 rounded p-2">
                                <span className="font-medium">改进建议：</span>{wp.suggestion}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* 推荐习题 */}
                {Array.isArray(comprehensiveAnalysis.recommended_exercises) && comprehensiveAnalysis.recommended_exercises.length > 0 && (
                  <div>
                    <h5 className="font-bold text-gray-800 mb-3">个性化习题推荐</h5>
                    <div className="space-y-3">
                      {comprehensiveAnalysis.recommended_exercises.map((ex: any, idx: number) => {
                        const priorityColor: Record<string, string> = {
                          "高": "bg-red-50 text-red-600 border-red-200",
                          "中": "bg-yellow-50 text-yellow-600 border-yellow-200",
                          "低": "bg-gray-50 text-gray-600 border-gray-200",
                        };
                        const pClass = priorityColor[ex.priority] || "bg-gray-50 text-gray-600 border-gray-200";
                        return (
                          <div key={idx} className="border border-gray-200 rounded-lg p-4 space-y-2">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className={`text-xs px-2 py-0.5 rounded-full border ${pClass}`}>
                                优先级：{ex.priority}
                              </span>
                              <span className="text-xs text-gray-500">知识点：{ex.topic}</span>
                            </div>
                            <div className="font-medium text-gray-800 text-sm">{ex.question_text}</div>
                            {Array.isArray(ex.options) && ex.options.length > 0 && (
                              <div className="space-y-1">
                                {ex.options.map((opt: string, oi: number) => (
                                  <div key={oi} className="text-sm text-gray-600 pl-3">
                                    {String.fromCharCode(65 + oi)}. {opt}
                                  </div>
                                ))}
                              </div>
                            )}
                            <div className="text-sm text-green-700">正确答案：{String(ex.correct_answer)}</div>
                            {ex.explanation && (
                              <div className="text-sm text-gray-500 bg-gray-50 rounded p-2">{ex.explanation}</div>
                            )}
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setSelectedTopic(ex.topic);
                                setTestView("list");
                                setActiveTab("practice");
                              }}
                            >
                              去练习
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      );
    }

    return (
      <div className="space-y-4 pb-20 md:pb-0">
        <div className="bg-white rounded-xl border border-gray-200 p-5 flex items-center justify-between">
          <div>
            <h3 className="font-bold text-lg text-gray-800">限时测试</h3>
            <p className="text-sm text-gray-500">查看待完成测试并开始作答</p>
          </div>
          <Button size="sm" variant="outline" onClick={() => void fetchPendingTests()}>
            刷新
          </Button>
        </div>

        <div className="space-y-3">
          {pendingTestsLoading ? (
            <div className="bg-white border border-gray-200 rounded-xl p-8 text-center text-gray-400">
              加载中...
            </div>
          ) : pendingTests.length === 0 ? (
            <div className="bg-white border border-gray-200 rounded-xl p-8 text-center text-gray-400">
              暂无测试
            </div>
          ) : (
            pendingTests.map((t) => (
              <div
                key={t.id}
                className="bg-white border border-gray-200 rounded-xl p-4 flex items-center justify-between gap-3 flex-wrap"
              >
                <div>
                  <div className="font-semibold text-gray-800">{t.name}</div>
                  <div className="text-xs text-gray-500 mt-1">
                    状态：{t.status} · 总分 {t.total_score} · 及格线 {t.pass_score}
                    {t.timed_mode ? ` · ${t.time_limit_minutes || 0} 分钟` : " · 不限时"}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {t.has_submitted && t.latest_session_id && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void loadTestReport(t.latest_session_id)}
                    >
                      查看报告
                    </Button>
                  )}
                  <Button
                    size="sm"
                    onClick={() => void handleStartTest(t.id)}
                    disabled={!t.can_start}
                  >
                    {t.can_start ? "开始测试" : t.has_submitted ? "已完成" : "暂不可开始"}
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    );
  };

  const renderMaterials = () => {
    const renderFolderTree = () => {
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

    const childFolders = folders.filter((f) =>
      currentFolderId ? f.parent_id === currentFolderId : !f.parent_id,
    );
    const childFiles = materials.filter((m) =>
      currentFolderId ? m.folder_id === currentFolderId : !m.folder_id,
    );

    return (
      <div className="pb-20 md:pb-0 w-full">
        <div className="bg-white p-5 rounded-lg border border-gray-200/60 mb-3">
          <h2 className="text-2xl font-bold text-gray-800 mb-2">课程资料</h2>
          <p className="text-gray-500">这里可以查看和下载老师分享的课程资料</p>
        </div>

        {isMaterialsLoading ? (
          <div className="flex items-center justify-center h-40">
            <div className="animate-spin rounded-full h-8 w-8 border-t-2 border-b-2 border-blue-500"></div>
          </div>
        ) : materials.length === 0 ? (
          <div className="bg-white p-10 rounded-lg border border-gray-200/60 text-center">
            <div className="w-16 h-16 bg-gray-100 rounded-full flex items-center justify-center mx-auto mb-4">
              <BookOpen className="w-8 h-8 text-gray-400" />
            </div>
            <h3 className="text-gray-800 font-medium mb-2">暂无课程资料</h3>
            <p className="text-gray-400 text-sm">
              老师还没有上传课程资料，请稍后再查看
            </p>
          </div>
        ) : (
          <div className="bg-white rounded-lg border border-gray-200/60 overflow-hidden">
            <div className="p-4 border-b border-gray-100 flex items-center justify-between gap-3 flex-wrap">
              <div className="text-sm text-gray-500">
                路径：
                <button
                  type="button"
                  onClick={() => setCurrentFolderId(null)}
                  className="text-blue-600 hover:underline ml-1"
                >
                  根目录
                </button>
                {getFolderPath(currentFolderId).map((f) => (
                  <span key={f.id}>
                    <span className="mx-1">/</span>
                    <button
                      type="button"
                      onClick={() => setCurrentFolderId(f.id)}
                      className="text-blue-600 hover:underline"
                    >
                      {f.name}
                    </button>
                  </span>
                ))}
              </div>
              <div className="text-xs text-gray-400">
                文件夹 {childFolders.length} · 文件 {childFiles.length}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 p-4">
              <div className="md:col-span-4 lg:col-span-3 border border-gray-100 rounded-xl p-3">
                <div className="text-xs text-gray-500 mb-2">文件夹</div>
                <button
                  type="button"
                  onClick={() => setCurrentFolderId(null)}
                  className={`w-full text-left px-3 py-2 rounded-lg text-sm hover:bg-gray-50 ${currentFolderId === null ? "bg-blue-50 text-blue-700" : "text-gray-700"}`}
                >
                  根目录
                </button>
                <div className="mt-2 space-y-1 max-h-[420px] overflow-y-auto scrollbar-hide">
                  {renderFolderTree()}
                </div>
              </div>

              <div className="md:col-span-8 lg:col-span-9 space-y-4">
                <div className="space-y-2">
                  <div className="font-bold text-gray-700 flex items-center gap-2 text-sm">
                    <FolderPlus className="w-4 h-4 text-blue-600" /> 子文件夹
                  </div>
                  {childFolders.length === 0 ? (
                    <div className="text-sm text-gray-400">暂无子文件夹</div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                      {childFolders.map((folder) => (
                        <button
                          key={folder.id}
                          type="button"
                          onClick={() => setCurrentFolderId(folder.id)}
                          className="text-left bg-blue-50 border border-blue-100 rounded-lg p-4 hover:bg-blue-100/50 transition-colors"
                        >
                          <div className="font-medium text-gray-800 truncate">
                            {folder.name}
                          </div>
                          <div className="text-xs text-gray-500 mt-1">
                            {new Date(folder.created_at).toLocaleDateString()}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <div className="font-bold text-gray-700 flex items-center gap-2 text-sm">
                    <FileText className="w-4 h-4 text-gray-600" /> 文件
                  </div>
                  {childFiles.length === 0 ? (
                    <div className="text-sm text-gray-400">暂无文件</div>
                  ) : (
                    <ul className="divide-y divide-gray-100 border border-gray-100 rounded-lg overflow-hidden">
                      {childFiles.map((m) => (
                        <li
                          key={m.id}
                          className="py-3 px-4 flex justify-between items-start gap-3 bg-white hover:bg-gray-50 transition-colors"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="font-medium text-gray-800">
                              {m.title}
                            </div>
                            <div className="text-xs text-gray-500 mt-0.5">
                              {m.filename} ·{" "}
                              {m.file_size >= 1024 * 1024
                                ? `${(m.file_size / (1024 * 1024)).toFixed(2)} MB`
                                : `${(m.file_size / 1024).toFixed(1)} KB`}
                              · {new Date(m.created_at).toLocaleDateString()}
                            </div>
                          </div>
                          <Button
                            size="sm"
                            onClick={() => handleDownloadMaterial(m.id, m.filename)}
                            className="flex items-center gap-2"
                          >
                            <Download className="w-4 h-4" /> 下载
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex h-screen bg-gray-50 overflow-hidden font-sans">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex flex-col w-52 bg-white border-r border-slate-200 h-full shrink-0 z-20 relative">
        {/* 侧边栏头部 - Logo 与标题 */}
        <div className="p-6 flex items-center gap-3 group cursor-default">
          {/* 科技灵动版 Logo */}
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#2B5BFF] to-[#00C9A7] flex items-center justify-center text-white shadow-lg shadow-[#2B5BFF]/30 transition-transform duration-300 group-hover:scale-105 group-hover:-rotate-3">
            <span className="font-serif font-extrabold text-xl relative top-[1px]">∑</span>
          </div>

          {/* 学术风格标题 */}
          <span className="font-extrabold text-xl text-slate-800 tracking-tight">
            离散数学
          </span>
        </div>

        <nav className="flex-1 px-4 space-y-2 mt-4 overflow-y-auto">
          {navItems.map((item) => (
            <button
              key={item.id}
              onClick={() => setActiveTab(item.id as any)}
              className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all font-medium duration-200 ${activeTab === item.id
                ? "bg-blue-50 text-blue-600 shadow-sm translate-x-1"
                : "text-gray-500 hover:bg-gray-50 hover:text-gray-900"
                }`}
            >
              <item.icon
                className={`w-5 h-5 ${activeTab === item.id ? "text-blue-600" : "text-gray-400"}`}
              />
              {item.label}
            </button>
          ))}
        </nav>

        <div className="p-5 border-t border-slate-200 bg-white shrink-0 relative z-10">
          <div
            className="flex items-center gap-3 p-3 rounded-2xl border border-transparent hover:border-[#2B5BFF]/20 hover:bg-[#2B5BFF]/5 transition-all duration-300 cursor-pointer group hover:shadow-sm hover:-translate-y-0.5 active:scale-95"
            onClick={() => setActiveTab("profile")}
          >
            {/* 头像与隐藏的科技光晕 */}
            <div className="relative shrink-0">
              <div className="absolute inset-0 bg-[#2B5BFF] rounded-full blur-[8px] opacity-0 group-hover:opacity-20 transition-opacity duration-300"></div>
              <img
                src={currentUser.avatar}
                className="relative w-10 h-10 rounded-full border-2 border-white shadow-sm group-hover:scale-105 transition-transform duration-300 object-cover"
                alt=""
              />
            </div>

            {/* 信息排版 */}
            <div className="flex-1 min-w-0">
              <p className="font-extrabold text-sm text-slate-800 truncate group-hover:text-[#2B5BFF] transition-colors">
                {currentUser.name}
              </p>
              <div className="mt-0.5">
                <span className="text-[10px] font-bold text-slate-500 bg-slate-100 group-hover:bg-white border border-transparent group-hover:border-slate-200 px-2 py-0.5 rounded-md transition-all duration-300 tracking-wide">
                  学生账户
                </span>
              </div>
            </div>

            {/* 灵动的指示箭头 */}
            <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-[#2B5BFF] group-hover:translate-x-1 transition-all duration-300" />
          </div>
        </div>
      </aside>

      {/* Main Content Wrapper */}
      <div className="flex-1 flex flex-col h-full relative w-full">
        {/* Mobile Header */}
        <header className="md:hidden bg-white h-14 border-b border-gray-200 flex items-center justify-center sticky top-0 z-30 px-4 shrink-0 shadow-sm">
          <h1 className="font-bold text-gray-800 text-lg">
            {navItems.find((i) => i.id === activeTab)?.label}
          </h1>
        </header>

        {/* Content Viewport */}
        <main className="flex-1 overflow-hidden relative bg-gray-50/50">
          <div
            className={`h-full w-full ${["qa", "graph"].includes(activeTab) ? "flex flex-col p-2 md:p-3" : "overflow-y-auto p-2 md:p-3 scrollbar-hide"}`}
          >
            {activeTab === "home" && renderHome()}
            {activeTab === "qa" && renderQA()}
            {activeTab === "practice" && renderPractice()}
            {activeTab === "tests" && renderTests()}
            {activeTab === "materials" && renderMaterials()}
            {activeTab === "graph" && renderGraph()}
            {activeTab === "profile" && renderProfile()}
          </div>
        </main>

        {/* Mobile Bottom Navigation */}
        <nav className="md:hidden bg-white border-t border-gray-200 h-16 flex items-center justify-around shrink-0 pb-safe shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.05)] z-40">
          {navItems.map((item) => (
            <button
              key={item.id}
              onClick={() => setActiveTab(item.id as any)}
              className={`flex flex-col items-center gap-1 p-2 transition-colors ${activeTab === item.id ? "text-blue-600" : "text-gray-400 hover:text-gray-600"}`}
            >
              <item.icon className="w-6 h-6" />
              <span className="text-[10px] font-medium">{item.label}</span>
            </button>
          ))}
        </nav>

        {/* Change Password Modal */}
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
          <div className="fixed inset-0 bg-[#1E293B]/20 z-50 flex items-center justify-center p-4 backdrop-blur-md">
            <div className="bg-white rounded-[2rem] shadow-2xl w-full max-w-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-300 border border-white">
              <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50/50">
                <h3 className="font-extrabold text-xl text-slate-800 flex items-center gap-2">
                  <div className="p-1.5 bg-[#2B5BFF]/10 rounded-lg">
                    <Bell className="w-5 h-5 text-[#2B5BFF]" />
                  </div>
                  公告详情
                </h3>
                <button
                  onClick={() => setSelectedAnnouncement(null)}
                  className="w-8 h-8 flex items-center justify-center rounded-full bg-white text-slate-400 hover:text-slate-800 shadow-sm border border-slate-100 transition-all hover:scale-105 active:scale-95"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-8">
                <div className="flex items-center gap-3 mb-5">
                  <span
                    className={`px-3 py-1 rounded-md text-[11px] font-extrabold uppercase tracking-wider ${selectedAnnouncement.type === "urgent"
                      ? "bg-[#FF6B8B]/10 text-[#FF6B8B]"
                      : selectedAnnouncement.type === "maintenance"
                        ? "bg-[#FF7A45]/10 text-[#FF7A45]"
                        : "bg-[#00C9A7]/10 text-[#00C9A7]"
                      }`}
                  >
                    {selectedAnnouncement.type === "urgent"
                      ? "紧急 (Urgent)"
                      : selectedAnnouncement.type === "maintenance"
                        ? "维护 (Maintenance)"
                        : "通知 (Notice)"}
                  </span>
                  <span className="text-slate-400 text-xs font-mono font-bold flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5" />
                    {selectedAnnouncement.createdAt}
                  </span>
                </div>

                <h2 className="text-2xl font-extrabold text-slate-800 mb-5 tracking-tight">
                  {selectedAnnouncement.title}
                </h2>

                <div className="bg-slate-50/50 p-5 rounded-2xl border border-slate-100">
                  <p className="whitespace-pre-wrap leading-relaxed text-slate-600 font-medium text-[15px]">
                    {selectedAnnouncement.content}
                  </p>
                </div>

                <div className="mt-8 pt-5 border-t border-slate-100 flex items-center justify-between">
                  <div className="text-xs font-bold text-slate-400 flex items-center gap-2">
                    <div className="w-6 h-6 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 shadow-sm">
                      <User className="w-3 h-3" />
                    </div>
                    发布人: {selectedAnnouncement.createdBy}
                  </div>
                  <Button
                    onClick={() => setSelectedAnnouncement(null)}
                    className="bg-[#2B5BFF] hover:bg-[#2B5BFF]/90 text-white shadow-lg shadow-[#2B5BFF]/20 rounded-xl font-bold px-6 py-2.5 border-none transition-transform active:scale-95"
                  >
                    关闭
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
