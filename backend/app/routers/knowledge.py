from pathlib import Path

from fastapi import APIRouter, HTTPException, BackgroundTasks
from typing import List, Optional
from pydantic import BaseModel
from ..models import KnowledgeNode, KnowledgeNodeCreate, KnowledgeNodeUpdate, KnowledgeLink, KnowledgeLinkCreate, KnowledgeLinkUpdate, KnowledgeGraphData
import sqlite3
from ..config import settings
import uuid
from datetime import datetime
import logging

from ..services.knowledge_generator import get_knowledge_generator_service

logger = logging.getLogger(__name__)
router = APIRouter()


# 请求/响应模型
class GenerateFromMaterialRequest(BaseModel):
    material_id: str
    teacher_id: str
    class_id: str


class GenerationTaskResponse(BaseModel):
    id: str
    material_id: str
    teacher_id: str
    class_id: str
    status: str
    error_message: Optional[str] = None
    neo4j_graph_id: Optional[str] = None
    node_count: int = 0
    link_count: int = 0
    started_at: Optional[str] = None
    completed_at: Optional[str] = None
    created_at: str
    updated_at: str
    material_title: Optional[str] = None
    material_filename: Optional[str] = None


class GenerationStatusResponse(BaseModel):
    id: str
    status: str
    error_message: Optional[str] = None
    node_count: int = 0
    link_count: int = 0
    progress_percent: int = 0


def get_db_connection():
    conn = sqlite3.connect(settings.database_url.replace("sqlite:///", ""))
    conn.row_factory = sqlite3.Row
    return conn


@router.get("/graph", response_model=KnowledgeGraphData)
async def get_knowledge_graph():
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        
        cursor.execute("SELECT * FROM knowledge_nodes")
        node_rows = cursor.fetchall()
        nodes = [KnowledgeNode(**dict(row)) for row in node_rows]
        
        cursor.execute("SELECT * FROM knowledge_links")
        link_rows = cursor.fetchall()
        links = [KnowledgeLink(**dict(row)) for row in link_rows]
        
        return KnowledgeGraphData(nodes=nodes, links=links)
    
    finally:
        conn.close()


@router.get("/nodes", response_model=List[KnowledgeNode])
async def get_knowledge_nodes(group_id: int = None):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        
        if group_id is not None:
            cursor.execute("SELECT * FROM knowledge_nodes WHERE group_id = ?", (group_id,))
        else:
            cursor.execute("SELECT * FROM knowledge_nodes")
        
        rows = cursor.fetchall()
        return [KnowledgeNode(**dict(row)) for row in rows]
    
    finally:
        conn.close()


@router.get("/nodes/{node_id}", response_model=KnowledgeNode)
async def get_knowledge_node(node_id: str):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM knowledge_nodes WHERE id = ?", (node_id,))
        row = cursor.fetchone()
        
        if not row:
            raise HTTPException(status_code=404, detail="知识节点不存在")
        
        return KnowledgeNode(**dict(row))
    
    finally:
        conn.close()


@router.post("/nodes", response_model=KnowledgeNode)
async def create_knowledge_node(node: KnowledgeNodeCreate):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        node_id = str(uuid.uuid4())
        
        cursor.execute("""
            INSERT INTO knowledge_nodes (id, label, group_id, description)
            VALUES (?, ?, ?, ?)
        """, (node_id, node.label, node.group_id, node.description))
        
        conn.commit()
        
        cursor.execute("SELECT * FROM knowledge_nodes WHERE id = ?", (node_id,))
        row = cursor.fetchone()
        
        return KnowledgeNode(**dict(row))
    
    finally:
        conn.close()


@router.put("/nodes/{node_id}", response_model=KnowledgeNode)
async def update_knowledge_node(node_id: str, node: KnowledgeNodeUpdate):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        
        update_data = {k: v for k, v in node.model_dump(exclude_unset=True).items() if v is not None}
        if not update_data:
            raise HTTPException(status_code=400, detail="没有提供更新数据")
        
        set_clause = ", ".join([f"{key} = ?" for key in update_data.keys()])
        values = list(update_data.values()) + [node_id]
        
        cursor.execute(f"UPDATE knowledge_nodes SET {set_clause}, updated_at = ? WHERE id = ?", 
                      values + [datetime.now()])
        
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="知识节点不存在")
        
        conn.commit()
        
        cursor.execute("SELECT * FROM knowledge_nodes WHERE id = ?", (node_id,))
        row = cursor.fetchone()
        
        return KnowledgeNode(**dict(row))
    
    finally:
        conn.close()


@router.delete("/nodes/{node_id}")
async def delete_knowledge_node(node_id: str):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        cursor.execute("DELETE FROM knowledge_nodes WHERE id = ?", (node_id,))
        
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="知识节点不存在")
        
        conn.commit()
        return {"message": "知识节点删除成功"}
    
    finally:
        conn.close()


@router.get("/links", response_model=List[KnowledgeLink])
async def get_knowledge_links():
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM knowledge_links")
        rows = cursor.fetchall()
        return [KnowledgeLink(**dict(row)) for row in rows]
    
    finally:
        conn.close()


@router.post("/links", response_model=KnowledgeLink)
async def create_knowledge_link(link: KnowledgeLinkCreate):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        
        cursor.execute("SELECT * FROM knowledge_nodes WHERE id = ?", (link.source,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail="源节点不存在")
        
        cursor.execute("SELECT * FROM knowledge_nodes WHERE id = ?", (link.target,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail="目标节点不存在")
        
        link_id = str(uuid.uuid4())
        
        cursor.execute("""
            INSERT INTO knowledge_links (id, source, target, value)
            VALUES (?, ?, ?, ?)
        """, (link_id, link.source, link.target, link.value))
        
        conn.commit()
        
        cursor.execute("SELECT * FROM knowledge_links WHERE id = ?", (link_id,))
        row = cursor.fetchone()
        
        return KnowledgeLink(**dict(row))
    
    finally:
        conn.close()


@router.put("/links/{link_id}", response_model=KnowledgeLink)
async def update_knowledge_link(link_id: str, link: KnowledgeLinkUpdate):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        
        update_data = {k: v for k, v in link.model_dump(exclude_unset=True).items() if v is not None}
        if not update_data:
            raise HTTPException(status_code=400, detail="没有提供更新数据")
        
        if 'source' in update_data:
            cursor.execute("SELECT * FROM knowledge_nodes WHERE id = ?", (update_data['source'],))
            if not cursor.fetchone():
                raise HTTPException(status_code=404, detail="源节点不存在")
        
        if 'target' in update_data:
            cursor.execute("SELECT * FROM knowledge_nodes WHERE id = ?", (update_data['target'],))
            if not cursor.fetchone():
                raise HTTPException(status_code=404, detail="目标节点不存在")
        
        set_clause = ", ".join([f"{key} = ?" for key in update_data.keys()])
        values = list(update_data.values()) + [link_id]
        
        cursor.execute(f"UPDATE knowledge_links SET {set_clause} WHERE id = ?", values)
        
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="知识关系不存在")
        
        conn.commit()
        
        cursor.execute("SELECT * FROM knowledge_links WHERE id = ?", (link_id,))
        row = cursor.fetchone()
        
        return KnowledgeLink(**dict(row))
    
    finally:
        conn.close()


@router.delete("/links/{link_id}")
async def delete_knowledge_link(link_id: str):
    conn = get_db_connection()

    try:
        cursor = conn.cursor()
        cursor.execute("DELETE FROM knowledge_links WHERE id = ?", (link_id,))

        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="知识关系不存在")

        conn.commit()
        return {"message": "知识关系删除成功"}

    finally:
        conn.close()


@router.post("/generate-from-material", response_model=GenerationTaskResponse)
async def generate_from_material(
    request: GenerateFromMaterialRequest,
    background_tasks: BackgroundTasks
):
    """
    从课件生成知识图谱（异步任务）

    - 创建生成任务
    - 后台异步调用 RAG pipeline 处理 PDF
    - 从 Neo4j 同步知识图谱数据到 SQLite
    """
    service = get_knowledge_generator_service()

    # 检查课件是否存在
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT storage_path, title, filename, teacher_id FROM course_materials WHERE id = ? AND class_id = ?",
            (request.material_id, request.class_id)
        )
        material = cursor.fetchone()
        if not material:
            raise HTTPException(status_code=404, detail="课件不存在")

        storage_path = material["storage_path"]
        if not storage_path:
            raise HTTPException(status_code=400, detail="课件文件不存在（旧数据格式不支持）")

        # 构建绝对路径
        base_dir = Path(settings.database_url.replace("sqlite:///", "")).parent.parent
        file_path = str( base_dir /"backend"/ storage_path)


        if not Path(file_path).exists():
            raise HTTPException(status_code=404,detail=f"file_path:{file_path} does not exist")
            raise HTTPException(status_code=404, detail="课件文件已丢失")

    finally:
        conn.close()

    # 检查是否已有进行中的任务
    existing_task = await service.get_task_by_material(request.material_id)
    if existing_task and existing_task["status"] == "processing":
        raise HTTPException(
            status_code=409,
            detail=f"该课件已有进行中的生成任务: {existing_task['id']}"
        )

    # 创建新任务
    task_id = await service.create_task(
        material_id=request.material_id,
        teacher_id=request.teacher_id,
        class_id=request.class_id
    )

    # 添加到后台任务队列
    background_tasks.add_task(service.process_task, task_id, file_path)

    logger.info(f"Created knowledge generation task {task_id} for material {request.material_id}")

    # 返回任务信息
    task = await service.get_task(task_id)
    return GenerationTaskResponse(
        id=task["id"],
        material_id=task["material_id"],
        teacher_id=task["teacher_id"],
        class_id=task["class_id"],
        status=task["status"],
        error_message=task.get("error_message"),
        neo4j_graph_id=task.get("neo4j_graph_id"),
        node_count=task.get("node_count", 0),
        link_count=task.get("link_count", 0),
        started_at=task.get("started_at"),
        completed_at=task.get("completed_at"),
        created_at=task["created_at"],
        updated_at=task["updated_at"],
        material_title=material["title"],
        material_filename=material["filename"]
    )


@router.get("/generation-status/{task_id}", response_model=GenerationStatusResponse)
async def get_generation_status(task_id: str):
    """获取知识图谱生成任务的状态"""
    service = get_knowledge_generator_service()
    task = await service.get_task(task_id)

    if not task:
        raise HTTPException(status_code=404, detail="任务不存在")

    # 计算进度百分比
    progress = 0
    if task["status"] == "pending":
        progress = 0
    elif task["status"] == "processing":
        progress = 50
    elif task["status"] == "completed":
        progress = 100
    elif task["status"] == "failed":
        progress = 0

    return GenerationStatusResponse(
        id=task["id"],
        status=task["status"],
        error_message=task.get("error_message"),
        node_count=task.get("node_count", 0),
        link_count=task.get("link_count", 0),
        progress_percent=progress
    )


@router.get("/generation-tasks/{class_id}", response_model=List[GenerationTaskResponse])
async def get_generation_tasks(class_id: str, teacher_id: Optional[str] = None):
    """获取班级的所有知识图谱生成任务"""
    service = get_knowledge_generator_service()
    tasks = await service.get_tasks_by_class(class_id)

    # 如果指定了 teacher_id，进行权限过滤
    if teacher_id:
        tasks = [t for t in tasks if t["teacher_id"] == teacher_id]

    return [
        GenerationTaskResponse(
            id=task["id"],
            material_id=task["material_id"],
            teacher_id=task["teacher_id"],
            class_id=task["class_id"],
            status=task["status"],
            error_message=task.get("error_message"),
            neo4j_graph_id=task.get("neo4j_graph_id"),
            node_count=task.get("node_count", 0),
            link_count=task.get("link_count", 0),
            started_at=task.get("started_at"),
            completed_at=task.get("completed_at"),
            created_at=task["created_at"],
            updated_at=task["updated_at"],
            material_title=task.get("material_title"),
            material_filename=task.get("material_filename")
        )
        for task in tasks
    ]


@router.get("/materials-with-graph/{class_id}")
async def get_materials_with_graph_status(class_id: str, teacher_id: Optional[str] = None):
    """
    获取班级的所有课件及其知识图谱生成状态

    用于教师端选择课件生成知识图谱时的列表展示
    """
    conn = get_db_connection()
    try:
        cursor = conn.cursor()

        # 查询课件及其最新的生成任务状态
        cursor.execute(
            """
            SELECT
                m.id,
                m.title,
                m.filename,
                m.file_type,
                m.file_size,
                m.description,
                m.chapter,
                m.created_at,
                t.id as task_id,
                t.status as task_status,
                t.node_count,
                t.link_count,
                t.created_at as task_created_at
            FROM course_materials m
            LEFT JOIN (
                SELECT DISTINCT material_id, id, status, node_count, link_count, created_at
                FROM knowledge_generation_tasks
                WHERE (material_id, created_at) IN (
                    SELECT material_id, MAX(created_at)
                    FROM knowledge_generation_tasks
                    GROUP BY material_id
                )
            ) t ON m.id = t.material_id
            WHERE m.class_id = ?
            ORDER BY m.created_at DESC
            """,
            (class_id,)
        )

        rows = cursor.fetchall()
        materials = []

        for row in rows:
            materials.append({
                "id": row["id"],
                "title": row["title"],
                "filename": row["filename"],
                "file_type": row["file_type"],
                "file_size": row["file_size"],
                "description": row["description"],
                "chapter": row["chapter"],
                "created_at": row["created_at"],
                "knowledge_graph": {
                    "task_id": row["task_id"],
                    "status": row["task_status"],
                    "node_count": row["node_count"] or 0,
                    "link_count": row["link_count"] or 0,
                    "task_created_at": row["task_created_at"]
                } if row["task_id"] else None
            })

        return materials

    finally:
        conn.close()


# 响应模型
class SyncFromNeo4jResponse(BaseModel):
    success: bool
    message: str
    node_count: int
    link_count: int
    nodes_added: int
    nodes_updated: int
    links_added: int
    links_updated: int


@router.post("/sync-from-neo4j", response_model=SyncFromNeo4jResponse)
async def sync_from_neo4j():
    """
    手动触发从 Neo4j 同步知识图谱数据到 SQLite

    用于教师端点击"更新图谱"按钮时，从 Neo4j 的 __Entity__ 节点和关系中
    读取所有最新数据并同步到 SQLite 的 knowledge_nodes 和 knowledge_links 表

    - 查询 Neo4j 中所有实体节点（包含 entity_id, entity_type, description 等属性）
    - 查询 Neo4j 中所有实体关系（包含 description, weight, keywords 等属性）
    - 增量更新到 SQLite：存在的更新，不存在的新增
    """
    try:
        service = get_knowledge_generator_service()
        result = await service.sync_all_from_neo4j()

        return SyncFromNeo4jResponse(
            success=True,
            message=f"成功从 Neo4j 同步知识图谱数据：新增 {result['nodes_added']} 个节点，"
                    f"更新 {result['nodes_updated']} 个节点，"
                    f"新增 {result['links_added']} 条关系，"
                    f"更新 {result['links_updated']} 条关系",
            node_count=result["node_count"],
            link_count=result["link_count"],
            nodes_added=result["nodes_added"],
            nodes_updated=result["nodes_updated"],
            links_added=result["links_added"],
            links_updated=result["links_updated"]
        )
    except Exception as e:
        logger.exception(f"Failed to sync from Neo4j: {e}")
        raise HTTPException(status_code=500, detail=f"同步失败: {str(e)}")
