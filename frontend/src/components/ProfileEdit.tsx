import React, { useState, useEffect } from "react";
import { Button } from "./Button";
import { Input } from "./Input";
import {
  User,
  Mail,
  Camera,
  Save,
  X,
  Loader2,
  CheckCircle,
} from "lucide-react";
import { buildAvatarSvgDataUrl } from "../utils/avatar";
import { API_BASE } from "../config";

interface ProfileEditProps {
  user: any;
  role: "teacher" | "student";
  onSave: (updatedUser: any) => void;
  onCancel: () => void;
}

export const ProfileEdit: React.FC<ProfileEditProps> = ({
  user,
  role,
  onSave,
  onCancel,
}) => {
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    avatar: "",
    studentId: "",
  });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    // 初始化表单数据
    setFormData({
      name: user.name || "",
      email: user.email || "",
      avatar: user.avatar || "",
      studentId: user.studentId || user.student_info?.student_id || "",
    });
  }, [user]);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: value,
    }));
    setError("");
    setSuccess(false);
  };

  const validateForm = (): boolean => {
    if (!formData.name.trim()) {
      setError("请输入姓名");
      return false;
    }
    if (role === "student" && !formData.studentId.trim()) {
      setError("请输入学号");
      return false;
    }
    return true;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!validateForm()) {
      return;
    }

    setSaving(true);
    setError("");

    try {
      const requestData: any = {
        name: formData.name,
        avatar: formData.avatar,
      };

      if (role === "student") {
        requestData.student_info = {
          student_id: formData.studentId,
        };
      }

      const response = await fetch(
        `${API_BASE}/api/users/me/${user.email}`,
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(requestData),
        },
      );

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(errorText || "更新失败");
      }

      const updatedUser = await response.json();
      setSuccess(true);

      // 延迟后调用onSave
      setTimeout(() => {
        onSave(updatedUser);
      }, 1000);
    } catch (err) {
      console.error("更新错误:", err);
      setError(err instanceof Error ? err.message : "更新失败，请重试");
    } finally {
      setSaving(false);
    }
  };

  const handleAvatarChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const url = e.target.value;
    setFormData((prev) => ({
      ...prev,
      avatar: url,
    }));
  };

  return (
    <div className="bg-white rounded-2xl shadow-lg border border-gray-200 overflow-hidden">
      {/* Header */}
      <div className="bg-gradient-to-r from-blue-600 to-blue-700 px-6 py-4 flex justify-between items-center">
        <h2 className="text-xl font-bold text-white flex items-center gap-2">
          <User className="w-5 h-5" />
          编辑个人资料
        </h2>
        <button
          onClick={onCancel}
          className="text-white/80 hover:text-white transition-colors"
        >
          <X className="w-6 h-6" />
        </button>
      </div>

      {/* Form */}
      <form onSubmit={handleSubmit} className="p-6 space-y-6">
        {/* Avatar Preview */}
        <div className="flex flex-col items-center gap-4">
          <div className="relative">
            <img
              src={
                formData.avatar ||
                buildAvatarSvgDataUrl({
                  name: formData.name || "用户",
                  seed: `${user.id || ""}:${user.email || ""}`,
                  size: 256,
                })
              }
              alt="Avatar"
              className="w-24 h-24 rounded-full object-cover border-4 border-gray-100"
            />
            <div className="absolute bottom-0 right-0 bg-blue-600 text-white p-2 rounded-full">
              <Camera className="w-4 h-4" />
            </div>
          </div>
          <div className="w-full max-w-sm">
            <Input
              type="text"
              name="avatar"
              label="头像URL"
              placeholder="https://example.com/avatar.jpg"
              value={formData.avatar}
              onChange={handleAvatarChange}
              icon={<Camera className="w-4 h-4" />}
            />
          </div>
        </div>

        {/* Name */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Input
            type="text"
            name="name"
            label="姓名"
            placeholder="请输入姓名"
            value={formData.name}
            onChange={handleInputChange}
            icon={<User className="w-4 h-4" />}
          />

          {/* Email (Read-only) */}
          <div className="space-y-1">
            <label className="text-sm font-medium text-gray-700 flex items-center gap-1">
              <Mail className="w-4 h-4" />
              邮箱
            </label>
            <input
              type="email"
              value={formData.email}
              disabled
              className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-gray-50 text-gray-500 cursor-not-allowed"
            />
            <p className="text-xs text-gray-400">邮箱不可修改</p>
          </div>
        </div>

        {/* Student ID (for students) */}
        {role === "student" && (
          <Input
            type="text"
            name="studentId"
            label="学号"
            placeholder="请输入学号"
            value={formData.studentId}
            onChange={handleInputChange}
            icon={<User className="w-4 h-4" />}
          />
        )}

        {/* Error Message */}
        {error && (
          <div className="bg-red-50 border border-red-200 text-red-600 px-4 py-3 rounded-lg text-sm">
            {error}
          </div>
        )}

        {/* Success Message */}
        {success && (
          <div className="bg-green-50 border border-green-200 text-green-600 px-4 py-3 rounded-lg text-sm flex items-center gap-2">
            <CheckCircle className="w-4 h-4" />
            个人资料更新成功！
          </div>
        )}

        {/* Buttons */}
        <div className="flex gap-4 pt-4">
          <Button
            type="button"
            variant="outline"
            className="flex-1"
            onClick={onCancel}
            disabled={saving}
          >
            取消
          </Button>
          <Button
            type="submit"
            className="flex-1 bg-blue-600 hover:bg-blue-700"
            disabled={saving}
          >
            {saving ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                保存中...
              </>
            ) : (
              <>
                <Save className="w-4 h-4 mr-2" />
                保存
              </>
            )}
          </Button>
        </div>
      </form>
    </div>
  );
};
