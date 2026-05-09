from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent

# 仅加载 backend/.env；已存在于 OS 环境变量的项不会被覆盖（override=False）。
load_dotenv(dotenv_path=BASE_DIR / ".env", override=False)


class Settings(BaseSettings):
    app_name: str = "离散数学AI助教 API"
    app_version: str = "1.0.0"
    debug: bool = True

    database_url: str = "sqlite:///./data/discrete_math.db"
    #每个学生的token使用额度设置
    default_user_total_quota: int = 100000

    cors_origins: list = ["*"]

    openai_api_key: str = ""
    openai_base_url: str = ""
    openai_model: str = ""

    # RAG-Anything / LightRAG（与示例脚本环境变量对齐；未设置时在 pipeline 中回退到 openai_*）
    rag_working_dir: str = ""
    rag_output_dir: str = ""
    rag_parser: str = "mineru"
    rag_llm_model: str = "qwen3.5-35b-a3b"
    rag_vision_model: str = "qwen3-vl-flash"
    rag_embedding_model: str = "text-embedding-v4"
    rag_embedding_dim: int = 1024
    rag_llm_request_delay: float = 0.5
    rag_log_dir: str = ""
    rag_log_max_bytes: int = 10485760
    rag_log_backup_count: int = 5
    rag_verbose: bool = False
    # 教师 POST /api/materials/ 成功后是否在后台跑 RAG-Anything 管道（需已安装 lightrag-hku 等）
    rag_on_material_upload: bool = True

    # LightRAG 图存储：在 .env 中设置 LIGHTRAG_GRAPH_STORAGE=Neo4JStorage（与 LightRAG 文档一致）可将知识图谱写入 Neo4j；
    # 留空则不在 pipeline 中写入该 env，由 LightRAG 使用默认本地图存储。
    lightrag_graph_storage: str = Field(default="Neo4JStorage", validation_alias="LIGHTRAG_GRAPH_STORAGE")
    # Neo4j 连接（仅当 lightrag_graph_storage=Neo4JStorage 时由 LightRAG 读取；请在 .env 中填写）
    neo4j_uri: str = "neo4j://localhost:7687"
    neo4j_username: str = "neo4j"
    neo4j_password: str = "tangmuhun111600"

    class Config:
        env_file = str(BASE_DIR / ".env")
        env_file_encoding = "utf-8"


settings = Settings()
