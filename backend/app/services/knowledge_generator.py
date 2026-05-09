"""
知识图谱生成服务模块

提供从课件生成知识图谱的完整流程：
1. 创建生成任务
2. 调用 RAG-Anything + LightRAG pipeline 处理 PDF
3. 从 Neo4j 同步生成的知识图谱数据到 SQLite
"""

import logging
import sqlite3
import uuid
from datetime import datetime
from pathlib import Path
from typing import Optional

from neo4j import Driver, GraphDatabase

from ..config import settings
from ..pipe_rag_anything.pipeline import process_document_pipeline
from ..pipe_rag_anything.paths import default_rag_output_dir, default_rag_working_dir

logger = logging.getLogger(__name__)


class KnowledgeGeneratorService:
    """知识图谱生成服务"""

    def __init__(self):
        self._tasks: dict[str, dict] = {}  # 内存中的任务状态缓存
        self._neo4j_driver: Optional[Driver] = None

    def _get_db_connection(self) -> sqlite3.Connection:
        """获取数据库连接"""
        db_path = settings.database_url.replace("sqlite:///", "")
        conn = sqlite3.connect(db_path)
        conn.row_factory = sqlite3.Row
        return conn

    def _get_neo4j_driver(self) -> Driver:
        """获取 Neo4j 驱动（懒加载）"""
        if self._neo4j_driver is None:
            self._neo4j_driver = GraphDatabase.driver(
                settings.neo4j_uri,
                auth=(settings.neo4j_username, settings.neo4j_password)
            )
        return self._neo4j_driver

    async def create_task(
        self,
        material_id: str,
        teacher_id: str,
        class_id: str
    ) -> str:
        """
        创建知识图谱生成任务

        Args:
            material_id: 课件ID
            teacher_id: 教师ID
            class_id: 班级ID

        Returns:
            task_id: 任务ID
        """
        task_id = str(uuid.uuid4())
        now = datetime.now().isoformat()

        conn = self._get_db_connection()
        try:
            cursor = conn.cursor()
            cursor.execute(
                """
                INSERT INTO knowledge_generation_tasks
                (id, material_id, teacher_id, class_id, status, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (task_id, material_id, teacher_id, class_id, "pending", now, now)
            )
            conn.commit()

            # 缓存任务状态
            self._tasks[task_id] = {
                "id": task_id,
                "material_id": material_id,
                "teacher_id": teacher_id,
                "class_id": class_id,
                "status": "pending",
                "error_message": None,
                "neo4j_graph_id": None,
                "node_count": 0,
                "link_count": 0,
                "started_at": None,
                "completed_at": None,
                "created_at": now,
                "updated_at": now,
            }

            logger.info(f"Created knowledge generation task: {task_id} for material: {material_id}")
            return task_id
        finally:
            conn.close()

    async def get_task(self, task_id: str) -> Optional[dict]:
        """获取任务状态"""
        # 先检查内存缓存
        if task_id in self._tasks:
            return self._tasks[task_id]

        # 从数据库查询
        conn = self._get_db_connection()
        try:
            cursor = conn.cursor()
            cursor.execute(
                "SELECT * FROM knowledge_generation_tasks WHERE id = ?",
                (task_id,)
            )
            row = cursor.fetchone()
            if row:
                return dict(row)
            return None
        finally:
            conn.close()

    async def get_tasks_by_class(self, class_id: str) -> list[dict]:
        """获取班级的所有生成任务"""
        conn = self._get_db_connection()
        try:
            cursor = conn.cursor()
            cursor.execute(
                """
                SELECT t.*, m.title as material_title, m.filename as material_filename
                FROM knowledge_generation_tasks t
                JOIN course_materials m ON t.material_id = m.id
                WHERE t.class_id = ?
                ORDER BY t.created_at DESC
                """,
                (class_id,)
            )
            rows = cursor.fetchall()
            return [dict(row) for row in rows]
        finally:
            conn.close()

    async def get_task_by_material(self, material_id: str) -> Optional[dict]:
        """获取课件的最新生成任务"""
        conn = self._get_db_connection()
        try:
            cursor = conn.cursor()
            cursor.execute(
                """
                SELECT * FROM knowledge_generation_tasks
                WHERE material_id = ?
                ORDER BY created_at DESC
                LIMIT 1
                """,
                (material_id,)
            )
            row = cursor.fetchone()
            if row:
                return dict(row)
            return None
        finally:
            conn.close()

    async def process_task(self, task_id: str, file_path: str):
        """
        处理知识图谱生成任务（异步执行）

        Args:
            task_id: 任务ID
            file_path: PDF 文件路径
        """
        try:
            # 更新任务状态为处理中
            await self._update_task_status(task_id, "processing")

            # 准备输出目录和工作目录
            output_dir = str(default_rag_output_dir())
            working_dir = str(default_rag_working_dir())

            logger.info(f"Starting RAG pipeline for task {task_id}, file: {file_path}")

            # 调用 RAG pipeline
            result = await process_document_pipeline(
                file_path=file_path,
                output_dir=output_dir,
                working_dir=working_dir,
                parser=settings.rag_parser,
                run_example_queries=False,
                configure_file_logging=True,
            )

            logger.info(f"RAG pipeline completed for task {task_id}: {result}")

            # 从 Neo4j 同步知识图谱数据到 SQLite
            sync_result = await self._sync_from_neo4j(task_id, working_dir)

            # 更新任务状态为完成
            await self._update_task_status(
                task_id,
                "completed",
                node_count=sync_result["node_count"],
                link_count=sync_result["link_count"],
                neo4j_graph_id=sync_result.get("graph_id")
            )

            logger.info(f"Task {task_id} completed successfully")

        except Exception as e:
            logger.exception(f"Failed to process task {task_id}: {e}")
            await self._update_task_status(task_id, "failed", error_message=str(e))

    async def _update_task_status(
        self,
        task_id: str,
        status: str,
        error_message: Optional[str] = None,
        node_count: int = 0,
        link_count: int = 0,
        neo4j_graph_id: Optional[str] = None
    ):
        """更新任务状态"""
        now = datetime.now().isoformat()

        conn = self._get_db_connection()
        try:
            cursor = conn.cursor()

            if status == "processing":
                cursor.execute(
                    """
                    UPDATE knowledge_generation_tasks
                    SET status = ?, started_at = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (status, now, now, task_id)
                )
                if task_id in self._tasks:
                    self._tasks[task_id]["status"] = status
                    self._tasks[task_id]["started_at"] = now

            elif status == "completed":
                cursor.execute(
                    """
                    UPDATE knowledge_generation_tasks
                    SET status = ?, node_count = ?, link_count = ?,
                        neo4j_graph_id = ?, completed_at = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (status, node_count, link_count, neo4j_graph_id, now, now, task_id)
                )
                if task_id in self._tasks:
                    self._tasks[task_id]["status"] = status
                    self._tasks[task_id]["node_count"] = node_count
                    self._tasks[task_id]["link_count"] = link_count
                    self._tasks[task_id]["neo4j_graph_id"] = neo4j_graph_id
                    self._tasks[task_id]["completed_at"] = now

            elif status == "failed":
                cursor.execute(
                    """
                    UPDATE knowledge_generation_tasks
                    SET status = ?, error_message = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (status, error_message, now, task_id)
                )
                if task_id in self._tasks:
                    self._tasks[task_id]["status"] = status
                    self._tasks[task_id]["error_message"] = error_message

            conn.commit()
        finally:
            conn.close()

    async def _sync_from_neo4j(self, task_id: str, working_dir: str) -> dict:
        """
        从 Neo4j 同步知识图谱数据到 SQLite

        Args:
            task_id: 任务ID
            working_dir: LightRAG 工作目录

        Returns:
            dict: 包含 node_count, link_count, graph_id
        """
        driver = self._get_neo4j_driver()
        conn = self._get_db_connection()

        nodes_added = []
        links_added = []

        try:
            # 从 Neo4j 查询知识图谱数据
            with driver.session(database=settings.neo4j_database) as session:
                # 查询所有带有 entity_id 属性的节点（不依赖标签）
                node_result = session.run(
                    """
                    MATCH (n)
                    WHERE n.entity_id IS NOT NULL
                    RETURN n.entity_id as entity_id, n.description as description
                    LIMIT 1000
                    """
                )

                nodes = []
                for record in node_result:
                    nodes.append({
                        "entity_id": record["entity_id"],
                        "description": record["description"]
                    })

                # 查询实体关系（源节点和目标节点都有 entity_id）
                link_result = session.run(
                    """
                    MATCH (a)-[r]->(b)
                    WHERE a.entity_id IS NOT NULL AND b.entity_id IS NOT NULL
                    RETURN a.entity_id as source, b.entity_id as target,
                           r.description as description, r.weight as weight
                    LIMIT 2000
                    """
                )

                links = []
                for record in link_result:
                    links.append({
                        "source": record["source"],
                        "target": record["target"],
                        "description": record["description"],
                        "weight": record.get("weight", 1)
                    })

            logger.info(f"Retrieved {len(nodes)} nodes and {len(links)} links from Neo4j")

            # 获取任务信息
            cursor = conn.cursor()
            cursor.execute(
                "SELECT material_id FROM knowledge_generation_tasks WHERE id = ?",
                (task_id,)
            )
            row = cursor.fetchone()
            if not row:
                raise ValueError(f"Task not found: {task_id}")
            material_id = row["material_id"]

            # 将节点写入 SQLite
            node_id_map = {}  # 实体名称 -> 节点ID 映射
            group_assignments = {}  # 用于分配 group_id

            for node in nodes:
                entity_id = node["entity_id"]
                description = node.get("description", "")

                # 根据实体名称推断分组（简单的启发式规则）
                group_id = self._infer_group_id(entity_id, group_assignments)

                # 检查节点是否已存在
                cursor.execute(
                    "SELECT id FROM knowledge_nodes WHERE label = ?",
                    (entity_id,)
                )
                existing = cursor.fetchone()

                if existing:
                    node_id = existing["id"]
                else:
                    node_id = str(uuid.uuid4())
                    now = datetime.now().isoformat()
                    cursor.execute(
                        """
                        INSERT INTO knowledge_nodes (id, label, group_id, description, created_at, updated_at)
                        VALUES (?, ?, ?, ?, ?, ?)
                        """,
                        (node_id, entity_id, group_id, description, now, now)
                    )
                    nodes_added.append(node_id)

                node_id_map[entity_id] = node_id

            # 将关系写入 SQLite
            for link in links:
                source_name = link["source"]
                target_name = link["target"]
                weight = link.get("weight", 1)

                source_id = node_id_map.get(source_name)
                target_id = node_id_map.get(target_name)

                if source_id and target_id:
                    # 检查关系是否已存在
                    cursor.execute(
                        "SELECT id FROM knowledge_links WHERE source = ? AND target = ?",
                        (source_id, target_id)
                    )
                    if not cursor.fetchone():
                        link_id = str(uuid.uuid4())
                        now = datetime.now().isoformat()
                        cursor.execute(
                            """
                            INSERT INTO knowledge_links (id, source, target, value, created_at)
                            VALUES (?, ?, ?, ?, ?)
                            """,
                            (link_id, source_id, target_id, weight, now)
                        )
                        links_added.append(link_id)

                        # 建立课件与知识图谱的映射
                        mapping_id = str(uuid.uuid4())
                        cursor.execute(
                            """
                            INSERT OR IGNORE INTO material_knowledge_mappings
                            (id, material_id, task_id, node_id, node_label, relevance_score, created_at)
                            VALUES (?, ?, ?, ?, ?, ?, ?)
                            """,
                            (mapping_id, material_id, task_id, source_id, source_name, 1.0, now)
                        )

            conn.commit()

            logger.info(
                f"Synced to SQLite: {len(nodes_added)} new nodes, {len(links_added)} new links"
            )

            return {
                "node_count": len(nodes_added),
                "link_count": len(links_added),
                "graph_id": task_id
            }

        except Exception as e:
            logger.exception(f"Failed to sync from Neo4j: {e}")
            conn.rollback()
            raise
        finally:
            conn.close()

    def _infer_group_id(self, entity_name: str, group_assignments: dict) -> int:
        """
        根据实体名称推断分组ID

        使用简单的启发式规则：
        - 检查是否有共同的词根或前缀
        - 相同词根的实体分配到同一组
        """
        # 简单的关键词匹配来分组
        keywords = {
            1: ["集合", "set", "subset", "union", "intersection"],
            2: ["图", "graph", "vertex", "edge", "path", "tree", "cycle"],
            3: ["逻辑", "logic", "proposition", "predicate", "proof"],
            4: ["代数", "algebra", "group", "ring", "field"],
            5: ["关系", "relation", "function", "mapping"],
            6: ["数", "number", "integer", "prime", "modular"],
        }

        entity_lower = entity_name.lower()

        for group_id, words in keywords.items():
            for word in words:
                if word in entity_lower:
                    return group_id

        # 如果没有匹配到关键词，分配一个新组
        next_group = len(group_assignments) + 7
        return next_group

    async def get_material_file_path(self, material_id: str) -> Optional[str]:
        """
        获取课件文件的绝对路径

        Args:
            material_id: 课件ID

        Returns:
            文件绝对路径或 None
        """
        conn = self._get_db_connection()
        try:
            cursor = conn.cursor()
            cursor.execute(
                "SELECT storage_path, filename FROM course_materials WHERE id = ?",
                (material_id,)
            )
            row = cursor.fetchone()
            if not row:
                return None

            storage_path = row["storage_path"]
            if not storage_path:
                # 如果没有 storage_path，说明是旧数据存储在 BLOB 中
                # 需要先将 BLOB 写入临时文件
                return None

            # 构建绝对路径
            base_dir = Path(settings.database_url.replace("sqlite:///", "")).parent.parent
            abs_path = base_dir / storage_path

            if abs_path.exists():
                return str(abs_path)
            return None
        finally:
            conn.close()

    async def sync_all_from_neo4j(self) -> dict:
        """
        从 Neo4j 全量同步所有知识图谱数据到 SQLite

        用于教师手动触发更新，会从 Neo4j 的 __Entity__ 节点和关系中
        读取所有数据并同步到 SQLite 的 knowledge_nodes 和 knowledge_links 表

        Returns:
            dict: 包含 node_count, link_count, updated_nodes, updated_links
        """
        driver = self._get_neo4j_driver()
        conn = self._get_db_connection()

        nodes_added = []
        nodes_updated = []
        links_added = []
        links_updated = []

        try:
            # 从 Neo4j 查询所有实体节点
            with driver.session(database=settings.neo4j_database) as session:
                # 查询所有带有 entity_id 属性的节点（不依赖标签）
                node_result = session.run(
                    """
                    MATCH (n)
                    WHERE n.entity_id IS NOT NULL
                    RETURN n.entity_id as entity_id,
                           n.entity_type as entity_type,
                           n.description as description,
                           n.file_path as file_path,
                           n.created_at as created_at
                    LIMIT 2000
                    """
                )

                nodes = []
                for record in node_result:
                    nodes.append({
                        "entity_id": record["entity_id"],
                        "entity_type": record["entity_type"],
                        "description": record["description"],
                        "file_path": record["file_path"],
                        "created_at": record["created_at"]
                    })

                # 查询所有实体关系（源节点和目标节点都有 entity_id）
                link_result = session.run(
                    """
                    MATCH (a)-[r]->(b)
                    WHERE a.entity_id IS NOT NULL AND b.entity_id IS NOT NULL
                    RETURN a.entity_id as source,
                           b.entity_id as target,
                           r.description as description,
                           r.weight as weight,
                           r.file_path as file_path,
                           r.keywords as keywords,
                           r.source_id as source_id,
                           r.created_at as created_at
                    LIMIT 3000
                    """
                )

                links = []
                for record in link_result:
                    links.append({
                        "source": record["source"],
                        "target": record["target"],
                        "description": record["description"],
                        "weight": record["weight"] if record["weight"] is not None else 1.0,
                        "file_path": record["file_path"],
                        "keywords": record["keywords"],
                        "source_id": record["source_id"],
                        "created_at": record["created_at"]
                    })

            logger.info(f"Retrieved {len(nodes)} nodes and {len(links)} links from Neo4j")

            cursor = conn.cursor()
            now = datetime.now().isoformat()

            # 清空现有数据（可选：或者选择增量更新）
            # 这里采用增量更新策略：存在的节点更新，不存在的插入

            # 同步节点到 SQLite
            node_id_map = {}  # entity_id -> SQLite node_id 映射
            group_assignments = {}  # 用于分配 group_id

            for node in nodes:
                entity_id = node["entity_id"]
                entity_type = node.get("entity_type", "")
                description = node.get("description", "")
                # file_path = node.get("file_path", "")  # 可以在未来扩展存储

                # 根据 entity_type 推断分组
                group_id = self._infer_group_id_by_type(entity_type, entity_id, group_assignments)

                # 检查节点是否已存在
                cursor.execute(
                    "SELECT id FROM knowledge_nodes WHERE label = ?",
                    (entity_id,)
                )
                existing = cursor.fetchone()

                if existing:
                    # 更新现有节点
                    node_uuid = existing["id"]
                    cursor.execute(
                        """
                        UPDATE knowledge_nodes 
                        SET group_id = ?, description = ?, updated_at = ?
                        WHERE id = ?
                        """,
                        (group_id, description, now, node_uuid)
                    )
                    nodes_updated.append(node_uuid)
                else:
                    # 插入新节点
                    node_uuid = str(uuid.uuid4())
                    cursor.execute(
                        """
                        INSERT INTO knowledge_nodes (id, label, group_id, description, created_at, updated_at)
                        VALUES (?, ?, ?, ?, ?, ?)
                        """,
                        (node_uuid, entity_id, group_id, description, now, now)
                    )
                    nodes_added.append(node_uuid)

                node_id_map[entity_id] = node_uuid

            # 同步关系到 SQLite
            for link in links:
                source_name = link["source"]
                target_name = link["target"]
                weight = int(link.get("weight", 1))
                # link_description = link.get("description", "")  # 可以在未来扩展存储
                # keywords = link.get("keywords", "")
                # file_path = link.get("file_path", "")

                source_id = node_id_map.get(source_name)
                target_id = node_id_map.get(target_name)

                if source_id and target_id:
                    # 检查关系是否已存在
                    cursor.execute(
                        "SELECT id, value FROM knowledge_links WHERE source = ? AND target = ?",
                        (source_id, target_id)
                    )
                    existing = cursor.fetchone()

                    if existing:
                        # 更新现有关系（更新权重）
                        if existing["value"] != weight:
                            cursor.execute(
                                """
                                UPDATE knowledge_links SET value = ? WHERE id = ?
                                """,
                                (weight, existing["id"])
                            )
                            links_updated.append(existing["id"])
                    else:
                        # 插入新关系
                        link_uuid = str(uuid.uuid4())
                        cursor.execute(
                            """
                            INSERT INTO knowledge_links (id, source, target, value, created_at)
                            VALUES (?, ?, ?, ?, ?)
                            """,
                            (link_uuid, source_id, target_id, weight, now)
                        )
                        links_added.append(link_uuid)

            conn.commit()

            logger.info(
                f"Sync completed: {len(nodes_added)} new nodes, {len(nodes_updated)} updated nodes, "
                f"{len(links_added)} new links, {len(links_updated)} updated links"
            )

            return {
                "node_count": len(nodes),
                "link_count": len(links),
                "nodes_added": len(nodes_added),
                "nodes_updated": len(nodes_updated),
                "links_added": len(links_added),
                "links_updated": len(links_updated)
            }

        except Exception as e:
            logger.exception(f"Failed to sync all from Neo4j: {e}")
            conn.rollback()
            raise
        finally:
            conn.close()

    def _infer_group_id_by_type(self, entity_type: str, entity_name: str, group_assignments: dict) -> int:
        """
        根据 entity_type 和 entity_name 推断分组ID

        Args:
            entity_type: 实体类型（如 "location", "organization", "person" 等）
            entity_name: 实体名称
            group_assignments: 分组分配记录

        Returns:
            int: 分组ID
        """
        # 首先根据 entity_type 分组
        type_to_group = {
            "location": 1,
            "organization": 2,
            "person": 3,
            "concept": 4,
            "technology": 5,
            "event": 6,
        }

        if entity_type:
            entity_type_lower = entity_type.lower()
            if entity_type_lower in type_to_group:
                return type_to_group[entity_type_lower]

        # 如果 entity_type 未匹配，回退到基于名称的启发式规则
        return self._infer_group_id(entity_name, group_assignments)

    def close(self):
        """关闭 Neo4j 连接"""
        if self._neo4j_driver:
            self._neo4j_driver.close()
            self._neo4j_driver = None


# 全局服务实例
_knowledge_generator_service: Optional[KnowledgeGeneratorService] = None


def get_knowledge_generator_service() -> KnowledgeGeneratorService:
    """获取知识图谱生成服务实例（单例）"""
    global _knowledge_generator_service
    if _knowledge_generator_service is None:
        _knowledge_generator_service = KnowledgeGeneratorService()
    return _knowledge_generator_service
