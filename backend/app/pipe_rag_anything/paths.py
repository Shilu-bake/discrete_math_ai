"""RAG 相关目录：与 `config.Settings` 中的 `rag_working_dir` / `rag_output_dir` 对齐。"""

from __future__ import annotations

from pathlib import Path

from ..config import settings

BACKEND_ROOT = Path(__file__).resolve().parent.parent


def _path_or_default(config_value: str, default: Path) -> Path:
    raw = (config_value or "").strip()
    if raw:
        return Path(raw).expanduser().resolve()
    return default.resolve()


def default_rag_working_dir() -> Path:
    """LightRAG / RAGAnything 持久化目录；未配置时使用 `backend/data/rag_storage`。"""
    return _path_or_default(settings.rag_working_dir, BACKEND_ROOT / "data" / "rag_storage")


def default_rag_output_dir() -> Path:
    """解析器输出（如 MinerU）；未配置时使用 `backend/data/rag_output`。"""
    return _path_or_default(settings.rag_output_dir, BACKEND_ROOT / "data" / "rag_output")


def default_rag_upload_dir() -> Path:
    """上传暂存根目录（其下为 `<material_id|batch_id>/文件名`）；当前无独立配置项，固定为 `backend/data/rag_uploads`。"""
    return (BACKEND_ROOT / "data" / "rag_uploads").resolve()
