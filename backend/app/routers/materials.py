from fastapi import APIRouter, HTTPException, UploadFile, File, Form, Query
from typing import Tuple
import sqlite3
import uuid
from datetime import datetime
from ..config import settings
from urllib.parse import quote  
from fastapi.responses import Response
from pathlib import Path
import os

router = APIRouter()


def get_db_connection():
    conn = sqlite3.connect(settings.database_url.replace("sqlite:///", ""))
    conn.row_factory = sqlite3.Row
    return conn


def _storage_root() -> Path:
    root = Path(__file__).resolve().parents[2] / "storage" / "materials"
    root.mkdir(parents=True, exist_ok=True)
    return root


def _ensure_teacher_owns_class(cursor: sqlite3.Cursor, class_id: str, teacher_id: str) -> None:
    cursor.execute(
        "SELECT id FROM classes WHERE id = ? AND teacher_id = ?",
        (class_id, teacher_id),
    )
    if not cursor.fetchone():
        raise HTTPException(status_code=404, detail="班级不存在或您不是该班级的教师")


def _ensure_folder_in_class(cursor: sqlite3.Cursor, folder_id: str, class_id: str) -> sqlite3.Row:
    cursor.execute("SELECT * FROM folders WHERE id = ? AND class_id = ?", (folder_id, class_id))
    folder = cursor.fetchone()
    if not folder:
        raise HTTPException(status_code=404, detail="文件夹不存在")
    return folder


def _folder_is_descendant(cursor: sqlite3.Cursor, class_id: str, ancestor_id: str, maybe_descendant_id: str) -> bool:
    """Return True if maybe_descendant_id is inside ancestor_id (including itself)."""
    if ancestor_id == maybe_descendant_id:
        return True

    current = maybe_descendant_id
    visited = set()
    while current:
        if current in visited:
            break
        visited.add(current)
        cursor.execute(
            "SELECT parent_id FROM folders WHERE id = ? AND class_id = ?",
            (current, class_id),
        )
        row = cursor.fetchone()
        if not row:
            return False
        parent_id = row["parent_id"]
        if parent_id == ancestor_id:
            return True
        current = parent_id

    return False


async def _save_upload_to_disk(class_id: str, file: UploadFile) -> Tuple[str, int]:
    """Save UploadFile to disk. Return (storage_path, file_size)."""
    root = _storage_root() / class_id
    root.mkdir(parents=True, exist_ok=True)

    safe_name = os.path.basename(file.filename or "upload")
    stored_name = f"{uuid.uuid4()}_{safe_name}"
    target = root / stored_name

    total = 0
    with target.open("wb") as f:
        while True:
            chunk = await file.read(1024 * 1024)
            if not chunk:
                break
            total += len(chunk)
            if total > 50 * 1024 * 1024:
                try:
                    f.close()
                finally:
                    if target.exists():
                        target.unlink(missing_ok=True)  # type: ignore[arg-type]
                raise HTTPException(status_code=413, detail="文件大小不能超过50MB")
            f.write(chunk)

    rel_path = str(Path("storage") / "materials" / class_id / stored_name)
    return rel_path.replace("\\", "/"), total


@router.post("/folders")
async def create_folder(
    class_id: str = Form(...),
    teacher_id: str = Form(...),
    name: str = Form(...),
    parent_id: str = Form(None)
):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        
        _ensure_teacher_owns_class(cursor, class_id, teacher_id)
        
        # 验证父文件夹
        if parent_id:
            _ensure_folder_in_class(cursor, parent_id, class_id)
        
        # 创建文件夹
        folder_id = str(uuid.uuid4())
        
        cursor.execute("""
            INSERT INTO folders 
            (id, class_id, teacher_id, name, parent_id)
            VALUES (?, ?, ?, ?, ?)
        """, (
            folder_id,
            class_id,
            teacher_id,
            name,
            parent_id
        ))
        
        conn.commit()
        
        return {
            "id": folder_id,
            "class_id": class_id,
            "teacher_id": teacher_id,
            "name": name,
            "parent_id": parent_id,
            "created_at": datetime.now().isoformat()
        }
        
    finally:
        conn.close()


@router.get("/folders/class/{class_id}")
async def get_class_folders(class_id: str):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        
        cursor.execute("""
            SELECT id, class_id, teacher_id, name, parent_id, created_at
            FROM folders 
            WHERE class_id = ?
            ORDER BY created_at DESC
        """, (class_id,))
        
        folders = []
        for row in cursor.fetchall():
            folders.append({
                "id": row["id"],
                "class_id": row["class_id"],
                "teacher_id": row["teacher_id"],
                "name": row["name"],
                "parent_id": row["parent_id"],
                "created_at": row["created_at"]
            })
        
        return folders
        
    finally:
        conn.close()


@router.post("/")
async def upload_course_material(
    class_id: str = Form(...),
    teacher_id: str = Form(...),
    title: str = Form(None),
    description: str = Form(None),
    chapter: str = Form(None),
    folder_id: str = Form(None),
    file: UploadFile = File(...)
):
    title = title if title else file.filename
    conn = get_db_connection()
    
    
    try:
        cursor = conn.cursor()

        _ensure_teacher_owns_class(cursor, class_id, teacher_id)
        
        # 验证文件夹
        if folder_id:
            _ensure_folder_in_class(cursor, folder_id, class_id)

        storage_path, file_size = await _save_upload_to_disk(class_id, file)
        
        # 创建课件记录
        material_id = str(uuid.uuid4())
        
        cursor.execute("""
            INSERT INTO course_materials 
            (id, class_id, teacher_id, folder_id, title, filename, file_type, file_size, file_data, storage_path, description, chapter)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            material_id,
            class_id,
            teacher_id,
            folder_id,
            title,
            file.filename,
            file.content_type or 'application/octet-stream',
            file_size,
            b"",  
            storage_path,
            description,
            chapter
        ))
        
        conn.commit()
        
        return {
            "id": material_id,
            "class_id": class_id,
            "teacher_id": teacher_id,
            "folder_id": folder_id,
            "title": title,
            "filename": file.filename,
            "file_type": file.content_type or 'application/octet-stream',
            "file_size": file_size,
            "storage_path": storage_path,
            "description": description,
            "chapter": chapter,
            "created_at": datetime.now().isoformat()
        }
        
    finally:
        conn.close()

@router.get("/class/{class_id}")
async def get_class_materials(class_id: str):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        
        cursor.execute("""
            SELECT id, class_id, teacher_id, folder_id, title, filename, file_type, file_size, storage_path, description, chapter, created_at
            FROM course_materials 
            WHERE class_id = ?
            ORDER BY COALESCE(chapter, '未分类'), created_at DESC
        """, (class_id,))
        
        materials = []
        for row in cursor.fetchall():
            materials.append({
                "id": row["id"],
                "class_id": row["class_id"],
                "teacher_id": row["teacher_id"],
                "folder_id": row["folder_id"],
                "title": row["title"],
                "filename": row["filename"] or "",
                "file_type": row["file_type"],
                "file_size": row["file_size"],
                "storage_path": row["storage_path"],
                "description": row["description"] or "",
                "chapter": row["chapter"] or "未分类",
                "created_at": row["created_at"]
            })
        
        return materials
        
    finally:
        conn.close()

@router.get("/class/{class_id}/chapters")
async def get_class_chapters(class_id: str):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        
        cursor.execute("""
            SELECT DISTINCT chapter
            FROM course_materials 
            WHERE class_id = ? AND chapter IS NOT NULL AND chapter != ''
            ORDER BY chapter
        """, (class_id,))
        
        chapters = [row["chapter"] for row in cursor.fetchall()]
        
        return {"chapters": chapters}
        
    finally:
        conn.close()

@router.get("/{material_id}")
async def get_material(material_id: str):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        
        cursor.execute("""
            SELECT * FROM course_materials WHERE id = ?
        """, (material_id,))
        
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="课件不存在")
        
        return {
            "id": row["id"],
            "class_id": row["class_id"],
            "teacher_id": row["teacher_id"],
            "title": row["title"],
            "filename": row["filename"] or "",
            "file_type": row["file_type"],
            "file_size": row["file_size"],
            "description": row["description"] or "",
            "chapter": row["chapter"] or "未分类",
            "created_at": row["created_at"]
        }
        
    finally:
        conn.close()

@router.get("/{material_id}/download")
async def download_material(material_id: str):
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute("""
            SELECT filename, file_type, file_data, storage_path FROM course_materials WHERE id = ?
        """, (material_id,))
        
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="课件不存在")
        
        filename = row["filename"]
        # 核心修改：对中文文件名进行 URL 编码
        # 例如："课件.pdf" 会变成 "%E8%AF%BE%E4%BB%B6.pdf"
        encoded_filename = quote(filename) 
        
        content: bytes
        storage_path = row["storage_path"]
        if storage_path:
            abs_path = Path(__file__).resolve().parents[2] / storage_path
            if not abs_path.exists():
                raise HTTPException(status_code=404, detail="文件不存在（存储已丢失）")
            content = abs_path.read_bytes()
        else:
            content = row["file_data"]

        return Response(
            content=content,
            media_type=row["file_type"],
            headers={
                "Content-Disposition": f"attachment; filename*=UTF-8''{encoded_filename}"
            },
        )
        
    finally:
        conn.close()

@router.delete("/{material_id}")
async def delete_material(
    material_id: str,
    teacher_id: str = Query(..., description="教师用户 ID，用于校验权限"),
):
    conn = get_db_connection()
    
    try:
        cursor = conn.cursor()
        
        # 验证课件是否存在且属于该教师
        cursor.execute(
            "SELECT id, teacher_id, storage_path FROM course_materials WHERE id = ? AND teacher_id = ?",
            (material_id, teacher_id),
        )
        row = cursor.fetchone()

        if not row:
            raise HTTPException(status_code=404, detail="课件不存在或您没有权限删除")

        storage_path = row["storage_path"]
        if storage_path:
            abs_path = Path(__file__).resolve().parents[2] / storage_path
            if abs_path.exists():
                abs_path.unlink(missing_ok=True)  # type: ignore[arg-type]
        
        cursor.execute("DELETE FROM course_materials WHERE id = ?", (material_id,))
        conn.commit()
        
        return {"message": "课件删除成功"}
        
    finally:
        conn.close()


@router.delete("/folders/{folder_id}")
async def delete_folder(
    folder_id: str,
    teacher_id: str = Query(..., description="教师用户 ID，用于校验权限"),
):
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        
        # 验证文件夹是否存在
        cursor.execute("SELECT * FROM folders WHERE id = ?", (folder_id,))
        folder = cursor.fetchone()
        if not folder:
            raise HTTPException(status_code=404, detail="文件夹不存在")
        
        # 验证权限
        if folder["teacher_id"] != teacher_id:
            raise HTTPException(status_code=403, detail="无权删除此文件夹")
        
        # 递归删除该文件夹及其所有子文件夹、文件
        to_delete = [folder_id]
        all_folder_ids = []
        while to_delete:
            fid = to_delete.pop()
            all_folder_ids.append(fid)
            cursor.execute("SELECT id FROM folders WHERE parent_id = ?", (fid,))
            to_delete.extend([r["id"] for r in cursor.fetchall()])

        if all_folder_ids:
            placeholders = ",".join(["?"] * len(all_folder_ids))
            cursor.execute(
                f"SELECT id, storage_path FROM course_materials WHERE folder_id IN ({placeholders})",
                all_folder_ids,
            )
            for r in cursor.fetchall():
                sp = r["storage_path"]
                if sp:
                    abs_path = Path(__file__).resolve().parents[2] / sp
                    if abs_path.exists():
                        abs_path.unlink(missing_ok=True)  # type: ignore[arg-type]
            cursor.execute(
                f"DELETE FROM course_materials WHERE folder_id IN ({placeholders})",
                all_folder_ids,
            )
            cursor.execute(
                f"DELETE FROM folders WHERE id IN ({placeholders})",
                all_folder_ids,
            )

        conn.commit()
        
        return {"message": "文件夹删除成功"}
    finally:
        conn.close()


@router.put("/folders/{folder_id}")
async def update_folder(
    folder_id: str,
    name: str = Form(...),
    teacher_id: str = Form(...)
):
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        
        # 验证文件夹是否存在
        cursor.execute("SELECT * FROM folders WHERE id = ?", (folder_id,))
        folder = cursor.fetchone()
        if not folder:
            raise HTTPException(status_code=404, detail="文件夹不存在")
        
        # 验证权限
        if folder["teacher_id"] != teacher_id:
            raise HTTPException(status_code=403, detail="无权修改此文件夹")
        
        # 更新文件夹名称
        cursor.execute("UPDATE folders SET name = ? WHERE id = ?", (name, folder_id))
        conn.commit()
        
        return {"message": "文件夹更新成功", "name": name}
    finally:
        conn.close()


@router.get("/explorer/class/{class_id}")
async def get_explorer_children(class_id: str, parent_id: str = Query(None)):
    """List immediate children folders/files for a class and parent folder (null for root)."""
    conn = get_db_connection()
    try:
        cursor = conn.cursor()

        if parent_id:
            cursor.execute("SELECT id FROM folders WHERE id = ? AND class_id = ?", (parent_id, class_id))
            if not cursor.fetchone():
                raise HTTPException(status_code=404, detail="文件夹不存在")

        if parent_id:
            cursor.execute(
                "SELECT id, class_id, teacher_id, name, parent_id, created_at FROM folders WHERE class_id = ? AND parent_id = ? ORDER BY created_at DESC",
                (class_id, parent_id),
            )
        else:
            cursor.execute(
                "SELECT id, class_id, teacher_id, name, parent_id, created_at FROM folders WHERE class_id = ? AND parent_id IS NULL ORDER BY created_at DESC",
                (class_id,),
            )
        folders = [dict(r) for r in cursor.fetchall()]

        if parent_id:
            cursor.execute(
                """
                SELECT id, class_id, teacher_id, folder_id, title, filename, file_type, file_size, storage_path, description, chapter, created_at
                FROM course_materials
                WHERE class_id = ? AND folder_id = ?
                ORDER BY created_at DESC
                """,
                (class_id, parent_id),
            )
        else:
            cursor.execute(
                """
                SELECT id, class_id, teacher_id, folder_id, title, filename, file_type, file_size, storage_path, description, chapter, created_at
                FROM course_materials
                WHERE class_id = ? AND folder_id IS NULL
                ORDER BY created_at DESC
                """,
                (class_id,),
            )
        files = [dict(r) for r in cursor.fetchall()]

        return {"folders": folders, "files": files}
    finally:
        conn.close()


@router.put("/folders/{folder_id}/move")
async def move_folder(
    folder_id: str,
    teacher_id: str = Form(...),
    parent_id: str = Form(None),
):
    conn = get_db_connection()
    try:
        cursor = conn.cursor()

        cursor.execute("SELECT * FROM folders WHERE id = ?", (folder_id,))
        folder = cursor.fetchone()
        if not folder:
            raise HTTPException(status_code=404, detail="文件夹不存在")
        if folder["teacher_id"] != teacher_id:
            raise HTTPException(status_code=403, detail="无权修改此文件夹")

        class_id = folder["class_id"]
        if parent_id:
            parent = _ensure_folder_in_class(cursor, parent_id, class_id)
            if parent["teacher_id"] != teacher_id:
                raise HTTPException(status_code=403, detail="无权移动到该目标文件夹")
            # 防止循环引用：不能移动到自身或后代
            if _folder_is_descendant(cursor, class_id, folder_id, parent_id):
                raise HTTPException(status_code=400, detail="不能将文件夹移动到自身或其子文件夹下")

        cursor.execute("UPDATE folders SET parent_id = ? WHERE id = ?", (parent_id, folder_id))
        conn.commit()
        return {"message": "文件夹移动成功"}
    finally:
        conn.close()


@router.put("/{material_id}/rename")
async def rename_material(
    material_id: str,
    teacher_id: str = Form(...),
    title: str = Form(None),
    filename: str = Form(None),
):
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT id, teacher_id, title, filename FROM course_materials WHERE id = ?",
            (material_id,),
        )
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="文件不存在")
        if row["teacher_id"] != teacher_id:
            raise HTTPException(status_code=403, detail="无权修改此文件")

        new_title = title if title is not None else row["title"]
        new_filename = filename if filename is not None else row["filename"]
        cursor.execute(
            "UPDATE course_materials SET title = ?, filename = ?, updated_at = ? WHERE id = ?",
            (new_title, new_filename, datetime.now().strftime("%Y-%m-%d %H:%M:%S"), material_id),
        )
        conn.commit()
        return {"message": "文件重命名成功", "title": new_title, "filename": new_filename}
    finally:
        conn.close()


@router.put("/{material_id}/move")
async def move_material(
    material_id: str,
    teacher_id: str = Form(...),
    folder_id: str = Form(None),
):
    conn = get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT id, teacher_id, class_id FROM course_materials WHERE id = ?",
            (material_id,),
        )
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="文件不存在")
        if row["teacher_id"] != teacher_id:
            raise HTTPException(status_code=403, detail="无权修改此文件")

        if folder_id:
            folder = _ensure_folder_in_class(cursor, folder_id, row["class_id"])
            if folder["teacher_id"] != teacher_id:
                raise HTTPException(status_code=403, detail="无权移动到该目标文件夹")

        cursor.execute(
            "UPDATE course_materials SET folder_id = ?, updated_at = ? WHERE id = ?",
            (folder_id, datetime.now().strftime("%Y-%m-%d %H:%M:%S"), material_id),
        )
        conn.commit()
        return {"message": "文件移动成功"}
    finally:
        conn.close()
