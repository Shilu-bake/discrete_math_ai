import React, { useState, useEffect } from "react";
import { Button } from "./Button";
import { Input } from "./Input";
import { LoginApiUserData, Role } from "../../types";
import {
  User,
  Lock,
  Mail,
  Building,
  Hash,
  Loader2,
  Shield,
  ShieldCheck,
  ShieldAlert,
  ShieldX,
  Sparkles,
  Waypoints
} from "lucide-react";
import { API_BASE } from "../config";

interface AuthProps {
  onLogin: (role: Role, userData: LoginApiUserData) => void;
}

export const Auth: React.FC<AuthProps> = ({ onLogin }) => {
  const [role, setRole] = useState<Role>("teacher");
  const [isRegister, setIsRegister] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  // 表单状态 (完全保留原有逻辑)
  const [formData, setFormData] = useState({
    email: "",
    password: "",
    name: "",
    teacherId: "",
    inviteCode: "",
    studentId: "",
  });

  // 密码强度状态 (完全保留原有逻辑)
  const [passwordStrength, setPasswordStrength] = useState<
    "weak" | "medium" | "strong"
  >("weak");

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: value,
    }));

    if (name === "password") {
      checkPasswordStrength(value);
    }
  };

  const checkPasswordStrength = (password: string) => {
    let strength = 0;
    if (password.length >= 8) strength++;
    if (/[A-Z]/.test(password)) strength++;
    if (/[a-z]/.test(password)) strength++;
    if (/[0-9]/.test(password)) strength++;
    if (/[^A-Za-z0-9]/.test(password)) strength++;

    if (strength < 3) {
      setPasswordStrength("weak");
    } else if (strength < 4) {
      setPasswordStrength("medium");
    } else {
      setPasswordStrength("strong");
    }
  };

  const validateForm = (): boolean => {
    setError("");

    if (role === "admin") {
      if (!formData.email || !formData.email.includes("@")) {
        setError("请输入有效的管理员邮箱");
        return false;
      }
      if (!formData.password || formData.password.length < 6) {
        setError("密码长度至少为6位");
        return false;
      }
      return true;
    }

    if (role === "teacher") {
      if (!formData.email || !formData.email.includes("@")) {
        setError("请输入有效的工作邮箱");
        return false;
      }
      if (isRegister && !formData.name) {
        setError("请输入姓名");
        return false;
      }
      if (!formData.password || formData.password.length < 8) {
        setError("密码长度至少为8位");
        return false;
      }
      if (isRegister && passwordStrength === "weak") {
        setError("密码强度不足，请使用更复杂的密码");
        return false;
      }
      if (isRegister && !formData.teacherId) {
        setError("请输入教师资格证编号");
        return false;
      }
    } else {
      if (isRegister) {
        if (!formData.inviteCode || formData.inviteCode.length !== 6) {
          setError("请输入6位邀请码");
          return false;
        }
        if (!formData.email || !formData.email.includes("@")) {
          setError("请输入有效的邮箱地址");
          return false;
        }
        if (!formData.name) {
          setError("请输入姓名");
          return false;
        }
        if (!formData.studentId) {
          setError("请输入学号");
          return false;
        }
        if (!formData.password || formData.password.length < 8) {
          setError("密码长度至少为8位");
          return false;
        }
        if (passwordStrength === "weak") {
          setError("密码强度不足，请使用更复杂的密码");
          return false;
        }
      } else {
        if (!formData.studentId) {
          setError("请输入学号或邮箱");
          return false;
        }
        if (!formData.password || formData.password.length < 8) {
          setError("密码长度至少为8位");
          return false;
        }
      }
    }
    return true;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!validateForm()) {
      return;
    }

    setLoading(true);

    try {
      if (isRegister) {
        const requestData = {
          role,
          email: formData.email,
          password: formData.password,
          name: formData.name,
          teacherId: formData.teacherId,
          inviteCode: formData.inviteCode,
          studentId: formData.studentId,
        };

        const response = await fetch(
          `${API_BASE}/api/auth/register`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify(requestData),
          },
        );

        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(errorText || "注册失败");
        }

        const data = await response.json();
        alert("注册成功，请登录");
        setIsRegister(false);
      } else {
        const requestData = {
          role,
          email: role === "teacher" || role === "admin" ? formData.email : formData.studentId,
          password: formData.password,
        };

        const response = await fetch(`${API_BASE}/api/auth/login`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(requestData),
        });

        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(errorText || "登录失败");
        }

        const data = (await response.json()) as LoginApiUserData;
        onLogin(role, data);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "网络错误，请重试");
    } finally {
      setLoading(false);
    }
  };

  const getPasswordStrengthIndicator = () => {
    switch (passwordStrength) {
      case "weak":
        return (
          <div className="flex items-center text-[#FF6B8B] text-xs font-math font-bold">
            <ShieldX className="w-3 h-3 mr-1" /> 弱 [ ¬P ]
          </div>
        );
      case "medium":
        return (
          <div className="flex items-center text-[#FF7A45] text-xs font-math font-bold">
            <ShieldAlert className="w-3 h-3 mr-1" /> 中 [ P ∨ Q ]
          </div>
        );
      case "strong":
        return (
          <div className="flex items-center text-[#00C9A7] text-xs font-math font-bold">
            <ShieldCheck className="w-3 h-3 mr-1" /> 强 [ ∀x P(x) ]
          </div>
        );
      default:
        return null;
    }
  };

  // 根据角色动态获取主题渐变
  const getRoleGradient = () => {
    if (role === "teacher") return "from-[#00C9A7] to-[#2B5BFF]"; // 薄荷绿到电子蓝
    if (role === "admin") return "from-[#FF7A45] to-[#FFD93D]";   // 活力橙到柠檬黄
    return "from-[#2B5BFF] to-[#FF6B8B]";                         // 电子蓝到珊瑚粉
  };

  return (
    <>
      <style>{`
        /* 导入几何体与数学等宽字体 */
        @import url('https://fonts.googleapis.com/css2?family=Fira+Code:wght@400;600&family=Plus+Jakarta+Sans:wght@400;600;700;800&display=swap');

        .font-geometric { font-family: 'Plus Jakarta Sans', sans-serif; }
        .font-math { font-family: 'Fira Code', monospace; }

        /* 数学精灵漂浮动效 */
        @keyframes float-sprite {
          0% { transform: translateY(0) translateX(0) rotate(0deg); opacity: 0.4; }
          33% { transform: translateY(-20px) translateX(10px) rotate(5deg); opacity: 0.8; }
          66% { transform: translateY(-10px) translateX(-15px) rotate(-5deg); opacity: 0.6; }
          100% { transform: translateY(0) translateX(0) rotate(0deg); opacity: 0.4; }
        }
        .sprite { animation: float-sprite 12s ease-in-out infinite; }

        /* 文氏图缓慢交叠 */
        @keyframes venn-dance {
          0%, 100% { transform: scale(1) translate(0, 0); }
          50% { transform: scale(1.05) translate(10px, -10px); }
        }
        
        /* 动态虚线连线流动 */
        @keyframes dash-flow {
          to { stroke-dashoffset: -20; }
        }

        /* 进场轻上浮 */
        @keyframes pop-up {
          from { opacity: 0; transform: translateY(20px) scale(0.98); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        .animate-pop-up { animation: pop-up 0.6s cubic-bezier(0.16, 1, 0.3, 1) forwards; }

        /* 网格微光扫过 */
        @keyframes light-sweep {
          0% { background-position: 200% center; }
          100% { background-position: -200% center; }
        }

        /* 覆写表单元素样式：明亮、圆润、科技感 */
        .lively-tech-form input {
          background: rgba(255, 255, 255, 0.9) !important;
          border: 1.5px solid #E2E8F0 !important;
          color: #1E293B !important;
          border-radius: 12px !important;
          font-family: 'Plus Jakarta Sans', sans-serif !important;
          /* 修复重叠问题：上下右边距正常，左边距留出2.8rem给图标 */
          padding: 0.6rem 1rem !important;
          padding-left: 2.8rem !important; 
          transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1) !important;
        }
        .lively-tech-form input:focus {
          border-color: #2B5BFF !important;
          box-shadow: 0 0 0 4px rgba(43, 91, 255, 0.15) !important;
          transform: translateY(-1px);
        }
        .lively-tech-form label {
          color: #5B6B8F !important;
          font-family: 'Plus Jakarta Sans', sans-serif !important;
          font-weight: 600 !important;
          font-size: 0.85rem !important;
        }
        .lively-tech-form .lucide {
          color: #2B5BFF !important;
        }
        
        /* 核心提交按钮覆写 */
        .lively-btn {
          border: none !important;
          border-radius: 12px !important;
          font-family: 'Plus Jakarta Sans', sans-serif !important;
          font-weight: 700 !important;
          letter-spacing: 0.05em !important;
          text-transform: uppercase !important;
          transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1) !important;
          position: relative;
          overflow: hidden;
        }
        .lively-btn:hover:not(:disabled) {
          transform: translateY(-3px) scale(1.01) !important;
        }
        .lively-btn:active:not(:disabled) {
          transform: translateY(1px) scale(0.98) !important;
        }
        .lively-btn::after {
          content: '';
          position: absolute;
          top: 0; left: -100%; width: 50%; height: 100%;
          background: linear-gradient(90deg, transparent, rgba(255,255,255,0.3), transparent);
          transform: skewX(-20deg);
          transition: 0.5s;
        }
        .lively-btn:hover::after {
          left: 150%;
          transition: 0.7s ease-in-out;
        }
      `}</style>

      <div className="min-h-screen bg-[#F0F4FC] flex items-center justify-center p-4 relative overflow-hidden font-geometric text-[#1E293B]">

        {/* 背景层：浅网格与数学精灵 */}
        <div className="absolute inset-0 z-0 pointer-events-none">
          {/* 浅蓝色科幻网格 */}
          <div className="absolute inset-0 bg-[linear-gradient(to_right,#2B5BFF08_1px,transparent_1px),linear-gradient(to_bottom,#2B5BFF08_1px,transparent_1px)] bg-[size:3rem_3rem][mask-image:radial-gradient(ellipse_80%_80%_at_50%_50%,#000_30%,transparent_100%)]"></div>

          {/* 漂浮的数学符号精灵 */}
          <div className="absolute top-[15%] left-[8%] text-4xl font-math font-bold text-transparent bg-clip-text bg-gradient-to-br from-[#2B5BFF] to-[#00C9A7] sprite" style={{ animationDelay: '0s' }}>∀x</div>
          <div className="absolute bottom-[20%] left-[12%] text-5xl font-math font-bold text-transparent bg-clip-text bg-gradient-to-br from-[#FF7A45] to-[#FFD93D] sprite" style={{ animationDelay: '-3s' }}>∃y ∈ A</div>
          <div className="absolute top-[25%] right-[10%] text-6xl font-math font-bold text-transparent bg-clip-text bg-gradient-to-br from-[#FF6B8B] to-[#FF7A45] sprite" style={{ animationDelay: '-7s' }}>∪</div>
          <div className="absolute bottom-[15%] right-[15%] text-4xl font-math font-bold text-transparent bg-clip-text bg-gradient-to-br from-[#00C9A7] to-[#2B5BFF] sprite" style={{ animationDelay: '-5s' }}>A ∩ B</div>
          <div className="absolute top-[50%] left-[50%] text-7xl font-math font-bold text-[#2B5BFF]/5 sprite" style={{ animationDelay: '-2s' }}>∑</div>
        </div>

        {/* 核心容器：白玻璃拟态卡片 */}
        <div className="relative z-10 w-full max-w-[1000px] bg-white/70 backdrop-blur-xl border border-white rounded-[2rem] shadow-[0_20px_60px_-15px_rgba(43,91,255,0.15)] overflow-hidden flex flex-col md:flex-row min-h-[620px] animate-pop-up">

          {/* 左侧：活力图形展示区 */}
          <div className="w-full md:w-5/12 bg-gradient-to-br from-[#F8FAFF] to-[#EBF0FA] p-10 flex flex-col justify-between relative overflow-hidden border-r border-white/60">

            {/* 动态文氏图与节点连线 (SVG + DIV) */}
            <div className="absolute top-[-10%] right-[-10%] w-[120%] h-[120%] pointer-events-none opacity-60">
              {/* 文氏图光晕 */}
              <div className="absolute top-[10%] left-[10%] w-48 h-48 bg-[#2B5BFF]/30 rounded-full filter blur-[20px] mix-blend-multiply" style={{ animation: 'venn-dance 8s infinite alternate' }}></div>
              <div className="absolute top-[30%] left-[40%] w-56 h-56 bg-[#00C9A7]/30 rounded-full filter blur-[20px] mix-blend-multiply" style={{ animation: 'venn-dance 10s infinite alternate-reverse' }}></div>
              <div className="absolute top-[50%] left-[20%] w-40 h-40 bg-[#FF7A45]/30 rounded-full filter blur-[20px] mix-blend-multiply" style={{ animation: 'venn-dance 9s infinite alternate' }}></div>

              {/* 活泼的图论连线 */}
              <svg className="absolute inset-0 w-full h-full" xmlns="http://www.w3.org/2000/svg">
                <g stroke="#2B5BFF" strokeWidth="2" strokeDasharray="6 6" fill="none" style={{ animation: 'dash-flow 1s linear infinite' }} opacity="0.4">
                  <path d="M 80 150 Q 150 100 220 180 T 320 250" />
                  <path d="M 120 300 Q 200 350 250 250" />
                </g>
                <g stroke="#FFF" strokeWidth="3">
                  <circle cx="80" cy="150" r="8" fill="#FF7A45" />
                  <circle cx="220" cy="180" r="10" fill="#2B5BFF" />
                  <circle cx="320" cy="250" r="7" fill="#FFD93D" />
                  <circle cx="120" cy="300" r="9" fill="#00C9A7" />
                  <circle cx="250" cy="250" r="6" fill="#FF6B8B" />
                </g>
              </svg>
            </div>

            <div className="relative z-10">
              <div className="flex items-center gap-3 mb-6">
                <div className="w-12 h-12 bg-white rounded-2xl shadow-[0_8px_16px_-4px_rgba(43,91,255,0.2)] flex items-center justify-center border border-[#2B5BFF]/10">
                  <Sparkles className="w-6 h-6 text-[#2B5BFF]" />
                </div>
                <h1 className="text-2xl font-extrabold tracking-tight text-[#1E293B] leading-tight">
                  Discrete Math <br />
                  <span className="text-transparent bg-clip-text bg-gradient-to-r from-[#2B5BFF] to-[#00C9A7]">
                    Intelligent Lab
                  </span>
                </h1>
              </div>
              <p className="text-[#5B6B8F] text-sm font-medium">
                Make Logic Alive. 让枯燥的逻辑生动起来。
              </p>
            </div>

            <div className="relative z-10 space-y-8 my-auto bg-white/40 p-6 rounded-3xl backdrop-blur-md border border-white/80 shadow-sm">
              <div className="space-y-2 group">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-[#2B5BFF]/10 rounded-lg text-[#2B5BFF]">
                    <Waypoints className="w-5 h-5" />
                  </div>
                  <h2 className="text-lg font-bold text-[#1E293B]">可视化拓扑图谱</h2>
                </div>
                <p className="text-sm text-[#5B6B8F] pl-12">
                  动态渲染点边关系，轻松掌握同构、欧拉图与复杂网络结构。
                </p>
              </div>
              <div className="space-y-2 group">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-[#FF7A45]/10 rounded-lg text-[#FF7A45]">
                    <ShieldCheck className="w-5 h-5" />
                  </div>
                  <h2 className="text-lg font-bold text-[#1E293B]">交互式真值矩阵</h2>
                </div>
                <p className="text-sm text-[#5B6B8F] pl-12">
                  告别死记硬背，AI 实时推演逻辑等值式，伴随式解答难题。
                </p>
              </div>
            </div>
          </div>

          {/* 右侧：表单区 */}
          <div className="w-full md:w-7/12 p-8 md:p-12 flex flex-col justify-center lively-tech-form relative bg-white/50">

            {/* 角色切换 Tabs */}
            <div className="flex items-center justify-center gap-4 mb-8 bg-[#F0F4FC] p-1.5 rounded-2xl w-max mx-auto border border-white shadow-inner">
              {[
                { id: "teacher", label: "教师端", color: "text-[#00C9A7]", bg: "bg-white shadow-[0_2px_8px_rgba(0,201,167,0.2)] border border-[#00C9A7]/20" },
                { id: "student", label: "学生端", color: "text-[#2B5BFF]", bg: "bg-white shadow-[0_2px_8px_rgba(43,91,255,0.2)] border border-[#2B5BFF]/20" },
                { id: "admin", label: "管理员", color: "text-[#FF7A45]", bg: "bg-white shadow-[0_2px_8px_rgba(255,122,69,0.2)] border border-[#FF7A45]/20" }
              ].map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => { setRole(tab.id as Role); setError(""); }}
                  className={`px-5 py-2 text-sm font-bold rounded-xl transition-all duration-300 ${role === tab.id ? `${tab.color} ${tab.bg} scale-105` : "text-[#5B6B8F] hover:text-[#1E293B] hover:bg-white/50"
                    }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="mb-8">
              <h2 className="text-3xl font-extrabold text-[#1E293B] text-center tracking-tight">
                {isRegister
                  ? `构建${role === "teacher" ? "导师" : role === "admin" ? "系统" : "学生"}节点`
                  : `接入${role === "teacher" ? "导师" : role === "admin" ? "控制" : "学习"}网络`}
              </h2>
              {!isRegister && (
                <p className="text-center text-[#5B6B8F] text-sm mt-2 font-math">
                  f(x) = {role === "teacher" ? "School_Mail" : role === "admin" ? "Root_Auth" : "Student_ID"} → System
                </p>
              )}
              {error && (
                <div className="mt-4 px-4 py-3 bg-[#FF6B8B]/10 border border-[#FF6B8B]/30 rounded-xl flex items-center justify-center gap-2 animate-pop-up">
                  <ShieldAlert className="w-5 h-5 text-[#FF6B8B]" />
                  <p className="text-[#FF6B8B] text-sm font-bold">{error}</p>
                </div>
              )}
            </div>

            <form onSubmit={handleSubmit} className="space-y-4 max-w-sm mx-auto w-full relative z-10">
              {role === "teacher" ? (
                <>
                  <Input type="email" name="email" label="工作邮箱" placeholder="teacher@school.edu" icon={<Mail className="w-4 h-4" />} value={formData.email} onChange={handleInputChange} />
                  {isRegister && <Input type="text" name="name" label="姓名" placeholder="真实姓名" icon={<User className="w-4 h-4" />} value={formData.name} onChange={handleInputChange} />}
                  <div className="space-y-1">
                    <Input type="password" name="password" label="安全口令" placeholder="••••••••" icon={<Lock className="w-4 h-4" />} value={formData.password} onChange={handleInputChange} />
                    {isRegister && formData.password && (
                      <div className="flex justify-between items-center bg-[#F8FAFF] px-3 py-2 rounded-lg border border-[#E2E8F0] mt-2 animate-pop-up">
                        <div className="text-[10px] text-[#5B6B8F] font-math">≥8位, 包含A-Z,a-z,0-9,特殊字符</div>
                        {getPasswordStrengthIndicator()}
                      </div>
                    )}
                  </div>
                  {isRegister && <Input type="text" name="teacherId" label="教师资格凭证" placeholder="验证身份序列" icon={<Building className="w-4 h-4" />} value={formData.teacherId} onChange={handleInputChange} />}
                </>
              ) : role === "admin" ? (
                <>
                  <Input type="email" name="email" label="Root 邮箱" placeholder="admin@school.edu" icon={<Mail className="w-4 h-4" />} value={formData.email} onChange={handleInputChange} />
                  <div className="space-y-1">
                    <Input type="password" name="password" label="Root 口令" placeholder="••••••••" icon={<Lock className="w-4 h-4" />} value={formData.password} onChange={handleInputChange} />
                  </div>
                </>
              ) : (
                <>
                  <Input type="text" name={isRegister ? "inviteCode" : "studentId"} label={isRegister ? "入网邀请码" : "学号 / 邮箱"} placeholder={isRegister ? "6位字母数字组合" : "20230001"} icon={isRegister ? <Hash className="w-4 h-4" /> : <User className="w-4 h-4" />} value={isRegister ? formData.inviteCode : formData.studentId} onChange={handleInputChange} />
                  {isRegister && (
                    <>
                      <Input type="email" name="email" label="关联邮箱" placeholder="student@school.edu" icon={<Mail className="w-4 h-4" />} value={formData.email} onChange={handleInputChange} />
                      <Input type="text" name="studentId" label="学号" placeholder="20230001" icon={<Hash className="w-4 h-4" />} value={formData.studentId} onChange={handleInputChange} />
                    </>
                  )}
                  {!isRegister && <Input type="password" name="password" label="安全口令" placeholder="••••••••" icon={<Lock className="w-4 h-4" />} value={formData.password} onChange={handleInputChange} />}
                  {isRegister && (
                    <>
                      <Input type="text" name="name" label="姓名" placeholder="真实姓名" icon={<User className="w-4 h-4" />} value={formData.name} onChange={handleInputChange} />
                      <div className="space-y-1">
                        <Input type="password" name="password" label="设置安全口令" placeholder="••••••••" icon={<Lock className="w-4 h-4" />} value={formData.password} onChange={handleInputChange} />
                        {formData.password && (
                          <div className="flex justify-between items-center bg-[#F8FAFF] px-3 py-2 rounded-lg border border-[#E2E8F0] mt-2 animate-pop-up">
                            <div className="text-[10px] text-[#5B6B8F] font-math">≥8位, 包含A-Z,a-z,0-9,特殊字符</div>
                            {getPasswordStrengthIndicator()}
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </>
              )}

              {!isRegister && (
                <div className="flex items-center justify-between text-xs mt-2">
                  <label className="flex items-center gap-1.5 text-[#5B6B8F] cursor-pointer hover:text-[#2B5BFF] transition-colors font-medium">
                    <input type="checkbox" className="rounded-md border-[#CBD5E1] text-[#2B5BFF] focus:ring-[#2B5BFF] focus:ring-offset-0 transition-all w-4 h-4" />
                    保持连接态
                  </label>
                  <a href="#" className="text-[#2B5BFF] font-semibold hover:underline decoration-2 underline-offset-4">
                    重置口令?
                  </a>
                </div>
              )}

              <Button
                type="submit"
                fullWidth
                size="lg"
                className={`lively-btn mt-6 bg-gradient-to-r ${getRoleGradient()} text-white shadow-[0_10px_20px_-10px_rgba(0,0,0,0.2)]`}
                disabled={loading}
              >
                {loading ? (
                  <span className="flex items-center justify-center gap-2">
                    <Loader2 className="w-5 h-5 animate-spin" />
                    COMPUTING...
                  </span>
                ) : isRegister ? (
                  "INITIATE REGISTRATION"
                ) : (
                  "ESTABLISH CONNECTION"
                )}
              </Button>

              {role !== "admin" && (
                <div className="text-center mt-6 pt-5 border-t border-[#E2E8F0]">
                  <span className="text-[13px] text-[#5B6B8F] font-medium">
                    {isRegister ? "已有系统凭据? " : "尚未建立拓扑节点? "}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setIsRegister(!isRegister);
                      setError("");
                      setPasswordStrength("weak");
                    }}
                    className="text-[14px] font-extrabold text-[#1E293B] hover:text-[#2B5BFF] transition-colors underline decoration-2 underline-offset-4 decoration-[#2B5BFF]/30 hover:decoration-[#2B5BFF]"
                  >
                    {isRegister
                      ? "直接登入"
                      : role === "teacher"
                        ? "申请导师权限"
                        : "激活学生网络"}
                  </button>
                </div>
              )}
            </form>
          </div>
        </div>
      </div>
    </>
  );
};