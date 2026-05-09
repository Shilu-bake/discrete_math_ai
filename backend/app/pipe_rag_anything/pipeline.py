# 设置 Hugging Face 离线模式（必须在任何 Hugging Face 相关库导入之前）
from __future__ import annotations
import os
os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["HF_ENDPOINT"] = ""

"""
文档入库管道：与 `RAG-Anything-main/examples/raganything_example.py` 中 `process_with_rag`
同一套流程（RAGAnything + LightRAG + MinerU 等）。

**对接要点（部署时按顺序检查）**

1. **依赖**  
   `raganything` 由本仓库 `backend/RAG-Anything-main/raganything` 提供（运行时自动加入 `sys.path`，无需 `pip install -e`）。  
   仍需安装 `lightrag-hku`、解析器（如 MinerU）等与官方示例一致的依赖。

2. **配置**（`backend/.env` 或环境变量）  
   - `config.Settings`：`openai_api_key` / `openai_base_url`、`rag_llm_model`、`rag_vision_model`、  
     `rag_embedding_model`、`rag_embedding_dim`、`rag_llm_request_delay` 等。  
   - 与示例脚本对齐的变量（若仍被 LightRAG 读取）：`LIGHTRAG_*_STORAGE`、`LLM_MODEL` 等；  
     本模块在运行时会把 `Settings` 中已有项同步到 `os.environ`（仅当对应 env 未设置时），减少重复配置。  
     图存储与 Neo4j：`config.Settings.lightrag_graph_storage`（如 `Neo4JStorage`）及 `neo4j_uri` / `neo4j_username` / `neo4j_password`  
     会同步为 `LIGHTRAG_GRAPH_STORAGE`、`NEO4J_*`，供 LightRAG 写入知识图谱。

3. **目录**  
   由 `pipe_rag_anything.paths` 与 `rag_working_dir` / `rag_output_dir` 决定 working / output；
   上传暂存见 `default_rag_upload_dir()`。  
   当解析器为 MinerU 时，**复用已有解析结果并预填解析缓存**的扫描根目录固定为 `default_rag_output_dir()`（即配置项 `rag_output_dir`），与传入的 `output_dir` 参数可不同：`process_document_complete` 仍向 `output_dir` 写入。

4. **扩展**  
   若需与示例完全一致（日志格式、预加载 MinerU 缓存细节等），可将 `raganything_example.process_with_rag`  
   中段落与本函数并排对照，保持 `RAGAnythingConfig` 与 `lightrag_kwargs` 一致即可。
"""



import hashlib
import logging
import logging.config
import sys
from pathlib import Path
from typing import Any

from ..config import settings

from .paths import default_rag_output_dir

# 使 `import raganything` 指向 `backend/RAG-Anything-main/raganything`（无需 pip 安装该包）
_RAG_ANYTHING_ROOT = Path(__file__).resolve().parent.parent / "RAG-Anything-main"


def _ensure_raganything_on_path() -> None:
    if not (_RAG_ANYTHING_ROOT / "raganything").is_dir():
        return
    root = str(_RAG_ANYTHING_ROOT.resolve())
    if root not in sys.path:
        sys.path.insert(0, root)


_ensure_raganything_on_path()


def _sync_env_from_settings() -> None:
    """仅在环境变量未设置时写入，避免覆盖用户在 shell 中显式 export 的值。"""
    mapping = [
        ("LLM_MODEL", settings.rag_llm_model),
        ("VISION_MODEL", settings.rag_vision_model),
        ("EMBEDDING_MODEL", settings.rag_embedding_model),
        ("EMBEDDING_DIM", str(settings.rag_embedding_dim) if settings.rag_embedding_dim else ""),
        ("LLM_REQUEST_DELAY", str(settings.rag_llm_request_delay)),
        ("VERBOSE", "true" if settings.rag_verbose else "false"),
        ("OPENAI_API_KEY", settings.openai_api_key),
        ("OPENAI_BASE_URL", settings.openai_base_url),
        ("LIGHTRAG_GRAPH_STORAGE", settings.lightrag_graph_storage),
        ("NEO4J_URI", settings.neo4j_uri),
        ("NEO4J_USERNAME", settings.neo4j_username),
        ("NEO4J_PASSWORD", settings.neo4j_password),
    ]
    for key, val in mapping:
        if val is None or (isinstance(val, str) and not val.strip()):
            continue
        if not os.getenv(key):
            os.environ[key] = str(val).strip() if not isinstance(val, str) else val.strip()


def _configure_file_logging() -> None:
    log_dir = (settings.rag_log_dir or "").strip() or str(Path(__file__).resolve().parent.parent)
    Path(log_dir).mkdir(parents=True, exist_ok=True)
    log_file = Path(log_dir) / "rag_pipeline.log"
    logging.config.dictConfig(
        {
            "version": 1,
            "disable_existing_loggers": False,
            "formatters": {
                "detailed": {
                    "format": "%(asctime)s - %(name)s - %(levelname)s - %(message)s",
                },
            },
            "handlers": {
                "console": {
                    "formatter": "detailed",
                    "class": "logging.StreamHandler",
                },
                "file": {
                    "formatter": "detailed",
                    "class": "logging.handlers.RotatingFileHandler",
                    "filename": str(log_file),
                    "maxBytes": settings.rag_log_max_bytes,
                    "backupCount": settings.rag_log_backup_count,
                    "encoding": "utf-8",
                },
            },
            "loggers": {
                "lightrag": {
                    "handlers": ["console", "file"],
                    "level": "INFO",
                    "propagate": False,
                },
            },
        }
    )


async def process_document_pipeline(
    file_path: str,
    output_dir: str,
    working_dir: str,
    parser: str | None = None,
    run_example_queries: bool = False,
    configure_file_logging: bool = False,
) -> dict[str, Any]:
    """
    处理单个文件：解析 + 写入 LightRAG / 多模态管线（与示例 `process_document_complete` 一致）。
    若 `run_example_queries` 为 True，会在入库后跑几条示例查询（耗时、耗 token）。

    MinerU 模式下，若 `rag_output_dir`（`default_rag_output_dir()`）下已有可识别的 MinerU 输出，会先预填解析缓存；
    实际解析与写入仍使用参数 `output_dir`。
    """
    try:
        _ensure_raganything_on_path()
        from lightrag.llm.openai import openai_complete_if_cache, openai_embed
        from lightrag.utils import EmbeddingFunc, logger as lr_logger, set_verbose_debug
        from raganything import RAGAnything, RAGAnythingConfig
        from raganything.parser import MineruParser
    except ImportError as e:
        raise ModuleNotFoundError(
            "无法导入 lightrag 或 raganything。请确认存在目录 "
            f"{_RAG_ANYTHING_ROOT / 'raganything'}，并已安装 lightrag-hku 等依赖。"
        ) from e

    _sync_env_from_settings()
    if configure_file_logging:
        _configure_file_logging()

    api_key = (settings.openai_api_key or os.getenv("OPENAI_API_KEY") or "").strip()
    if not api_key:
        raise ValueError("未配置 OpenAI 兼容 API Key：请在 .env 中设置 openai_api_key 或 OPENAI_API_KEY")

    base_url = (settings.openai_base_url or os.getenv("OPENAI_BASE_URL") or "").strip() or None
    parser_name = (parser or settings.rag_parser or "mineru").strip()

    llm_model_name = (settings.rag_llm_model or os.getenv("LLM_MODEL") or settings.openai_model or "").strip()
    if not llm_model_name:
        raise ValueError("未配置语言模型名：请设置 rag_llm_model 或 LLM_MODEL 或 openai_model")

    vision_model_name = (
        (settings.rag_vision_model or os.getenv("VISION_MODEL") or "").strip() or llm_model_name
    )
    embedding_model = (settings.rag_embedding_model or os.getenv("EMBEDDING_MODEL") or "").strip()
    if not embedding_model:
        raise ValueError("未配置嵌入模型：请设置 rag_embedding_model 或 EMBEDDING_MODEL")

    embedding_dim = int(settings.rag_embedding_dim)
    llm_request_delay = float(settings.rag_llm_request_delay)

    Path(output_dir).mkdir(parents=True, exist_ok=True)
    Path(working_dir).mkdir(parents=True, exist_ok=True)
    if parser_name == "mineru":
        default_rag_output_dir().mkdir(parents=True, exist_ok=True)

    lr_logger.setLevel(logging.INFO)
    set_verbose_debug(settings.rag_verbose)

    config = RAGAnythingConfig(
        working_dir=working_dir,
        parser=parser_name,
        parse_method="auto",
        enable_image_processing=True,
        enable_table_processing=True,
        enable_equation_processing=True,
    )

    async def llm_model_func(prompt, system_prompt=None, history_messages=[], **kwargs):
        import asyncio as _asyncio

        kwargs.setdefault("timeout", 300)
        await _asyncio.sleep(llm_request_delay)
        return await openai_complete_if_cache(
            llm_model_name,
            prompt,
            system_prompt=system_prompt,
            history_messages=history_messages,
            api_key=api_key,
            base_url=base_url,
            **kwargs,
        )

    async def vision_model_func(
        prompt,
        system_prompt=None,
        history_messages=[],
        image_data=None,
        messages=None,
        **kwargs,
    ):
        import asyncio as _asyncio

        kwargs.setdefault("timeout", 300)
        await _asyncio.sleep(llm_request_delay)
        if messages:
            return await openai_complete_if_cache(
                vision_model_name,
                "",
                system_prompt=None,
                history_messages=[],
                messages=messages,
                api_key=api_key,
                base_url=base_url,
                **kwargs,
            )
        if image_data:
            return await openai_complete_if_cache(
                vision_model_name,
                "",
                system_prompt=None,
                history_messages=[],
                messages=[
                    {"role": "system", "content": system_prompt} if system_prompt else None,
                    {
                        "role": "user",
                        "content": [
                            {"type": "text", "text": prompt},
                            {
                                "type": "image_url",
                                "image_url": {"url": f"data:image/jpeg;base64,{image_data}"},
                            },
                        ],
                    }
                    if image_data
                    else {"role": "user", "content": prompt},
                ],
                api_key=api_key,
                base_url=base_url,
                **kwargs,
            )
        return await llm_model_func(prompt, system_prompt, history_messages, **kwargs)

    embedding_func = EmbeddingFunc(
        embedding_dim=embedding_dim,
        max_token_size=512,
        func=lambda texts: openai_embed.func(
            texts,
            model=embedding_model,
            api_key=api_key,
            base_url=base_url,
        ),
    )

    lightrag_kwargs: dict[str, Any] = {
        "llm_model_max_async": 2,
        "max_parallel_insert": 1,
    }
    for env_key, kwarg_key in [
        ("LIGHTRAG_KV_STORAGE", "kv_storage"),
        ("LIGHTRAG_VECTOR_STORAGE", "vector_storage"),
        ("LIGHTRAG_DOC_STATUS_STORAGE", "doc_status_storage"),
        ("LIGHTRAG_GRAPH_STORAGE", "graph_storage"),
    ]:
        value = os.getenv(env_key, "").strip()
        if value:
            lightrag_kwargs[kwarg_key] = value

    rag = RAGAnything(
        config=config,
        llm_model_func=llm_model_func,
        vision_model_func=vision_model_func,
        embedding_func=embedding_func,
        lightrag_kwargs=lightrag_kwargs,
    )

    async def preload_parse_cache_from_output() -> None:
        if parser_name != "mineru":
            return

        file_obj = Path(file_path).resolve()
        output_base = default_rag_output_dir().resolve()
        param_out = Path(output_dir).resolve()
        path_hash = hashlib.md5(str(file_obj).encode()).hexdigest()[:8]

        # 优先扫描本次传入的 output_dir；再回退到默认 rag_output_dir，避免“指定目录已有结果却未复用”。
        scan_roots: list[Path] = []
        for root in [param_out, output_base]:
            if root not in scan_roots:
                scan_roots.append(root)

        if param_out != output_base:
            lr_logger.info(
                "MinerU parse cache preload scans output_dir first: %s, then rag_output_dir: %s",
                param_out,
                output_base,
            )

        candidate_dirs: list[Path] = []
        for root in scan_roots:
            preferred = [
                root / file_obj.stem,
                root / f"{file_obj.stem}_{path_hash}",
            ]
            for c in preferred:
                if c not in candidate_dirs:
                    candidate_dirs.append(c)

        content_list = []
        used_output_dir = None
        for candidate_dir in candidate_dirs:
            if not candidate_dir.exists():
                continue
            parsed_content, _ = MineruParser._read_output_files(
                candidate_dir, file_obj.stem, method="auto"
            )
            if parsed_content:
                content_list = parsed_content
                used_output_dir = candidate_dir
                break

        if not content_list:
            # 兼容历史目录结构：<root>/<doc_stem>/<任意子目录>/<doc_stem>_content_list.json
            for root in scan_roots:
                legacy_root = root / file_obj.stem
                if not legacy_root.exists() or not legacy_root.is_dir():
                    continue
                for subdir in legacy_root.iterdir():
                    if not subdir.is_dir():
                        continue
                    json_path = subdir / f"{file_obj.stem}_content_list.json"
                    if not json_path.exists():
                        continue
                    parsed_content, _ = MineruParser._read_output_files(
                        subdir, file_obj.stem, method="auto"
                    )
                    if parsed_content:
                        content_list = parsed_content
                        used_output_dir = subdir
                        break
                if content_list:
                    break

        if not content_list:
            lr_logger.info(
                "No reusable MinerU output found in scan roots: %s; will parse normally.",
                ", ".join(str(p) for p in scan_roots),
            )
            return

        init_result = await rag._ensure_lightrag_initialized()
        if not init_result.get("success"):
            lr_logger.warning("LightRAG init failed; skipping parse cache preload.")
            return

        cache_kwargs: dict[str, Any] = {}
        if parser_name == "mineru":
            # 与 process_document_complete(**process_kwargs) 的参数保持一致，
            # 避免 cache_key / parse_config 因 backend 不一致而失配。
            cache_kwargs["backend"] = "pipeline"
            cache_kwargs["source"] = "local"

        cache_key = rag._generate_cache_key(file_obj, parse_method="auto", **cache_kwargs)
        doc_id = rag._generate_content_based_doc_id(content_list)
        await rag._store_cached_result(
            cache_key=cache_key,
            content_list=content_list,
            doc_id=doc_id,
            file_path=file_obj,
            parse_method="auto",
            **cache_kwargs,
        )
        lr_logger.info("Preloaded parse cache from existing output: %s", used_output_dir)

    await preload_parse_cache_from_output()

    process_kwargs: dict[str, Any] = {
        "file_path": file_path,
        "output_dir": output_dir,
        "parse_method": "auto",
    }
    if parser_name == "mineru":
        process_kwargs["backend"] = "pipeline"
        process_kwargs["source"] = "local"
    await rag.process_document_complete(**process_kwargs)

    query_summary: list[str] = []
    if run_example_queries:
        q1 = "What is the main content of the document?"
        lr_logger.info("[Text Query]: %s", q1)
        await rag.aquery(q1, mode="hybrid")
        query_summary.append(q1)

    return {
        "status": "completed",
        "file_path": file_path,
        "output_dir": output_dir,
        "working_dir": working_dir,
        "parser": parser_name,
        "example_queries_run": query_summary,
    }
