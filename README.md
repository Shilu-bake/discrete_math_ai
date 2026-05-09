# 离散数学 AI 助教

面向离散数学课程的教学辅助系统：支持管理员、教师、学生多角色；集成练习、测试、课件与 **DeepSeek** 智能问答；可选 **RAG + LightRAG + Neo4j** 知识图谱增强检索。

## 功能概览

- **角色与班级**：管理员、教师、学生；班级与学生管理
- **教学资源**：课件上传、公告、教师答疑
- **学习与测评**：题库、练习进度、限时测试、问答与对话历史
- **AI 助手**：基于 DeepSeek（支持流式输出与模型路由）；可结合知识图谱与 RAG 检索课程材料

## 技术栈

| 层级 | 技术 |
|------|------|
| 后端 | Python 3.11+、FastAPI、Uvicorn、SQLite、httpx |
| 前端 | React 19、TypeScript、Vite 6、KaTeX、Recharts |
| AI / RAG | DeepSeek API、OpenAI 兼容接口（如阿里云百炼）、LightRAG、可选 MinerU 等 PDF 解析 |
| 图数据库 | Neo4j（知识图谱存储，可选） |

## 仓库结构（节选）

```
├── backend/app/          # FastAPI 应用与路由
│   ├── core/             # 配置、数据模型、Schema
│   ├── routers/          # API 模块
│   ├── data/             # SQLite 外：RAG 工作目录与解析产物（体积可能较大）
│   └── pipe_rag_anything/  # RAG 流水线
├── frontend/             # Vite + React 前端
├── data/                 # 默认 SQLite 数据库 discrete_math.db（运行后生成）
├── requirements.txt      # Python 依赖
├── run.py                # 可选：同时拉起前后端（见下文说明）
└── .env.example          # 根目录环境变量模板（请复制为 .env，勿提交密钥）
```

## 环境要求

- **Python** 3.11（推荐，见 `requirements.txt` 注释）
- **Node.js** 18+（用于前端）
- **Neo4j**（仅在启用图存储 / 完整 RAG 图谱能力时需要）

## 快速开始

### 1. 克隆与 Python 依赖

```bash
cd discrete_math_ai
python -m venv .venv
# Windows
.venv\Scripts\activate
# macOS / Linux
# source .venv/bin/activate

pip install -r requirements.txt
```

RAG 相关依赖（LightRAG、MinerU 等）体积与系统要求较高，若仅使用基础 API 与对话功能，可按需分步安装或注释 `requirements.txt` 中相关行。

### 2. 环境变量（根目录 `.env`）

后端从**项目根目录**读取 `.env`（与 `backend/app/core/config.py` 中配置一致）。

```bash
copy .env.example .env
# 或: cp .env.example .env
```

编辑 `.env`，至少配置：

- `DEEPSEEK_API_KEY`：AI 对话与路由
- `ADMIN_EMAIL` / `ADMIN_PASSWORD`：初始管理员（启动时写入数据库逻辑见 `main.py`）
- 若使用 RAG：`OPENAI_API_KEY`、`OPENAI_BASE_URL`（或官方 OpenAI）、以及 `RAG_*`、`NEO4J_*` 等

更完整的说明见 `backend/.env.example`。**切勿将真实 `.env` 提交到 Git**；仅提交 `.env.example` 一类模板。

### 3. 启动后端

在**项目根目录**下：

```bash
cd backend
python -m app.main
```

默认监听 `http://127.0.0.1:8000`。健康检查：`http://127.0.0.1:8000/health`。

也可使用 Uvicorn（便于热重载）：

```bash
cd backend
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

### 4. 启动前端

```bash
cd frontend
npm install
copy .env.example .env
# 编辑 .env：设置 VITE_API_BASE_URL 为后端地址，例如 http://127.0.0.1:8000
npm run dev
```

开发服务器默认 `http://localhost:3000`（见 `vite.config.ts`）。局域网访问时请将 `VITE_API_BASE_URL` 设为浏览器可访问的后端 IP，并视情况设置 `FRONTEND_DEV_HOST`。

### 5. 可选：根目录 `run.py` 一键启动

```bash
python run.py
```

该脚本会并行启动后端与前端。若后端启动命令与你的 Python 包路径不一致，请优先使用上文「分别启动后端 / 前端」的方式。

### 6. 前端生产构建

```bash
cd frontend
npm run build
```

产物在 `frontend/dist/`。部署时需将 `VITE_API_BASE_URL` 指到生产环境 API。

## 前端与 Gemini（可选）

`vite.config.ts` 会将环境变量中的 `GEMINI_API_KEY` 注入构建。若功能使用到 Google Gemini，可在 **`frontend/.env`**（或 Vite 加载的环境目录）中配置；**不要**把密钥写进源码或提交到仓库。

## 安全提示

- 根目录 `.env`、本地数据库、RAG 生成的大文件可能含隐私或版权材料，上传 GitHub 前请检查 `.gitignore`，并轮换已泄露的 API Key 与数据库密码。
- 默认 CORS 较宽松，生产环境建议收紧 `allow_origins` 并使用 HTTPS。

## 许可证

若对外开源，请在本仓库补充 `LICENSE` 并写明第三方课件与数据的再分发限制。
