import React, { useState } from "react";
import { Auth } from "./components/Auth";
import { TeacherDashboard } from "./pages/TeacherDashboard";
import { StudentDashboard } from "./pages/StudentDashboard";
import { AdminDashboard } from "./pages/AdminDashboard";
import { LoginApiUserData, Role, User, Student } from "../types";
import { buildAvatarSvgDataUrl } from "./utils/avatar";

const App: React.FC = () => {
  const [user, setUser] = useState<User | null>(null);

  const handleLogin = (role: Role, userData: LoginApiUserData) => {
    const seed = `${userData.id || ""}:${userData.email || ""}`;
    const avatar = buildAvatarSvgDataUrl({ name: userData.name || "用户", seed });
    if (role === "teacher") {
      setUser({
        id: userData.id,
        name: userData.name,
        email: userData.email,
        role: "teacher",
        avatar,
      });
    } else if (role === "admin") {
      setUser({
        id: userData.id,
        name: userData.name,
        email: userData.email,
        role: "admin",
        avatar,
      });
    } else {
      setUser({
        id: userData.id,
        name: userData.name,
        email: userData.email,
        role: "student",
        avatar,
        studentId: userData.student_info?.student_id,
        classId: userData.class_info?.id,
        className: userData.class_info?.name,
      });
    }
  };

  const handleLogout = () => {
    setUser(null);
  };

  if (!user) {
    return <Auth onLogin={handleLogin} />;
  }

  return (
    <>
      {user.role === "teacher" ? (
        <TeacherDashboard user={user} onLogout={handleLogout} />
      ) : user.role === "admin" ? (
        <AdminDashboard user={user} onLogout={handleLogout} />
      ) : (
        <StudentDashboard user={user as Student} onLogout={handleLogout} />
      )}
    </>
  );
};

export default App;
