import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as d3 from 'd3';
import { KnowledgeGraphData, KnowledgeNode, KnowledgeLink } from '../../types';
import { ZoomIn, ZoomOut, RotateCcw, Move } from 'lucide-react';

interface Props {
  data: KnowledgeGraphData;
  onNodeClick?: (node: KnowledgeNode) => void;
  searchNodeId?: string | null;  // 搜索目标节点ID
  onSearchResult?: (found: boolean, node?: KnowledgeNode) => void;  // 搜索回调
}

// 颜色配置
const COLORS = ["#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899"];

export const KnowledgeGraph: React.FC<Props> = ({ data, onNodeClick, searchNodeId, onSearchResult }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // D3 相关引用
  const simulationRef = useRef<d3.Simulation<d3.SimulationNodeDatum, undefined> | null>(null);
  const zoomRef = useRef<d3.ZoomBehavior<HTMLCanvasElement, unknown> | null>(null);
  const transformRef = useRef<d3.ZoomTransform>(d3.zoomIdentity);

  // 数据引用（用于绘制）
  const nodesRef = useRef<KnowledgeNode[]>([]);
  const linksRef = useRef<KnowledgeLink[]>([]);

  // UI 状态
  const [dimensions, setDimensions] = useState({ width: 600, height: 400 });
  const [scale, setScale] = useState(100);
  const [showTooltip, setShowTooltip] = useState(false);
  const [tooltipContent, setTooltipContent] = useState<KnowledgeNode | null>(null);
  const [tooltipPos, setTooltipPos] = useState({ x: 0, y: 0 });

  // 悬停状态
  const hoveredNodeRef = useRef<KnowledgeNode | null>(null);
  const isDraggingRef = useRef(false);

  // 搜索状态
  const searchedNodeRef = useRef<KnowledgeNode | null>(null);
  const searchPulseRef = useRef(0);  // 脉冲动画相位

  // 监听容器尺寸变化
  useEffect(() => {
    const handleResize = () => {
      if (containerRef.current) {
        setDimensions({
          width: containerRef.current.clientWidth,
          height: containerRef.current.clientHeight || 400
        });
      }
    };

    window.addEventListener('resize', handleResize);
    handleResize();

    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // 初始化 D3 模拟和绘制
  useEffect(() => {
    if (!canvasRef.current || !data.nodes.length) return;

    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // 设置 canvas 尺寸
    canvas.width = dimensions.width;
    canvas.height = dimensions.height;

    // 深拷贝数据（避免修改原始数据）
    const nodes = data.nodes.map(n => ({ ...n, x: undefined, y: undefined })) as any;
    const links = data.links.map(l => ({ ...l })) as any;

    nodesRef.current = nodes;
    linksRef.current = links;

    // 创建力导向模拟
    const simulation = d3.forceSimulation(nodes)
      .force("link", d3.forceLink(links).id((d: any) => d.id).distance(120))
      .force("charge", d3.forceManyBody().strength(-400))
      .force("center", d3.forceCenter(dimensions.width / 2, dimensions.height / 2))
      .force("collision", d3.forceCollide().radius(35));

    // 限制模拟次数，避免初始布局时卡顿
    simulation.alphaDecay(0.02);

    simulationRef.current = simulation;

    // 绘制函数
    const draw = () => {
      // 清空画布
      ctx.clearRect(0, 0, dimensions.width, dimensions.height);

      // 应用缩放变换
      ctx.save();
      ctx.translate(transformRef.current.x, transformRef.current.y);
      ctx.scale(transformRef.current.k, transformRef.current.k);

      // 绘制边
      links.forEach((link: any) => {
        const source = link.source as any;
        const target = link.target as any;

        ctx.beginPath();
        ctx.moveTo(source.x, source.y);
        ctx.lineTo(target.x, target.y);
        ctx.strokeStyle = hoveredNodeRef.current &&
          (source.id === hoveredNodeRef.current.id || target.id === hoveredNodeRef.current.id)
          ? "#3b82f6"
          : "#94a3b8";
        ctx.lineWidth = Math.sqrt(link.value || 1) + 1;
        ctx.globalAlpha = hoveredNodeRef.current &&
          (source.id !== hoveredNodeRef.current.id && target.id !== hoveredNodeRef.current.id)
          ? 0.2
          : 0.6;
        ctx.stroke();

        // 绘制箭头
        const angle = Math.atan2(target.y - source.y, target.x - source.x);
        const arrowLength = 10;
        const arrowAngle = Math.PI / 6;
        const nodeRadius = 22;
        const targetX = target.x - nodeRadius * Math.cos(angle);
        const targetY = target.y - nodeRadius * Math.sin(angle);

        ctx.beginPath();
        ctx.moveTo(targetX, targetY);
        ctx.lineTo(
          targetX - arrowLength * Math.cos(angle - arrowAngle),
          targetY - arrowLength * Math.sin(angle - arrowAngle)
        );
        ctx.lineTo(
          targetX - arrowLength * Math.cos(angle + arrowAngle),
          targetY - arrowLength * Math.sin(angle + arrowAngle)
        );
        ctx.closePath();
        ctx.fillStyle = "#999";
        ctx.globalAlpha = 0.6;
        ctx.fill();
      });
      ctx.globalAlpha = 1;

      // 绘制节点
      nodes.forEach((node: any) => {
        const isHovered = hoveredNodeRef.current?.id === node.id;
        const isSearched = searchedNodeRef.current?.id === node.id;
        const isHighlighted = isHovered || isSearched;
        const isDimmed = (hoveredNodeRef.current || searchedNodeRef.current) && !isHighlighted;

        // 搜索高亮：绘制脉冲光环
        if (isSearched) {
          const pulseRadius = 22 + Math.sin(searchPulseRef.current) * 4 + 8;
          const gradient = ctx.createRadialGradient(
            node.x, node.y, 22,
            node.x, node.y, pulseRadius
          );
          gradient.addColorStop(0, 'rgba(251, 191, 36, 0.4)');
          gradient.addColorStop(1, 'rgba(251, 191, 36, 0)');
          ctx.beginPath();
          ctx.arc(node.x, node.y, pulseRadius, 0, 2 * Math.PI);
          ctx.fillStyle = gradient;
          ctx.fill();
        }

        // 节点圆形
        ctx.beginPath();
        ctx.arc(node.x, node.y, isHighlighted ? 26 : 22, 0, 2 * Math.PI);
        ctx.fillStyle = COLORS[node.group % COLORS.length] || "#3b82f6";
        ctx.globalAlpha = isDimmed ? 0.3 : 1;
        ctx.fill();

        // 节点边框
        if (isSearched) {
          // 搜索状态：金色边框
          ctx.strokeStyle = "#fbbf24";
          ctx.lineWidth = 4;
          ctx.setLineDash([]);
        } else {
          ctx.strokeStyle = isHovered ? "#fff" : "rgba(255,255,255,0.8)";
          ctx.lineWidth = isHovered ? 4 : 2;
        }
        ctx.stroke();

        // 节点文字（首字母）
        ctx.fillStyle = "#fff";
        ctx.font = "bold 14px system-ui, -apple-system, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.globalAlpha = isDimmed ? 0.3 : 1;
        ctx.fillText(node.label.slice(0, 1).toUpperCase(), node.x, node.y);
      });
      ctx.globalAlpha = 1;

      // 绘制标签（只在缩放足够大时显示，避免重叠）
      if (transformRef.current.k > 0.5) {
        nodes.forEach((node: any) => {
          const isHovered = hoveredNodeRef.current?.id === node.id;
          const isSearched = searchedNodeRef.current?.id === node.id;
          const isHighlighted = isHovered || isSearched;
          const isDimmed = (hoveredNodeRef.current || searchedNodeRef.current) && !isHighlighted;

          ctx.font = isSearched ? "bold 12px system-ui, -apple-system, sans-serif" : "500 11px system-ui, -apple-system, sans-serif";
          ctx.fillStyle = isSearched ? "#d97706" : "#374151";  // 搜索时橙色文字
          ctx.textAlign = "center";
          ctx.textBaseline = "top";
          ctx.globalAlpha = isDimmed ? 0.2 : 1;

          // 文字阴影
          ctx.shadowColor = "rgba(255,255,255,0.8)";
          ctx.shadowBlur = 2;
          ctx.shadowOffsetX = 0;
          ctx.shadowOffsetY = 1;

          ctx.fillText(node.label, node.x, node.y + (isHighlighted ? 30 : 38));

          // 重置阴影
          ctx.shadowColor = "transparent";
          ctx.shadowBlur = 0;
        });
      }
      ctx.globalAlpha = 1;

      ctx.restore();
    };

    // 在 tick 时绘制
    simulation.on("tick", () => {
      // 当 alpha 小于阈值时停止模拟以节省资源
      if (simulation.alpha() < 0.001) {
        simulation.stop();
      }
      draw();
    });

    // 初始绘制
    draw();

    // 创建 zoom 行为
    const zoom = d3.zoom<HTMLCanvasElement, unknown>()
      .scaleExtent([0.1, 4])
      .on("zoom", (event) => {
        transformRef.current = event.transform;
        setScale(Math.round(event.transform.k * 100));
        draw();
      });

    zoomRef.current = zoom;

    // 应用 zoom 到 canvas
    const d3Canvas = d3.select(canvas);
    d3Canvas.call(zoom as any)
      .on("dblclick.zoom", () => {
        // 双击重置
        d3Canvas.transition()
          .duration(750)
          .call(zoom.transform as any, d3.zoomIdentity);
      });

    // 清理函数
    return () => {
      simulation.stop();
    };
  }, [data, dimensions]);

  // 搜索定位处理
  useEffect(() => {
    if (!searchNodeId || !canvasRef.current || !zoomRef.current) {
      searchedNodeRef.current = null;
      return;
    }

    const node = nodesRef.current.find(n => n.id === searchNodeId);
    if (!node) {
      onSearchResult?.(false);
      return;
    }

    // 保存搜索到的节点
    searchedNodeRef.current = node;
    onSearchResult?.(true, node);

    const canvas = canvasRef.current;
    const nodeX = (node as any).x || 0;
    const nodeY = (node as any).y || 0;

    // 计算需要的变换：将节点移到画布中心，并放大到 150%
    const targetX = canvas.width / 2;
    const targetY = canvas.height / 2;
    const scale = 1.5;
    const translateX = targetX - nodeX * scale;
    const translateY = targetY - nodeY * scale;

    // 平滑过渡到目标位置
    d3.select(canvas)
      .transition()
      .duration(750)
      .ease(d3.easeCubicOut)
      .call(zoomRef.current.transform as any, d3.zoomIdentity.translate(translateX, translateY).scale(scale));

    // 启动脉冲动画
    const animatePulse = () => {
      if (searchedNodeRef.current?.id === searchNodeId) {
        searchPulseRef.current = (searchPulseRef.current + 0.1) % (2 * Math.PI);
        requestAnimationFrame(animatePulse);
      }
    };
    animatePulse();

    // 3秒后清除搜索高亮
    const timeout = setTimeout(() => {
      searchedNodeRef.current = null;
    }, 3000);

    return () => clearTimeout(timeout);
  }, [searchNodeId, onSearchResult]);

  // 鼠标交互处理
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const handleMouseMove = (event: MouseEvent) => {
      if (isDraggingRef.current) return;

      const rect = canvas.getBoundingClientRect();
      const x = (event.clientX - rect.left - transformRef.current.x) / transformRef.current.k;
      const y = (event.clientY - rect.top - transformRef.current.y) / transformRef.current.k;

      // 查找悬停的节点
      let hoveredNode: KnowledgeNode | null = null;
      for (const node of nodesRef.current) {
        const dx = (node as any).x - x;
        const dy = (node as any).y - y;
        const distance = Math.sqrt(dx * dx + dy * dy);
        if (distance < 30) { // 稍微扩大点击区域
          hoveredNode = node;
          break;
        }
      }

      if (hoveredNode !== hoveredNodeRef.current) {
        hoveredNodeRef.current = hoveredNode;

        // 重绘以更新高亮效果
        const ctx = canvas.getContext('2d');
        if (ctx && simulationRef.current) {
          // 手动触发一次绘制
          const draw = () => {
            ctx.clearRect(0, 0, dimensions.width, dimensions.height);
            ctx.save();
            ctx.translate(transformRef.current.x, transformRef.current.y);
            ctx.scale(transformRef.current.k, transformRef.current.k);

            // 绘制边
            linksRef.current.forEach((link: any) => {
              const source = link.source as any;
              const target = link.target as any;

              ctx.beginPath();
              ctx.moveTo(source.x, source.y);
              ctx.lineTo(target.x, target.y);
              const isConnected = hoveredNode &&
                (source.id === hoveredNode.id || target.id === hoveredNode.id);
              ctx.strokeStyle = isConnected ? "#3b82f6" : "#94a3b8";
              ctx.lineWidth = Math.sqrt(link.value || 1) + 1;
              ctx.globalAlpha = hoveredNode && !isConnected ? 0.2 : 0.6;
              ctx.stroke();

              // 箭头
              const angle = Math.atan2(target.y - source.y, target.x - source.x);
              const arrowLength = 10;
              const arrowAngle = Math.PI / 6;
              const nodeRadius = 22;
              const targetX = target.x - nodeRadius * Math.cos(angle);
              const targetY = target.y - nodeRadius * Math.sin(angle);

              ctx.beginPath();
              ctx.moveTo(targetX, targetY);
              ctx.lineTo(
                targetX - arrowLength * Math.cos(angle - arrowAngle),
                targetY - arrowLength * Math.sin(angle - arrowAngle)
              );
              ctx.lineTo(
                targetX - arrowLength * Math.cos(angle + arrowAngle),
                targetY - arrowLength * Math.sin(angle + arrowAngle)
              );
              ctx.closePath();
              ctx.fillStyle = "#999";
              ctx.fill();
            });
            ctx.globalAlpha = 1;

            // 绘制节点
            nodesRef.current.forEach((node: any) => {
              const isHovered = hoveredNode?.id === node.id;
              const isSearched = searchedNodeRef.current?.id === node.id;
              const isHighlighted = isHovered || isSearched;
              const isDimmed = (hoveredNode || searchedNodeRef.current) && !isHighlighted;

              // 搜索高亮：绘制脉冲光环
              if (isSearched) {
                const pulseRadius = 22 + Math.sin(searchPulseRef.current) * 4 + 8;
                const gradient = ctx.createRadialGradient(
                  node.x, node.y, 22,
                  node.x, node.y, pulseRadius
                );
                gradient.addColorStop(0, 'rgba(251, 191, 36, 0.4)');
                gradient.addColorStop(1, 'rgba(251, 191, 36, 0)');
                ctx.beginPath();
                ctx.arc(node.x, node.y, pulseRadius, 0, 2 * Math.PI);
                ctx.fillStyle = gradient;
                ctx.fill();
              }

              ctx.beginPath();
              ctx.arc(node.x, node.y, isHighlighted ? 26 : 22, 0, 2 * Math.PI);
              ctx.fillStyle = COLORS[node.group % COLORS.length] || "#3b82f6";
              ctx.globalAlpha = isDimmed ? 0.3 : 1;
              ctx.fill();

              if (isSearched) {
                ctx.strokeStyle = "#fbbf24";
                ctx.lineWidth = 4;
              } else {
                ctx.strokeStyle = isHovered ? "#fff" : "rgba(255,255,255,0.8)";
                ctx.lineWidth = isHovered ? 4 : 2;
              }
              ctx.stroke();

              ctx.fillStyle = "#fff";
              ctx.font = "bold 14px system-ui, -apple-system, sans-serif";
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              ctx.globalAlpha = isDimmed ? 0.3 : 1;
              ctx.fillText(node.label.slice(0, 1).toUpperCase(), node.x, node.y);
            });
            ctx.globalAlpha = 1;

            // 绘制标签
            if (transformRef.current.k > 0.5) {
              nodesRef.current.forEach((node: any) => {
                const isHovered = hoveredNode?.id === node.id;
                const isSearched = searchedNodeRef.current?.id === node.id;
                const isHighlighted = isHovered || isSearched;
                const isDimmed = (hoveredNode || searchedNodeRef.current) && !isHighlighted;

                ctx.font = isSearched ? "bold 12px system-ui, -apple-system, sans-serif" : "500 11px system-ui, -apple-system, sans-serif";
                ctx.fillStyle = isSearched ? "#d97706" : "#374151";
                ctx.textAlign = "center";
                ctx.textBaseline = "top";
                ctx.globalAlpha = isDimmed ? 0.2 : 1;
                ctx.shadowColor = "rgba(255,255,255,0.8)";
                ctx.shadowBlur = 2;
                ctx.fillText(node.label, node.x, node.y + (isHighlighted ? 30 : 38));
                ctx.shadowColor = "transparent";
              });
            }
            ctx.globalAlpha = 1;

            ctx.restore();
          };
          draw();
        }

        // 显示/隐藏提示框
        if (hoveredNode) {
          setTooltipContent(hoveredNode);
          setTooltipPos({ x: event.clientX + 10, y: event.clientY - 10 });
          setShowTooltip(true);
          canvas.style.cursor = 'pointer';
        } else {
          setShowTooltip(false);
          canvas.style.cursor = 'default';
        }
      }

      // 更新提示框位置
      if (hoveredNode) {
        setTooltipPos({ x: event.clientX + 10, y: event.clientY - 10 });
      }
    };

    const handleMouseLeave = () => {
      hoveredNodeRef.current = null;
      setShowTooltip(false);
      canvas.style.cursor = 'default';
    };

    const handleClick = (event: MouseEvent) => {
      if (hoveredNodeRef.current && onNodeClick && !isDraggingRef.current) {
        onNodeClick(hoveredNodeRef.current);
      }
    };

    // 拖拽处理
    let dragNode: any = null;
    let startX = 0;
    let startY = 0;

    const handleMouseDown = (event: MouseEvent) => {
      if (hoveredNodeRef.current) {
        dragNode = hoveredNodeRef.current;
        const rect = canvas.getBoundingClientRect();
        startX = (event.clientX - rect.left - transformRef.current.x) / transformRef.current.k;
        startY = (event.clientY - rect.top - transformRef.current.y) / transformRef.current.k;
        isDraggingRef.current = false;

        // 停止模拟以允许精确拖拽
        simulationRef.current?.stop();
      }
    };

    const handleMouseDrag = (event: MouseEvent) => {
      if (dragNode) {
        const rect = canvas.getBoundingClientRect();
        const x = (event.clientX - rect.left - transformRef.current.x) / transformRef.current.k;
        const y = (event.clientY - rect.top - transformRef.current.y) / transformRef.current.k;

        // 检测是否为拖拽（移动超过 3 像素才算拖拽）
        if (Math.abs(x - startX) > 3 || Math.abs(y - startY) > 3) {
          isDraggingRef.current = true;
        }

        dragNode.x = x;
        dragNode.y = y;
        dragNode.fx = x;
        dragNode.fy = y;

        // 手动触发重绘
        handleMouseMove(event);
      }
    };

    const handleMouseUp = () => {
      if (dragNode) {
        dragNode.fx = null;
        dragNode.fy = null;
        dragNode = null;

        // 恢复模拟
        simulationRef.current?.alpha(0.3).restart();

        // 延迟重置拖拽标志，避免触发点击
        setTimeout(() => {
          isDraggingRef.current = false;
        }, 50);
      }
    };

    canvas.addEventListener('mousemove', handleMouseMove);
    canvas.addEventListener('mouseleave', handleMouseLeave);
    canvas.addEventListener('click', handleClick);
    canvas.addEventListener('mousedown', handleMouseDown);
    canvas.addEventListener('mousemove', handleMouseDrag);
    window.addEventListener('mouseup', handleMouseUp);

    return () => {
      canvas.removeEventListener('mousemove', handleMouseMove);
      canvas.removeEventListener('mouseleave', handleMouseLeave);
      canvas.removeEventListener('click', handleClick);
      canvas.removeEventListener('mousedown', handleMouseDown);
      canvas.removeEventListener('mousemove', handleMouseDrag);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [dimensions, onNodeClick]);

  // 缩放控制函数
  const handleZoomIn = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !zoomRef.current) return;

    d3.select(canvas)
      .transition()
      .duration(300)
      .call(zoomRef.current.scaleBy as any, 1.3);
  }, []);

  const handleZoomOut = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !zoomRef.current) return;

    d3.select(canvas)
      .transition()
      .duration(300)
      .call(zoomRef.current.scaleBy as any, 0.7);
  }, []);

  const handleReset = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !zoomRef.current) return;

    d3.select(canvas)
      .transition()
      .duration(750)
      .call(zoomRef.current.transform as any, d3.zoomIdentity);
  }, []);

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full min-h-[400px] bg-gradient-to-br from-slate-50 to-blue-50 rounded-xl overflow-hidden shadow-inner"
    >
      {/* 控制面板 */}
      <div className="absolute top-4 right-4 z-10 flex flex-col gap-2">
        {/* 缩放比例显示 */}
        <div className="flex items-center justify-center px-3 py-1.5 bg-white/90 backdrop-blur-sm rounded-lg shadow-md border border-slate-200 text-xs font-medium text-slate-600">
          <span>{scale}%</span>
        </div>

        {/* 控制按钮组 */}
        <div className="flex flex-col bg-white/90 backdrop-blur-sm rounded-xl shadow-lg border border-slate-200 overflow-hidden">
          <button
            onClick={handleZoomIn}
            className="p-2.5 hover:bg-blue-50 text-slate-600 hover:text-blue-600 transition-colors border-b border-slate-100"
            title="放大"
          >
            <ZoomIn className="w-5 h-5" />
          </button>
          <button
            onClick={handleReset}
            className="p-2.5 hover:bg-blue-50 text-slate-600 hover:text-blue-600 transition-colors border-b border-slate-100"
            title="重置视图"
          >
            <RotateCcw className="w-5 h-5" />
          </button>
          <button
            onClick={handleZoomOut}
            className="p-2.5 hover:bg-blue-50 text-slate-600 hover:text-blue-600 transition-colors"
            title="缩小"
          >
            <ZoomOut className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* 操作提示 */}
      <div className="absolute bottom-4 left-4 z-10 flex items-center gap-2 px-3 py-2 bg-white/80 backdrop-blur-sm rounded-lg shadow-sm border border-slate-200 text-xs text-slate-500">
        <Move className="w-4 h-4" />
        <span>滚轮缩放 · 拖拽平移 · 双击重置 · 拖拽节点</span>
      </div>

      {/* Canvas 画布 */}
      <canvas
        ref={canvasRef}
        className="w-full h-full cursor-grab active:cursor-grabbing"
        style={{ width: '100%', height: '100%' }}
      />

      {/* 悬停提示框 */}
      {showTooltip && tooltipContent && (
        <div
          className="fixed z-50 px-4 py-3 bg-white rounded-xl shadow-xl border border-slate-200 pointer-events-none max-w-xs"
          style={{
            left: tooltipPos.x,
            top: tooltipPos.y,
          }}
        >
          <div className="font-semibold text-slate-800 mb-1">{tooltipContent.label}</div>
          {tooltipContent.description && (
            <div className="text-sm text-slate-600 leading-relaxed">{tooltipContent.description}</div>
          )}
          <div className="mt-2 flex items-center gap-2">
            <span className="px-2 py-0.5 bg-blue-100 text-blue-700 text-xs rounded-full font-medium">
              模块 {tooltipContent.group + 1}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
