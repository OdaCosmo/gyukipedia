import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force';
import { Maximize2, Minus, Plus, RotateCcw } from 'lucide-react';
import type { GraphEdge, GraphNode } from '../types';
import { getTagStyle } from '../utils/tags';

interface SimNode extends SimulationNodeDatum, GraphNode {
  x: number;
  y: number;
  vx?: number;
  vy?: number;
  fx?: number | null;
  fy?: number | null;
}

interface SimLink extends SimulationLinkDatum<SimNode> {
  source: string | SimNode;
  target: string | SimNode;
  kind: GraphEdge['kind'];
}

interface GraphViewProps {
  nodes: GraphNode[];
  edges: GraphEdge[];
  mode: 'global' | 'local';
  activeSlug?: string | null;
  localDepth?: 1 | 2;
  selectedTags?: string[];
  showTagNodes?: boolean;
  showGhostNodes?: boolean;
  searchQuery?: string;
  onSelectTerm: (slug: string) => void;
  onSelectTag?: (tag: string) => void;
  onCreateGhost?: (title: string) => void;
}

export const GraphView: React.FC<GraphViewProps> = ({
  nodes,
  edges,
  mode,
  activeSlug,
  localDepth = 1,
  selectedTags = [],
  showTagNodes = false,
  showGhostNodes = true,
  searchQuery = '',
  onSelectTerm,
  onSelectTag,
  onCreateGhost,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState({ width: 640, height: 480 });
  const [hoveredNode, setHoveredNode] = useState<{
    node: SimNode;
    screenX: number;
    screenY: number;
  } | null>(null);

  const transformRef = useRef({ x: 0, y: 0, k: 1 });
  const simNodesRef = useRef<SimNode[]>([]);
  const simLinksRef = useRef<SimLink[]>([]);
  const simRef = useRef<ReturnType<typeof forceSimulation<SimNode>> | null>(null);
  const hoveredIdRef = useRef<string | null>(null);

  // Compute filtered subgraph
  const { visibleNodes, visibleEdges, neighborMap } = useMemo(() => {
    // 1. Filter base nodes/edges by mode
    let allowedIds = new Set<string>();

    if (mode === 'local' && activeSlug) {
      // Build adjacency on term + ghost edges
      const adj = new Map<string, Set<string>>();
      for (const e of edges) {
        if (e.kind === 'tag' && !showTagNodes) continue;
        if (e.kind === 'unresolved' && !showGhostNodes) continue;
        if (!adj.has(e.source)) adj.set(e.source, new Set());
        if (!adj.has(e.target)) adj.set(e.target, new Set());
        adj.get(e.source)!.add(e.target);
        adj.get(e.target)!.add(e.source);
      }

      allowedIds.add(activeSlug);
      let frontier = new Set<string>([activeSlug]);
      for (let step = 0; step < localDepth; step++) {
        const next = new Set<string>();
        for (const id of frontier) {
          const neighbors = adj.get(id);
          if (!neighbors) continue;
          for (const n of neighbors) {
            if (!allowedIds.has(n)) {
              allowedIds.add(n);
              next.add(n);
            }
          }
        }
        frontier = next;
      }
    } else {
      for (const n of nodes) {
        if (n.type === 'tag' && !showTagNodes) continue;
        if (n.type === 'ghost' && !showGhostNodes) continue;
        if (selectedTags.length > 0 && n.type === 'term') {
          if (!n.tags.some((t) => selectedTags.includes(t))) continue;
        }
        if (selectedTags.length > 0 && n.type === 'tag') {
          if (!selectedTags.includes(n.primaryTag)) continue;
        }
        allowedIds.add(n.id);
      }
    }

    // Filter edges whose both ends are allowed
    const filteredEdges = edges.filter((e) => {
      if (e.kind === 'tag' && !showTagNodes) return false;
      if (e.kind === 'unresolved' && !showGhostNodes) return false;
      return allowedIds.has(e.source) && allowedIds.has(e.target);
    });

    // For ghost nodes in global tag-filtered mode, keep only ghosts connected to visible terms
    if (mode === 'global' && selectedTags.length > 0) {
      const connectedGhosts = new Set<string>();
      for (const e of filteredEdges) {
        if (e.target.startsWith('ghost:')) connectedGhosts.add(e.target);
        if (e.source.startsWith('ghost:')) connectedGhosts.add(e.source);
      }
      allowedIds = new Set(
        Array.from(allowedIds).filter((id) => !id.startsWith('ghost:') || connectedGhosts.has(id))
      );
    }

    const filteredNodes = nodes.filter((n) => allowedIds.has(n.id));
    const finalEdges = filteredEdges.filter(
      (e) => allowedIds.has(e.source) && allowedIds.has(e.target)
    );

    const nMap = new Map<string, Set<string>>();
    for (const n of filteredNodes) nMap.set(n.id, new Set([n.id]));
    for (const e of finalEdges) {
      nMap.get(e.source)?.add(e.target);
      nMap.get(e.target)?.add(e.source);
    }

    return {
      visibleNodes: filteredNodes,
      visibleEdges: finalEdges,
      neighborMap: nMap,
    };
  }, [nodes, edges, mode, activeSlug, localDepth, selectedTags, showTagNodes, showGhostNodes]);

  // Resize observer
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 10 && height > 10) {
          setSize({ width: Math.floor(width), height: Math.floor(height) });
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const nodeRadius = (n: GraphNode) => {
    if (n.type === 'tag') return Math.min(16, 8 + Math.sqrt(n.degree) * 2.2);
    if (n.type === 'ghost') return 6;
    const base = mode === 'local' ? 7 : 6.5;
    return Math.min(18, base + Math.sqrt(Math.max(1, n.degree)) * 2.4);
  };

  const drawRef = useRef<() => void>(() => {});

  // Draw function
  useEffect(() => {
    const q = searchQuery.trim().toLowerCase();

    drawRef.current = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = window.devicePixelRatio || 1;
      if (canvas.width !== size.width * dpr || canvas.height !== size.height * dpr) {
        canvas.width = size.width * dpr;
        canvas.height = size.height * dpr;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, size.width, size.height);

      // Subtle dot grid background
      const { x: tx, y: ty, k } = transformRef.current;
      const gridStep = 32 * k;
      if (gridStep > 10) {
        ctx.fillStyle = 'rgba(148, 163, 184, 0.08)';
        const startX = ((tx % gridStep) + gridStep) % gridStep;
        const startY = ((ty % gridStep) + gridStep) % gridStep;
        for (let gx = startX; gx < size.width; gx += gridStep) {
          for (let gy = startY; gy < size.height; gy += gridStep) {
            ctx.fillRect(gx, gy, 1.2, 1.2);
          }
        }
      }

      ctx.translate(tx, ty);
      ctx.scale(k, k);

      const hoveredId = hoveredIdRef.current;
      const focusNeighbors = hoveredId ? neighborMap.get(hoveredId) : null;

      // Draw edges
      for (const link of simLinksRef.current) {
        const s = link.source as SimNode;
        const t = link.target as SimNode;
        if (typeof s === 'string' || typeof t === 'string') continue;

        const isHighlighted =
          hoveredId != null && (s.id === hoveredId || t.id === hoveredId);
        const isActiveEdge =
          activeSlug != null && (s.id === activeSlug || t.id === activeSlug);
        const isDimmed = hoveredId != null && !isHighlighted;

        ctx.beginPath();
        if (link.kind === 'unresolved') {
          ctx.setLineDash([4 / k, 4 / k]);
        } else if (link.kind === 'tag') {
          ctx.setLineDash([2 / k, 3 / k]);
        } else {
          ctx.setLineDash([]);
        }

        ctx.moveTo(s.x, s.y);
        ctx.lineTo(t.x, t.y);

        if (isHighlighted) {
          ctx.strokeStyle =
            link.kind === 'unresolved'
              ? 'rgba(251, 113, 133, 0.85)'
              : 'rgba(167, 139, 250, 0.9)';
          ctx.lineWidth = 2 / k;
        } else if (isActiveEdge) {
          ctx.strokeStyle = 'rgba(139, 92, 246, 0.55)';
          ctx.lineWidth = 1.4 / k;
        } else if (isDimmed) {
          ctx.strokeStyle = 'rgba(100, 116, 139, 0.1)';
          ctx.lineWidth = 0.8 / k;
        } else if (link.kind === 'tag') {
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
          ctx.lineWidth = 0.9 / k;
        } else if (link.kind === 'unresolved') {
          ctx.strokeStyle = 'rgba(244, 63, 94, 0.32)';
          ctx.lineWidth = 1 / k;
        } else {
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.32)';
          ctx.lineWidth = 1.1 / k;
        }
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // Draw nodes
      for (const n of simNodesRef.current) {
        const r = nodeRadius(n);
        const isHovered = hoveredId === n.id;
        const isActive = activeSlug === n.id;
        const isConnected = focusNeighbors ? focusNeighbors.has(n.id) : false;
        const matchesSearch =
          q.length > 0 &&
          (n.label.toLowerCase().includes(q) || n.reading.toLowerCase().includes(q));
        const isDimmed =
          (hoveredId != null && !isConnected) ||
          (q.length > 0 && !matchesSearch && !isHovered);

        const tagStyle = getTagStyle(n.primaryTag);

        ctx.save();
        ctx.globalAlpha = isDimmed ? 0.2 : 1;

        // Glow ring for active / hovered / search match
        if (isHovered || isActive || matchesSearch) {
          ctx.beginPath();
          ctx.arc(n.x, n.y, r + 5 / k, 0, Math.PI * 2);
          ctx.fillStyle =
            n.type === 'ghost'
              ? 'rgba(244, 63, 94, 0.22)'
              : matchesSearch
              ? 'rgba(250, 204, 21, 0.28)'
              : 'rgba(167, 139, 250, 0.28)';
          ctx.fill();
        }

        ctx.beginPath();
        if (n.type === 'tag') {
          // Diamond shape for tag hub nodes
          ctx.moveTo(n.x, n.y - r);
          ctx.lineTo(n.x + r, n.y);
          ctx.lineTo(n.x, n.y + r);
          ctx.lineTo(n.x - r, n.y);
          ctx.closePath();
          ctx.fillStyle = tagStyle.bg;
          ctx.fill();
          ctx.strokeStyle = tagStyle.dot;
          ctx.lineWidth = 1.8 / k;
          ctx.stroke();
        } else if (n.type === 'ghost') {
          ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(24, 24, 32, 0.9)';
          ctx.fill();
          ctx.setLineDash([2.5 / k, 2.5 / k]);
          ctx.strokeStyle = '#fb7185';
          ctx.lineWidth = 1.6 / k;
          ctx.stroke();
          ctx.setLineDash([]);
        } else {
          ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
          ctx.fillStyle = tagStyle.dot;
          ctx.fill();
          ctx.strokeStyle = isActive || isHovered ? '#ffffff' : 'rgba(15, 17, 23, 0.85)';
          ctx.lineWidth = (isActive || isHovered ? 2.2 : 1.4) / k;
          ctx.stroke();
        }

        // Labels (scale threshold for large graphs so 170+ nodes stay clean)
        const isLargeGraph = mode === 'global' && simNodesRef.current.length > 50;
        const showLabel =
          mode === 'local' ||
          isHovered ||
          isActive ||
          matchesSearch ||
          n.type === 'tag' ||
          (isLargeGraph ? k >= 0.95 || n.degree >= 6 : k >= 0.72 || n.degree >= 4);

        if (showLabel) {
          const fontSize = Math.max(10, Math.min(13.5, 11.5 / Math.sqrt(k)));
          ctx.font = `${isActive || isHovered ? '600' : '500'} ${fontSize}px "Noto Sans JP", "Inter", sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';

          const labelY = n.y + r + 5 / k;
          ctx.fillStyle =
            n.type === 'ghost'
              ? '#fda4af'
              : n.type === 'tag'
              ? tagStyle.text
              : isActive || isHovered
              ? '#ffffff'
              : '#cbd5e1';

          // Subtle shadow for crisp legibility
          ctx.shadowColor = 'rgba(10, 12, 18, 0.95)';
          ctx.shadowBlur = 4;
          ctx.fillText(n.label, n.x, labelY);
          ctx.shadowBlur = 0;
        }

        ctx.restore();
      }

      ctx.restore();
    };

    drawRef.current();
  }, [size, activeSlug, neighborMap, searchQuery, mode]);

  // Physics simulation setup
  useEffect(() => {
    const prevPositions = new Map(simNodesRef.current.map((n) => [n.id, { x: n.x, y: n.y }]));

    const isLarge = mode === 'global' && visibleNodes.length > 50;
    const simNodes: SimNode[] = visibleNodes.map((n, idx) => {
      const prev = prevPositions.get(n.id);
      const angle = (idx / Math.max(1, visibleNodes.length)) * Math.PI * 2;
      const spread = mode === 'local' ? 70 : isLarge ? 320 : 140;
      return {
        ...n,
        x: prev ? prev.x : Math.cos(angle) * spread,
        y: prev ? prev.y : Math.sin(angle) * spread,
      };
    });

    const simLinks: SimLink[] = visibleEdges.map((e) => ({
      source: e.source,
      target: e.target,
      kind: e.kind,
    }));

    simNodesRef.current = simNodes;
    simLinksRef.current = simLinks;

    transformRef.current = {
      x: size.width / 2,
      y: size.height / 2,
      k: mode === 'local' ? 1 : isLarge ? 0.72 : 0.95,
    };

    simRef.current?.stop();

    const sim = forceSimulation<SimNode>(simNodes)
      .force(
        'link',
        forceLink<SimNode, SimLink>(simLinks)
          .id((d) => d.id)
          .distance((l) => (l.kind === 'tag' ? 115 : mode === 'local' ? 102 : isLarge ? 85 : 130))
          .strength((l) => (l.kind === 'tag' ? 0.2 : isLarge ? 0.45 : 0.45))
      )
      .force('charge', forceManyBody().strength(mode === 'local' ? -300 : isLarge ? -210 : -460))
      .force('center', forceCenter(0, 0))
      .force('x', forceX(0).strength(mode === 'local' ? 0.04 : isLarge ? 0.08 : 0.04))
      .force('y', forceY(0).strength(mode === 'local' ? 0.04 : isLarge ? 0.08 : 0.04))
      .force(
        'collide',
        forceCollide<SimNode>().radius((d) => nodeRadius(d) + (isLarge ? 14 : 30))
      )
      .alphaDecay(0.03)
      .on('tick', () => {
        drawRef.current();
      });

    simRef.current = sim;
    drawRef.current();

    return () => {
      sim.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleNodes, visibleEdges, mode]);

  // Keep center aligned on resize
  useEffect(() => {
    transformRef.current = {
      ...transformRef.current,
      x: size.width / 2,
      y: size.height / 2,
    };
    drawRef.current();
  }, [size.width, size.height]);

  // Mouse & Touch interactions
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const screenToWorld = (sx: number, sy: number) => {
      const { x, y, k } = transformRef.current;
      return { x: (sx - x) / k, y: (sy - y) / k };
    };

    const findNodeAt = (sx: number, sy: number, pad = 6): SimNode | null => {
      const { x: wx, y: wy } = screenToWorld(sx, sy);
      const { k } = transformRef.current;
      for (let i = simNodesRef.current.length - 1; i >= 0; i--) {
        const n = simNodesRef.current[i];
        const r = nodeRadius(n) + pad / k;
        const dx = wx - n.x;
        const dy = wy - n.y;
        if (dx * dx + dy * dy <= r * r) {
          return n;
        }
      }
      return null;
    };

    let draggingNode: SimNode | null = null;
    let panning = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let panOriginX = 0;
    let panOriginY = 0;

    const getOffset = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      return { sx: e.clientX - rect.left, sy: e.clientY - rect.top };
    };

    const onMouseDown = (e: MouseEvent) => {
      const { sx, sy } = getOffset(e);
      startX = sx;
      startY = sy;
      moved = false;
      const hit = findNodeAt(sx, sy);
      if (hit) {
        draggingNode = hit;
        hit.fx = hit.x;
        hit.fy = hit.y;
        simRef.current?.alphaTarget(0.25).restart();
      } else {
        panning = true;
        panOriginX = transformRef.current.x;
        panOriginY = transformRef.current.y;
      }
    };

    const onMouseMove = (e: MouseEvent) => {
      const { sx, sy } = getOffset(e);
      if (Math.hypot(sx - startX, sy - startY) > 3) moved = true;

      if (draggingNode) {
        const { x: wx, y: wy } = screenToWorld(sx, sy);
        draggingNode.fx = wx;
        draggingNode.fy = wy;
        drawRef.current();
        return;
      }

      if (panning) {
        transformRef.current.x = panOriginX + (sx - startX);
        transformRef.current.y = panOriginY + (sy - startY);
        drawRef.current();
        return;
      }

      const hit = findNodeAt(sx, sy);
      hoveredIdRef.current = hit ? hit.id : null;
      canvas.style.cursor = hit ? 'pointer' : 'grab';
      setHoveredNode(hit ? { node: hit, screenX: sx, screenY: sy } : null);
      drawRef.current();
    };

    const onMouseUp = (e: MouseEvent) => {
      const { sx, sy } = getOffset(e);
      if (draggingNode) {
        draggingNode.fx = null;
        draggingNode.fy = null;
        simRef.current?.alphaTarget(0);
        if (!moved) {
          const clicked = draggingNode;
          if (clicked.type === 'term') {
            onSelectTerm(clicked.id);
          } else if (clicked.type === 'ghost') {
            onCreateGhost?.(clicked.label);
          } else if (clicked.type === 'tag') {
            onSelectTag?.(clicked.primaryTag);
          }
        }
        draggingNode = null;
      } else if (panning) {
        panning = false;
        if (!moved) {
          const hit = findNodeAt(sx, sy);
          if (hit?.type === 'term') onSelectTerm(hit.id);
        }
      }
    };

    const onMouseLeave = () => {
      if (draggingNode) {
        draggingNode.fx = null;
        draggingNode.fy = null;
        draggingNode = null;
        simRef.current?.alphaTarget(0);
      }
      panning = false;
      hoveredIdRef.current = null;
      setHoveredNode(null);
      drawRef.current();
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { sx, sy } = getOffset(e);
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      const prev = transformRef.current;
      const nextK = Math.max(0.28, Math.min(3.5, prev.k * factor));
      const wx = (sx - prev.x) / prev.k;
      const wy = (sy - prev.y) / prev.k;
      transformRef.current = {
        k: nextK,
        x: sx - wx * nextK,
        y: sy - wy * nextK,
      };
      drawRef.current();
    };

    let pinchDist = 0;
    let pinchOriginK = 1;
    let pinchWorldX = 0;
    let pinchWorldY = 0;

    const getTouchOffset = (t: Touch) => {
      const rect = canvas.getBoundingClientRect();
      return { sx: t.clientX - rect.left, sy: t.clientY - rect.top };
    };

    const onTouchStart = (e: TouchEvent) => {
      e.preventDefault();
      if (e.touches.length === 1) {
        const { sx, sy } = getTouchOffset(e.touches[0]);
        startX = sx;
        startY = sy;
        moved = false;
        pinchDist = 0;
        const hit = findNodeAt(sx, sy, 14);
        if (hit) {
          draggingNode = hit;
          hit.fx = hit.x;
          hit.fy = hit.y;
          simRef.current?.alphaTarget(0.25).restart();
        } else {
          panning = true;
          panOriginX = transformRef.current.x;
          panOriginY = transformRef.current.y;
        }
      } else if (e.touches.length === 2) {
        e.preventDefault();
        if (draggingNode) {
          draggingNode.fx = null;
          draggingNode.fy = null;
          draggingNode = null;
          simRef.current?.alphaTarget(0);
        }
        panning = false;
        moved = true;
        const p1 = getTouchOffset(e.touches[0]);
        const p2 = getTouchOffset(e.touches[1]);
        pinchDist = Math.hypot(p2.sx - p1.sx, p2.sy - p1.sy) || 1;
        pinchOriginK = transformRef.current.k;
        const midX = (p1.sx + p2.sx) / 2;
        const midY = (p1.sy + p2.sy) / 2;
        const w = screenToWorld(midX, midY);
        pinchWorldX = w.x;
        pinchWorldY = w.y;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinchDist > 0) {
        e.preventDefault();
        const p1 = getTouchOffset(e.touches[0]);
        const p2 = getTouchOffset(e.touches[1]);
        const dist = Math.hypot(p2.sx - p1.sx, p2.sy - p1.sy);
        const midX = (p1.sx + p2.sx) / 2;
        const midY = (p1.sy + p2.sy) / 2;
        const nextK = Math.max(0.28, Math.min(3.5, pinchOriginK * (dist / pinchDist)));
        transformRef.current = {
          k: nextK,
          x: midX - pinchWorldX * nextK,
          y: midY - pinchWorldY * nextK,
        };
        drawRef.current();
        return;
      }

      if (e.touches.length === 1) {
        e.preventDefault();
        const { sx, sy } = getTouchOffset(e.touches[0]);
        if (Math.hypot(sx - startX, sy - startY) > 6) moved = true;

        if (draggingNode) {
          const { x: wx, y: wy } = screenToWorld(sx, sy);
          draggingNode.fx = wx;
          draggingNode.fy = wy;
          drawRef.current();
          return;
        }

        if (panning) {
          transformRef.current.x = panOriginX + (sx - startX);
          transformRef.current.y = panOriginY + (sy - startY);
          drawRef.current();
        }
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length > 0) return;
      if (draggingNode) {
        draggingNode.fx = null;
        draggingNode.fy = null;
        simRef.current?.alphaTarget(0);
        if (!moved) {
          const clicked = draggingNode;
          if (clicked.type === 'term') {
            onSelectTerm(clicked.id);
          } else if (clicked.type === 'ghost') {
            onCreateGhost?.(clicked.label);
          } else if (clicked.type === 'tag') {
            onSelectTag?.(clicked.primaryTag);
          }
        }
        draggingNode = null;
      } else if (panning) {
        panning = false;
      }
      pinchDist = 0;
    };

    canvas.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    canvas.addEventListener('mouseleave', onMouseLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('touchstart', onTouchStart, { passive: false });
    canvas.addEventListener('touchmove', onTouchMove, { passive: false });
    canvas.addEventListener('touchend', onTouchEnd);
    canvas.addEventListener('touchcancel', onTouchEnd);

    return () => {
      canvas.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      canvas.removeEventListener('mouseleave', onMouseLeave);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('touchstart', onTouchStart);
      canvas.removeEventListener('touchmove', onTouchMove);
      canvas.removeEventListener('touchend', onTouchEnd);
      canvas.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [onSelectTerm, onSelectTag, onCreateGhost]);

  const zoomBy = (factor: number) => {
    const prev = transformRef.current;
    const cx = size.width / 2;
    const cy = size.height / 2;
    const nextK = Math.max(0.28, Math.min(3.5, prev.k * factor));
    const wx = (cx - prev.x) / prev.k;
    const wy = (cy - prev.y) / prev.k;
    transformRef.current = {
      k: nextK,
      x: cx - wx * nextK,
      y: cy - wy * nextK,
    };
    drawRef.current();
  };

  const resetView = () => {
    transformRef.current = { x: size.width / 2, y: size.height / 2, k: 0.95 };
    simRef.current?.alpha(0.35).restart();
    drawRef.current();
  };

  return (
    <div ref={containerRef} className="graph-canvas-wrap">
      <canvas
        ref={canvasRef}
        style={{ width: '100%', height: '100%', display: 'block', touchAction: 'none' }}
      />

      {/* Zoom controls */}
      <div className="graph-controls">
        <button type="button" onClick={() => zoomBy(1.25)} title="拡大">
          <Plus size={14} />
        </button>
        <button type="button" onClick={() => zoomBy(0.8)} title="縮小">
          <Minus size={14} />
        </button>
        <button type="button" onClick={resetView} title="リセット">
          {mode === 'local' ? <RotateCcw size={13} /> : <Maximize2 size={13} />}
        </button>
      </div>

      {/* Floating hover tooltip */}
      {hoveredNode && (
        <div
          className="graph-tooltip"
          style={{
            left: Math.min(size.width - 260, Math.max(12, hoveredNode.screenX + 16)),
            top: Math.min(size.height - 120, Math.max(12, hoveredNode.screenY - 12)),
          }}
        >
          <div className="graph-tooltip-head">
            <strong>{hoveredNode.node.label}</strong>
            {hoveredNode.node.reading && (
              <span className="graph-tooltip-reading">{hoveredNode.node.reading}</span>
            )}
          </div>
          {hoveredNode.node.tags.length > 0 && (
            <div className="graph-tooltip-tags">
              {hoveredNode.node.tags.map((t) => {
                const st = getTagStyle(t);
                return (
                  <span
                    key={t}
                    className="tag-pill tiny"
                    style={{ background: st.bg, borderColor: st.border, color: st.text }}
                  >
                    {t}
                  </span>
                );
              })}
            </div>
          )}
          <p className="graph-tooltip-summary">{hoveredNode.node.summary}</p>
          <div className="graph-tooltip-hint">
            {hoveredNode.node.type === 'ghost'
              ? 'クリックしてこの単語を新規登録'
              : hoveredNode.node.type === 'tag'
              ? 'クリックしてタグで絞り込み'
              : `関連リンク ${hoveredNode.node.degree}件 ・ クリックで開く`}
          </div>
        </div>
      )}
    </div>
  );
};
