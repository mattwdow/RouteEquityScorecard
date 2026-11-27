"use client";

import React, { useEffect, useRef } from 'react';
import { EDMONTON_CORE_ROUTES, EDMONTON_INTERCHANGES, PathNode, CoreTransitRoute } from '@/data/edmontonCoreRoutes';

export type TrackStyleMode =
  | 'original'
  | 'offset-shadow'
  | 'inked-stations'
  | 'pill-vehicles'
  | 'print-inks'
  | 'drafting-grid'
  | 'all-five';

export type VehicleLabelMode = 'none' | 'medallion' | 'pill' | 'callout' | 'hover-expand';

interface RouteWaterfallProps {
  opacity?: number;
  interactive?: boolean;
  showStations?: boolean;
  trackStyle?: TrackStyleMode;
  vehicleLabelMode?: VehicleLabelMode;
  speedMultiplier?: number;
}

const PRINT_INK_PALETTE = [
  '#10B981', // Grade A Mint Emerald
  '#3B82F6', // Grade B Sky Blue
  '#F59E0B', // Grade C Warm Amber
  '#F97316', // Grade D Tangerine Orange
  '#EF4444', // Grade E Coral Red
  '#14B8A6', // Teal Catchment
  '#64748B', // Regional Slate
  '#10B981', // Grade A Mint Emerald
];

interface Point {
  x: number;
  y: number;
}

export const RouteWaterfall: React.FC<RouteWaterfallProps> = ({
  opacity = 0.35,
  interactive = true,
  showStations = false,
  trackStyle = 'original',
  vehicleLabelMode = 'none',
  speedMultiplier = 1,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const styleRef = useRef<TrackStyleMode>(trackStyle);
  styleRef.current = trackStyle;
  const labelModeRef = useRef<VehicleLabelMode>(vehicleLabelMode);
  labelModeRef.current = vehicleLabelMode;
  const speedRef = useRef<number>(speedMultiplier);
  speedRef.current = speedMultiplier;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animationFrameId: number;

    // Clone route configuration into local mutable state for animation
    const lines: CoreTransitRoute[] = JSON.parse(JSON.stringify(EDMONTON_CORE_ROUTES));
    const interchanges = JSON.parse(JSON.stringify(EDMONTON_INTERCHANGES));

    // Track hover coordinates relative to the canvas
    let mousePos: Point | null = null;
    let hoveredLineColor: string | null = null;

    const onPointerMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;
      mousePos = {
        x: (e.clientX - rect.left) * scaleX,
        y: (e.clientY - rect.top) * scaleY,
      };
    };

    const onPointerLeave = () => {
      mousePos = null;
      hoveredLineColor = null;
    };

    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerleave', onPointerLeave);

    const resizeCanvas = () => {
      const rect = canvas.getBoundingClientRect();
      canvas.width = rect.width * (window.devicePixelRatio || 1);
      canvas.height = rect.height * (window.devicePixelRatio || 1);
    };

    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);

    const getPixelCoords = (pctX: number, pctY: number, width: number, height: number): Point => {
      return {
        x: (pctX / 100) * width,
        y: (pctY / 100) * height,
      };
    };

    // Helper: perpendicular distance from point to segment
    const getDistanceToSegment = (p: Point, a: Point, b: Point): number => {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const lenSq = dx * dx + dy * dy;
      if (lenSq === 0) {
        const adx = p.x - a.x;
        const ady = p.y - a.y;
        return Math.sqrt(adx * adx + ady * ady);
      }
      let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
      t = Math.max(0, Math.min(1, t));
      const projX = a.x + t * dx;
      const projY = a.y + t * dy;
      const pdx = p.x - projX;
      const pdy = p.y - projY;
      return Math.sqrt(pdx * pdx + pdy * pdy);
    };

    const getDistanceToPath = (p: Point, path: PathNode[], width: number, height: number): number => {
      if (path.length < 2) return Infinity;
      const pxPoints = path.map(node => getPixelCoords(node.xPct, node.yPct, width, height));
      let minDistance = Infinity;
      for (let i = 0; i < pxPoints.length - 1; i++) {
        const dist = getDistanceToSegment(p, pxPoints[i], pxPoints[i + 1]);
        if (dist < minDistance) {
          minDistance = dist;
        }
      }
      return minDistance;
    };

    const getPositionOnPath = (path: PathNode[], progress: number, width: number, height: number): Point => {
      if (path.length === 0) return { x: 0, y: 0 };
      if (path.length === 1) return getPixelCoords(path[0].xPct, path[0].yPct, width, height);

      const pxPoints = path.map(node => getPixelCoords(node.xPct, node.yPct, width, height));

      let totalLength = 0;
      const segmentLengths: number[] = [];
      for (let i = 0; i < pxPoints.length - 1; i++) {
        const dx = pxPoints[i + 1].x - pxPoints[i].x;
        const dy = pxPoints[i + 1].y - pxPoints[i].y;
        const len = Math.sqrt(dx * dx + dy * dy);
        segmentLengths.push(len);
        totalLength += len;
      }

      const clampedProgress = Math.max(0, Math.min(1, progress));
      const targetLen = clampedProgress * totalLength;
      let currentLen = 0;

      for (let i = 0; i < pxPoints.length - 1; i++) {
        const segLen = segmentLengths[i];
        if (currentLen + segLen >= targetLen) {
          const ratio = segLen > 0 ? (targetLen - currentLen) / segLen : 0;
          return {
            x: pxPoints[i].x + (pxPoints[i + 1].x - pxPoints[i].x) * ratio,
            y: pxPoints[i].y + (pxPoints[i + 1].y - pxPoints[i].y) * ratio,
          };
        }
        currentLen += segLen;
      }

      return pxPoints[pxPoints.length - 1];
    };

    const animate = () => {
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      const st = styleRef.current;
      const useGrid = st === 'drafting-grid' || st === 'all-five';
      const useOffset = st === 'offset-shadow' || st === 'all-five';
      const useInkedStations = st === 'inked-stations' || st === 'all-five';
      const usePillTrains = st === 'pill-vehicles' || st === 'all-five';
      const usePrintInks = st === 'print-inks' || st === 'offset-shadow' || st === 'all-five';
      const dpr = window.devicePixelRatio || 1;

      const getRouteColor = (line: CoreTransitRoute, idx: number) =>
        usePrintInks ? PRINT_INK_PALETTE[idx % PRINT_INK_PALETTE.length] : line.color;

      // 0. Optional Drafting-Grid Backdrop (Style 5)
      if (useGrid) {
        const step = 48 * dpr;
        ctx.save();
        ctx.strokeStyle = '#CBD5E1';
        ctx.globalAlpha = 0.45;
        ctx.lineWidth = 1 * dpr;
        ctx.beginPath();
        for (let x = 0; x <= w; x += step) {
          ctx.moveTo(x, 0);
          ctx.lineTo(x, h);
        }
        for (let y = 0; y <= h; y += step) {
          ctx.moveTo(0, y);
          ctx.lineTo(w, y);
        }
        ctx.stroke();
        ctx.restore();
      }

      // Check distance to cursor to locate hovered route
      if (mousePos) {
        let minRouteDistance = Infinity;
        let bestLineColor: string | null = null;
        lines.forEach(line => {
          const dist = getDistanceToPath(mousePos!, line.path, w, h);
          if (dist < minRouteDistance) {
            minRouteDistance = dist;
            bestLineColor = line.color;
          }
        });

        // Spotlight active within 60px proximity
        if (minRouteDistance < 60) {
          hoveredLineColor = bestLineColor;
        } else {
          hoveredLineColor = null;
        }
      } else {
        hoveredLineColor = null;
      }

      // Update vehicle positions and staggered cooldown cycling
      lines.forEach(line => {
        line.trains.forEach(train => {
          if (train.active) {
            train.progress += train.speed * speedRef.current;
            if (train.progress > 1) {
              train.progress = 0;
              train.active = false;
              train.cooldown = train.maxCooldown;
            }
          } else {
            train.cooldown -= 1;
            if (train.cooldown <= 0) {
              train.active = true;
              train.progress = 0;
            }
          }
        });

        // Station activation from passing active vehicles (if stations enabled)
        if (showStations) {
          line.stations.forEach(station => {
            let minDistance = Infinity;
            const sPos = getPixelCoords(station.xPct, station.yPct, w, h);

            line.trains.forEach(train => {
              if (!train.active) return;
              const tPos = getPositionOnPath(line.path, train.progress, w, h);
              const dx = tPos.x - sPos.x;
              const dy = tPos.y - sPos.y;
              const dist = Math.sqrt(dx * dx + dy * dy);
              if (dist < minDistance) {
                minDistance = dist;
              }
            });

            const activationThreshold = 80;
            if (minDistance < activationThreshold) {
              station.glow = 1 - minDistance / activationThreshold;
            } else {
              station.glow = Math.max(0, station.glow - 0.05);
            }
          });
        }
      });

      // Interchange station activation (if stations enabled)
      if (showStations) {
        interchanges.forEach((interchange: { glow: number; xPct: number; yPct: number }) => {
          let minDistance = Infinity;
          const iPos = getPixelCoords(interchange.xPct, interchange.yPct, w, h);

          lines.forEach(line => {
            line.trains.forEach(train => {
              if (!train.active) return;
              const tPos = getPositionOnPath(line.path, train.progress, w, h);
              const dx = tPos.x - iPos.x;
              const dy = tPos.y - iPos.y;
              const dist = Math.sqrt(dx * dx + dy * dy);
              if (dist < minDistance) {
                minDistance = dist;
              }
            });
          });

          const activationThreshold = 90;
          if (minDistance < activationThreshold) {
            interchange.glow = 1 - minDistance / activationThreshold;
          } else {
            interchange.glow = Math.max(0, interchange.glow - 0.05);
          }
        });
      }

      // 1. Draw background track paths following true Edmonton road/track geography
      lines.forEach((line, lineIdx) => {
        const isHovered = hoveredLineColor === line.color;
        const routeColor = getRouteColor(line, lineIdx);
        const lw = isHovered ? line.strokeWidth * 1.8 : line.strokeWidth;

        const tracePath = (ox = 0, oy = 0) => {
          ctx.beginPath();
          line.path.forEach((node, idx) => {
            const pt = getPixelCoords(node.xPct, node.yPct, w, h);
            if (idx === 0) ctx.moveTo(pt.x + ox, pt.y + oy);
            else ctx.lineTo(pt.x + ox, pt.y + oy);
          });
        };

        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        // Style 1: Crisp Hard Offset Track Shadow (matching Offset Plate #CBD5E1)
        if (useOffset) {
          tracePath(4 * dpr, 4 * dpr);
          ctx.strokeStyle = '#CBD5E1';
          ctx.globalAlpha = 0.85;
          ctx.lineWidth = lw;
          ctx.stroke();
        }

        tracePath(0, 0);
        ctx.strokeStyle = routeColor;
        ctx.globalAlpha = isHovered ? 0.95 : usePrintInks ? 0.55 : useOffset ? 0.82 : 0.18;
        ctx.lineWidth = lw;
        ctx.stroke();
      });

      // 2. Draw vehicles
      lines.forEach((line, lineIdx) => {
        const isHovered = hoveredLineColor === line.color;
        const routeColor = getRouteColor(line, lineIdx);

        line.trains.forEach(train => {
          if (!train.active) return;

          if (usePillTrains) {
            // Style 3: Crisp Hard-Edged Pill Capsule Vehicle (No Fuzzy Glow)
            const headPos = getPositionOnPath(line.path, train.progress, w, h);
            const prevPos = getPositionOnPath(line.path, Math.max(0, train.progress - 0.015), w, h);
            const angle = Math.atan2(headPos.y - prevPos.y, headPos.x - prevPos.x);
            const pillW = 24 * dpr;
            const pillH = 10 * dpr;

            ctx.save();
            ctx.translate(headPos.x, headPos.y);
            ctx.rotate(angle);
            ctx.globalAlpha = 1.0;

            // Offset shadow under pill
            ctx.fillStyle = '#94A3B8';
            ctx.beginPath();
            ctx.roundRect(-pillW / 2 + 3 * dpr, -pillH / 2 + 3 * dpr, pillW, pillH, pillH / 2);
            ctx.fill();

            // Solid pill body + dark ink outline
            ctx.fillStyle = routeColor;
            ctx.strokeStyle = '#1E293B';
            ctx.lineWidth = 2 * dpr;
            ctx.beginPath();
            ctx.roundRect(-pillW / 2, -pillH / 2, pillW, pillH, pillH / 2);
            ctx.fill();
            ctx.stroke();
            ctx.restore();
            return;
          }

          const segmentsCount = 32;
          ctx.lineWidth = isHovered ? line.strokeWidth * 1.8 : line.strokeWidth;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';

          for (let i = 0; i < segmentsCount; i++) {
            const t1 = train.progress - (i / segmentsCount) * train.length;
            const t2 = train.progress - ((i + 1) / segmentsCount) * train.length;

            if (t1 < 0 || t2 < 0) continue;

            const pt1 = getPositionOnPath(line.path, t1, w, h);
            const pt2 = getPositionOnPath(line.path, t2, w, h);

            ctx.beginPath();
            ctx.moveTo(pt1.x, pt1.y);
            ctx.lineTo(pt2.x, pt2.y);

            const opacityMultiplier = Math.pow(1 - i / segmentsCount, 2);
            ctx.globalAlpha = opacityMultiplier * (isHovered ? 1.0 : 0.9);
            ctx.strokeStyle = routeColor;
            ctx.stroke();
          }

          // Glowing vehicle head / labelled vehicle badge
          const headPos = getPositionOnPath(line.path, train.progress, w, h);
          const lblMode = labelModeRef.current;
          const shortCode = line.name.includes('Capital')
            ? 'CL'
            : line.name.includes('Metro')
            ? 'ML'
            : line.name.includes('Valley')
            ? 'VL'
            : String(line.id).replace(/^0+/, '') || line.id;

          ctx.globalAlpha = 1.0;

          if (lblMode === 'medallion' || (lblMode === 'hover-expand' && !isHovered)) {
            // Style 1: Numbered White Medallion with Ink Ring & Offset Shadow
            const r = (isHovered ? 13 : 11.5) * dpr;
            ctx.beginPath();
            ctx.arc(headPos.x + 2.5 * dpr, headPos.y + 2.5 * dpr, r, 0, Math.PI * 2);
            ctx.fillStyle = '#94A3B8';
            ctx.fill();

            ctx.beginPath();
            ctx.arc(headPos.x, headPos.y, r, 0, Math.PI * 2);
            ctx.fillStyle = '#FFFFFF';
            ctx.strokeStyle = '#1E293B';
            ctx.lineWidth = 2 * dpr;
            ctx.fill();
            ctx.stroke();

            ctx.fillStyle = '#0F172A';
            ctx.font = `800 ${10 * dpr}px ui-sans-serif, system-ui, sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(shortCode, headPos.x, headPos.y + 0.5 * dpr);
          } else if (lblMode === 'hover-expand' && isHovered) {
            // Style 4 (Hovered): Expanded Full Route Name Pill
            const text = `${shortCode} · ${line.name}`;
            ctx.font = `700 ${11 * dpr}px ui-sans-serif, system-ui, sans-serif`;
            const tw = ctx.measureText(text).width + 16 * dpr;
            const th = 22 * dpr;
            const bx = headPos.x - tw / 2;
            const by = headPos.y - th / 2;

            ctx.fillStyle = '#94A3B8';
            ctx.beginPath();
            ctx.roundRect(bx + 3 * dpr, by + 3 * dpr, tw, th, 6 * dpr);
            ctx.fill();

            ctx.fillStyle = '#FFFFFF';
            ctx.strokeStyle = '#1E293B';
            ctx.lineWidth = 2 * dpr;
            ctx.beginPath();
            ctx.roundRect(bx, by, tw, th, 6 * dpr);
            ctx.fill();
            ctx.stroke();

            ctx.fillStyle = '#0F172A';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(text, headPos.x, headPos.y + 0.5 * dpr);
          } else if (lblMode === 'pill') {
            // Style 2: ETS Route-Sign Pill (Coloured fill + white bold text)
            const pw = 28 * dpr;
            const ph = 18 * dpr;
            const bx = headPos.x - pw / 2;
            const by = headPos.y - ph / 2;

            ctx.fillStyle = '#94A3B8';
            ctx.beginPath();
            ctx.roundRect(bx + 2.5 * dpr, by + 2.5 * dpr, pw, ph, 5 * dpr);
            ctx.fill();

            ctx.fillStyle = routeColor;
            ctx.strokeStyle = '#1E293B';
            ctx.lineWidth = 1.8 * dpr;
            ctx.beginPath();
            ctx.roundRect(bx, by, pw, ph, 5 * dpr);
            ctx.fill();
            ctx.stroke();

            ctx.fillStyle = '#FFFFFF';
            ctx.font = `800 ${10 * dpr}px ui-sans-serif, system-ui, sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(shortCode, headPos.x, headPos.y + 0.5 * dpr);
          } else if (lblMode === 'callout') {
            // Style 3: Glowing White Dot + Floating Offset-Plate Callout Tag Above-Right
            ctx.beginPath();
            ctx.arc(headPos.x, headPos.y, (isHovered ? line.strokeWidth * 1.5 : line.strokeWidth) * 0.75, 0, Math.PI * 2);
            ctx.fillStyle = '#ffffff';
            ctx.strokeStyle = '#1E293B';
            ctx.lineWidth = 1.5 * dpr;
            ctx.fill();
            ctx.stroke();

            const tw = 24 * dpr;
            const th = 16 * dpr;
            const tx = headPos.x + 10 * dpr;
            const ty = headPos.y - 22 * dpr;

            ctx.fillStyle = '#CBD5E1';
            ctx.beginPath();
            ctx.roundRect(tx + 2 * dpr, ty + 2 * dpr, tw, th, 4 * dpr);
            ctx.fill();

            ctx.fillStyle = '#FFFFFF';
            ctx.strokeStyle = '#1E293B';
            ctx.lineWidth = 1.5 * dpr;
            ctx.beginPath();
            ctx.roundRect(tx, ty, tw, th, 4 * dpr);
            ctx.fill();
            ctx.stroke();

            ctx.fillStyle = '#0F172A';
            ctx.font = `800 ${9.5 * dpr}px ui-sans-serif, system-ui, sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(shortCode, tx + tw / 2, ty + th / 2 + 0.5 * dpr);
          } else {
            ctx.beginPath();
            ctx.arc(headPos.x, headPos.y, (isHovered ? line.strokeWidth * 1.8 : line.strokeWidth) * 0.8, 0, Math.PI * 2);
            ctx.fillStyle = '#ffffff';
            ctx.shadowBlur = isHovered ? 25 : 15;
            ctx.shadowColor = routeColor;
            ctx.fill();
            ctx.shadowBlur = 0;
          }
        });
      });

      // 3. Draw route stations (either showStations or Style 2 Inked Station Rings)
      if (showStations || useInkedStations) {
        lines.forEach((line, lineIdx) => {
          const isHovered = hoveredLineColor === line.color;
          const routeColor = getRouteColor(line, lineIdx);

          line.stations.forEach(station => {
            const pt = getPixelCoords(station.xPct, station.yPct, w, h);
            ctx.globalAlpha = 1.0;

            if (useInkedStations) {
              const r = (isHovered ? 9 : 6.5) * dpr;
              // Tiny hard offset shadow
              ctx.beginPath();
              ctx.arc(pt.x + 2.5 * dpr, pt.y + 2.5 * dpr, r, 0, Math.PI * 2);
              ctx.fillStyle = '#94A3B8';
              ctx.fill();

              // Inked white ring (fills with route colour when a train is near)
              ctx.beginPath();
              ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
              ctx.fillStyle = station.glow > 0.25 ? routeColor : '#FFFFFF';
              ctx.strokeStyle = '#1E293B';
              ctx.lineWidth = 2.2 * dpr;
              ctx.fill();
              ctx.stroke();
              return;
            }

            ctx.beginPath();
            ctx.arc(pt.x, pt.y, isHovered ? 10 : 7, 0, Math.PI * 2);
            ctx.fillStyle = '#ffffff';
            ctx.strokeStyle = routeColor;
            ctx.lineWidth = isHovered ? 4.5 : 3.5;
            ctx.fill();
            ctx.stroke();

            if (station.glow > 0) {
              ctx.globalAlpha = station.glow;
              ctx.beginPath();
              ctx.arc(pt.x, pt.y, isHovered ? 15 : 12, 0, Math.PI * 2);
              ctx.strokeStyle = '#ffffff';
              ctx.lineWidth = 2;
              ctx.shadowBlur = isHovered ? 15 : 10;
              ctx.shadowColor = routeColor;
              ctx.stroke();
              ctx.shadowBlur = 0;
            }
          });
        });
      }

      // 4. Draw landmark interchange nodes
      if (showStations) {
        interchanges.forEach((interchange: { glow: number; xPct: number; yPct: number; name?: string }) => {
          const pt = getPixelCoords(interchange.xPct, interchange.yPct, w, h);
          ctx.globalAlpha = 1.0;

          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 11, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.strokeStyle = '#1e293b';
          ctx.lineWidth = 4;
          ctx.fill();
          ctx.stroke();

          if (interchange.glow > 0) {
            ctx.globalAlpha = interchange.glow;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, 16, 0, Math.PI * 2);
            ctx.strokeStyle = '#3b82f6';
            ctx.lineWidth = 2;
            ctx.shadowBlur = 12;
            ctx.shadowColor = '#ffffff';
            ctx.stroke();
            ctx.shadowBlur = 0;
          }
        });
      }

      animationFrameId = requestAnimationFrame(animate);
    };

    animate();

    return () => {
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      window.removeEventListener('resize', resizeCanvas);
      cancelAnimationFrame(animationFrameId);
    };
  }, [showStations]);

  return (
    <canvas
      ref={canvasRef}
      className="absolute inset-0 w-full h-full"
      style={{
        opacity,
        pointerEvents: interactive ? 'auto' : 'none',
      }}
    />
  );
};
