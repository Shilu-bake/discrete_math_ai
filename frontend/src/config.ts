/**
 * 后端 API 根地址（不含路径，无尾部斜杠）。
 * 在 frontend/.env 中设置 VITE_API_BASE_URL，例如 http://localhost:8000
 */
const raw = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8000";
export const API_BASE = raw.replace(/\/+$/, "");
