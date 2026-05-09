import subprocess
import multiprocessing
import sys
import time

# --- 配置区域 ---
# 前端目录名，如果是当前目录则写 "."
FRONTEND_DIR = "./frontend" 
# 后端启动路径
BACKEND_APP = "backend/app/main.py"
# ----------------

def run_backend():
    print("🚀 正在启动后端 (FastAPI)...")
    subprocess.run(["python", "-m", "backend.app.main"])

def run_frontend():
    print("🎨 正在启动前端 (React/TS)...")
    # 根据你使用的工具选择命令：npm run dev 或 yarn dev
    # shell=True 在 Windows 下非常重要
    subprocess.run(["npm", "run", "dev"], cwd=FRONTEND_DIR, shell=True)

if __name__ == "__main__":
    print("🌟 离散数学智能问答系统 - 全栈启动器")
    print("---------------------------------------")

    # 创建两个进程分别运行前后端
    p_backend = multiprocessing.Process(target=run_backend)
    p_frontend = multiprocessing.Process(target=run_frontend)

    try:
        p_backend.start()
        time.sleep(2)  # 稍微等待后端先启动
        p_frontend.start()

        # 保持主进程运行
        p_backend.join()
        p_frontend.join()
    except KeyboardInterrupt:
        print("\n🛑 正在停止所有服务...")
        p_backend.terminate()
        p_frontend.terminate()
        print("✅ 已安全退出")