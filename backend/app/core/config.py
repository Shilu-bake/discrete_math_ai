from pydantic_settings import BaseSettings
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parents[3]
DB_PATH = BASE_DIR / "data" / "discrete_math.db"


class Settings(BaseSettings):
    app_name: str = "离散数学AI助教 API"
    app_version: str = "1.0.0"
    debug: bool = True

    database_url: str = f"sqlite:///{DB_PATH.as_posix()}"

    deepseek_api_key: str = ""

    admin_email: str = ""
    admin_password: str = ""

    cors_origins: list = ["*"]

    # RAG / LightRAG 配置
    rag_working_dir: str = ""  # LightRAG 工作目录，默认 backend/data/rag_storage
    rag_output_dir: str = ""   # 解析器输出目录，默认 backend/data/rag_output
    rag_parser: str = "mineru"  # PDF 解析器: docling, mineru, paddleocr

    # RAG LLM 配置
    rag_llm_model: str = "gpt-4o"           # LLM 模型
    rag_vision_model: str = "gpt-4o"        # 视觉模型
    rag_embedding_model: str = "text-embedding-3-small"  # 嵌入模型
    rag_embedding_dim: int = 1536           # 嵌入维度
    rag_llm_request_delay: float = 0.0       # LLM 请求延迟
    rag_verbose: bool = False                # 是否启用详细日志
    rag_log_dir: str = ""                    # RAG 日志目录
    rag_log_max_bytes: int = 10485760          # 日志文件最大大小 (10MB)
    rag_log_backup_count: int = 5              # 日志备份文件数量

    # OpenAI API 配置（用于 RAG）
    openai_api_key: str = ""                 # OpenAI API Key
    openai_base_url: str = ""                # OpenAI Base URL (可选，用于第三方兼容)

    # LightRAG 存储配置
    lightrag_graph_storage: str = "Neo4JStorage"  # 图存储: Neo4JStorage, NetworkXStorage

    # Neo4j 配置（用于知识图谱存储）
    neo4j_uri: str = "bolt://localhost:7687"
    neo4j_username: str = "neo4j"
    neo4j_password: str = ""
    neo4j_database: str = "neo4j"

    class Config:
        # 使用绝对路径确保无论从哪个目录运行都能找到 .env 文件
        env_file = str(BASE_DIR / ".env")
        env_file_encoding = "utf-8"


settings = Settings()
