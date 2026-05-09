import { ClassGroup, KnowledgeGraphData, Question, Student, TeacherQuestion } from '../../types';

export const MOCK_STUDENTS_CLASS_1: Student[] = [
  {
    id: 's1',
    name: '张三',
    studentId: '2023001',
    role: 'student',
    classId: 'c1',
    progress: 78,
    questionsAsked: 15,
    practiceCount: 120,
    accuracy: 78,
    lastLogin: '今天',
    avatar: 'https://picsum.photos/200/200?random=1'
  },
  {
    id: 's2',
    name: '李四',
    studentId: '2023002',
    role: 'student',
    classId: 'c1',
    progress: 45,
    questionsAsked: 8,
    practiceCount: 50,
    accuracy: 62,
    lastLogin: '昨天',
    avatar: 'https://picsum.photos/200/200?random=2'
  }
];

export const MOCK_CLASSES: ClassGroup[] = [
  {
    id: 'c1',
    name: '离散数学一班',
    studentCount: 24,
    averageScore: 85,
    inviteCode: 'A3B9C',
    students: MOCK_STUDENTS_CLASS_1
  },
  {
    id: 'c2',
    name: '离散数学二班',
    studentCount: 20,
    averageScore: 82,
    inviteCode: 'D4E5F',
    students: []
  }
];

export const GRAPH_DATA: KnowledgeGraphData = {
  nodes: [
    { id: '1', label: '集合论', group: 1, description: '数学的基础，研究集合的性质。' },
    { id: '2', label: '关系', group: 1, description: '集合元素之间的联系。' },
    { id: '3', label: '函数', group: 1, description: '特殊的二元关系。' },
    { id: '4', label: '图论', group: 2, description: '研究图的数学理论。' },
    { id: '5', label: '逻辑', group: 3, description: '推理的规则。' },
    { id: '6', label: '代数结构', group: 4, description: '带有运算的集合。' },
    { id: '7', label: '欧拉图', group: 2, description: '包含经过所有边恰好一次的回路。' },
    { id: '8', label: '哈密顿图', group: 2, description: '包含经过所有顶点恰好一次的回路。' },
  ],
  links: [
    { source: '1', target: '2', value: 1 },
    { source: '2', target: '3', value: 1 },
    { source: '2', target: '4', value: 1 },
    { source: '1', target: '5', value: 1 },
    { source: '4', target: '7', value: 1 },
    { source: '4', target: '8', value: 1 },
    { source: '1', target: '6', value: 1 },
  ]
};

export const MOCK_QUESTIONS: Question[] = [
  {
    id: 'q1',
    topic: '集合论',
    text: '设 A = {1, 2}, B = {2, 3}，求 A ∪ B。',
    options: ['{1, 2}', '{2, 3}', '{1, 2, 3}', '{ }'],
    correctIndex: 2
  },
  {
    id: 'q2',
    topic: '逻辑',
    text: 'P → Q 等价于：',
    options: ['¬P ∨ Q', 'P ∧ ¬Q', '¬P ∧ Q', 'P ∨ Q'],
    correctIndex: 0
  },
  {
    id: 'q3',
    topic: '图论',
    text: '一个有 n 个顶点的完全图 Kn 的边数是：',
    options: ['n', 'n(n-1)', 'n(n-1)/2', '2n'],
    correctIndex: 2
  }
];

export const MOCK_TEACHER_QUESTIONS: TeacherQuestion[] = [
  {
    id: 'tq1',
    studentId: 's1',
    studentName: '张三',
    studentAvatar: 'https://picsum.photos/200/200?random=1',
    text: '老师，请问期末考试的范围包括“格与布尔代数”吗？我看教学大纲上好像写得比较简略。',
    timestamp: '2小时前',
    status: 'pending'
  },
  {
    id: 'tq2',
    studentId: 's2',
    studentName: '李四',
    studentAvatar: 'https://picsum.photos/200/200?random=2',
    text: '关于图论中欧拉回路的判定条件，我有点混淆，通过每个顶点的度数都是偶数这个条件是充分必要条件吗？',
    timestamp: '昨天',
    status: 'replied',
    reply: '是的，李四同学。对于连通图来说，所有顶点的度数为偶数是该图存在欧拉回路的充分必要条件。建议你复习一下定理 7.1。',
    replyTimestamp: '昨天 14:30'
  }
];
