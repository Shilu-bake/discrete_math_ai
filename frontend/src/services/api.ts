/**
 * API 服务模块
 *
 * 提供与后端 API 的交互功能：
 * - 知识图谱相关 API
 * - 课件资料相关 API
 */

import { KnowledgeGraphData } from "../../types";
import { API_BASE } from "../config";

const API_BASE_URL = `${API_BASE}/api`;

/**
 * 获取班级的所有课件及其知识图谱生成状态
 */
export async function fetchMaterialsWithGraphStatus(
  classId: string
): Promise<
  Array<{
    id: string;
    title: string;
    filename: string;
    file_type: string;
    file_size: number;
    description: string | null;
    chapter: string | null;
    created_at: string;
    knowledge_graph: {
      task_id: string;
      status: string;
      node_count: number;
      link_count: number;
      task_created_at: string;
    } | null;
  }>
> {
  const response = await fetch(
    `${API_BASE_URL}/knowledge/materials-with-graph/${classId}`
  );

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.detail || "获取课件列表失败");
  }

  return response.json();
}

/**
 * 从课件生成知识图谱
 */
export async function generateKnowledgeFromMaterial(
  materialId: string,
  teacherId: string,
  classId: string
): Promise<{
  id: string;
  material_id: string;
  teacher_id: string;
  class_id: string;
  status: string;
  material_title: string;
  material_filename: string;
}> {
  const response = await fetch(
    `${API_BASE_URL}/knowledge/generate-from-material`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        material_id: materialId,
        teacher_id: teacherId,
        class_id: classId,
      }),
    }
  );

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.detail || "生成知识图谱失败");
  }

  return response.json();
}

/**
 * 获取知识图谱生成任务的状态
 */
export async function fetchGenerationStatus(taskId: string): Promise<{
  id: string;
  status: string;
  error_message: string | null;
  node_count: number;
  link_count: number;
  progress_percent: number;
}> {
  const response = await fetch(
    `${API_BASE_URL}/knowledge/generation-status/${taskId}`
  );

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.detail || "获取任务状态失败");
  }

  return response.json();
}

/**
 * 获取班级的所有知识图谱生成任务
 */
export async function fetchGenerationTasks(
  classId: string
): Promise<
  Array<{
    id: string;
    material_id: string;
    teacher_id: string;
    class_id: string;
    status: string;
    error_message: string | null;
    neo4j_graph_id: string | null;
    node_count: number;
    link_count: number;
    started_at: string | null;
    completed_at: string | null;
    created_at: string;
    updated_at: string;
    material_title: string | null;
    material_filename: string | null;
  }>
> {
  const response = await fetch(
    `${API_BASE_URL}/knowledge/generation-tasks/${classId}`
  );

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.detail || "获取生成任务列表失败");
  }

  return response.json();
}

/**
 * 获取知识图谱数据（节点和关系）
 */
export async function fetchKnowledgeGraphData(): Promise<KnowledgeGraphData> {
  const response = await fetch(`${API_BASE_URL}/knowledge/graph`);

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.detail || "获取知识图谱数据失败");
  }

  return response.json();
}

/**
 * 获取知识节点列表
 */
export async function fetchKnowledgeNodes(
  groupId?: number
): Promise<
  Array<{
    id: string;
    label: string;
    group: number;
    description: string | null;
  }>
> {
  const url = groupId
    ? `${API_BASE_URL}/knowledge/nodes?group_id=${groupId}`
    : `${API_BASE_URL}/knowledge/nodes`;

  const response = await fetch(url);

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.detail || "获取知识节点失败");
  }

  return response.json();
}

/**
 * 格式化文件大小
 */
export function formatFileSize(bytes: number): string {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
}

/**
 * 格式化日期时间
 */
export function formatDateTime(dateString: string): string {
  const date = new Date(dateString);
  return date.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * 从 Neo4j 同步知识图谱数据到 SQLite
 * 用于教师手动触发更新图谱数据
 */
export async function syncKnowledgeFromNeo4j(): Promise<{
  success: boolean;
  message: string;
  node_count: number;
  link_count: number;
  nodes_added: number;
  nodes_updated: number;
  links_added: number;
  links_updated: number;
}> {
  const response = await fetch(`${API_BASE_URL}/knowledge/sync-from-neo4j`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.detail || "从 Neo4j 同步知识图谱数据失败");
  }

  return response.json();
}

/**
 * 获取任务状态的中文显示
 */
export function getTaskStatusDisplay(status: string): {
  text: string;
  color: string;
} {
  const statusMap: Record<
    string,
    { text: string; color: string }
  > = {
    pending: { text: "等待中", color: "text-yellow-600 bg-yellow-50" },
    processing: { text: "生成中", color: "text-blue-600 bg-blue-50" },
    completed: { text: "已完成", color: "text-green-600 bg-green-50" },
    failed: { text: "失败", color: "text-red-600 bg-red-50" },
  };

  return statusMap[status] || { text: "未知", color: "text-gray-600 bg-gray-50" };
}

/**
 * 管理员将班级分配给教师
 */
export async function assignClassToTeacher(
  classId: string,
  teacherId: string
): Promise<void> {
  const response = await fetch(
    `${API_BASE_URL}/classes/${classId}/assign-teacher`,
    {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ teacher_id: teacherId }),
    }
  );

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.detail || "分配班级失败");
  }
}

/**
 * 为班级添加共同管理教师
 */
export async function addCoTeacher(
  classId: string,
  teacherId: string,
  addedBy: string
): Promise<void> {
  const response = await fetch(
    `${API_BASE_URL}/classes/${classId}/co-teachers`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ teacher_id: teacherId, added_by: addedBy }),
    }
  );
  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.detail || "添加共同管理教师失败");
  }
}

/**
 * 移除班级的共同管理教师
 */
export async function removeCoTeacher(
  classId: string,
  teacherId: string
): Promise<void> {
  const response = await fetch(
    `${API_BASE_URL}/classes/${classId}/co-teachers/${teacherId}`,
    {
      method: "DELETE",
    }
  );
  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.detail || "移除共同管理教师失败");
  }
}

/**
 * 获取班级的所有管理教师
 */
export async function fetchClassTeachers(
  classId: string
): Promise<
  Array<{
    id: string;
    name: string;
    email: string;
    avatar?: string;
    is_primary: boolean;
    added_at: string;
  }>
> {
  const response = await fetch(`${API_BASE_URL}/classes/${classId}/teachers`);
  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.detail || "获取班级教师列表失败");
  }
  return response.json();
}

/**
 * 修改用户密码
 */
export async function changePassword(
  email: string,
  oldPassword: string,
  newPassword: string
): Promise<{ message: string }> {
  const response = await fetch(`${API_BASE_URL}/auth/change-password`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      email,
      oldPassword,
      newPassword,
    }),
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.detail || "修改密码失败");
  }

  return response.json();
}

/**
 * 获取班级错题统计
 */
export async function fetchClassMistakes(classId: string): Promise<{
  mistakes: Array<{
    question_id: string;
    text: string;
    topic: string;
    difficulty: string;
    student_count: number;
    students: string[];
    sources: string[];
    latest_created_at: string | null;
  }>;
  total_mistake_count: number;
  unique_question_count: number;
}> {
  const response = await fetch(
    `${API_BASE_URL}/tests/class/${classId}/mistakes`
  );

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.detail || "获取班级错题统计失败");
  }

  return response.json();
}
