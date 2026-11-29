import React, { useEffect, useMemo, useRef, useState } from 'react';

export interface SplashConfig {
  background: string;
  towerOpacity: number;
  rainDensity: number;
  rainOpacity: number;
  titleSize: number;
  waveCount: number;
  progressWidth: number;
  accentColor: string;
}

export const DEFAULT_SPLASH_CONFIG: SplashConfig = {
  background: '#0B0B0C',
  towerOpacity: 0.3,
  rainDensity: 1.0,
  rainOpacity: 0.55,
  titleSize: 44,
  waveCount: 3,
  progressWidth: 180,
  accentColor: '#F2F2F4',
};

interface SplashScreenProps {
  progress: number;
  stageText: string;
  phase: 'loading' | 'blooming' | 'fading';
  slowNotice?: boolean;
  config?: Partial<SplashConfig>;
}

const RAIN_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789×·+/＜＞'.split('');

interface RainGlyph {
  char: string;
  y: number;
  alpha: number;
  mutateAt: number;
  pausedUntil: number;
  jitterPhase: number;
}

interface RainColumn {
  x: number;
  speed: number;
  spacing: number;
  baseAlpha: number;
  maxLen: number;
  spawnedCount: number;
  headY: number;
  cooldownUntil: number;
  glyphs: RainGlyph[];
}

function randomRainChar(): string {
  return RAIN_CHARS[Math.floor(Math.random() * RAIN_CHARS.length)];
}

function createRainColumn(x: number, height: number, initialRandomY: boolean): RainColumn {
  const speed = 40 + Math.random() * 140; // 40 - 180 px/s
  const spacing = 14 + Math.random() * 12; // 14 - 26 px
  const baseAlpha = 0.08 + Math.random() * 0.27; // 0.08 - 0.35
  const maxLen = 3 + Math.floor(Math.random() * 10); // 3 - 12 chars
  const headY = initialRandomY ? Math.random() * (height + 120) - 80 : -Math.random() * 80;
  return {
    x,
    speed,
    spacing,
    baseAlpha,
    maxLen,
    spawnedCount: 1,
    headY,
    cooldownUntil: initialRandomY && Math.random() < 0.25 ? performance.now() + Math.random() * 900 : 0,
    glyphs: [
      {
        char: randomRainChar(),
        y: headY,
        alpha: 1,
        mutateAt: performance.now() + 80 + Math.random() * 120,
        pausedUntil: 0,
        jitterPhase: Math.random() * Math.PI * 2,
      },
    ],
  };
}

export const SplashScreen: React.FC<SplashScreenProps> = ({
  progress,
  stageText,
  phase,
  slowNotice = false,
  config: partialConfig,
}) => {
  const cfg = useMemo(
    () => ({ ...DEFAULT_SPLASH_CONFIG, ...(partialConfig || {}) }),
    [partialConfig]
  );

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const progressRef = useRef(progress);
  const phaseRef = useRef(phase);
  progressRef.current = progress;
  phaseRef.current = phase;

  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(2, window.devicePixelRatio || 1);
    let isMobile = width < 768;
    let degraded = false;

    let columns: RainColumn[] = [];
    const buildColumns = () => {
      const targetCount = Math.max(
        18,
        Math.round(
          (isMobile ? 54 : 110) *
            cfg.rainDensity *
            (degraded ? 0.5 : 1) *
            Math.min(1.2, Math.max(0.65, width / (isMobile ? 390 : 1280)))
        )
      );
      columns = [];
      for (let i = 0; i < targetCount; i++) {
        const jitterX = (Math.random() - 0.5) * (width / targetCount) * 0.7;
        const x = ((i + 0.5) / targetCount) * width + jitterX;
        columns.push(createRainColumn(x, height, true));
      }
    };

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      isMobile = width < 768;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      buildColumns();
    };

    resize();
    window.addEventListener('resize', resize);

    const drawFrame = (now: number, dtSec: number, animateRain: boolean) => {
      const progNorm = Math.min(1, Math.max(0, progressRef.current / 100));
      const isBlooming = phaseRef.current === 'blooming' || phaseRef.current === 'fading';

      // L0: Deep matte obsidian canvas
      ctx.fillStyle = cfg.background;
      ctx.fillRect(0, 0, width, height);

      // L1: Babel Tower upward interior (looking up into concentric elliptical arcades)
      ctx.save();
      ctx.globalAlpha = cfg.towerOpacity;

      const cx = width * 0.5;
      const vpY = height * 0.34;
      const towerSpan = height * 0.7;
      const ringCount = degraded ? 6 : isMobile ? 8 : 10;

      // Vertical climb parallax driven strictly by real progress
      const outerClimb = progNorm * 0.24;
      const innerClimb = outerClimb * 0.4;

      // Top skylight halo when progress > 85% or blooming
      const skyGlowBase = progNorm > 0.85 ? (progNorm - 0.85) / 0.15 : 0;
      const skyGlow = Math.min(1, skyGlowBase + (isBlooming ? 0.65 : 0));
      const apexRx = Math.min(width, height) * (0.055 + skyGlow * 0.025);
      const apexRy = apexRx * 0.42;

      if (skyGlow > 0.01) {
        const skyGrad = ctx.createRadialGradient(
          cx,
          vpY - towerSpan * 0.14,
          1,
          cx,
          vpY - towerSpan * 0.14,
          apexRx * (3.6 + (isBlooming ? 2.2 : 0))
        );
        skyGrad.addColorStop(0, `rgba(242, 242, 244, ${(0.42 * skyGlow).toFixed(3)})`);
        skyGrad.addColorStop(0.45, `rgba(190, 190, 198, ${(0.18 * skyGlow).toFixed(3)})`);
        skyGrad.addColorStop(1, 'rgba(11, 11, 12, 0)');
        ctx.fillStyle = skyGrad;
        ctx.fillRect(0, 0, width, height);
      }

      // Central bright oculus at the top of Babel
      ctx.beginPath();
      ctx.ellipse(cx, vpY - towerSpan * 0.14, apexRx, apexRy, 0, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(215, 215, 224, ${(0.28 + skyGlow * 0.45).toFixed(3)})`;
      ctx.lineWidth = 1;
      ctx.stroke();

      const palette = ['#2A2A2E', '#3A3A40', '#4A4A50', '#5A5A62', '#6A6A70'];

      for (let i = ringCount - 1; i >= 0; i--) {
        const depthBase = i / Math.max(1, ringCount - 1); // 0 = top inner, 1 = bottom outer
        const parallax = i < ringCount / 2 ? innerClimb : outerClimb;
        const t = Math.min(1.08, depthBase + parallax * (0.25 + depthBase * 0.75));

        const ry = Math.max(16, Math.pow(t, 1.35) * (towerSpan * 0.48) + 18);
        const rx = Math.max(44, ry * (width >= height ? 2.15 : 1.55));
        const ringCy = vpY - towerSpan * 0.12 + Math.pow(t, 1.2) * (towerSpan * 0.46);

        // Color transitions from #2A2A2E outer to #6A6A70 upper-center
        const palIdx = Math.min(
          palette.length - 1,
          Math.max(0, Math.round((1 - depthBase) * (palette.length - 1)))
        );
        const strokeColor = palette[palIdx];
        const lineAlpha = 0.08 + (1 - depthBase) * 0.06;

        // Primary elliptical arcade gallery rim
        ctx.beginPath();
        ctx.ellipse(cx, ringCy, rx, ry, 0, 0, Math.PI * 2);
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = 1;
        ctx.stroke();

        // Recessed arches around the ring (12 - 16 arches)
        const archCount = i % 2 === 0 ? 14 : 12;
        const archHalfH = Math.max(6, ry * 0.18);
        ctx.strokeStyle = `rgba(255, 255, 255, ${lineAlpha.toFixed(3)})`;
        ctx.lineWidth = 1;

        for (let a = 0; a < archCount; a++) {
          const ang = (a / archCount) * Math.PI * 2 + i * 0.18;
          const ax = cx + Math.cos(ang) * rx;
          const ay = ringCy + Math.sin(ang) * ry;

          // Only draw crisp vertical ribs & tiny arch caps
          const ribTopY = ay - archHalfH;
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(ax, ribTopY);
          ctx.stroke();

          if (a % 2 === 0 && i > 0) {
            const nextAng = ((a + 1) / archCount) * Math.PI * 2 + i * 0.18;
            const nx = cx + Math.cos(nextAng) * rx;
            const ny = ringCy + Math.sin(nextAng) * ry;
            const midX = (ax + nx) * 0.5;
            const midY = (ay + ny) * 0.5 - archHalfH * 1.15;
            ctx.beginPath();
            ctx.moveTo(ax, ribTopY);
            ctx.quadraticCurveTo(midX, midY, nx, ny - archHalfH);
            ctx.stroke();
          }
        }
      }

      // Subtle vertical guide threads converging toward apex
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
      ctx.lineWidth = 1;
      for (let g = 0; g < 6; g++) {
        const ang = (g / 6) * Math.PI * 2 + 0.3;
        const outerRx = towerSpan * 0.55 * (width >= height ? 2.15 : 1.55);
        const outerRy = towerSpan * 0.55;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(ang) * apexRx, vpY - towerSpan * 0.14 + Math.sin(ang) * apexRy);
        ctx.lineTo(cx + Math.cos(ang) * outerRx, vpY + towerSpan * 0.34 + Math.sin(ang) * outerRy);
        ctx.stroke();
      }

      // Bottom edge mist gradient fading into #0B0B0C
      const mistGrad = ctx.createLinearGradient(0, height * 0.6, 0, height);
      mistGrad.addColorStop(0, 'rgba(11, 11, 12, 0)');
      mistGrad.addColorStop(1, cfg.background);
      ctx.globalAlpha = 1;
      ctx.fillStyle = mistGrad;
      ctx.fillRect(0, height * 0.6, width, height * 0.4);
      ctx.restore();

      // L2: Organic Non-Mechanical Digital Rain (55% overall opacity)
      ctx.save();
      const breathWave = animateRain ? 0.925 + 0.075 * Math.sin((now / 6000) * Math.PI * 2) : 0.92;
      ctx.globalAlpha = cfg.rainOpacity * breathWave;
      ctx.font = '400 12px ui-monospace, "SF Mono", Menlo, Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      for (let c = 0; c < columns.length; c++) {
        const col = columns[c];
        if (animateRain) {
          if (col.cooldownUntil > 0) {
            if (now >= col.cooldownUntil) {
              const fresh = createRainColumn(col.x, height, false);
              columns[c] = fresh;
            }
            continue;
          }

          col.headY += col.speed * dtSec;

          // Spawn next glyph along column spacing up to lifecycle maxLen
          const lastGlyph = col.glyphs[col.glyphs.length - 1];
          if (
            col.spawnedCount < col.maxLen &&
            (!lastGlyph || col.headY - lastGlyph.y >= col.spacing)
          ) {
            col.spawnedCount += 1;
            col.glyphs.push({
              char: randomRainChar(),
              y: col.headY,
              alpha: 1,
              mutateAt: now + 80 + Math.random() * 120,
              pausedUntil: Math.random() < 0.1 ? now + 500 + Math.random() * 1000 : 0,
              jitterPhase: Math.random() * Math.PI * 2,
            });
          }

          // Update individual glyphs (fade out naturally, mutate, brief pause)
          for (let g = col.glyphs.length - 1; g >= 0; g--) {
            const gl = col.glyphs[g];
            if (gl.pausedUntil > 0 && now < gl.pausedUntil) {
              // Brief pause in place
            } else {
              gl.pausedUntil = 0;
              // Once all glyphs spawned, head also slows slightly at tail end
            }
            if (now >= gl.mutateAt) {
              if (Math.random() < 0.08) {
                gl.char = randomRainChar();
              }
              gl.mutateAt = now + 80 + Math.random() * 120;
            }
            // Trail attenuation from head (0.5) to tail (0)
            gl.alpha -= dtSec * (0.45 + (col.maxLen <= 5 ? 0.18 : 0.05));
            if (gl.alpha <= 0.01 || gl.y > height + 30) {
              col.glyphs.splice(g, 1);
            }
          }

          // If column lifecycle ended & all glyphs faded, wait randomized delay before next stream
          if (col.spawnedCount >= col.maxLen && col.glyphs.length === 0) {
            col.cooldownUntil = now + 250 + Math.random() * 1300;
            continue;
          }
        }

        const count = col.glyphs.length;
        for (let g = 0; g < count; g++) {
          const gl = col.glyphs[g];
          if (gl.y < -20 || gl.y > height + 20) continue;
          const isHead = g === count - 1 && col.spawnedCount < col.maxLen;
          const trailRatio = count > 1 ? g / (count - 1) : 1; // 0 tail -> 1 head
          const trailScale = isHead ? 1 : 0.5 * trailRatio;
          const jitter = animateRain ? Math.sin(now * 0.008 + gl.jitterPhase) * 0.05 : 0;
          const finalAlpha = Math.max(
            0,
            Math.min(0.65, (col.baseAlpha * (isHead ? 1.35 : trailScale) + jitter) * gl.alpha)
          );
          if (finalAlpha <= 0.01) continue;
          ctx.fillStyle = isHead
            ? `rgba(242, 242, 244, ${finalAlpha.toFixed(3)})`
            : `rgba(180, 180, 188, ${finalAlpha.toFixed(3)})`;
          ctx.fillText(gl.char, col.x, gl.y);
        }
      }
      ctx.restore();
    };

    if (reducedMotion) {
      drawFrame(performance.now(), 0, false);
      return () => {
        window.removeEventListener('resize', resize);
      };
    }

    let rafId = 0;
    let lastTime = performance.now();
    let paused = document.hidden;
    let slowSecCount = 0;
    let frameAccMs = 0;
    let frameSamples = 0;

    const tick = (now: number) => {
      if (paused) return;
      const dtMs = Math.min(64, Math.max(1, now - lastTime));
      lastTime = now;

      // Mobile frame drop guard: 3 consecutive seconds < 42fps -> degrade density
      if (isMobile && !degraded) {
        frameAccMs += dtMs;
        frameSamples += 1;
        if (frameAccMs >= 1000) {
          const avgFps = (frameSamples * 1000) / frameAccMs;
          if (avgFps < 42) slowSecCount += 1;
          else slowSecCount = 0;
          frameAccMs = 0;
          frameSamples = 0;
          if (slowSecCount >= 3) {
            degraded = true;
            buildColumns();
          }
        }
      }

      drawFrame(now, dtMs / 1000, true);
      rafId = window.requestAnimationFrame(tick);
    };

    const onVisibility = () => {
      if (document.hidden) {
        paused = true;
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else {
        paused = false;
        lastTime = performance.now();
        rafId = window.requestAnimationFrame(tick);
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    if (!paused) {
      rafId = window.requestAnimationFrame(tick);
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('resize', resize);
    };
  }, [cfg.background, cfg.rainDensity, cfg.rainOpacity, cfg.towerOpacity, reducedMotion]);

  const letters = ['M', 'i', 'e', 'l', 'l', 'e'];
  const clampedPct = Math.min(100, Math.max(0, Math.round(progress)));
  const isBlooming = phase === 'blooming';
  const isFading = phase === 'fading';

  return (
    <div
      aria-label="Mielle 正在加载"
      style={{ backgroundColor: cfg.background }}
      className={`fixed inset-0 z-[200] flex flex-col items-center justify-center overflow-hidden select-none transition-opacity duration-500 ease-out ${
        isFading ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      {/* L1 + L2: Babel Tower + Digital Rain Canvas */}
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none" />

      {/* L6 Top Skylight Flash on 100% completion */}
      <div
        aria-hidden="true"
        className="absolute inset-0 pointer-events-none transition-opacity duration-200 ease-out"
        style={{
          background:
            'radial-gradient(circle at 50% 24%, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0.06) 28%, rgba(11,11,12,0) 64%)',
          opacity: isBlooming ? 1 : 0,
        }}
      />

      {/* L3: Soft radial fog glow behind center wordmark */}
      <div
        aria-hidden="true"
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(ellipse 360px 200px at 50% 47%, rgba(255,255,255,0.08) 0%, rgba(11,11,12,0) 72%)',
        }}
      />

      {/* L4: Mielle Wordmark + 3:1 Elliptical Water Ripples */}
      <div className="relative z-10 flex flex-col items-center justify-center -mt-4">
        <div className="relative flex flex-col items-center justify-center px-8 py-6">
          {/* Staggered elliptical ripples */}
          {!reducedMotion &&
            Array.from({ length: cfg.waveCount }).map((_, idx) => (
              <span
                key={idx}
                aria-hidden="true"
                className="pointer-events-none absolute left-1/2 top-1/2 rounded-full border border-white/30 splash-ripple"
                style={{
                  width: '120px',
                  height: '40px',
                  animationDelay: `${(idx * 0.87).toFixed(2)}s`,
                }}
              />
            ))}

          <h1
            className={`relative font-light tracking-[0.28em] pl-[0.28em] leading-none flex items-baseline ${
              reducedMotion ? '' : 'splash-wordmark-breathe'
            }`}
            style={{
              color: cfg.accentColor,
              fontSize: `clamp(36px, 8vw, ${cfg.titleSize}px)`,
            }}
          >
            {letters.map((ch, idx) => (
              <span
                key={idx}
                className={reducedMotion ? '' : 'inline-block splash-letter-enter'}
                style={
                  reducedMotion
                    ? undefined
                    : { animationDelay: `${idx * 40}ms` }
                }
              >
                {ch}
              </span>
            ))}
          </h1>

          <div
            className="mt-3 text-[9px] font-normal tracking-[0.42em] pl-[0.42em] uppercase"
            style={{ color: '#8C8C94', opacity: 0.7 }}
          >
            AI NOVEL STUDIO
          </div>
        </div>
      </div>

      {/* L5: Minimalist Real-Progress Bar & Stage Copy */}
      <div className="absolute bottom-[calc(52px+env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-10 flex flex-col items-center">
        <div
          className="relative h-[2px] rounded-full overflow-visible w-[150px] sm:w-[180px]"
          style={{ backgroundColor: 'rgba(255, 255, 255, 0.12)' }}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={clampedPct}
        >
          <div
            className="relative h-full rounded-full transition-[width] duration-200 ease-out"
            style={{
              width: `${clampedPct}%`,
              backgroundColor: cfg.accentColor,
            }}
          >
            {clampedPct > 0 && (
              <span
                aria-hidden="true"
                className="absolute right-0 top-1/2 -translate-y-1/2 translate-x-1/2 w-[3px] h-[3px] rounded-full"
                style={{
                  backgroundColor: '#FFFFFF',
                  boxShadow: '0 0 6px rgba(255,255,255,0.85)',
                }}
              />
            )}
          </div>
        </div>

        <div className="mt-2.5 flex items-center gap-2 text-[11px] text-[#8C8C94] transition-opacity duration-200">
          <span key={stageText} className="animate-[backdrop-enter_200ms_ease-out_both]">
            {stageText}
          </span>
          <span className="tabular-nums opacity-75">{clampedPct}%</span>
        </div>

        {slowNotice && (
          <div className="mt-1.5 text-[11px] text-[#8C8C94] opacity-85 animate-[backdrop-enter_200ms_ease-out_both]">
            首次加载较慢，请稍候
          </div>
        )}
      </div>
    </div>
  );
};
