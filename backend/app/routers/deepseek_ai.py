import asyncio
import sqlite3
import uuid
from datetime import datetime
from fastapi import APIRouter, HTTPException, status
from ..config import settings
import httpx
import json
import logging
from typing import List, Dict, Optional, Any
from fastapi.responses import StreamingResponse
from neo4j import Driver, GraphDatabase
import re
from ..modules.context_memory import build_model_context

# 配置日志
logger = logging.getLogger(__name__)

router = APIRouter()


# ==================== Neo4j RAG Service ====================

class KnowledgeRAGService:
    """
    基于 Neo4j 知识图谱的 RAG 服务

    提供从知识图谱中检索相关实体和关系的功能，用于增强 AI 回答。
    """

    def __init__(self):
        self._neo4j_driver: Optional[Driver] = None

    def _get_driver(self) -> Driver:
        """获取 Neo4j 驱动（懒加载）"""
        if self._neo4j_driver is None:
            logger.info(f"[RAG-DEBUG] 初始化 Neo4j 驱动 - URI: {settings.neo4j_uri}, 数据库: {settings.neo4j_database}, 用户名: {settings.neo4j_username}")
            try:
                self._neo4j_driver = GraphDatabase.driver(
                    settings.neo4j_uri,
                    auth=(settings.neo4j_username, settings.neo4j_password)
                )
                # 验证连接
                self._neo4j_driver.verify_connectivity()
                logger.info("[RAG-DEBUG] Neo4j 连接验证成功")
            except Exception as e:
                logger.error(f"[RAG-DEBUG] Neo4j 连接初始化失败: {e}")
                raise
        return self._neo4j_driver

    def _extract_keywords_fallback(self, text: str) -> List[str]:
        """正则兜底：当 LLM 提取失败时使用"""
        chinese_words = re.findall(r'[\u4e00-\u9fff]{2,10}', text)
        english_words = re.findall(r'[a-zA-Z]{2,}', text.lower())
        stop_words = {'什么', '怎么', '如何', '为什么', '请问', '谢谢', '帮助', '说明',
                      '解释', '定义', '概念', '问题', '答案', '例子', '示例'}
        keywords = [k for k in dict.fromkeys(chinese_words + english_words) if k not in stop_words]
        return keywords[:5]

    async def _extract_keywords(self, text: str) -> List[str]:
        """
        使用 DeepSeek 从用户问题中提取关键词，用于知识图谱检索。
        若 LLM 调用失败则回退到正则提取。
        """
        prompt = (
            "请从下面的问题中提取2到5个最关键的检索词，要求：\n"
            "1. 优先提取名词、专有名词、术语；\n"
            "2. 去掉语气词、疑问词等无意义词；\n"
            "3. 仅输出词语，用英文逗号分隔，不要任何解释或标点。\n\n"
            f"问题：{text}"
        )
        try:
            response = await call_deepseek_api(
                messages=[{"role": "user", "content": prompt}],
                model="deepseek-chat",
                temperature=0.0,
                max_tokens=64,
            )
            raw = response.strip()
            keywords = [k.strip() for k in raw.replace("，", ",").split(",") if k.strip()]
            keywords = list(dict.fromkeys(keywords))  # 去重保序
            if keywords:
                logger.info(f"[RAG-DEBUG] LLM 提取关键词成功: {keywords}")
                return keywords[:5]
        except Exception as e:
            logger.warning(f"[RAG-DEBUG] LLM 提取关键词失败，回退到正则: {e}")

        return self._extract_keywords_fallback(text)

    async def search_entities_by_keywords(self, query: str, limit: int = 10) -> List[Dict[str, Any]]:
        """
        根据关键词搜索匹配的实体节点
        Args:
            query: 用户查询文本
            limit: 返回的最大实体数量
        Returns:
            匹配实体列表，每个实体包含 entity_id, description, entity_type
        """
        keywords = await self._extract_keywords(query)

        logger.info(f"[RAG-DEBUG] 输入查询: '{query}'")
        logger.info(f"[RAG-DEBUG] 提取的关键词: {keywords}")

        if not keywords:
            logger.warning("[RAG-DEBUG] 未提取到任何关键词，返回空结果")
            return []

        driver = self._get_driver()
        entities = []

        try:
            with driver.session(database=settings.neo4j_database) as session:
                # 构建 Cypher 查询：使用 CONTAINS 进行模糊匹配
                # 优先匹配较长的关键词（更具体）
                for keyword in sorted(keywords, key=len, reverse=True):
                    logger.info(f"[RAG-DEBUG] 正在搜索关键词: '{keyword}'")
                    result = session.run(
                        """
                        MATCH (n)
                        WHERE n.entity_id IS NOT NULL
                          AND (n.entity_id CONTAINS $keyword OR n.description CONTAINS $keyword)
                        RETURN n.entity_id as entity_id,
                               n.entity_type as entity_type,
                               n.description as description,
                               n.file_path as source_file
                        LIMIT $limit
                        """,
                        keyword=keyword,
                        limit=limit
                    )

                    records = list(result)

                    logger.warning(f"[RAG-DEBUG] 关键词 '{keyword}' 在 Neo4j 中匹配到 {len(records)} 条记录")

                    for record in records:
                        entity = {
                            "entity_id": record["entity_id"],
                            "entity_type": record["entity_type"] or "unknown",
                            "description": record["description"] or "",
                            "source_file": record["source_file"] or ""
                        }
                        # 避免重复
                        if not any(e["entity_id"] == entity["entity_id"] for e in entities):
                            entities.append(entity)
                            logger.info(f"[RAG-DEBUG] 添加实体: {entity['entity_id']} (类型: {entity['entity_type']})")

                        if len(entities) >= limit:
                            logger.info(f"[RAG-DEBUG] 达到限制数量 {limit}，停止搜索")
                            break

                    if len(entities) >= limit:
                        break

        except Exception as e:
            logger.error(f"[RAG-DEBUG] Neo4j 实体搜索失败: {e}", exc_info=True)
            return []

        logger.warning(f"[RAG-DEBUG] 最终返回 {len(entities)} 个实体: {[e['entity_id'] for e in entities]}")
        return entities[:limit]

    async def get_entity_neighbors(
        self,
        entity_id: str,
        max_depth: int = 2,
        limit: int = 20
    ) -> Dict[str, Any]:
        """
        获取实体的邻居节点和关系（图遍历）

        Args:
            entity_id: 实体ID
            max_depth: 遍历深度（1-2）
            limit: 返回的最大关系数量

        Returns:
            包含中心实体、邻居节点和关系的字典
        """
        logger.info(f"[RAG-DEBUG] 查询实体 '{entity_id}' 的邻居 (max_depth={max_depth}, limit={limit})")
        driver = self._get_driver()

        try:
            with driver.session(database=settings.neo4j_database) as session:
                # 使用可变长度路径查询获取多跳邻居
                # 注意：在 WITH 子句中计算 path_length，否则在 RETURN 中 path 变量会失效
                result = session.run(
                    """
                    MATCH path = (center)-[*1..{depth}]-(neighbor)
                    WHERE center.entity_id = $entity_id
                      AND neighbor.entity_id IS NOT NULL
                      AND center <> neighbor
                    WITH center, neighbor,
                         length(path) as path_len,
                         reduce(s = 0, r IN relationships(path) | s + coalesce(r.weight, 1)) as total_weight
                    ORDER BY total_weight DESC, path_len ASC
                    LIMIT $limit
                    RETURN center.entity_id as center_id,
                           center.description as center_desc,
                           collect(DISTINCT {
                               neighbor_id: neighbor.entity_id,
                               neighbor_desc: neighbor.description,
                               neighbor_type: neighbor.entity_type,
                               path_length: path_len,
                               weight: total_weight
                           }) as neighbors
                    """.replace("{depth}", str(max_depth)),
                    entity_id=entity_id,
                    limit=limit
                )

                record = result.single()
                if not record:
                    logger.warning(f"[RAG-DEBUG] 实体 '{entity_id}' 未找到任何邻居路径")
                    return {"center": None, "neighbors": [], "relationships": []}

                center = {
                    "entity_id": record["center_id"],
                    "description": record["center_desc"] or ""
                }

                neighbors = record["neighbors"] or []
                logger.info(f"[RAG-DEBUG] 实体 '{entity_id}' 邻居查询成功，找到 {len(neighbors)} 个邻居")

                # 获取直接关系用于详细展示
                rel_result = session.run(
                    """
                    MATCH (a)-[r]->(b)
                    WHERE a.entity_id = $entity_id AND b.entity_id IS NOT NULL
                    RETURN b.entity_id as target_id,
                           r.description as rel_desc,
                           r.weight as weight
                    ORDER BY coalesce(r.weight, 0) DESC
                    LIMIT 10
                    """,
                    entity_id=entity_id
                )

                relationships = []
                for rel in rel_result:
                    relationships.append({
                        "target": rel["target_id"],
                        "description": rel["rel_desc"] or "相关联",
                        "weight": rel["weight"] or 1.0
                    })

                return {
                    "center": center,
                    "neighbors": neighbors,
                    "relationships": relationships
                }

        except Exception as e:
            logger.error(f"[RAG-DEBUG] Neo4j 邻居查询失败: {e}", exc_info=True)
            return {"center": None, "neighbors": [], "relationships": []}

    async def retrieve_knowledge_context(
        self,
        query: str,
        max_entities: int = 5,
        max_neighbors_per_entity: int = 5
    ) -> str:
        """
        检索知识图谱上下文，格式化为文本

        Args:
            query: 用户查询
            max_entities: 最多检索的实体数量
            max_neighbors_per_entity: 每个实体最多检索的邻居数量

        Returns:
            格式化的知识上下文文本
        """
        logger.info(f"[RAG-DEBUG] === 开始检索知识上下文 ===")
        logger.info(f"[RAG-DEBUG] 查询: '{query}', max_entities={max_entities}, max_neighbors={max_neighbors_per_entity}")

        # 1. 搜索匹配实体
        entities = await self.search_entities_by_keywords(query, limit=max_entities)

        if not entities:
            logger.warning(f"[RAG-DEBUG] 未找到匹配实体，返回空上下文")
            return ""

        logger.info(f"[RAG-DEBUG] 找到 {len(entities)} 个匹配实体，准备获取邻居信息")

        # 2. 获取每个实体的邻居
        knowledge_subgraphs = []
        for entity in entities:
            logger.info(f"[RAG-DEBUG] 获取实体 '{entity['entity_id']}' 的邻居信息...")
            subgraph = await self.get_entity_neighbors(
                entity["entity_id"],
                max_depth=2,
                limit=max_neighbors_per_entity * 3  # 多取一些用于排序
            )
            if subgraph["center"]:
                neighbor_count = len(subgraph.get("neighbors", []))
                rel_count = len(subgraph.get("relationships", []))
                logger.warning(f"[RAG-DEBUG] 实体 '{entity['entity_id']}' 有 {neighbor_count} 个邻居, {rel_count} 个关系")
                knowledge_subgraphs.append({
                    "entity": entity,
                    "subgraph": subgraph
                })
            else:
                logger.warning(f"[RAG-DEBUG] 实体 '{entity['entity_id']}' 未找到中心节点信息")

        # 3. 格式化为文本
        context = self._format_knowledge_context(knowledge_subgraphs)
        logger.info(f"context:{context}")
        if context:
            logger.info(f"[RAG-DEBUG] === 知识上下文生成成功，长度: {len(context)} 字符 ===")
        else:
            logger.warning(f"[RAG-DEBUG] === 知识上下文生成失败，返回空字符串 ===")
        return context

    def _format_knowledge_context(self, knowledge_subgraphs: List[Dict]) -> str:
        """
        将知识子图格式化为文本上下文

        Args:
            knowledge_subgraphs: 知识子图列表

        Returns:
            Markdown 格式的知识上下文
        """
        if not knowledge_subgraphs:
            return ""

        context_parts = ["## 相关知识参考\n"]

        for i, item in enumerate(knowledge_subgraphs, 1):
            entity = item["entity"]
            subgraph = item["subgraph"]

            # 实体标题
            context_parts.append(f"\n### {i}. {entity['entity_id']}")

            # 实体描述
            if entity.get("description"):
                desc = entity["description"][:200]  # 限制长度
                context_parts.append(f"**概念描述**: {desc}")

            # 实体类型
            if entity.get("entity_type"):
                context_parts.append(f"**类型**: {entity['entity_type']}")

            # 直接关系
            relationships = subgraph.get("relationships", [])
            if relationships:
                context_parts.append("**相关概念**:")
                for rel in relationships[:5]:
                    rel_desc = rel.get("description", "相关联")
                    target = rel.get("target", "")
                    context_parts.append(f"  - 与 **{target}** {rel_desc}")

        context_parts.append("\n---\n请基于以上知识回答问题。如果问题与上述知识无关，请使用你的专业知识回答。\n")

        return "\n".join(context_parts)

    def close(self):
        """关闭 Neo4j 连接"""
        if self._neo4j_driver:
            self._neo4j_driver.close()
            self._neo4j_driver = None


# 全局 RAG 服务实例
_rag_service: Optional[KnowledgeRAGService] = None


def get_rag_service() -> KnowledgeRAGService:
    """获取 RAG 服务实例（单例）"""
    global _rag_service
    if _rag_service is None:
        _rag_service = KnowledgeRAGService()
    return _rag_service


# ---------------------------------------------------------------------------
# 数据库辅助（用于 session/message 持久化）
# ---------------------------------------------------------------------------

def _get_db_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(settings.database_url.replace("sqlite:///", ""))
    conn.row_factory = sqlite3.Row
    return conn


def _resolve_student_pk(conn: sqlite3.Connection, student_number: str) -> Optional[str]:
    """通过学号查询学生内部 UUID，找不到返回 None。"""
    cursor = conn.cursor()
    cursor.execute("SELECT id FROM students WHERE student_id = ?", (student_number,))
    row = cursor.fetchone()
    return row["id"] if row else None


def _ensure_session(conn: sqlite3.Connection, session_id: str, student_pk: str) -> None:
    """若 session 不存在则创建，并更新 updated_at。"""
    cursor = conn.cursor()
    cursor.execute("SELECT id FROM chat_sessions WHERE id = ?", (session_id,))
    row = cursor.fetchone()
    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    if not row:
        cursor.execute(
            "INSERT INTO chat_sessions (id, student_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
            (session_id, student_pk, "新会话", now, now),
        )
    else:
        cursor.execute(
            "UPDATE chat_sessions SET updated_at = ? WHERE id = ?",
            (now, session_id),
        )
    conn.commit()


def _save_message(session_id: str, role: str, content: str) -> None:
    """向 chat_messages 写入一条消息（使用独立连接，供流结束回调使用）。"""
    conn = _get_db_connection()
    try:
        now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        conn.execute(
            "INSERT INTO chat_messages (id, session_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)",
            (str(uuid.uuid4()), session_id, role, content, now),
        )
        conn.commit()
    finally:
        conn.close()


async def _stream_and_save(gen, session_id: Optional[str]):
    """包装流式生成器：边输出 SSE chunk，边累积 content 类型文本，流结束后写 DB。

    只有当 session_id 不为 None 时才持久化 assistant 消息。
    """
    accumulated: List[str] = []
    async for chunk in gen:
        if session_id and isinstance(chunk, str):
            # chunk 格式: "data: {...}\n\n"
            if chunk.startswith("data: "):
                data_str = chunk[6:].strip()
                try:
                    data_json = json.loads(data_str)
                    if data_json.get("type") == "content" and data_json.get("content"):
                        accumulated.append(data_json["content"])
                except Exception:
                    pass
        yield chunk

    if session_id and accumulated:
        full_content = "".join(accumulated)
        try:
            _save_message(session_id, "assistant", full_content)
        except Exception as e:
            logger.error(f"保存 assistant 消息到 DB 失败: {e}", exc_info=True)

# DeepSeek API 配置
DEEPSEEK_API_URL = "https://api.deepseek.com/chat/completions"
DEEPSEEK_TIMEOUT = 100.0  # 超时时间（秒）

# 重试配置
MAX_RETRIES = 3
RETRY_BACKOFF_FACTOR = 1.5

# 流式获取DeepSeek的响应
async def call_deepseek_api_stream(
    messages: List[Dict[str, str]],
    model: str = "deepseek-chat",
    temperature: float = 0.7,
    max_tokens: int = 2000,
    rag_enabled: bool = False,
):
    """
    流式调用 DeepSeek API 的生成器
    """
    headers = {
        "Authorization": f"Bearer {settings.deepseek_api_key}",
        "Content-Type": "application/json"
    }
    
    payload = {
        "model": model,
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
        "stream": True  # 强制开启流式
    }

    async def stream_generator():
        # 首先发送 RAG 状态元数据
        if rag_enabled:
            yield f"data: {json.dumps({'type': 'meta', 'rag_enabled': True, 'message': '已参考课件知识图谱'})}\n\n"

        # RAG 启用时，在第一个 content chunk 之前程序化注入标记，
        # 不依赖模型自觉添加（reasoner 有 reasoning_content 阶段，模型常在那里就开始输出）
        first_content_injected = False

        # 增加超时时间，防止建立连接超时
        async with httpx.AsyncClient(timeout=httpx.Timeout(10.0, read=DEEPSEEK_TIMEOUT)) as client:
            try:
                async with client.stream("POST", DEEPSEEK_API_URL, headers=headers, json=payload) as response:
                    if response.status_code != 200:
                        error_text = await response.aread()
                        yield f"data: {json.dumps({'error': f'API Error: {response.status_code}'})}\n\n"
                        return

                    async for line in response.aiter_lines():
                        if not line.strip():
                            continue
                        if line.startswith("data: "):
                            data_str = line[6:]
                            if data_str == "[DONE]":
                                break

                            # 转发 DeepSeek 的原始数据或提取内容
                            try:
                                data_json = json.loads(data_str)
                                delta = data_json["choices"][0]["delta"]
                                # 兼容 R1 模型的思考过程（reasoning_content）
                                if "reasoning_content" in delta and delta["reasoning_content"]:
                                    yield f"data: {json.dumps({'content': delta['reasoning_content'], 'type': 'reasoning'})}\n\n"
                                elif "content" in delta and delta["content"]:
                                    # RAG 启用时，在正文首个 chunk 前注入来源标记
                                    if rag_enabled and not first_content_injected:
                                        rag_tag = "[基于课件知识图谱]\n\n"
                                        yield f"data: {json.dumps({'content': rag_tag, 'type': 'content'})}\n\n"
                                        first_content_injected = True
                                    yield f"data: {json.dumps({'content': delta['content'], 'type': 'content'})}\n\n"
                            except Exception:
                                continue

            except Exception as e:
                yield f"data: {json.dumps({'error': str(e)})}\n\n"

    return stream_generator()


# 一次性获取DeepSeek的响应
async def call_deepseek_api(
    messages: List[Dict[str, str]], 
    model: str = "deepseek-chat",
    temperature: float = 0.7,
    max_tokens: int = 2000,
    stream: bool = False
) -> str:
    """
    调用DeepSeek API进行智能问答
    
    Args:
        messages: 消息列表
        model: 模型名称 ("deepseek-chat" 或 "deepseek-reasoner")
        temperature: 温度参数 (0-1)
        max_tokens: 最大输出token数
        stream: 是否流式输出
    
    Returns:
        AI的回复文本
    """
    if not settings.deepseek_api_key:
        logger.error("DeepSeek API密钥未配置")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="DeepSeek API密钥未配置，请联系管理员"
        )
    
    headers = {
        "Authorization": f"Bearer {settings.deepseek_api_key}",
        "Content-Type": "application/json"
    }
    
    payload = {
        "model": model,
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
        "stream": stream
    }
    
    # 使用 httpx 异步客户端
    async with httpx.AsyncClient(timeout=DEEPSEEK_TIMEOUT) as client:
        for attempt in range(MAX_RETRIES):
            try:
                logger.info(f"调用DeepSeek API，模型: {model}, 消息数: {len(messages)}")
                
                response = await client.post(
                    DEEPSEEK_API_URL,
                    headers=headers,
                    json=payload
                )
                
                # 检查HTTP状态码
                if response.status_code != 200:
                    error_detail = f"HTTP {response.status_code}"
                    try:
                        error_data = response.json()
                        if "error" in error_data:
                            error_detail = error_data["error"].get("message", error_detail)
                    except:
                        error_detail = response.text[:200]  # 只取前200字符
                    
                    logger.error(f"DeepSeek API返回错误: {error_detail}")
                    
                    # 429 (速率限制) 或其他可重试的错误
                    if response.status_code in [429, 500, 502, 503, 504] and attempt < MAX_RETRIES - 1:
                        wait_time = RETRY_BACKOFF_FACTOR ** attempt
                        logger.warning(f"API调用失败，{wait_time}秒后重试 (尝试 {attempt + 1}/{MAX_RETRIES})")
                        await asyncio.sleep(wait_time)
                        continue
                    
                    raise HTTPException(
                        status_code=response.status_code,
                        detail=f"DeepSeek API调用失败: {error_detail}"
                    )
                
                # 解析响应
                result = response.json()
                
                # 验证响应格式
                if "choices" not in result or len(result["choices"]) == 0:
                    logger.error(f"DeepSeek API返回格式错误: {result}")
                    raise HTTPException(
                        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                        detail="DeepSeek API返回格式错误"
                    )
                
                # 提取回复内容
                message_content = result["choices"][0]["message"]["content"]
                
                # 如果使用R1模型，可以获取思考过程
                reasoning_content = result["choices"][0]["message"].get("reasoning_content")
                if reasoning_content:
                    logger.debug(f"模型思考过程: {reasoning_content[:100]}...")
                
                # 记录token使用情况
                if "usage" in result:
                    usage = result["usage"]
                    logger.info(f"Token使用 - 提示: {usage.get('prompt_tokens')}, "
                              f"完成: {usage.get('completion_tokens')}, "
                              f"总计: {usage.get('total_tokens')}")
                
                return message_content
                
            except httpx.TimeoutException:
                logger.error(f"DeepSeek API请求超时 (尝试 {attempt + 1}/{MAX_RETRIES})")
                if attempt < MAX_RETRIES - 1:
                    await asyncio.sleep(RETRY_BACKOFF_FACTOR ** attempt)
                    continue
                raise HTTPException(
                    status_code=status.HTTP_504_GATEWAY_TIMEOUT,
                    detail="DeepSeek API请求超时"
                )
                
            except httpx.RequestError as e:
                # 这样能看到最底层报错，比如是不是被防火墙拦截了
                print(f"DEBUG - 原始错误类型: {type(e)}")
                print(f"DEBUG - 原始错误详情: {repr(e)}") 
                logger.error(f"DeepSeek API请求失败: {str(e)}")
                if attempt < MAX_RETRIES - 1:
                    await asyncio.sleep(RETRY_BACKOFF_FACTOR ** attempt)
                    continue
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail=f"DeepSeek API服务不可用: {str(e)}"
                )
    
    # 如果所有重试都失败
    raise HTTPException(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        detail="DeepSeek API调用失败，已达最大重试次数"
    )


# ==================== 问题分类 & CoT Prompt 构建 ====================

# 证明/推导类关键词 → deepseek-reasoner
_PROOF_KEYWORDS_ZH = {
    '证明', '证', '归纳', '推导', '充分条件', '必要条件', '充要条件',
    '当且仅当', '反证', '矛盾', '构造', '存在性', '唯一性', '推论',
    '命题', '定理', '引理', '推论', '等价', '蕴含', '假设', '设'
}
_PROOF_KEYWORDS_EN = {
    'prove', 'proof', 'induction', 'iff', 'contradiction',
    'construct', 'derive', 'deduce', 'theorem', 'lemma', 'corollary',
    'suppose', 'assume', 'show that', 'necessary', 'sufficient'
}

# 算法/图论计算类关键词 → deepseek-reasoner
_ALGO_KEYWORDS_ZH = {
    '算法', '复杂度', '时间复杂度', '空间复杂度', '遍历', '最短路',
    '最小生成树', '拓扑排序', '搜索', '回溯', '贪心', '动态规划',
    '欧拉路', '哈密顿路', '着色', '匹配', '连通分量', '强连通'
}
_ALGO_KEYWORDS_EN = {
    'dfs', 'bfs', 'complexity', 'algorithm', 'traversal', 'shortest path',
    'spanning tree', 'topological', 'dynamic programming', 'greedy',
    'eulerian', 'hamiltonian', 'coloring', 'matching'
}


def _classify_question(text: str) -> tuple:
    """
    对用户问题做轻量关键词分类，返回 (question_type, recommended_model)。

    question_type : "proof" | "algorithm" | "general"
    recommended_model : "deepseek-reasoner" | "deepseek-chat"

    不调用任何 API，延迟可忽略不计。
    """
    text_lower = text.lower()

    if (any(kw in text for kw in _PROOF_KEYWORDS_ZH) or
            any(kw in text_lower for kw in _PROOF_KEYWORDS_EN)):
        return "proof", "deepseek-reasoner"

    if (any(kw in text for kw in _ALGO_KEYWORDS_ZH) or
            any(kw in text_lower for kw in _ALGO_KEYWORDS_EN)):
        return "algorithm", "deepseek-reasoner"

    return "general", "deepseek-chat"


# CoT 规范：按题型注入不同的分步思考约束
_COT_INSTRUCTIONS: Dict[str, str] = {
    "proof": """
【证明题解答规范（请严格遵循）】
① 明确已知条件与待证目标，用数学符号写出
② 选择证明策略并说明理由（直接证明 / 数学归纳法 / 反证法 / 构造法 / 等价变换）
③ 逐步展开推导，每一步均需注明所依据的定义、公理、定理或引理
④ 得出结论，检查证明的完整性与严密性
⑤ 若存在多种证法，简述替代思路""",

    "algorithm": """
【算法/复杂度题解答规范（请严格遵循）】
① 描述算法的核心思想与适用前提
② 用伪代码或分步流程清晰说明算法过程
③ 用小规模实例（3-5 个节点/元素）手动追踪一次完整执行过程
④ 逐层分析时间复杂度与空间复杂度，说明每步的复杂度来源
⑤ 指出算法的边界情况、特殊情况与注意事项""",

    "general": """
【回答规范】
① 先用 1-2 句给出核心定义或直接结论
② 用具体例子或反例辅助说明
③ 指出该知识点与其他概念的联系
④ 若学生可能存在常见误区，主动点出""",
}


def _build_system_prompt(question_type: str) -> str:
    """根据问题类型构建含 CoT 指导的系统提示词。"""
    base = (
        "你是一个专业的离散数学AI助教，专门帮助学生理解和解决离散数学相关的问题。\n\n"
        "你的职责包括：\n"
        "1. 解答关于集合论、图论、逻辑、代数结构、组合数学等离散数学领域的问题\n"
        "2. 提供清晰、详细的解释，引导学生理解概念而非直接给出答案\n"
        "3. 给出完整的解题步骤和思路\n"
        "4. 使用简单易懂的语言，适合大学生理解\n"
        "5. 当问题不明确时，主动询问细节\n\n"
        "通用要求：\n"
        "- 使用中文回答\n"
        "- 结构清晰，分点说明\n"
        "- 数学符号与公式使用 LaTeX 格式（行内用 $...$，块级用 $$...$$）\n"
        "- 如果问题超出离散数学范围，礼貌地说明你的专长领域"
    )
    cot = _COT_INSTRUCTIONS.get(question_type, _COT_INSTRUCTIONS["general"])
    return f"{base}\n\n{cot}"


@router.post("/chat")
async def chat_with_ai(request: dict):
    """
    AI聊天接口（支持知识图谱 RAG + 服务端 session 上下文管理 + 自动模型路由）

    请求体:
        {
            "message": "用户的问题",
            "session_id": "uuid",           # 可选；不传时若提供 student_number 则自动创建
            "student_number": "2021xxx",    # 可选；用于创建/关联 session
            "model": "deepseek-chat",       # 可选；不传或传 deepseek-chat 时启用自动路由
                                            # 传 deepseek-reasoner 则强制使用推理模型
            "temperature": 0.7,             # 可选，默认 0.7；自动路由到 reasoner 时降为 0.6
            "use_rag": true                 # 可选，是否启用知识图谱 RAG，默认 true
        }
    """
    user_message = request.get("message", "").strip()
    session_id: Optional[str] = request.get("session_id") or None
    student_number: Optional[str] = request.get("student_number") or None
    explicit_model: Optional[str] = request.get("model")   # None 表示未指定，走自动路由
    temperature = request.get("temperature", 0.7)
    use_rag = request.get("use_rag", True)

    if not user_message:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="消息内容不能为空"
        )

    if explicit_model and explicit_model not in ["deepseek-chat", "deepseek-reasoner"]:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"不支持的模型: {explicit_model}，请使用 deepseek-chat 或 deepseek-reasoner"
        )

    # ------------------------------------------------------------------
    # 0. 自动模型路由：若前端未强制指定 deepseek-reasoner，则按题型自动选择
    # ------------------------------------------------------------------
    question_type, auto_model = _classify_question(user_message)
    if explicit_model == "deepseek-reasoner":
        # 前端明确要求推理模型，直接使用
        model = "deepseek-reasoner"
        question_type = question_type  # 保留分类结果用于 CoT prompt
    elif explicit_model == "deepseek-chat":
        # 前端明确要求对话模型，但仍走自动路由（对话模型不能做复杂推理时提示）
        model = auto_model
    else:
        # 前端未指定：完全自动路由
        model = auto_model

    # deepseek-reasoner 推荐使用较低温度以保证推理稳定性
    if model == "deepseek-reasoner" and request.get("temperature") is None:
        temperature = 0.6

    logger.info(f"[ROUTE] 问题类型: {question_type} → 使用模型: {model} (temperature={temperature})")

    # ------------------------------------------------------------------
    # 1. Session 管理：查找或创建，写入用户消息，从 DB 构建上下文
    # ------------------------------------------------------------------
    history_from_db: List[Dict[str, str]] = []

    if session_id or student_number:
        conn = _get_db_connection()
        try:
            # 若无 session_id 且有 student_number，则新建 session
            if not session_id:
                student_pk = _resolve_student_pk(conn, student_number)
                if not student_pk:
                    raise HTTPException(status_code=404, detail="学生不存在")
                session_id = str(uuid.uuid4())

            # 解析 student_pk（session_id 已有时也需要用来更新 updated_at）
            if student_number:
                student_pk = _resolve_student_pk(conn, student_number)
                if not student_pk:
                    raise HTTPException(status_code=404, detail="学生不存在")
            else:
                # 从 session 查找 student_id
                cursor = conn.cursor()
                cursor.execute(
                    "SELECT student_id FROM chat_sessions WHERE id = ?", (session_id,)
                )
                row = cursor.fetchone()
                student_pk = row["student_id"] if row else None

            if student_pk:
                _ensure_session(conn, session_id, student_pk)

            # 写入用户消息
            now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
            conn.execute(
                "INSERT INTO chat_messages (id, session_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)",
                (str(uuid.uuid4()), session_id, "user", user_message, now),
            )
            conn.commit()

            # 从 DB 构建历史上下文（已包含刚写入的 user 消息）
            history_from_db = build_model_context(session_id, conn)
        except HTTPException:
            conn.close()
            raise
        except Exception as e:
            conn.close()
            logger.error(f"session 上下文处理失败: {e}", exc_info=True)
            session_id = None  # 降级为无状态模式
        else:
            conn.close()

    # ------------------------------------------------------------------
    # 2. 构建系统提示词（题型感知 CoT + 可选 RAG 上下文）
    # ------------------------------------------------------------------
    base_system_prompt = _build_system_prompt(question_type)

    knowledge_context = ""
    if use_rag:
        logger.info(f"[RAG-DEBUG] Chat接口启用RAG，用户消息: '{user_message}'")
        try:
            rag_service = get_rag_service()
            knowledge_context = await rag_service.retrieve_knowledge_context(
                query=user_message,
                max_entities=5,
                max_neighbors_per_entity=5
            )
            if knowledge_context:
                logger.warning(f"[RAG-DEBUG] Chat接口 RAG 检索成功，上下文长度: {len(knowledge_context)}")
                logger.warning(f"上下文: {knowledge_context}")
            else:
                logger.warning(f"[RAG-DEBUG] Chat接口 RAG 检索返回空上下文")
        except Exception as e:
            logger.error(f"[RAG-DEBUG] Chat接口 RAG 检索失败: {e}", exc_info=True)
            knowledge_context = ""

    rag_enabled = use_rag and knowledge_context
    if rag_enabled:
        rag_instruction = (
            "\n【知识图谱引用指南】\n"
            "以上提供了来自课件知识图谱的相关概念和关系。回答时请注意：\n"
            "1. 优先引用上述知识图谱中的概念名称、定义和关系进行解释\n"
            "2. 如果知识上下文不足以完整回答问题，再结合你的专业知识补充\n"
        )
        system_prompt = f"{base_system_prompt}\n\n{knowledge_context}\n{rag_instruction}"
    else:
        system_prompt = base_system_prompt

    # ------------------------------------------------------------------
    # 3. 组装 messages：system + DB 历史（已包含本轮 user 消息）
    #    若无 session，history_from_db 为空，则手动补一条 user 消息
    # ------------------------------------------------------------------
    messages: List[Dict[str, str]] = [{"role": "system", "content": system_prompt}]

    if history_from_db:
        messages.extend(history_from_db)
    else:
        # 无 session 降级模式：直接添加当前消息
        messages.append({"role": "user", "content": user_message})

    # ------------------------------------------------------------------
    # 4. 调用 DeepSeek，用 _stream_and_save 包装以持久化 assistant 回复
    # ------------------------------------------------------------------
    try:
        gen = await call_deepseek_api_stream(
            messages,
            model=model,
            temperature=temperature,
            rag_enabled=rag_enabled
        )
        return StreamingResponse(
            _stream_and_save(gen, session_id),
            media_type="text/event-stream",
            headers={"X-Session-Id": session_id} if session_id else {},
        )
    except HTTPException as e:
        raise e
    except Exception as e:
        logger.error(f"AI回答生成失败: {str(e)}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"AI回答生成失败: {str(e)}"
        )


@router.post("/explain-question")
async def explain_question(request: dict):
    """
    解释习题接口
    
    请求体:
        {
            "question_text": "题目内容",
            "options": ["选项A", "选项B", "选项C", "选项D"],
            "correct_answer": 0,
            "topic": "集合论"
        }
    """
    question_text = request.get("question_text", "")
    options = request.get("options", [])
    correct_answer = request.get("correct_answer", 0)
    topic = request.get("topic", "")
    
    if not question_text:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="题目内容不能为空"
        )
    
    # 构建解释提示词
    prompt = f"""请详细解释以下离散数学题目，帮助学生理解：

知识点：{topic}
题目：{question_text}
选项：{', '.join([f'{chr(65+i)}. {opt}' for i, opt in enumerate(options)]) if options else '无选项（问答题）'}
{"正确答案：" + chr(65 + correct_answer) if options else ""}

请提供：
1. 题目考查的知识点
2. 解题思路和方法
3. 详细的解题步骤
4. {"为什么其他选项是错误的" if options else "答案详解"}
5. 相关知识点总结

用中文回答，结构清晰，适合学生学习。"""
    messages = [{"role": "user", "content": prompt}]
    try:
        gen = await call_deepseek_api_stream(messages, temperature=0.5)
        return StreamingResponse(gen, media_type="text/event-stream")
    except HTTPException as e:
        raise e
    except Exception as e:
        logger.error(f"题目解释生成失败: {str(e)}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"题目解释生成失败: {str(e)}"
        )


@router.get("/health")
async def health_check():
    """
    健康检查接口
    """
    return {
        "status": "healthy",
        "service": "DeepSeek AI Service",
        "api_configured": bool(settings.deepseek_api_key),
        "api_url": DEEPSEEK_API_URL
    }


# 添加模型信息接口
@router.get("/models")
async def get_models():
    """
    获取可用模型信息
    """
    return {
        "models": [
            {
                "id": "deepseek-chat",
                "name": "DeepSeek V3",
                "description": "通用对话模型，适合日常问答和内容生成",
                "features": ["对话", "内容生成", "代码编写"]
            },
            {
                "id": "deepseek-reasoner",
                "name": "DeepSeek R1",
                "description": "深度推理模型，适合复杂逻辑推理和数学问题",
                "features": ["深度推理", "数学解题", "逻辑分析"]
            }
        ],
        "default": "deepseek-chat"
    }


@router.post("/chat-with-rag")
async def chat_with_rag(request: dict):
    """
    AI聊天接口（强制启用知识图谱 RAG）

    与 /chat 接口类似，但始终启用知识图谱检索增强。
    适合需要基于课件知识回答的场景。

    请求体:
        {
            "message": "用户的问题",
            "conversation_history": [],
            "model": "deepseek-chat",
            "temperature": 0.7
        }
    """
    # 强制启用 RAG
    request["use_rag"] = True
    return await chat_with_ai(request)


@router.post("/rag-retrieve")
async def rag_retrieve_debug(request: dict):
    """
    RAG 检索调试接口

    用于测试知识图谱检索功能，查看从 Neo4j 检索到的内容。

    请求体:
        {
            "query": "要检索的问题",
            "max_entities": 5
        }

    返回:
        {
            "query": "原始查询",
            "keywords": ["提取的关键词"],
            "entities": [...],
            "context": "格式化的知识上下文"
        }
    """
    query = request.get("query", "").strip()
    max_entities = request.get("max_entities", 5)

    if not query:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="查询内容不能为空"
        )

    try:
        rag_service = get_rag_service()

        # 提取关键词
        keywords = rag_service._extract_keywords(query)

        # 检索实体
        entities = await rag_service.search_entities_by_keywords(query, limit=max_entities)

        # 获取知识上下文
        context = await rag_service.retrieve_knowledge_context(
            query=query,
            max_entities=max_entities,
            max_neighbors_per_entity=5
        )

        return {
            "query": query,
            "keywords": keywords,
            "entity_count": len(entities),
            "entities": [
                {
                    "entity_id": e["entity_id"],
                    "entity_type": e["entity_type"],
                    "description_preview": e["description"][:100] + "..." if len(e["description"]) > 100 else e["description"]
                }
                for e in entities
            ],
            "context_length": len(context),
            "context": context if context else "未检索到相关知识"
        }

    except Exception as e:
        logger.exception(f"RAG 检索调试失败: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"检索失败: {str(e)}"
        )


@router.get("/rag-status")
async def rag_status():
    """
    RAG 服务状态检查
    检查 Neo4j 连接和知识图谱数据状态
    """
    try:
        rag_service = get_rag_service()
        driver = rag_service._get_driver()

        # 测试连接并获取统计信息
        with driver.session(database=settings.neo4j_database) as session:
            # 统计实体节点
            entity_result = session.run(
                """
                MATCH (n)
                WHERE n.entity_id IS NOT NULL
                RETURN count(n) as entity_count
                """
            )
            entity_count = entity_result.single()["entity_count"]

            # 统计关系
            rel_result = session.run(
                """
                MATCH ()-[r]->()
                WHERE exists(r.description)
                RETURN count(r) as rel_count
                """
            )
            rel_count = rel_result.single()["rel_count"]

            # 获取实体类型分布
            type_result = session.run(
                """
                MATCH (n)
                WHERE n.entity_id IS NOT NULL AND n.entity_type IS NOT NULL
                RETURN n.entity_type as type, count(n) as count
                ORDER BY count DESC
                LIMIT 10
                """
            )
            type_distribution = [{"type": r["type"], "count": r["count"]} for r in type_result]

            # 获取样本实体
            sample_result = session.run(
                """
                MATCH (n)
                WHERE n.entity_id IS NOT NULL
                RETURN n.entity_id as entity_id, n.entity_type as entity_type
                LIMIT 5
                """
            )
            sample_entities = [{"id": r["entity_id"], "type": r["entity_type"]} for r in sample_result]

        return {
            "status": "healthy",
            "neo4j_connected": True,
            "config": {
                "neo4j_uri": settings.neo4j_uri,
                "database": settings.neo4j_database,
                "username": settings.neo4j_username,
                "password_configured": bool(settings.neo4j_password)
            },
            "statistics": {
                "entity_count": entity_count,
                "relationship_count": rel_count,
                "type_distribution": type_distribution
            },
            "sample_entities": sample_entities,
            "message": f"Neo4j 连接正常，知识图谱包含 {entity_count} 个实体，{rel_count} 条关系"
        }

    except Exception as e:
        logger.error(f"[RAG-DEBUG] RAG 状态检查失败: {e}", exc_info=True)
        return {
            "status": "unhealthy",
            "neo4j_connected": False,
            "config": {
                "neo4j_uri": settings.neo4j_uri,
                "database": settings.neo4j_database,
                "username": settings.neo4j_username,
                "password_configured": bool(settings.neo4j_password)
            },
            "error": str(e),
            "message": f"Neo4j 连接失败: {str(e)}"
        }

if __name__ == "__main__":
    """
    RAG 实体检索测试

    用法:
    """
    #cd g:\LLM\four_cloud_dm\backend
    #python -m app.routers.deepseek_ai

    # 配置日志级别为 DEBUG 以便查看详细输出
    logging.basicConfig(
        level=logging.DEBUG,
        format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
    )
    import asyncio
    import os
    from pathlib import Path

    # 检查 .env 文件位置
    env_file_paths = [
        Path(".env"),
        Path("backend/.env"),
        Path("../.env"),
        Path(__file__).resolve().parents[3] / ".env"
    ]
    found_env = None
    for p in env_file_paths:
        if p.exists():
            found_env = p
            break

    if found_env:
        print(f"[INFO] 找到 .env 文件: {found_env}")
    else:
        print("[WARNING] 未找到 .env 文件!")

    async def test_rag_entity_retrieval():
        """测试 RAG 实体检索功能"""

        # 测试关键词 - 可修改此处测试不同概念
        A = ("Quantum是什么")

        print(f"\n{'='*60}")
        print(f"测试 RAG 实体检索")
        print(f"关键词: {A}")
        print(f"{'='*60}\n")

        # 诊断配置
        print("[0] 配置诊断:")
        print(f"    NEO4J_URI: {settings.neo4j_uri}")
        print(f"    NEO4J_USERNAME: {settings.neo4j_username}")
        print(f"    NEO4J_PASSWORD: {'*' * len(settings.neo4j_password) if settings.neo4j_password else '(未设置!)'}")
        print(f"    NEO4J_DATABASE: {settings.neo4j_database}")

        if not settings.neo4j_password:
            print("\n[ERROR] NEO4J_PASSWORD 未配置!")
            print("请确保 backend/.env 文件存在且包含:")
            print("    NEO4J_PASSWORD=your_actual_password")
            print("或在运行前设置环境变量:")
            print("    $env:NEO4J_PASSWORD='your_password' (PowerShell)")
            print("    export NEO4J_PASSWORD='your_password' (Bash)")
            return

        try:
            rag_service = get_rag_service()

            # 1. 提取关键词
            keywords = rag_service._extract_keywords(A)
            print(f"[1] 提取的关键词: {keywords}")
            print(f"    原始输入: '{A}'")

            # 2. 搜索匹配实体
            print(f"\n[2] 搜索匹配实体...")
            entities = await rag_service.search_entities_by_keywords(A, limit=5)
            print(f"    找到 {len(entities)} 个实体:")

            for i, entity in enumerate(entities, 1):
                print(f"\n    实体 {i}:")
                print(f"      - ID: {entity['entity_id']}")
                print(f"      - 类型: {entity['entity_type']}")
                desc = entity['description'][:80] + "..." if len(entity['description']) > 80 else entity['description']
                print(f"      - 描述: {desc}")

            # 3. 如果找到实体，测试邻居查询
            if entities:
                first_entity = entities[0]
                print(f"\n[3] 测试邻居查询 (实体: {first_entity['entity_id']})...")

                subgraph = await rag_service.get_entity_neighbors(
                    first_entity['entity_id'],
                    max_depth=2,
                    limit=10
                )

                center = subgraph.get('center')
                neighbors = subgraph.get('neighbors', [])
                relationships = subgraph.get('relationships', [])

                if center:
                    print(f"    中心实体: {center['entity_id']}")
                    print(f"    邻居数量: {len(neighbors)}")
                    print(f"    直接关系数量: {len(relationships)}")

                    if relationships:
                        print(f"\n    直接关系示例:")
                        for rel in relationships[:3]:
                            print(f"      - {rel['target']}: {rel['description']}")

            # 4. 生成知识上下文
            print(f"\n[4] 生成知识上下文...")
            context = await rag_service.retrieve_knowledge_context(
                query=A,
                max_entities=3,
                max_neighbors_per_entity=3
            )

            if context:
                print(f"    上下文长度: {len(context)} 字符")
                print(f"\n{'='*60}")
                print("知识上下文预览:")
                print(f"{'='*60}")
                print(context[:500] + "..." if len(context) > 500 else context)
            else:
                print("    未生成知识上下文 (可能未找到匹配实体)")

            print(f"\n{'='*60}")
            print("测试完成!")
            print(f"{'='*60}\n")

        except Exception as e:
            print(f"\n[ERROR] 测试失败: {e}")
            import traceback
            traceback.print_exc()

    # 运行测试
    asyncio.run(test_rag_entity_retrieval())
    