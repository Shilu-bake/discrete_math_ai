"""教师课件入库后触发的 RAG-Anything 处理（与 raganything_example 同源 pipeline）。"""

from __future__ import annotations

import logging
from pathlib import Path

from pipeline_config import settings

from .paths import default_rag_output_dir, default_rag_upload_dir, default_rag_working_dir

logger = logging.getLogger(__name__)


def _safe_filename(name: str | None) -> str:
    if not name or not str(name).strip():
        return "document"
    return Path(name).name


async def run_rag_for_material(
    file_data: bytes,
    filename: str | None,
    material_id: str,
) -> None:
    """
    将课件写入 rag_uploads/<material_id>/ 并执行 process_document_pipeline。
    供 BackgroundTasks 调用；异常只记日志，不抛出。
    """
    if not settings.rag_on_material_upload:
        return

    try:
        from .pipeline import process_document_pipeline
    except ModuleNotFoundError:
        logger.exception(
            "无法加载 RAG 管道（请安装: pip install -e \"./RAG-Anything-main\"）"
        )
        return

    upload_root = default_rag_upload_dir()
    dest_dir = upload_root / material_id
    dest_dir.mkdir(parents=True, exist_ok=True)
    safe = _safe_filename(filename)
    dest_path = dest_dir / safe
    try:
        dest_path.write_bytes(file_data)
    except OSError:
        logger.exception("写入 RAG 暂存文件失败: %s", dest_path)
        return

    try:
        await process_document_pipeline(
            file_path=str(dest_path.resolve()),
            output_dir=str(default_rag_output_dir()),
            working_dir=str(default_rag_working_dir()),
            parser=settings.rag_parser,
            run_example_queries=False,
            configure_file_logging=True,
        )
        logger.info("RAG 处理完成: material_id=%s path=%s", material_id, dest_path)
    except Exception:
        logger.exception("RAG 处理失败: material_id=%s path=%s", material_id, dest_path)
