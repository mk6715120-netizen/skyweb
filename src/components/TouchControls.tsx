import React, { useRef, useState } from 'react';
import { ArrowUp, Zap } from 'lucide-react';

interface TouchControlsProps {
  visible: boolean;
  swingActive: boolean;
  zipCharges: number;
  zipRechargeProgress: number;
  onMove: (x: number, y: number) => void;
  onSwingChange: (held: boolean) => void;
  onJump: () => void;
  onZip: () => void;
}

const MAX_RADIUS = 46;

export function TouchControls({
  visible,
  swingActive,
  zipCharges,
  zipRechargeProgress,
  onMove,
  onSwingChange,
  onJump,
  onZip,
}: TouchControlsProps) {
  const joyPointerId = useRef<number | null>(null);
  const joyOrigin = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const swingPointerId = useRef<number | null>(null);

  const [joyActive, setJoyActive] = useState(false);
  const [knobOffset, setKnobOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [originPos, setOriginPos] = useState<{ x: number; y: number } | null>(null);

  if (!visible) return null;

  const handleJoyDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    joyPointerId.current = e.pointerId;
    const rect = e.currentTarget.getBoundingClientRect();
    const ox = e.clientX - rect.left;
    const oy = e.clientY - rect.top;
    joyOrigin.current = { x: e.clientX, y: e.clientY };
    setOriginPos({ x: ox, y: oy });
    setKnobOffset({ x: 0, y: 0 });
    setJoyActive(true);
    onMove(0, 0);
  };

  const handleJoyMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joyPointerId.current !== e.pointerId) return;
    e.stopPropagation();
    const dx = e.clientX - joyOrigin.current.x;
    const dy = e.clientY - joyOrigin.current.y;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, MAX_RADIUS);
    const nx = dist > 0.001 ? dx / dist : 0;
    const ny = dist > 0.001 ? dy / dist : 0;
    const ox = nx * clamped;
    const oy = ny * clamped;
    setKnobOffset({ x: ox, y: oy });
    onMove(ox / MAX_RADIUS, -oy / MAX_RADIUS);
  };

  const handleJoyUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joyPointerId.current !== e.pointerId) return;
    e.stopPropagation();
    joyPointerId.current = null;
    setJoyActive(false);
    setOriginPos(null);
    setKnobOffset({ x: 0, y: 0 });
    onMove(0, 0);
  };

  const handleSwingDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    swingPointerId.current = e.pointerId;
    onSwingChange(true);
  };

  const handleSwingUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (swingPointerId.current !== e.pointerId) return;
    e.stopPropagation();
    swingPointerId.current = null;
    onSwingChange(false);
  };

  const ringRadius = 26;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const zipProgress = zipCharges >= 2 ? 1 : zipRechargeProgress;
  const zipDashOffset = ringCircumference * (1 - zipProgress);

  return (
    <div className="pointer-events-none fixed inset-0 z-20 flex items-end justify-between safe-bottom safe-left safe-right">
      {/* Left Thumb: Adaptive Floating Joystick Zone */}
      <div
        className="pointer-events-auto relative h-44 w-44 touch-none-strict sm:h-48 sm:w-48"
        onPointerDown={handleJoyDown}
        onPointerMove={handleJoyMove}
        onPointerUp={handleJoyUp}
        onPointerCancel={handleJoyUp}
        aria-label="Move and steer joystick"
      >
        {/* Subtle idle guide ring */}
        {!joyActive && (
          <div className="pointer-events-none absolute bottom-5 left-5 flex h-24 w-24 items-center justify-center rounded-full border border-white/25 bg-slate-950/28">
            <div className="h-9 w-9 rounded-full border border-white/40 bg-white/18" />
          </div>
        )}

        {/* Active dynamic joystick anchored where thumb touches */}
        {joyActive && originPos && (
          <div
            className="pointer-events-none absolute flex h-24 w-24 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white/55 bg-slate-950/40"
            style={{ left: originPos.x, top: originPos.y }}
          >
            <div
              className="h-10 w-10 rounded-full bg-white/85 shadow-md"
              style={{
                transform: `translate3d(${knobOffset.x}px, ${knobOffset.y}px, 0)`,
              }}
            />
          </div>
        )}
      </div>

      {/* Right Thumb: Ergonomic Action Arc (SWING, ZIP, JUMP) */}
      <div className="pointer-events-none relative mb-3 mr-2 h-44 w-48 touch-none-strict">
        {/* ZIP Button (upper-left of arc) */}
        <button
          type="button"
          onPointerDown={(e) => {
            e.stopPropagation();
            onZip();
          }}
          disabled={zipCharges === 0}
          aria-label="Web Zip"
          className={`pointer-events-auto absolute bottom-22 left-1 flex h-[58px] w-[58px] items-center justify-center rounded-full border-2 transition-transform active:scale-90 touch-none-strict ${
            zipCharges > 0
              ? 'border-sky-300/80 bg-slate-950/70 text-sky-200'
              : 'border-white/20 bg-slate-950/45 text-white/35'
          }`}
        >
          <svg
            className="pointer-events-none absolute inset-0 h-full w-full -rotate-90"
            viewBox="0 0 60 60"
          >
            <circle
              cx="30"
              cy="30"
              r={ringRadius}
              fill="none"
              stroke="rgba(255,255,255,0.12)"
              strokeWidth="3"
            />
            <circle
              cx="30"
              cy="30"
              r={ringRadius}
              fill="none"
              stroke={zipCharges > 0 ? '#38bdf8' : 'rgba(255,255,255,0.35)'}
              strokeWidth="3"
              strokeDasharray={ringCircumference}
              strokeDashoffset={zipDashOffset}
              strokeLinecap="round"
            />
          </svg>
          <div className="flex flex-col items-center leading-none">
            <Zap className="h-4 w-4" strokeWidth={2.5} />
            <span className="mt-0.5 text-[10px] font-bold tracking-wider">ZIP {zipCharges}</span>
          </div>
        </button>

        {/* JUMP / VAULT Button (bottom-left of arc) */}
        <button
          type="button"
          onPointerDown={(e) => {
            e.stopPropagation();
            onJump();
          }}
          aria-label="Jump or Vault"
          className="pointer-events-auto absolute bottom-2 left-3 flex h-[58px] w-[58px] flex-col items-center justify-center rounded-full border-2 border-white/55 bg-slate-950/68 text-white transition-transform active:scale-90 touch-none-strict"
        >
          <ArrowUp className="h-5 w-5" strokeWidth={2.5} />
          <span className="text-[10px] font-bold leading-none tracking-wider">JUMP</span>
        </button>

        {/* Primary SWING Button (large ergonomic anchor under thumb) */}
        <button
          type="button"
          onPointerDown={handleSwingDown}
          onPointerUp={handleSwingUp}
          onPointerCancel={handleSwingUp}
          aria-label="Hold to Swing"
          className={`pointer-events-auto absolute bottom-2 right-1 flex h-[86px] w-[86px] flex-col items-center justify-center rounded-full border-[3px] shadow-xl transition-transform touch-none-strict ${
            swingActive
              ? 'scale-95 border-white bg-red-600 text-white'
              : 'border-white/90 bg-red-600/90 text-white active:scale-95'
          }`}
        >
          {/* Bespoke Web Icon */}
          <svg className="h-8 w-8" viewBox="0 0 36 36" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="18" cy="18" r="6" />
            <circle cx="18" cy="18" r="12" strokeOpacity="0.85" />
            <path d="M18 2v32M2 18h32M6.7 6.7l22.6 22.6M29.3 6.7L6.7 29.3" strokeOpacity="0.85" />
          </svg>
          <span className="mt-0.5 text-[10px] font-extrabold tracking-widest">SWING</span>
        </button>
      </div>
    </div>
  );
}
