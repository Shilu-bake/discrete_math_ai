from fastapi import APIRouter, HTTPException
from typing import Optional
from ..config import settings
import sqlite3
import uuid
from datetime import datetime


def get_db_connection():
    conn = sqlite3.connect(settings.database_url.replace("sqlite:///", ""))
    conn.row_factory = sqlite3.Row
    return conn

router = APIRouter(tags=["announcements"])


@router.get("")
async def get_announcements(target_audience: Optional[str] = None, is_active: Optional[bool] = None):
    """获取公告列表"""
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        query = """
            SELECT a.*, u.name as created_by_name
            FROM announcements a
            LEFT JOIN users u ON a.created_by = u.id
            WHERE 1=1
        """
        params = []
        
        if target_audience:
            query += " AND (a.target_audience = ? OR a.target_audience = 'all')"
            params.append(target_audience)
        
        if is_active is not None:
            query += " AND a.is_active = ?"
            params.append(is_active)
        
        query += " ORDER BY a.created_at DESC"
        
        cursor.execute(query, params)
        rows = cursor.fetchall()
        
        announcements = []
        for row in rows:
            announcement = dict(row)
            announcements.append({
                "id": announcement["id"],
                "title": announcement["title"],
                "content": announcement["content"],
                "type": announcement["type"],
                "targetAudience": announcement["target_audience"],
                "createdAt": announcement["created_at"],
                "createdBy": announcement["created_by_name"] or "管理员",
                "isActive": bool(announcement["is_active"]),
            })
        
        return announcements
    finally:
        conn.close()


@router.post("")
async def create_announcement(request: dict):
    """创建新公告"""
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        announcement_id = str(uuid.uuid4())
        
        cursor.execute("""
            INSERT INTO announcements (id, title, content, type, target_audience, created_by, is_active)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        """, (
            announcement_id,
            request["title"],
            request["content"],
            request.get("type", "info"),
            request.get("targetAudience", "all"),
            request["createdBy"],
            request.get("isActive", True),
        ))
        
        conn.commit()
        
        return {"id": announcement_id, "message": "公告发布成功"}
    except Exception as e:
        conn.rollback()
        raise HTTPException(status_code=500, detail=f"发布公告失败: {str(e)}")
    finally:
        conn.close()


@router.delete("/{announcement_id}")
async def delete_announcement(announcement_id: str):
    """删除公告"""
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        
        # 检查公告是否存在
        cursor.execute("SELECT id FROM announcements WHERE id = ?", (announcement_id,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail="公告不存在")
        
        cursor.execute("DELETE FROM announcements WHERE id = ?", (announcement_id,))
        conn.commit()
        
        return {"message": "公告删除成功"}
    except HTTPException:
        raise
    except Exception as e:
        conn.rollback()
        raise HTTPException(status_code=500, detail=f"删除公告失败: {str(e)}")
    finally:
        conn.close()


@router.patch("/{announcement_id}")
async def update_announcement(announcement_id: str, request: dict):
    """更新公告"""
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        
        # 检查公告是否存在
        cursor.execute("SELECT id FROM announcements WHERE id = ?", (announcement_id,))
        if not cursor.fetchone():
            raise HTTPException(status_code=404, detail="公告不存在")
        
        # 构建更新字段
        update_fields = []
        params = []
        
        if "title" in request:
            update_fields.append("title = ?")
            params.append(request["title"])
        if "content" in request:
            update_fields.append("content = ?")
            params.append(request["content"])
        if "type" in request:
            update_fields.append("type = ?")
            params.append(request["type"])
        if "targetAudience" in request:
            update_fields.append("target_audience = ?")
            params.append(request["targetAudience"])
        if "isActive" in request:
            update_fields.append("is_active = ?")
            params.append(request["isActive"])
        
        if not update_fields:
            raise HTTPException(status_code=400, detail="没有要更新的字段")
        
        update_fields.append(f"updated_at = '{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}'")
        params.append(announcement_id)
        
        query = f"UPDATE announcements SET {', '.join(update_fields)} WHERE id = ?"
        cursor.execute(query, params)
        conn.commit()
        
        return {"message": "公告更新成功"}
    except HTTPException:
        raise
    except Exception as e:
        conn.rollback()
        raise HTTPException(status_code=500, detail=f"更新公告失败: {str(e)}")
    finally:
        conn.close()
