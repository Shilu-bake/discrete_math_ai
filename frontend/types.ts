export type Role = "teacher" | "student" | "admin";

/** POST /api/auth/login 成功时的响应体（教师 / 学生字段略有不同） */
export type LoginApiUserData = {
  id: string;
  name: string;
  email: string;
  role: string;
  student_info?: {
    student_id?: string;
    class_id?: string;
    progress?: number;
    questions_asked?: number;
    practice_count?: number;
    accuracy?: number;
    [key: string]: unknown;
  };
  class_info?: {
    id?: string;
    name?: string;
    [key: string]: unknown;
  };
};

export interface User {
  id: string;
  name: string;
  email?: string;
  studentId?: string;
  classId?: string;
  className?: string;
  role: Role;
  avatar?: string;
}

export interface Student extends User {
  classId: string;
  progress: number; // 0-100
  questionsAsked: number;
  practiceCount: number;
  accuracy: number;
  lastLogin: string;
}

export interface ClassGroup {
  id: string;
  name: string;
  semester?: string;
  classCode?: string;
  studentCount: number;
  averageScore: number;
  inviteCode: string;
  students: Student[];
  isPrimaryTeacher?: boolean;
}

export interface KnowledgeNode {
  id: string;
  label: string;
  group: number;
  description?: string;
}

export interface KnowledgeLink {
  source: string;
  target: string;
  value: number;
}

export interface KnowledgeGraphData {
  nodes: KnowledgeNode[];
  links: KnowledgeLink[];
}

export interface Question {
  id: string;
  text: string;
  options: string[];
  correctIndex: number;
  topic: string;
}

export interface TeacherQuestion {
  id: string;
  studentId: string;
  studentName: string;
  studentAvatar?: string;
  text: string;
  timestamp: string;
  status: "pending" | "replied";
  reply?: string;
  replyTimestamp?: string;
}
