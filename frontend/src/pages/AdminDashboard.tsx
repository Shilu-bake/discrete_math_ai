import React, { useState, useEffect } from "react";
import {
  Users,
  Bell,
  Search,
  Plus,
  Trash2,
  Edit,
  Check,
  X,
  LogOut,
  Megaphone,
  UserCog,
  GraduationCap,
  Filter,
  ChevronDown,
  MoreHorizontal,
  Mail,
  Shield,
  RefreshCw,
  AlertTriangle,
  Network,
  FileUp,
  FileText,
  Database,
  Loader,
  AlertCircle,
  CheckCircle,
  XCircle,
  Sparkles,
} from "lucide-react";
import { Button } from "../components/Button";
import { Input } from "../components/Input";
import { KnowledgeGraph } from "../components/KnowledgeGraph";
import { KnowledgeGraphData } from "../../types";
import {
  addCoTeacher,
  fetchMaterialsWithGraphStatus,
  generateKnowledgeFromMaterial,
  fetchGenerationStatus,
  fetchKnowledgeGraphData,
  syncKnowledgeFromNeo4j,
  getTaskStatusDisplay,
  formatFileSize,
} from "../services/api";
import { API_BASE } from "../config";

interface AdminDashboardProps {
  user: any;
  onLogout: () => void;
}

interface Announcement {
  id: string;
  title: string;
  content: string;
  type: "urgent" | "info" | "maintenance";
  targetAudience: "all" | "teachers" | "students";
  createdAt: string;
  createdBy: string;
  isActive: boolean;
}

interface TeacherAccount {
  id: string;
  name: string;
  email: string;
  teacherId: string;
  status: "active" | "inactive";
  createdAt: string;
  lastLogin: string;
  classCount: number;
  coTeachingCount: number;
}

interface StudentAccount {
  id: string;
  name: string;
  email: string;
  studentId: string;
  classId: string;
  className: string;
  status: "active" | "inactive";
  createdAt: string;
  lastLogin: string;
  progress: number;
}

// Mock data for announcements only
const MOCK_ANNOUNCEMENTS: Announcement[] = [
  {
    id: "a1",
    title: "系统维护通知",
    content:
      "系统将于本周日凌晨2:00-4:00进行例行维护，期间部分功能可能无法正常使用。",
    type: "maintenance",
    targetAudience: "all",
    createdAt: "2024-05-20",
    createdBy: "管理员",
    isActive: true,
  },
  {
    id: "a2",
    title: "期末考试安排",
    content: "本学期期末考试将于6月15日-6月25日进行，请各位老师做好准备工作。",
    type: "info",
    targetAudience: "teachers",
    createdAt: "2024-05-18",
    createdBy: "管理员",
    isActive: true,
  },
];

// Confirmation Dialog Component
interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  message: string;
  onConfirm: () => void;
  onCancel: () => void;
  confirmText?: string;
  cancelText?: string;
  type?: "danger" | "warning" | "info";
}

const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  isOpen,
  title,
  message,
  onConfirm,
  onCancel,
  confirmText = "确认",
  cancelText = "取消",
  type = "warning",
}) => {
  if (!isOpen) return null;

  const typeStyles = {
    danger: "bg-red-500 hover:bg-red-600",
    warning: "bg-orange-500 hover:bg-orange-600",
    info: "bg-blue-500 hover:bg-blue-600",
  };

  const iconColors = {
    danger: "text-red-500",
    warning: "text-orange-500",
    info: "text-blue-500",
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-[60] flex items-center justify-center p-4 backdrop-blur-sm">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden animate-in fade-in zoom-in duration-200">
        <div className="p-6">
          <div className="flex items-center gap-4 mb-4">
            <div
              className={`w-12 h-12 rounded-full bg-gray-100 flex items-center justify-center ${iconColors[type]}`}
            >
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-gray-800">{title}</h3>
              <p className="text-sm text-gray-500">{message}</p>
            </div>
          </div>
        </div>
        <div className="flex gap-3 p-4 bg-gray-50">
          <Button variant="outline" fullWidth onClick={onCancel}>
            {cancelText}
          </Button>
          <Button fullWidth onClick={onConfirm} className={typeStyles[type]}>
            {confirmText}
          </Button>
        </div>
      </div>
    </div>
  );
};

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  user,
  onLogout,
}) => {
  const [activeTab, setActiveTab] = useState<
    "announcements" | "teachers" | "students" | "overview" | "knowledge_graph"
  >("overview");
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [teachers, setTeachers] = useState<TeacherAccount[]>([]);
  const [students, setStudents] = useState<StudentAccount[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  // 知识图谱相关状态
  const [graphData, setGraphData] = useState<KnowledgeGraphData>({ nodes: [], links: [] });
  const [graphLoading, setGraphLoading] = useState(false);
  const [syncingFromNeo4j, setSyncingFromNeo4j] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [graphMaterials, setGraphMaterials] = useState<any[]>([]);
  const [selectedGraphClassId, setSelectedGraphClassId] = useState<string | null>(null);
  const [selectedMaterialId, setSelectedMaterialId] = useState<string | null>(null);
  const [generatingTaskId, setGeneratingTaskId] = useState<string | null>(null);
  const [generationProgress, setGenerationProgress] = useState(0);
  const [materialsLoading, setMaterialsLoading] = useState(false);
  const [generationError, setGenerationError] = useState<string | null>(null);

  // Confirmation dialog state
  const [confirmDialog, setConfirmDialog] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    onConfirm: () => void;
    type?: "danger" | "warning" | "info";
  }>({
    isOpen: false,
    title: "",
    message: "",
    onConfirm: () => {},
    type: "warning",
  });

  // Announcement modal state
  const [isAnnouncementModalOpen, setIsAnnouncementModalOpen] = useState(false);
  const [announcementForm, setAnnouncementForm] = useState({
    title: "",
    content: "",
    type: "info" as Announcement["type"],
    targetAudience: "all" as Announcement["targetAudience"],
  });

  // Announcement detail modal state
  const [selectedAnnouncement, setSelectedAnnouncement] =
    useState<Announcement | null>(null);

  // Search and filter state
  const [teacherSearch, setTeacherSearch] = useState("");
  const [studentSearch, setStudentSearch] = useState("");
  const [selectedTeachers, setSelectedTeachers] = useState<string[]>([]);
  const [selectedStudents, setSelectedStudents] = useState<string[]>([]);

  // Assign class modal state
  const [isAssignClassModalOpen, setIsAssignClassModalOpen] = useState(false);
  const [selectedTeacherForAssign, setSelectedTeacherForAssign] =
    useState<TeacherAccount | null>(null);
  const [availableClasses, setAvailableClasses] = useState<
    Array<{
      id: string;
      name: string;
      currentTeacher?: string;
      currentTeacherName?: string;
    }>
  >([]);
  const [selectedClassesToAssign, setSelectedClassesToAssign] = useState<
    string[]
  >([]);

  // Create account modal state
  const [isCreateTeacherModalOpen, setIsCreateTeacherModalOpen] =
    useState(false);
  const [isCreateStudentModalOpen, setIsCreateStudentModalOpen] =
    useState(false);
  const [teacherForm, setTeacherForm] = useState({
    name: "",
    email: "",
    teacherId: "",
    password: "",
  });
  const [studentForm, setStudentForm] = useState({
    name: "",
    email: "",
    studentId: "",
    classId: "",
    password: "",
  });

  // Fetch data from database
  const fetchAnnouncements = async () => {
    try {
      const response = await fetch(`${API_BASE}/api/announcements`);
      if (!response.ok) throw new Error("获取公告列表失败");
      const data = await response.json();
      setAnnouncements(data);
    } catch (err) {
      setError(
        "获取公告列表失败: " +
          (err instanceof Error ? err.message : "未知错误"),
      );
    }
  };

  const fetchTeachers = async () => {
    try {
      const response = await fetch(
        `${API_BASE}/api/users/admin/teachers`,
      );
      if (!response.ok) throw new Error("获取教师列表失败");
      const data = await response.json();
      setTeachers(data);
    } catch (err) {
      setError(
        "获取教师列表失败: " +
          (err instanceof Error ? err.message : "未知错误"),
      );
    }
  };

  const fetchStudents = async () => {
    try {
      const response = await fetch(
        `${API_BASE}/api/users/admin/students`,
      );
      if (!response.ok) throw new Error("获取学生列表失败");
      const data = await response.json();
      setStudents(data);
    } catch (err) {
      setError(
        "获取学生列表失败: " +
          (err instanceof Error ? err.message : "未知错误"),
      );
    }
  };

  // 加载可用班级列表（用于分配给教师）
  const loadAvailableClasses = async () => {
    try {
      const response = await fetch(`${API_BASE}/api/classes/`);
      if (response.ok) {
        const classes = await response.json();
        // 获取教师姓名映射
        const teacherMap = new Map(
          teachers.map((t) => [t.id, t.name]),
        );
        setAvailableClasses(
          classes.map((c: any) => ({
            id: c.id,
            name: c.name,
            currentTeacher: c.teacher_id,
            currentTeacherName: c.teacher_id
              ? teacherMap.get(c.teacher_id) || "其他教师"
              : undefined,
          })),
        );
      }
    } catch (err) {
      console.error("加载班级列表失败:", err);
    }
  };

  useEffect(() => {
    if (activeTab === "announcements" || activeTab === "overview") {
      fetchAnnouncements();
    }
    if (activeTab === "teachers" || activeTab === "overview") {
      fetchTeachers();
    }
    if (activeTab === "students" || activeTab === "overview") {
      fetchStudents();
    }
    if (activeTab === "knowledge_graph") {
      loadAvailableClasses();
    }
  }, [activeTab]);

  // 知识图谱：加载图谱数据
  useEffect(() => {
    if (activeTab !== "knowledge_graph") return;
    const loadGraphData = async () => {
      setGraphLoading(true);
      try {
        const data = await fetchKnowledgeGraphData();
        setGraphData(data);
      } catch (err) {
        console.error("加载知识图谱数据失败:", err);
      } finally {
        setGraphLoading(false);
      }
    };
    loadGraphData();
  }, [activeTab]);

  // 知识图谱：选中班级后加载课件列表
  useEffect(() => {
    if (activeTab !== "knowledge_graph" || !selectedGraphClassId) {
      if (activeTab === "knowledge_graph" && !selectedGraphClassId) {
        setGraphMaterials([]);
      }
      return;
    }
    const loadMaterials = async () => {
      setMaterialsLoading(true);
      try {
        const data = await fetchMaterialsWithGraphStatus(selectedGraphClassId);
        setGraphMaterials(data);
      } catch (err) {
        console.error("加载课件列表失败:", err);
      } finally {
        setMaterialsLoading(false);
      }
    };
    loadMaterials();
  }, [activeTab, selectedGraphClassId]);

  // 知识图谱：轮询生成任务状态
  useEffect(() => {
    if (!generatingTaskId || !selectedGraphClassId) return;
    const pollStatus = async () => {
      try {
        const status = await fetchGenerationStatus(generatingTaskId);
        setGenerationProgress(status.progress_percent || 0);
        if (status.status === "completed" || status.status === "failed") {
          setGeneratingTaskId(null);
          const materialsData = await fetchMaterialsWithGraphStatus(selectedGraphClassId);
          setGraphMaterials(materialsData);
          const graphDataNew = await fetchKnowledgeGraphData();
          setGraphData(graphDataNew);
        }
      } catch (err) {
        console.error("轮询生成状态失败:", err);
        setGeneratingTaskId(null);
      }
    };
    const interval = setInterval(pollStatus, 2000);
    return () => clearInterval(interval);
  }, [generatingTaskId, selectedGraphClassId]);

  const handleGenerateGraph = async () => {
    if (!selectedMaterialId || !selectedGraphClassId || !user?.id) {
      alert("请先选择一个课件");
      return;
    }
    setGenerationError(null);
    try {
      const result = await generateKnowledgeFromMaterial(
        selectedMaterialId,
        user.id,
        selectedGraphClassId,
      );
      setGeneratingTaskId(result.id);
      setGenerationProgress(0);
      const materialsData = await fetchMaterialsWithGraphStatus(selectedGraphClassId);
      setGraphMaterials(materialsData);
    } catch (err) {
      console.error("生成知识图谱失败:", err);
      setGenerationError(err instanceof Error ? err.message : "生成失败");
    }
  };

  const showConfirm = (
    title: string,
    message: string,
    onConfirm: () => void,
    type: "danger" | "warning" | "info" = "warning",
  ) => {
    setConfirmDialog({
      isOpen: true,
      title,
      message,
      onConfirm: () => {
        onConfirm();
        setConfirmDialog((prev) => ({ ...prev, isOpen: false }));
      },
      type,
    });
  };

  const handleCreateAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const response = await fetch(`${API_BASE}/api/announcements`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: announcementForm.title,
          content: announcementForm.content,
          type: announcementForm.type,
          targetAudience: announcementForm.targetAudience,
          createdBy: user.id,
          isActive: true,
        }),
      });

      if (!response.ok) {
        const error = await response.text();
        throw new Error(error);
      }

      await fetchAnnouncements();
      setIsAnnouncementModalOpen(false);
      setAnnouncementForm({
        title: "",
        content: "",
        type: "info",
        targetAudience: "all",
      });
    } catch (err) {
      setError(
        "发布公告失败: " + (err instanceof Error ? err.message : "未知错误"),
      );
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteAnnouncement = (id: string) => {
    showConfirm(
      "删除公告",
      "确定要删除这条公告吗？此操作无法撤销。",
      async () => {
        setLoading(true);
        try {
          const response = await fetch(
            `${API_BASE}/api/announcements/${id}`,
            {
              method: "DELETE",
            },
          );
          if (!response.ok) throw new Error("删除失败");
          await fetchAnnouncements();
        } catch (err) {
          setError(
            "删除公告失败: " +
              (err instanceof Error ? err.message : "未知错误"),
          );
        } finally {
          setLoading(false);
        }
      },
      "danger",
    );
  };

  const handleCreateTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const response = await fetch(
        `${API_BASE}/api/users/admin/teachers`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(teacherForm),
        },
      );

      if (!response.ok) {
        const error = await response.text();
        throw new Error(error);
      }

      await fetchTeachers();
      setIsCreateTeacherModalOpen(false);
      setTeacherForm({ name: "", email: "", teacherId: "", password: "" });
    } catch (err) {
      setError(
        "创建教师失败: " + (err instanceof Error ? err.message : "未知错误"),
      );
    } finally {
      setLoading(false);
    }
  };

  const handleCreateStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const response = await fetch(
        `${API_BASE}/api/users/admin/students`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(studentForm),
        },
      );

      if (!response.ok) {
        const error = await response.text();
        throw new Error(error);
      }

      await fetchStudents();
      setIsCreateStudentModalOpen(false);
      setStudentForm({
        name: "",
        email: "",
        studentId: "",
        classId: "",
        password: "",
      });
    } catch (err) {
      setError(
        "创建学生失败: " + (err instanceof Error ? err.message : "未知错误"),
      );
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteTeacher = (teacherId: string, teacherName: string) => {
    showConfirm(
      "删除教师账号",
      `确定要删除教师 "${teacherName}" 的账号吗？此操作将删除该教师的所有数据，无法撤销。`,
      async () => {
        setLoading(true);
        try {
          const response = await fetch(
            `${API_BASE}/api/users/admin/teachers/${teacherId}`,
            {
              method: "DELETE",
            },
          );
          if (!response.ok) throw new Error("删除失败");
          await fetchTeachers();
        } catch (err) {
          setError(
            "删除教师失败: " +
              (err instanceof Error ? err.message : "未知错误"),
          );
        } finally {
          setLoading(false);
        }
      },
      "danger",
    );
  };

  const handleDeleteStudent = (studentId: string, studentName: string) => {
    showConfirm(
      "删除学生账号",
      `确定要删除学生 "${studentName}" 的账号吗？此操作将删除该学生的所有数据，无法撤销。`,
      async () => {
        setLoading(true);
        try {
          const response = await fetch(
            `${API_BASE}/api/users/admin/students/${studentId}`,
            {
              method: "DELETE",
            },
          );
          if (!response.ok) throw new Error("删除失败");
          await fetchStudents();
        } catch (err) {
          setError(
            "删除学生失败: " +
              (err instanceof Error ? err.message : "未知错误"),
          );
        } finally {
          setLoading(false);
        }
      },
      "danger",
    );
  };

  const handleBatchDeleteTeachers = () => {
    if (selectedTeachers.length === 0) return;

    showConfirm(
      "批量删除教师账号",
      `确定要删除选中的 ${selectedTeachers.length} 个教师账号吗？此操作将删除这些教师的所有数据，无法撤销。`,
      async () => {
        setLoading(true);
        try {
          const response = await fetch(
            `${API_BASE}/api/users/admin/batch-delete`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                userIds: selectedTeachers,
                role: "teacher",
              }),
            },
          );
          if (!response.ok) throw new Error("批量删除失败");
          await fetchTeachers();
          setSelectedTeachers([]);
        } catch (err) {
          setError(
            "批量删除教师失败: " +
              (err instanceof Error ? err.message : "未知错误"),
          );
        } finally {
          setLoading(false);
        }
      },
      "danger",
    );
  };

  const handleBatchDeleteStudents = () => {
    if (selectedStudents.length === 0) return;

    showConfirm(
      "批量删除学生账号",
      `确定要删除选中的 ${selectedStudents.length} 个学生账号吗？此操作将删除这些学生的所有数据，无法撤销。`,
      async () => {
        setLoading(true);
        try {
          const response = await fetch(
            `${API_BASE}/api/users/admin/batch-delete`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                userIds: selectedStudents,
                role: "student",
              }),
            },
          );
          if (!response.ok) throw new Error("批量删除失败");
          await fetchStudents();
          setSelectedStudents([]);
        } catch (err) {
          setError(
            "批量删除学生失败: " +
              (err instanceof Error ? err.message : "未知错误"),
          );
        } finally {
          setLoading(false);
        }
      },
      "danger",
    );
  };

  const handleBatchStatusTeachers = (status: "active" | "inactive") => {
    setTeachers(
      teachers.map((t) =>
        selectedTeachers.includes(t.id) ? { ...t, status } : t,
      ),
    );
    setSelectedTeachers([]);
  };

  const handleBatchStatusStudents = (status: "active" | "inactive") => {
    setStudents(
      students.map((s) =>
        selectedStudents.includes(s.id) ? { ...s, status } : s,
      ),
    );
    setSelectedStudents([]);
  };

  const renderOverview = () => {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 bg-blue-100 rounded-xl flex items-center justify-center">
                <Users className="w-6 h-6 text-blue-600" />
              </div>
              <div>
                <div className="text-2xl font-bold text-gray-800">
                  {teachers.length}
                </div>
                <div className="text-sm text-gray-500">教师总数</div>
              </div>
            </div>
          </div>
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 bg-green-100 rounded-xl flex items-center justify-center">
                <GraduationCap className="w-6 h-6 text-green-600" />
              </div>
              <div>
                <div className="text-2xl font-bold text-gray-800">
                  {students.length}
                </div>
                <div className="text-sm text-gray-500">学生总数</div>
              </div>
            </div>
          </div>
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 bg-purple-100 rounded-xl flex items-center justify-center">
                <Megaphone className="w-6 h-6 text-purple-600" />
              </div>
              <div>
                <div className="text-2xl font-bold text-gray-800">
                  {announcements.length}
                </div>
                <div className="text-sm text-gray-500">公告总数</div>
              </div>
            </div>
          </div>
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 bg-orange-100 rounded-xl flex items-center justify-center">
                <RefreshCw className="w-6 h-6 text-orange-600" />
              </div>
              <div>
                <div className="text-2xl font-bold text-gray-800">
                  {students.length > 0
                    ? Math.round(
                        students.reduce((sum, s) => sum + s.progress, 0) /
                          students.length,
                      )
                    : 0}
                  %
                </div>
                <div className="text-sm text-gray-500">平均学习进度</div>
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
            <h3 className="font-bold text-gray-800 mb-4 flex items-center gap-2">
              <Bell className="w-5 h-5 text-blue-600" />
              最新公告
            </h3>
            <div className="space-y-3 max-h-72 overflow-y-auto pr-2">
              {announcements.slice(0, 5).map((announcement) => (
                <div
                  key={announcement.id}
                  className="flex items-start gap-3 p-3 bg-gray-50 rounded-lg"
                >
                  <div
                    className={`w-2 h-2 mt-2 rounded-full ${
                      announcement.type === "urgent"
                        ? "bg-red-500"
                        : announcement.type === "maintenance"
                          ? "bg-orange-500"
                          : "bg-blue-500"
                    }`}
                  />
                  <div className="flex-1">
                    <div className="font-medium text-gray-800">
                      {announcement.title}
                    </div>
                    <div className="text-sm text-gray-500 line-clamp-1">
                      {announcement.content}
                    </div>
                    <div className="text-xs text-gray-400 mt-1">
                      {announcement.createdAt}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6">
            <h3 className="font-bold text-gray-800 mb-4 flex items-center gap-2">
              <UserCog className="w-5 h-5 text-blue-600" />
              最近注册
            </h3>
            <div className="space-y-3 max-h-72 overflow-y-auto pr-2">
              {[...teachers, ...students]
                .sort(
                  (a, b) =>
                    new Date(b.createdAt).getTime() -
                    new Date(a.createdAt).getTime(),
                )
                .slice(0, 5)
                .map((account) => (
                  <div
                    key={account.id}
                    className="flex items-center gap-3 p-3 bg-gray-50 rounded-lg"
                  >
                    <div className="w-8 h-8 rounded-full bg-blue-100 flex items-center justify-center text-blue-600 font-bold text-sm">
                      {account.name[0]}
                    </div>
                    <div className="flex-1">
                      <div className="font-medium text-gray-800">
                        {account.name}
                      </div>
                      <div className="text-sm text-gray-500">
                        {account.email}
                      </div>
                    </div>
                    <div className="text-xs text-gray-400">
                      {account.createdAt}
                    </div>
                  </div>
                ))}
            </div>
          </div>
        </div>
      </div>
    );
  };

  const renderAnnouncements = () => {
    return (
      <div className="space-y-6">
        <div className="flex justify-between items-center">
          <h2 className="text-xl font-bold text-gray-800">公告管理</h2>
          <Button onClick={() => setIsAnnouncementModalOpen(true)}>
            <Plus className="w-4 h-4 mr-2" />
            发布公告
          </Button>
        </div>

        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
          <table className="w-full">
            <thead className="bg-gray-50 border-b border-gray-100">
              <tr>
                <th className="px-6 py-4 text-left text-sm font-medium text-gray-600">
                  标题
                </th>
                <th className="px-6 py-4 text-left text-sm font-medium text-gray-600">
                  类型
                </th>
                <th className="px-6 py-4 text-left text-sm font-medium text-gray-600">
                  目标人群
                </th>
                <th className="px-6 py-4 text-left text-sm font-medium text-gray-600">
                  发布日期
                </th>
                <th className="px-6 py-4 text-left text-sm font-medium text-gray-600">
                  状态
                </th>
                <th className="px-6 py-4 text-left text-sm font-medium text-gray-600">
                  操作
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {announcements.map((announcement) => (
                <tr key={announcement.id} className="hover:bg-gray-50">
                  <td className="px-6 py-4">
                    <button
                      onClick={() => setSelectedAnnouncement(announcement)}
                      className="text-left w-full hover:text-blue-600 transition-colors"
                    >
                      <div className="font-medium text-gray-800">
                        {announcement.title}
                      </div>
                      <div className="text-sm text-gray-500 line-clamp-1">
                        {announcement.content}
                      </div>
                    </button>
                  </td>
                  <td className="px-6 py-4 text-sm text-gray-600">
                    <span
                      className={`px-2 py-1 rounded-full text-xs font-medium inline-block ${
                        announcement.type === "urgent"
                          ? "bg-red-100 text-red-600"
                          : announcement.type === "maintenance"
                            ? "bg-orange-100 text-orange-600"
                            : "bg-blue-100 text-blue-600"
                      }`}
                    >
                      {announcement.type === "urgent"
                        ? "紧急"
                        : announcement.type === "maintenance"
                          ? "维护"
                          : "通知"}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-sm text-gray-600">
                    {announcement.targetAudience === "all"
                      ? "所有人"
                      : announcement.targetAudience === "teachers"
                        ? "教师"
                        : "学生"}
                  </td>
                  <td className="px-6 py-4 text-sm text-gray-600">
                    {announcement.createdAt}
                  </td>
                  <td className="px-6 py-4 text-sm text-gray-600">
                    <span
                      className={`px-2 py-1 rounded-full text-xs font-medium inline-block ${
                        announcement.isActive
                          ? "bg-green-100 text-green-600"
                          : "bg-gray-100 text-gray-600"
                      }`}
                    >
                      {announcement.isActive ? "生效中" : "已过期"}
                    </span>
                  </td>
                  <td className="px-6 py-4">
                    <button
                      onClick={() => handleDeleteAnnouncement(announcement.id)}
                      className="text-red-500 hover:text-red-700"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  const renderTeachers = () => {
    const filteredTeachers = teachers.filter(
      (t) =>
        t.name.toLowerCase().includes(teacherSearch.toLowerCase()) ||
        t.email.toLowerCase().includes(teacherSearch.toLowerCase()) ||
        t.teacherId.toLowerCase().includes(teacherSearch.toLowerCase()),
    );

    return (
      <div className="space-y-6">
        <div className="flex justify-between items-center">
          <h2 className="text-xl font-bold text-gray-800">教师账号管理</h2>
          <Button onClick={() => setIsCreateTeacherModalOpen(true)}>
            <Plus className="w-4 h-4 mr-2" />
            添加教师
          </Button>
        </div>

        <div className="flex gap-4 items-center">
          <div className="flex-1">
            <Input
              placeholder="搜索教师姓名、邮箱或工号..."
              icon={<Search className="w-4 h-4" />}
              value={teacherSearch}
              onChange={(e) => setTeacherSearch(e.target.value)}
            />
          </div>
          {selectedTeachers.length > 0 && (
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleBatchStatusTeachers("active")}
              >
                <Check className="w-4 h-4 mr-1" />
                启用
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleBatchStatusTeachers("inactive")}
              >
                <X className="w-4 h-4 mr-1" />
                禁用
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={handleBatchDeleteTeachers}
                className="text-red-500 hover:text-red-700"
              >
                <Trash2 className="w-4 h-4 mr-1" />
                删除
              </Button>
            </div>
          )}
        </div>

        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
          <table className="w-full">
            <thead className="bg-gray-50 border-b border-gray-100">
              <tr>
                <th className="px-6 py-4 text-left">
                  <input
                    type="checkbox"
                    checked={
                      selectedTeachers.length === filteredTeachers.length &&
                      filteredTeachers.length > 0
                    }
                    onChange={(e) =>
                      setSelectedTeachers(
                        e.target.checked
                          ? filteredTeachers.map((t) => t.id)
                          : [],
                      )
                    }
                    className="rounded border-gray-300"
                  />
                </th>
                <th className="px-6 py-4 text-left text-sm font-medium text-gray-600">
                  姓名
                </th>
                <th className="px-6 py-4 text-left text-sm font-medium text-gray-600">
                  工号
                </th>
                <th className="px-6 py-4 text-left text-sm font-medium text-gray-600">
                  邮箱
                </th>
                <th className="px-6 py-4 text-left text-sm font-medium text-gray-600">
                  管理班级
                </th>
                <th className="px-6 py-4 text-left text-sm font-medium text-gray-600">
                  最后登录
                </th>
                <th className="px-6 py-4 text-left text-sm font-medium text-gray-600">
                  状态
                </th>
                <th className="px-6 py-4 text-left text-sm font-medium text-gray-600">
                  操作
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filteredTeachers.map((teacher) => (
                <tr key={teacher.id} className="hover:bg-gray-50">
                  <td className="px-6 py-4">
                    <input
                      type="checkbox"
                      checked={selectedTeachers.includes(teacher.id)}
                      onChange={(e) =>
                        setSelectedTeachers(
                          e.target.checked
                            ? [...selectedTeachers, teacher.id]
                            : selectedTeachers.filter(
                                (id) => id !== teacher.id,
                              ),
                        )
                      }
                      className="rounded border-gray-300"
                    />
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-full bg-blue-100 flex items-center justify-center text-blue-600 font-bold text-sm">
                        {teacher.name[0]}
                      </div>
                      <span className="font-medium text-gray-800">
                        {teacher.name}
                      </span>
                    </div>
                  </td>
                  <td className="px-6 py-4 text-sm text-gray-600">
                    {teacher.teacherId}
                  </td>
                  <td className="px-6 py-4 text-sm text-gray-600">
                    {teacher.email}
                  </td>
                  <td className="px-6 py-4 text-sm text-gray-600">
                    <div className="flex flex-col gap-1">
                      <span>
                        {teacher.classCount > 0 ? (
                          <span className="text-blue-600 font-medium">
                            {teacher.classCount} 主管理
                          </span>
                        ) : (
                          <span className="text-gray-400">0 主管理</span>
                        )}
                      </span>
                      {teacher.coTeachingCount > 0 && (
                        <span className="text-green-600 text-xs">
                          +{teacher.coTeachingCount} 共同管理
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-6 py-4 text-sm text-gray-600">
                    {teacher.lastLogin}
                  </td>
                  <td className="px-6 py-4">
                    <span
                      className={`px-2 py-1 rounded-full text-xs font-medium ${
                        teacher.status === "active"
                          ? "bg-green-100 text-green-600"
                          : "bg-gray-100 text-gray-600"
                      }`}
                    >
                      {teacher.status === "active" ? "正常" : "禁用"}
                    </span>
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex gap-2">
                      <button
                        onClick={() => {
                          setSelectedTeacherForAssign(teacher);
                          loadAvailableClasses();
                          setSelectedClassesToAssign([]);
                          setIsAssignClassModalOpen(true);
                        }}
                        className="text-green-500 hover:text-green-700"
                        title="分配班级"
                      >
                        <Users className="w-4 h-4" />
                      </button>
                      <button className="text-blue-500 hover:text-blue-700">
                        <Edit className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() =>
                          handleDeleteTeacher(teacher.id, teacher.name)
                        }
                        className="text-red-500 hover:text-red-700"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* 分配班级弹窗 */}
        {isAssignClassModalOpen && selectedTeacherForAssign && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
            <div className="bg-white rounded-2xl p-6 w-full max-w-lg max-h-[80vh] overflow-y-auto shadow-2xl">
              <h3 className="text-lg font-bold mb-2">
                分配班级给教师：{selectedTeacherForAssign.name}
              </h3>
              <p className="text-sm text-gray-500 mb-4">
                选择要分配给该教师的班级，已分配给其他教师的班级将被重新分配。
              </p>

              <div className="space-y-2 mb-6 max-h-[50vh] overflow-y-auto">
                {availableClasses.length === 0 ? (
                  <div className="text-center py-8 text-gray-400">
                    <p>暂无可用班级</p>
                  </div>
                ) : (
                  availableClasses.map((cls) => (
                    <label
                      key={cls.id}
                      className={`flex items-center p-3 border rounded-lg cursor-pointer transition-colors ${
                        selectedClassesToAssign.includes(cls.id)
                          ? "bg-green-50 border-green-300"
                          : "hover:bg-gray-50"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={selectedClassesToAssign.includes(cls.id)}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedClassesToAssign([
                              ...selectedClassesToAssign,
                              cls.id,
                            ]);
                          } else {
                            setSelectedClassesToAssign(
                              selectedClassesToAssign.filter(
                                (id) => id !== cls.id,
                              ),
                            );
                          }
                        }}
                        className="mr-3 w-4 h-4"
                      />
                      <div className="flex-1">
                        <div className="font-medium text-gray-800">
                          {cls.name}
                        </div>
                        <div className="text-xs text-gray-500">
                          {cls.currentTeacher ? (
                            <span className="text-orange-600">
                              当前分配：{cls.currentTeacherName || "其他教师"}
                            </span>
                          ) : (
                            <span className="text-green-600">未分配</span>
                          )}
                        </div>
                      </div>
                    </label>
                  ))
                )}
              </div>

              <div className="flex justify-end gap-3">
                <Button
                  variant="outline"
                  onClick={() => {
                    setIsAssignClassModalOpen(false);
                    setSelectedClassesToAssign([]);
                  }}
                >
                  取消
                </Button>
                <Button
                  onClick={async () => {
                    try {
                      for (const classId of selectedClassesToAssign) {
                        await addCoTeacher(
                          classId,
                          selectedTeacherForAssign.id,
                          "admin",
                        );
                      }
                      setIsAssignClassModalOpen(false);
                      setSelectedClassesToAssign([]);
                      fetchTeachers(); // 刷新教师列表
                      alert(
                        `成功添加 ${selectedClassesToAssign.length} 个班级为共同管理`,
                      );
                    } catch (err) {
                      alert(
                        err instanceof Error ? err.message : "添加失败",
                      );
                    }
                  }}
                  disabled={
                    selectedClassesToAssign.length === 0 ||
                    availableClasses.length === 0
                  }
                >
                  确认添加 ({selectedClassesToAssign.length})
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderStudents = () => {
    const filteredStudents = students.filter(
      (s) =>
        s.name.toLowerCase().includes(studentSearch.toLowerCase()) ||
        s.email.toLowerCase().includes(studentSearch.toLowerCase()) ||
        s.studentId.toLowerCase().includes(studentSearch.toLowerCase()),
    );

    return (
      <div className="space-y-6">
        <div className="flex justify-between items-center">
          <h2 className="text-xl font-bold text-gray-800">学生账号管理</h2>
          <Button onClick={() => setIsCreateStudentModalOpen(true)}>
            <Plus className="w-4 h-4 mr-2" />
            添加学生
          </Button>
        </div>

        <div className="flex gap-4 items-center">
          <div className="flex-1">
            <Input
              placeholder="搜索学生姓名、邮箱或学号..."
              icon={<Search className="w-4 h-4" />}
              value={studentSearch}
              onChange={(e) => setStudentSearch(e.target.value)}
            />
          </div>
          {selectedStudents.length > 0 && (
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleBatchStatusStudents("active")}
              >
                <Check className="w-4 h-4 mr-1" />
                启用
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleBatchStatusStudents("inactive")}
              >
                <X className="w-4 h-4 mr-1" />
                禁用
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={handleBatchDeleteStudents}
                className="text-red-500 hover:text-red-700"
              >
                <Trash2 className="w-4 h-4 mr-1" />
                删除
              </Button>
            </div>
          )}
        </div>

        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
          <table className="w-full">
            <thead className="bg-gray-50 border-b border-gray-100">
              <tr>
                <th className="px-6 py-4 text-left">
                  <input
                    type="checkbox"
                    checked={
                      selectedStudents.length === filteredStudents.length &&
                      filteredStudents.length > 0
                    }
                    onChange={(e) =>
                      setSelectedStudents(
                        e.target.checked
                          ? filteredStudents.map((s) => s.id)
                          : [],
                      )
                    }
                    className="rounded border-gray-300"
                  />
                </th>
                <th className="px-6 py-4 text-left text-sm font-medium text-gray-600">
                  姓名
                </th>
                <th className="px-6 py-4 text-left text-sm font-medium text-gray-600">
                  学号
                </th>
                <th className="px-6 py-4 text-left text-sm font-medium text-gray-600">
                  邮箱
                </th>
                <th className="px-6 py-4 text-left text-sm font-medium text-gray-600">
                  班级
                </th>
                <th className="px-6 py-4 text-left text-sm font-medium text-gray-600">
                  进度
                </th>
                <th className="px-6 py-4 text-left text-sm font-medium text-gray-600">
                  状态
                </th>
                <th className="px-6 py-4 text-left text-sm font-medium text-gray-600">
                  操作
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filteredStudents.map((student) => (
                <tr key={student.id} className="hover:bg-gray-50">
                  <td className="px-6 py-4">
                    <input
                      type="checkbox"
                      checked={selectedStudents.includes(student.id)}
                      onChange={(e) =>
                        setSelectedStudents(
                          e.target.checked
                            ? [...selectedStudents, student.id]
                            : selectedStudents.filter(
                                (id) => id !== student.id,
                              ),
                        )
                      }
                      className="rounded border-gray-300"
                    />
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-full bg-green-100 flex items-center justify-center text-green-600 font-bold text-sm">
                        {student.name[0]}
                      </div>
                      <span className="font-medium text-gray-800">
                        {student.name}
                      </span>
                    </div>
                  </td>
                  <td className="px-6 py-4 text-sm text-gray-600">
                    {student.studentId}
                  </td>
                  <td className="px-6 py-4 text-sm text-gray-600">
                    {student.email}
                  </td>
                  <td className="px-6 py-4 text-sm text-gray-600">
                    {student.className}
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-2">
                      <div className="flex-1 h-2 bg-gray-200 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-blue-500 rounded-full"
                          style={{ width: `${student.progress}%` }}
                        />
                      </div>
                      <span className="text-sm text-gray-600">
                        {student.progress}%
                      </span>
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <span
                      className={`px-2 py-1 rounded-full text-xs font-medium ${
                        student.status === "active"
                          ? "bg-green-100 text-green-600"
                          : "bg-gray-100 text-gray-600"
                      }`}
                    >
                      {student.status === "active" ? "正常" : "禁用"}
                    </span>
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex gap-2">
                      <button className="text-blue-500 hover:text-blue-700">
                        <Edit className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() =>
                          handleDeleteStudent(student.id, student.name)
                        }
                        className="text-red-500 hover:text-red-700"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  const renderKnowledgeGraph = () => {
    if (!selectedGraphClassId) {
      return (
        <div className="flex flex-col items-center justify-center h-[calc(100vh-120px)] gap-6 p-8">
          <div className="bg-white rounded-xl shadow-sm border border-dashed border-gray-200 p-12 text-center text-gray-400 max-w-md w-full">
            <Network className="w-12 h-12 mx-auto mb-4 text-gray-300" />
            <p className="text-lg font-medium mb-2 text-gray-600">请先选择一个班级</p>
            <p className="text-sm mb-6">选择班级后，您可以查看和生成知识图谱</p>
            <div className="grid gap-2 max-h-60 overflow-y-auto">
              {availableClasses.length === 0 ? (
                <p className="text-sm text-gray-400">暂无班级</p>
              ) : (
                availableClasses.map((cls) => (
                  <button
                    key={cls.id}
                    onClick={() => setSelectedGraphClassId(cls.id)}
                    className="w-full px-4 py-2.5 rounded-lg border border-gray-200 hover:border-purple-400 hover:bg-purple-50 text-sm text-gray-700 text-left transition-all"
                  >
                    <span className="font-medium">{cls.name}</span>
                    {cls.currentTeacherName && (
                      <span className="ml-2 text-xs text-gray-400">
                        教师：{cls.currentTeacherName}
                      </span>
                    )}
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      );
    }

    const selectedClass = availableClasses.find((c) => c.id === selectedGraphClassId);

    return (
      <div className="h-[calc(100vh-120px)] flex gap-4 p-4">
        {/* Left Panel - Material Selection */}
        <div className="w-80 flex-shrink-0 bg-white rounded-2xl shadow-sm border border-gray-100 flex flex-col">
          <div className="p-4 border-b border-gray-100">
            <div className="flex items-center justify-between mb-1">
              <h3 className="font-bold text-gray-800 flex items-center gap-2">
                <FileUp className="w-5 h-5 text-purple-600" />
                课程资料
              </h3>
              <button
                onClick={() => {
                  setSelectedGraphClassId(null);
                  setSelectedMaterialId(null);
                  setGraphMaterials([]);
                }}
                className="text-xs text-gray-400 hover:text-gray-600 flex items-center gap-1"
              >
                切换班级
              </button>
            </div>
            {selectedClass && (
              <p className="text-xs text-purple-600 font-medium">{selectedClass.name}</p>
            )}
            <p className="text-xs text-gray-500 mt-1">选择 PDF 课件生成知识图谱</p>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {materialsLoading ? (
              <div className="flex items-center justify-center py-8">
                <Loader className="w-6 h-6 animate-spin text-purple-600" />
              </div>
            ) : graphMaterials.length === 0 ? (
              <div className="text-center py-8 text-gray-400 text-sm">
                <FileText className="w-8 h-8 mx-auto mb-2 text-gray-300" />
                暂无课件资料
              </div>
            ) : (
              graphMaterials.map((material) => {
                const isSelected = selectedMaterialId === material.id;
                const hasGraph = material.knowledge_graph !== null;
                const isGenerating =
                  material.knowledge_graph?.status === "processing" ||
                  material.knowledge_graph?.status === "pending";
                const status = material.knowledge_graph
                  ? getTaskStatusDisplay(material.knowledge_graph.status)
                  : null;

                return (
                  <div
                    key={material.id}
                    onClick={() =>
                      setSelectedMaterialId(isSelected ? null : material.id)
                    }
                    className={`p-3 rounded-xl border cursor-pointer transition-all ${
                      isSelected
                        ? "border-purple-500 bg-purple-50 shadow-sm"
                        : "border-gray-200 hover:border-gray-300 hover:bg-gray-50"
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <FileText className="w-8 h-8 text-red-500 flex-shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-gray-800 text-sm truncate">
                          {material.title}
                        </p>
                        <p className="text-xs text-gray-500 mt-0.5">
                          {formatFileSize(material.file_size)}
                        </p>
                        {hasGraph && status && (
                          <div className="mt-2 flex items-center gap-2">
                            <span
                              className={`px-2 py-0.5 rounded text-xs font-medium ${status.color}`}
                            >
                              {status.text}
                            </span>
                            {material.knowledge_graph!.node_count > 0 && (
                              <span className="text-xs text-gray-500">
                                {material.knowledge_graph!.node_count} 节点
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="p-4 border-t border-gray-100 space-y-3">
            {generationError && (
              <div className="p-3 bg-red-50 border border-red-100 rounded-lg flex items-center gap-2 text-sm text-red-700">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                <span className="line-clamp-2">{generationError}</span>
              </div>
            )}

            {generatingTaskId && (
              <div className="p-3 bg-purple-50 border border-purple-100 rounded-lg">
                <div className="flex items-center justify-between text-sm mb-2">
                  <span className="text-purple-700 font-medium">正在生成知识图谱...</span>
                  <span className="text-purple-600">{generationProgress}%</span>
                </div>
                <div className="w-full bg-purple-200 rounded-full h-2">
                  <div
                    className="bg-purple-600 h-2 rounded-full transition-all duration-300"
                    style={{ width: `${generationProgress}%` }}
                  />
                </div>
              </div>
            )}

            <Button
              onClick={handleGenerateGraph}
              disabled={!selectedMaterialId || !!generatingTaskId}
              className="w-full"
            >
              {generatingTaskId ? (
                <>
                  <Loader className="w-4 h-4 mr-2 animate-spin" />
                  生成中...
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4 mr-2" />
                  生成知识图谱
                </>
              )}
            </Button>

            <p className="text-xs text-gray-400 text-center">
              从选中的 PDF 课件自动生成知识图谱
            </p>
          </div>
        </div>

        {/* Right Panel - Knowledge Graph Visualization */}
        <div className="flex-1 bg-white rounded-2xl shadow-sm border border-gray-100 flex flex-col min-w-0">
          <div className="p-4 border-b border-gray-100 flex justify-between items-center">
            <div>
              <h2 className="text-lg font-bold text-gray-800 flex items-center gap-2">
                <Network className="w-5 h-5 text-purple-600" />
                知识图谱可视化
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                来自 {graphData.nodes.length} 个知识点，{graphData.links.length} 条关系
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  setSyncingFromNeo4j(true);
                  setSyncMessage(null);
                  try {
                    const result = await syncKnowledgeFromNeo4j();
                    setSyncMessage(result.message);
                    const data = await fetchKnowledgeGraphData();
                    setGraphData(data);
                  } catch (err) {
                    console.error("从 Neo4j 同步失败:", err);
                    setSyncMessage(err instanceof Error ? err.message : "同步失败");
                  } finally {
                    setSyncingFromNeo4j(false);
                    setTimeout(() => setSyncMessage(null), 3000);
                  }
                }}
                disabled={syncingFromNeo4j || graphLoading}
                className="border-purple-200 hover:bg-purple-50 text-purple-700"
              >
                {syncingFromNeo4j ? (
                  <>
                    <Loader className="w-4 h-4 mr-1 animate-spin" />
                    同步中...
                  </>
                ) : (
                  <>
                    <Database className="w-4 h-4 mr-1" />
                    从 Neo4j 更新
                  </>
                )}
              </Button>

              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  setGraphLoading(true);
                  try {
                    const data = await fetchKnowledgeGraphData();
                    setGraphData(data);
                  } finally {
                    setGraphLoading(false);
                  }
                }}
                disabled={graphLoading || syncingFromNeo4j}
              >
                {graphLoading ? (
                  <Loader className="w-4 h-4 animate-spin" />
                ) : (
                  <RefreshCw className="w-4 h-4" />
                )}
              </Button>
            </div>
          </div>

          {syncMessage && (
            <div className="px-4 py-2 bg-purple-50 border-b border-purple-100">
              <p className="text-sm text-purple-700 flex items-center gap-2">
                <Check className="w-4 h-4" />
                {syncMessage}
              </p>
            </div>
          )}

          <div className="flex-1 p-4 min-h-0">
            {graphLoading ? (
              <div className="flex items-center justify-center h-full">
                <Loader className="w-8 h-8 animate-spin text-purple-600" />
              </div>
            ) : graphData.nodes.length === 0 ? (
              <div className="flex items-center justify-center h-full text-gray-400">
                <div className="text-center">
                  <Network className="w-12 h-12 mx-auto mb-4 text-gray-300" />
                  <p>暂无知识图谱数据</p>
                  <p className="text-sm mt-1">选择左侧课件生成知识图谱</p>
                </div>
              </div>
            ) : (
              <div className="h-full w-full bg-purple-50/30 rounded-xl overflow-hidden">
                <KnowledgeGraph
                  data={graphData}
                  onNodeClick={(node) => {
                    alert(`[${node.label}]\n\n${node.description || "暂无描述"}`);
                  }}
                />
              </div>
            )}
          </div>

          {graphData.nodes.length > 0 && (
            <div className="px-4 py-3 border-t border-gray-100 bg-gray-50/50">
              <div className="flex items-center gap-6 text-sm">
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-purple-500"></span>
                  <span className="text-gray-600">知识点: {graphData.nodes.length}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-green-500"></span>
                  <span className="text-gray-600">关系: {graphData.links.length}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-blue-500"></span>
                  <span className="text-gray-600">
                    模块: {new Set(graphData.nodes.map((n) => n.group)).size}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col relative">
      {/* Confirmation Dialog */}
      <ConfirmDialog
        isOpen={confirmDialog.isOpen}
        title={confirmDialog.title}
        message={confirmDialog.message}
        onConfirm={confirmDialog.onConfirm}
        onCancel={() =>
          setConfirmDialog((prev) => ({ ...prev, isOpen: false }))
        }
        type={confirmDialog.type}
      />

      {/* Error Toast */}
      {error && (
        <div className="fixed top-4 right-4 z-50 bg-red-500 text-white px-6 py-3 rounded-lg shadow-lg flex items-center gap-2">
          <AlertTriangle className="w-5 h-5" />
          {error}
          <button onClick={() => setError("")} className="ml-2">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Header */}
      <header className="bg-white border-b border-gray-200 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 bg-purple-600 rounded-lg flex items-center justify-center text-white font-bold">
              A
            </div>
            <span className="font-bold text-lg text-gray-800 hidden md:block">
              管理员控制台
            </span>
          </div>

          <div className="flex bg-gray-100 rounded-lg p-1 overflow-x-auto max-w-[200px] md:max-w-none scrollbar-hide">
            <button
              onClick={() => setActiveTab("overview")}
              className={`px-4 py-1.5 rounded-md text-sm font-medium transition-all whitespace-nowrap ${
                activeTab === "overview"
                  ? "bg-white shadow text-purple-600"
                  : "text-gray-500 hover:text-gray-700"
              }`}
            >
              概览
            </button>
            <button
              onClick={() => setActiveTab("announcements")}
              className={`px-4 py-1.5 rounded-md text-sm font-medium transition-all whitespace-nowrap ${
                activeTab === "announcements"
                  ? "bg-white shadow text-purple-600"
                  : "text-gray-500 hover:text-gray-700"
              }`}
            >
              公告管理
            </button>
            <button
              onClick={() => setActiveTab("teachers")}
              className={`px-4 py-1.5 rounded-md text-sm font-medium transition-all whitespace-nowrap ${
                activeTab === "teachers"
                  ? "bg-white shadow text-purple-600"
                  : "text-gray-500 hover:text-gray-700"
              }`}
            >
              教师管理
            </button>
            <button
              onClick={() => setActiveTab("students")}
              className={`px-4 py-1.5 rounded-md text-sm font-medium transition-all whitespace-nowrap ${
                activeTab === "students"
                  ? "bg-white shadow text-purple-600"
                  : "text-gray-500 hover:text-gray-700"
              }`}
            >
              学生管理
            </button>
            <button
              onClick={() => setActiveTab("knowledge_graph")}
              className={`px-4 py-1.5 rounded-md text-sm font-medium transition-all whitespace-nowrap flex items-center gap-1 ${
                activeTab === "knowledge_graph"
                  ? "bg-white shadow text-purple-600"
                  : "text-gray-500 hover:text-gray-700"
              }`}
            >
              <Network className="w-3.5 h-3.5" />
              知识图谱
            </button>
          </div>

          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <Shield className="w-5 h-5 text-purple-600" />
              <span className="text-sm font-medium text-gray-700">
                {user.name}
              </span>
            </div>
            <button
              onClick={onLogout}
              className="text-gray-500 hover:text-gray-700"
            >
              <LogOut className="w-5 h-5" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl mx-auto px-4 py-6 w-full">
        {activeTab === "overview" && renderOverview()}
        {activeTab === "announcements" && renderAnnouncements()}
        {activeTab === "teachers" && renderTeachers()}
        {activeTab === "students" && renderStudents()}
        {activeTab === "knowledge_graph" && renderKnowledgeGraph()}
      </main>

      {/* Create Announcement Modal */}
      {isAnnouncementModalOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg overflow-hidden">
            <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50">
              <h3 className="font-bold text-gray-800">发布公告</h3>
              <button
                onClick={() => setIsAnnouncementModalOpen(false)}
                className="text-gray-400 hover:text-gray-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateAnnouncement} className="p-6 space-y-4">
              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">
                  公告标题
                </label>
                <Input
                  value={announcementForm.title}
                  onChange={(e) =>
                    setAnnouncementForm({
                      ...announcementForm,
                      title: e.target.value,
                    })
                  }
                  placeholder="请输入公告标题"
                  required
                />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">
                  公告内容
                </label>
                <textarea
                  value={announcementForm.content}
                  onChange={(e) =>
                    setAnnouncementForm({
                      ...announcementForm,
                      content: e.target.value,
                    })
                  }
                  placeholder="请输入公告内容"
                  className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-purple-500"
                  rows={4}
                  required
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700">
                    公告类型
                  </label>
                  <select
                    value={announcementForm.type}
                    onChange={(e) =>
                      setAnnouncementForm({
                        ...announcementForm,
                        type: e.target.value as Announcement["type"],
                      })
                    }
                    className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-purple-500"
                  >
                    <option value="info">通知</option>
                    <option value="urgent">紧急</option>
                    <option value="maintenance">维护</option>
                  </select>
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700">
                    目标人群
                  </label>
                  <select
                    value={announcementForm.targetAudience}
                    onChange={(e) =>
                      setAnnouncementForm({
                        ...announcementForm,
                        targetAudience: e.target
                          .value as Announcement["targetAudience"],
                      })
                    }
                    className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-purple-500"
                  >
                    <option value="all">所有人</option>
                    <option value="teachers">教师</option>
                    <option value="students">学生</option>
                  </select>
                </div>
              </div>
              <div className="flex gap-3 pt-4">
                <Button
                  type="button"
                  variant="outline"
                  fullWidth
                  onClick={() => setIsAnnouncementModalOpen(false)}
                >
                  取消
                </Button>
                <Button
                  type="submit"
                  fullWidth
                  disabled={
                    !announcementForm.title || !announcementForm.content
                  }
                >
                  发布
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create Teacher Modal */}
      {isCreateTeacherModalOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden">
            <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50">
              <h3 className="font-bold text-gray-800">添加教师账号</h3>
              <button
                onClick={() => setIsCreateTeacherModalOpen(false)}
                className="text-gray-400 hover:text-gray-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateTeacher} className="p-6 space-y-4">
              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">
                  姓名
                </label>
                <Input
                  value={teacherForm.name}
                  onChange={(e) =>
                    setTeacherForm({ ...teacherForm, name: e.target.value })
                  }
                  placeholder="请输入教师姓名"
                  required
                />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">
                  邮箱
                </label>
                <Input
                  type="email"
                  value={teacherForm.email}
                  onChange={(e) =>
                    setTeacherForm({ ...teacherForm, email: e.target.value })
                  }
                  placeholder="请输入邮箱地址"
                  required
                />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">
                  工号
                </label>
                <Input
                  value={teacherForm.teacherId}
                  onChange={(e) =>
                    setTeacherForm({
                      ...teacherForm,
                      teacherId: e.target.value,
                    })
                  }
                  placeholder="请输入教师工号"
                  required
                />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">
                  初始密码
                </label>
                <Input
                  type="password"
                  value={teacherForm.password}
                  onChange={(e) =>
                    setTeacherForm({ ...teacherForm, password: e.target.value })
                  }
                  placeholder="请输入初始密码"
                  required
                />
              </div>
              <div className="flex gap-3 pt-4">
                <Button
                  type="button"
                  variant="outline"
                  fullWidth
                  onClick={() => setIsCreateTeacherModalOpen(false)}
                  disabled={loading}
                >
                  取消
                </Button>
                <Button
                  type="submit"
                  fullWidth
                  disabled={
                    !teacherForm.name ||
                    !teacherForm.email ||
                    !teacherForm.teacherId ||
                    !teacherForm.password ||
                    loading
                  }
                >
                  {loading ? "添加中..." : "添加"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create Student Modal */}
      {isCreateStudentModalOpen && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden">
            <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50">
              <h3 className="font-bold text-gray-800">添加学生账号</h3>
              <button
                onClick={() => setIsCreateStudentModalOpen(false)}
                className="text-gray-400 hover:text-gray-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateStudent} className="p-6 space-y-4">
              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">
                  姓名
                </label>
                <Input
                  value={studentForm.name}
                  onChange={(e) =>
                    setStudentForm({ ...studentForm, name: e.target.value })
                  }
                  placeholder="请输入学生姓名"
                  required
                />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">
                  邮箱
                </label>
                <Input
                  type="email"
                  value={studentForm.email}
                  onChange={(e) =>
                    setStudentForm({ ...studentForm, email: e.target.value })
                  }
                  placeholder="请输入邮箱地址"
                  required
                />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">
                  学号
                </label>
                <Input
                  value={studentForm.studentId}
                  onChange={(e) =>
                    setStudentForm({
                      ...studentForm,
                      studentId: e.target.value,
                    })
                  }
                  placeholder="请输入学生学号"
                  required
                />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">
                  班级邀请码
                </label>
                <Input
                  value={studentForm.classId}
                  onChange={(e) =>
                    setStudentForm({ ...studentForm, classId: e.target.value })
                  }
                  placeholder="请输入班级邀请码"
                  required
                />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium text-gray-700">
                  初始密码
                </label>
                <Input
                  type="password"
                  value={studentForm.password}
                  onChange={(e) =>
                    setStudentForm({ ...studentForm, password: e.target.value })
                  }
                  placeholder="请输入初始密码"
                  required
                />
              </div>
              <div className="flex gap-3 pt-4">
                <Button
                  type="button"
                  variant="outline"
                  fullWidth
                  onClick={() => setIsCreateStudentModalOpen(false)}
                  disabled={loading}
                >
                  取消
                </Button>
                <Button
                  type="submit"
                  fullWidth
                  disabled={
                    !studentForm.name ||
                    !studentForm.email ||
                    !studentForm.studentId ||
                    !studentForm.classId ||
                    !studentForm.password ||
                    loading
                  }
                >
                  {loading ? "添加中..." : "添加"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Announcement Detail Modal */}
      {selectedAnnouncement && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl overflow-hidden">
            <div className="p-4 border-b border-gray-100 flex justify-between items-center bg-gray-50">
              <h3 className="font-bold text-gray-800 text-lg">公告详情</h3>
              <button
                onClick={() => setSelectedAnnouncement(null)}
                className="text-gray-400 hover:text-gray-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6">
              <div className="mb-4">
                <div className="flex items-center gap-3 mb-3">
                  <span
                    className={`px-3 py-1 rounded-full text-xs font-medium ${
                      selectedAnnouncement.type === "urgent"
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
                  <span
                    className={`px-3 py-1 rounded-full text-xs font-medium ${
                      selectedAnnouncement.isActive
                        ? "bg-green-100 text-green-600"
                        : "bg-gray-100 text-gray-600"
                    }`}
                  >
                    {selectedAnnouncement.isActive ? "生效中" : "已过期"}
                  </span>
                  <span className="text-sm text-gray-500 ml-auto">
                    {selectedAnnouncement.targetAudience === "all"
                      ? "所有人"
                      : selectedAnnouncement.targetAudience === "teachers"
                        ? "教师"
                        : "学生"}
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
              </div>
              <div className="flex items-center justify-between pt-4 border-t border-gray-100 mt-4">
                <div className="text-sm text-gray-500">
                  <span className="mr-4">
                    发布人: {selectedAnnouncement.createdBy}
                  </span>
                  <span>发布时间: {selectedAnnouncement.createdAt}</span>
                </div>
                <Button
                  onClick={() => setSelectedAnnouncement(null)}
                  variant="outline"
                >
                  关闭
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
