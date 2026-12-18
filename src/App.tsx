import { useEffect, useRef, useState } from 'react';
import {
  Download,
  Moon,
  Pause,
  Play,
  RotateCcw,
  Sun,
  Sunset,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { SkywebEngine } from './game/engine';
import {
  CITY_CONFIG,
  GameMode,
  GamePhase,
  HeroState,
  HudSnapshot,
  TimeOfDay,
} from './game/types';
import { TouchControls } from './components/TouchControls';

const INITIAL_HUD: HudSnapshot = {
  phase: GamePhase.TITLE,
  mode: GameMode.FREE_SWING,
  timeOfDay: TimeOfDay.GOLDEN,
  heroState: HeroState.AIR,
  score: 0,
  bestFreeScore: 0,
  bestTrialScore: 0,
  combo: 1,
  comboTimer: 0,
  speedMph: 0,
  maxSpeedMph: 0,
  altitudeM: 0,
  ringsCollected: 0,
  timeRemaining: CITY_CONFIG.TRIAL_DURATION,
  zipCharges: 2,
  zipRechargeProgress: 0,
  callouts: null,
  calloutId: 0,
  muted: false,
  cameraAssist: true,
  reticle: { visible: false, locked: false, x: 0, y: 0, distance: 0 },
};

function detectTouchLayout(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(pointer: coarse)').matches ||
    'ontouchstart' in window ||
    window.innerWidth < 900
  );
}

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<SkywebEngine | null>(null);
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [showTouchPad, setShowTouchPad] = useState<boolean>(detectTouchLayout);
  const [showApkInfo, setShowApkInfo] = useState(false);

  const handleApkDownload = async () => {
    try {
      const res = await fetch('/apk/Skyweb.1.0.apk', { method: 'HEAD' });
      const contentType = res.headers.get('content-type') || '';
      const isBinaryApk =
        res.ok &&
        !contentType.includes('text/html') &&
        Number(res.headers.get('content-length') || '0') > 1000;
      if (isBinaryApk) {
        const a = document.createElement('a');
        a.href = '/apk/Skyweb.1.0.apk';
        a.download = 'Skyweb.1.0.apk';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        return;
      }
    } catch {
      // Fall through to build instructions
    }
    setShowApkInfo(true);
  };

  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;
    const engine = new SkywebEngine(mount, (snapshot) => {
      setHud(snapshot);
    });
    engineRef.current = engine;

    const handleResize = () => {
      setShowTouchPad(detectTouchLayout());
    };
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const TimeIcon =
    hud.timeOfDay === TimeOfDay.GOLDEN
      ? Sunset
      : hud.timeOfDay === TimeOfDay.DAY
        ? Sun
        : Moon;

  const currentBest =
    hud.mode === GameMode.TIME_TRIAL ? hud.bestTrialScore : hud.bestFreeScore;

  return (
    <div className="relative h-full w-full overflow-hidden bg-slate-950 text-white touch-none-strict">
      {/* Isolated Full-Viewport WebGL Canvas Container */}
      <div ref={canvasMountRef} className="absolute inset-0 h-full w-full" />

      {/* 3D-Projected Web Anchor Target Reticle */}
      {hud.phase === GamePhase.PLAYING && hud.reticle.visible && (
        <div
          className="pointer-events-none fixed z-10 -translate-x-1/2 -translate-y-1/2 transition-transform duration-75"
          style={{
            left: hud.reticle.x,
            top: hud.reticle.y,
          }}
        >
          <svg
            width="38"
            height="38"
            viewBox="0 0 38 38"
            fill="none"
            className={hud.heroState === HeroState.SWING ? 'scale-90 opacity-45' : 'opacity-95'}
          >
            <path
              d="M19 4L34 19L19 34L4 19L19 4Z"
              stroke={hud.reticle.locked ? '#ef4444' : '#f8fafc'}
              strokeWidth="2.2"
              strokeOpacity="0.95"
            />
            <circle
              cx="19"
              cy="19"
              r="3"
              fill={hud.reticle.locked ? '#ffffff' : '#e2e8f0'}
            />
          </svg>
        </div>
      )}

      {/* ===================== TITLE SCREEN ===================== */}
      {hud.phase === GamePhase.TITLE && (
        <div className="pointer-events-none fixed inset-0 z-30 flex flex-col justify-between bg-gradient-to-b from-slate-950/65 via-transparent to-slate-950/75 safe-top safe-bottom safe-left safe-right">
          {/* Upper Calm Sky Negative Space: Bespoke SVG Brand Lockup */}
          <div className="flex flex-col items-center pt-5 text-center sm:pt-9">
            <svg
              className="h-12 w-12 text-red-500 drop-shadow-md sm:h-14 sm:w-14"
              viewBox="0 0 64 64"
              fill="none"
              aria-hidden="true"
            >
              <circle cx="32" cy="32" r="28" stroke="rgba(255,255,255,0.28)" strokeWidth="1.5" />
              <circle cx="32" cy="32" r="19" stroke="rgba(255,255,255,0.45)" strokeWidth="1.5" />
              <circle cx="32" cy="32" r="10" stroke="currentColor" strokeWidth="2.4" />
              <path
                d="M32 4v56M4 32h56M12.2 12.2l39.6 39.6M51.8 12.2L12.2 51.8"
                stroke="rgba(255,255,255,0.42)"
                strokeWidth="1.5"
              />
              <circle cx="32" cy="32" r="4" fill="#ef4444" />
            </svg>
            <h1 className="font-display mt-2 text-6xl font-extrabold leading-none tracking-wider text-white drop-shadow-[0_4px_16px_rgba(0,0,0,0.45)] sm:text-7xl">
              SKYWEB
            </h1>
            <p className="mt-1.5 text-sm font-medium tracking-wide text-amber-100/90 drop-shadow">
              Midtown Pendulum · 16×16 City Grid
            </p>
          </div>

          {/* Bottom Clean Action Anchor */}
          <div className="pointer-events-auto mx-auto mb-4 flex w-full max-w-sm flex-col items-center gap-3.5 px-4 sm:mb-8">
            {/* Segmented Mode Selector */}
            <div className="grid w-full grid-cols-2 gap-1 rounded-xl border border-white/15 bg-slate-950/70 p-1">
              <button
                type="button"
                onClick={() => engineRef.current?.setMode(GameMode.FREE_SWING)}
                className={`min-h-[42px] rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
                  hud.mode === GameMode.FREE_SWING
                    ? 'bg-white text-slate-950'
                    : 'text-white/80 hover:text-white'
                }`}
              >
                Free Swing
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.setMode(GameMode.TIME_TRIAL)}
                className={`min-h-[42px] rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
                  hud.mode === GameMode.TIME_TRIAL
                    ? 'bg-white text-slate-950'
                    : 'text-white/80 hover:text-white'
                }`}
              >
                90s Ring Run
              </button>
            </div>

            <button
              type="button"
              onClick={() => engineRef.current?.startGame(hud.mode)}
              className="font-display flex min-h-[54px] w-full items-center justify-center gap-2 rounded-xl bg-red-600 px-8 text-2xl font-bold tracking-wider text-white shadow-[0_8px_24px_rgba(220,38,38,0.45)] transition-transform hover:bg-red-500 active:scale-[0.98]"
            >
              <Play className="h-5 w-5 fill-current" />
              PLAY
            </button>

            <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-white/80">
              <span>{showTouchPad ? 'Joystick Steer · Hold Swing · Zip' : 'WASD Steer · Space Swing · E Zip · F Vault'}</span>
              {currentBest > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums font-semibold text-amber-200">
                    Best {currentBest.toLocaleString()}
                  </span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={handleApkDownload}
                className="inline-flex items-center gap-1 font-semibold text-sky-200 underline decoration-sky-200/40 underline-offset-2 transition-colors hover:text-white"
              >
                <Download className="h-3.5 w-3.5" />
                Android APK
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================== PLAYING HUD (Zero Backdrop-Filter) ===================== */}
      {hud.phase === GamePhase.PLAYING && (
        <>
          <div className="pointer-events-none fixed inset-x-0 top-0 z-20 flex items-start justify-between safe-top safe-left safe-right">
            {/* Top-Left Score / Combo / Mode Timer */}
            <div className="flex flex-col gap-0.5 rounded-xl bg-slate-950/58 px-3.5 py-2 border border-white/12">
              <div className="flex items-baseline gap-2.5">
                <span className="font-display text-3xl font-bold leading-none tabular-nums text-white">
                  {hud.score.toLocaleString()}
                </span>
                {hud.combo > 1 && (
                  <span className="font-display text-xl font-bold leading-none tabular-nums text-amber-300">
                    ×{hud.combo}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 text-xs font-medium text-white/80 tabular-nums">
                <span>{hud.ringsCollected} rings</span>
                {hud.mode === GameMode.TIME_TRIAL && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className={hud.timeRemaining <= 15 ? 'text-red-300 font-bold' : 'text-amber-200'}>
                      {hud.timeRemaining}s
                    </span>
                  </>
                )}
              </div>
              {hud.combo > 1 && (
                <div className="mt-1 h-1 w-28 overflow-hidden rounded-full bg-white/15">
                  <div
                    className="h-full bg-amber-400 transition-transform duration-75 origin-left"
                    style={{ transform: `scaleX(${Math.max(0, hud.comboTimer)})` }}
                  />
                </div>
              )}
            </div>

            {/* Top-Right Compact Utility Controls (>=44px touch targets) */}
            <div className="pointer-events-auto flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => engineRef.current?.cycleTimeOfDay()}
                aria-label="Change time of day"
                className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/15 bg-slate-950/60 text-white/90 transition-colors hover:bg-slate-900/80 active:scale-95"
              >
                <TimeIcon className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.toggleMute()}
                aria-label={hud.muted ? 'Unmute audio' : 'Mute audio'}
                className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/15 bg-slate-950/60 text-white/90 transition-colors hover:bg-slate-900/80 active:scale-95"
              >
                {hud.muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.togglePause()}
                aria-label="Pause game"
                className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/15 bg-slate-950/60 text-white/90 transition-colors hover:bg-slate-900/80 active:scale-95"
              >
                <Pause className="h-5 w-5" />
              </button>
            </div>
          </div>

          {/* Dynamic Center-Upper Action Callout */}
          {hud.callouts && (
            <div
              key={hud.calloutId}
              className="pointer-events-none fixed left-1/2 top-20 z-20 -translate-x-1/2 text-center"
            >
              <span className="font-display text-2xl font-extrabold tracking-widest text-amber-200 drop-shadow-[0_2px_10px_rgba(0,0,0,0.7)] sm:text-3xl">
                {hud.callouts}
              </span>
            </div>
          )}

          {/* Speedometer & Altitude Cluster */}
          <div
            className={`pointer-events-none fixed left-1/2 z-20 -translate-x-1/2 ${
              showTouchPad ? 'bottom-5' : 'bottom-6'
            } flex items-baseline gap-3 rounded-xl border border-white/12 bg-slate-950/58 px-4 py-1.5`}
          >
            <div className="flex items-baseline gap-1">
              <span className="font-display text-2xl font-bold leading-none tabular-nums text-white sm:text-3xl">
                {hud.speedMph}
              </span>
              <span className="text-[11px] font-semibold tracking-wider text-white/65">MPH</span>
            </div>
            <span className="text-white/25" aria-hidden="true">·</span>
            <div className="flex items-baseline gap-1">
              <span className="font-display text-xl font-bold leading-none tabular-nums text-sky-200 sm:text-2xl">
                {hud.altitudeM}
              </span>
              <span className="text-[11px] font-semibold tracking-wider text-white/65">M</span>
            </div>
            {!showTouchPad && (
              <>
                <span className="text-white/25" aria-hidden="true">·</span>
                <span className="text-xs font-semibold tabular-nums text-sky-300">
                  Zip {hud.zipCharges}/2
                </span>
              </>
            )}
          </div>

          {/* Mobile Touch Controls */}
          <TouchControls
            visible={showTouchPad}
            swingActive={hud.heroState === HeroState.SWING}
            zipCharges={hud.zipCharges}
            zipRechargeProgress={hud.zipRechargeProgress}
            onMove={(x, y) => engineRef.current?.setTouchMove(x, y)}
            onSwingChange={(held) => engineRef.current?.setTouchSwing(held)}
            onJump={() => engineRef.current?.triggerTouchJump()}
            onZip={() => engineRef.current?.triggerTouchZip()}
          />
        </>
      )}

      {/* ===================== PAUSE OVERLAY ===================== */}
      {hud.phase === GamePhase.PAUSED && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/72 p-4">
          <div className="w-full max-w-xs rounded-2xl border border-white/15 bg-slate-900/95 p-6 shadow-2xl">
            <h2 className="font-display text-center text-4xl font-extrabold tracking-wider text-white">
              PAUSED
            </h2>

            <div className="mt-4 flex justify-center gap-4 text-sm tabular-nums text-white/75">
              <span>Score {hud.score.toLocaleString()}</span>
              <span aria-hidden="true">·</span>
              <span>Top {hud.maxSpeedMph} mph</span>
            </div>

            {/* Settings Rows */}
            <div className="mt-5 flex flex-col gap-2.5 border-y border-white/10 py-4">
              <div className="flex items-center justify-between text-sm">
                <span className="text-white/80">Sky Lighting</span>
                <div className="flex gap-1 rounded-lg bg-slate-950/80 p-1">
                  {[
                    { id: TimeOfDay.GOLDEN, label: 'Sunset' },
                    { id: TimeOfDay.DAY, label: 'Day' },
                    { id: TimeOfDay.NIGHT, label: 'Night' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => engineRef.current?.setTimeOfDay(opt.id)}
                      className={`min-h-[32px] rounded-md px-2.5 text-xs font-semibold transition-colors ${
                        hud.timeOfDay === opt.id
                          ? 'bg-red-600 text-white'
                          : 'text-white/65 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between text-sm">
                <span className="text-white/80">Auto-Follow Cam</span>
                <button
                  type="button"
                  onClick={() => engineRef.current?.toggleCameraAssist()}
                  className={`min-h-[34px] rounded-lg px-3 text-xs font-semibold transition-colors ${
                    hud.cameraAssist
                      ? 'bg-sky-600 text-white'
                      : 'bg-slate-800 text-white/75 hover:text-white'
                  }`}
                >
                  {hud.cameraAssist ? 'On' : 'Off'}
                </button>
              </div>
            </div>

            <div className="mt-5 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={() => engineRef.current?.togglePause()}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-red-600 font-semibold text-white hover:bg-red-500 active:scale-[0.98]"
              >
                <Play className="h-4 w-4 fill-current" />
                Resume
              </button>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => engineRef.current?.startGame(hud.mode)}
                  className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-slate-800 text-sm font-semibold text-white hover:bg-slate-700"
                >
                  <RotateCcw className="h-4 w-4" />
                  Restart
                </button>
                <button
                  type="button"
                  onClick={() => engineRef.current?.goToTitle()}
                  className="flex min-h-[44px] items-center justify-center rounded-xl border border-white/15 bg-slate-800 text-sm font-semibold text-white hover:bg-slate-700"
                >
                  Title
                </button>
              </div>
              <button
                type="button"
                onClick={handleApkDownload}
                className="flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl border border-sky-400/25 bg-slate-950/65 text-xs font-semibold text-sky-200 hover:bg-slate-800"
              >
                <Download className="h-4 w-4" />
                Download Skyweb.1.0.apk
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================== APK BUILD INFO MODAL ===================== */}
      {showApkInfo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/78 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-white/15 bg-slate-900 p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <h2 className="font-display text-3xl font-extrabold tracking-wide text-white">
                Android APK
              </h2>
              <button
                type="button"
                onClick={() => setShowApkInfo(false)}
                aria-label="Close"
                className="flex h-10 w-10 items-center justify-center rounded-lg text-white/70 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-white/80">
              Your repository is configured to compile <span className="font-semibold text-white">apk/Skyweb.1.0.apk</span> automatically on GitHub Actions every time you sync.
            </p>
            <ol className="mt-4 space-y-2 text-sm text-white/75">
              <li>1. Push this project using GitHub Sync.</li>
              <li>2. Wait for <span className="text-white">Build Android APK</span> in the Actions tab.</li>
              <li>3. Open <span className="text-white">apk/Skyweb.1.0.apk</span> and click <span className="text-sky-300">View raw</span> to download.</li>
            </ol>
            <button
              type="button"
              onClick={() => setShowApkInfo(false)}
              className="mt-5 flex min-h-[44px] w-full items-center justify-center rounded-xl bg-red-600 text-sm font-semibold text-white hover:bg-red-500"
            >
              Got it
            </button>
          </div>
        </div>
      )}

      {/* ===================== TIME TRIAL FINISH OVERLAY ===================== */}
      {hud.phase === GamePhase.FINISHED && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/76 p-4">
          <div className="w-full max-w-xs rounded-2xl border border-white/15 bg-slate-900/95 p-6 text-center shadow-2xl">
            <h2 className="font-display text-4xl font-extrabold tracking-wider text-amber-300">
              RUN COMPLETE
            </h2>
            <p className="font-display mt-3 text-5xl font-bold tabular-nums text-white">
              {hud.score.toLocaleString()}
            </p>
            <div className="mt-2 flex items-center justify-center gap-2 text-xs text-white/75 tabular-nums">
              <span>{hud.ringsCollected} rings</span>
              <span aria-hidden="true">·</span>
              <span>Top {hud.maxSpeedMph} mph</span>
              <span aria-hidden="true">·</span>
              <span>Best {hud.bestTrialScore.toLocaleString()}</span>
            </div>

            <div className="mt-6 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={() => engineRef.current?.startGame(GameMode.TIME_TRIAL)}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-red-600 font-semibold text-white hover:bg-red-500 active:scale-[0.98]"
              >
                <RotateCcw className="h-4 w-4" />
                Play Again
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.goToTitle()}
                className="flex min-h-[44px] w-full items-center justify-center rounded-xl border border-white/15 bg-slate-800 text-sm font-semibold text-white hover:bg-slate-700"
              >
                Back to Title
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
