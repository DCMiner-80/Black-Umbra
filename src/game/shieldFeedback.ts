// Local-player energy shield feedback overlay.
// Crisp hex flare on shield hits, a bright break pop with pooled shard burst,
// and a quiet recharge ripple. All nodes are created once; update() allocates
// no DOM nodes and only touches opacity when the recharge state changes.

import { TUNING_CONFIG } from '../../shared/tuning';

export class ShieldFeedback {
  private readonly container: HTMLElement;
  private readonly root: HTMLDivElement;
  private readonly styleEl: HTMLStyleElement;
  private readonly hex: HTMLDivElement;
  private readonly rim: HTMLDivElement;
  private readonly breakRim: HTMLDivElement;
  private readonly recharge: HTMLDivElement;
  private readonly visor: HTMLDivElement;
  private readonly dir: HTMLDivElement;
  private readonly shards: HTMLDivElement[] = [];
  private readonly shardFrames: Keyframe[][] = [];
  private readonly rimFrames: Keyframe[];
  private readonly hexFrames: Keyframe[];
  private readonly breakFrames: Keyframe[];
  private readonly shardCount: number;

  private shardCursor = 0;
  private hitAge = 1e9;
  private hitDuration = TUNING_CONFIG.shieldFeedback.hitFlareDuration;
  private breakAge = 1e9;
  private breakDuration = TUNING_CONFIG.shieldFeedback.breakPopDuration;
  private hitStrength = 0;
  private breakStrength = 0;
  private rechargeGlow = 0;
  private rechargeFade = 0;
  private prevShield = -1;
  private wasAlive = true;
  private lastRechargeOpacity = -1;
  private lastVisorOpacity = -1;
  private lastDirOpacity = -1;
  private dirDuration = 0.55;
  private disposed = false;
  private fallbackDecay = 0;
  private animations: Animation[] = [];

  constructor(container: HTMLElement) {
    this.container = container;
    this.shardCount = Math.max(1, Math.round(TUNING_CONFIG.shieldFeedback.shardCount));

    this.styleEl = document.createElement('style');
    this.styleEl.setAttribute('data-bu-shield-fx', '1');
    this.styleEl.textContent = `
.bu-sfx-root { position:absolute; inset:0; overflow:hidden; pointer-events:none; z-index:4; contain:layout paint style; }
.bu-sfx-hex { position:absolute; inset:-8%; opacity:0; background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='84' height='96' viewBox='0 0 84 96'%3E%3Cpath d='M42 2 78 24v48L42 94 6 72V24Z' fill='none' stroke='%23c8f6ff' stroke-width='2.2'/%3E%3Cpath d='M42 14 67 29v38L42 82 17 67V29Z' fill='none' stroke='%237df9ff' stroke-width='1'/%3E%3C/svg%3E"); background-size:84px 96px; mix-blend-mode:screen;
  -webkit-mask-image:radial-gradient(ellipse at center, transparent 24%, rgba(0,0,0,.55) 62%, #000 100%); mask-image:radial-gradient(ellipse at center, transparent 24%, rgba(0,0,0,.55) 62%, #000 100%); }
.bu-sfx-rim { position:absolute; inset:0; opacity:0; border-radius:10px; box-shadow:inset 0 0 90px 18px rgba(125,249,255,.55), inset 0 0 22px 5px rgba(235,252,255,.6); mix-blend-mode:screen; }
.bu-sfx-break { position:absolute; inset:0; opacity:0; background:radial-gradient(ellipse at center, rgba(230,250,255,.75) 0%, rgba(130,235,255,.32) 36%, transparent 72%); mix-blend-mode:screen; }
.bu-sfx-break::after { content:''; position:absolute; inset:5%; border:2px solid rgba(220,250,255,.8); border-radius:50%; box-shadow:0 0 34px 8px rgba(120,235,255,.55), inset 0 0 26px 4px rgba(150,240,255,.45); }
.bu-sfx-recharge { position:absolute; inset:0; opacity:0; box-shadow:inset 0 0 60px 10px rgba(110,230,255,.36); mix-blend-mode:screen; will-change:opacity; }
.bu-sfx-shard { position:absolute; left:50%; top:50%; width:18px; height:26px; margin:0; opacity:0; color:#c9f8ff; background:linear-gradient(160deg, #ffffff 0%, #8deeff 42%, rgba(80,210,255,.25) 100%); clip-path:polygon(50% 0, 100% 24%, 84% 88%, 50% 100%, 12% 82%, 0 22%); box-shadow:0 0 14px rgba(130,240,255,.85); will-change:transform, opacity; mix-blend-mode:screen; }
.bu-sfx-visor { position:absolute; inset:0; opacity:0; pointer-events:none; mix-blend-mode:screen; background:linear-gradient(180deg, rgba(120,235,255,.20) 0%, transparent 15%, transparent 85%, rgba(120,235,255,.18) 100%), repeating-linear-gradient(115deg, rgba(180,245,255,0) 0px, rgba(180,245,255,0) 38px, rgba(170,242,255,.12) 40px, rgba(180,245,255,0) 44px); background-size:100% 100%, 320% 100%; animation:bu-visor-sweep 3.4s linear infinite; will-change:opacity; }
@keyframes bu-visor-sweep { 0% { background-position:0 0, 0% 0; } 50% { background-position:0 0, 60% 0; } 100% { background-position:0 0, 120% 0; } }
.bu-sfx-dir { position:absolute; inset:0; opacity:0; pointer-events:none; mix-blend-mode:screen; background:conic-gradient(from -28deg at 50% 50%, transparent 0deg, rgba(140,240,255,.58) 28deg, transparent 56deg); -webkit-mask-image:radial-gradient(ellipse at center, transparent 56%, #000 84%); mask-image:radial-gradient(ellipse at center, transparent 56%, #000 84%); will-change:opacity, transform; }
`;

    this.root = document.createElement('div');
    this.root.className = 'bu-sfx-root';
    this.root.setAttribute('aria-hidden', 'true');
    this.root.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:4;contain:layout paint style;';

    this.hex = document.createElement('div');
    this.hex.className = 'bu-sfx-hex';
    this.rim = document.createElement('div');
    this.rim.className = 'bu-sfx-rim';
    this.recharge = document.createElement('div');
    this.recharge.className = 'bu-sfx-recharge';
    this.breakRim = document.createElement('div');
    this.breakRim.className = 'bu-sfx-break';
    this.visor = document.createElement('div');
    this.visor.className = 'bu-sfx-visor';
    this.dir = document.createElement('div');
    this.dir.className = 'bu-sfx-dir';
    this.root.append(this.visor, this.hex, this.rim, this.recharge, this.breakRim, this.dir);

    for (let i = 0; i < this.shardCount; i++) {
      const s = document.createElement('div');
      s.className = 'bu-sfx-shard';
      this.root.appendChild(s);
      this.shards.push(s);
      // Fixed deterministic burst pattern: no randomness at hit time and no
      // keyframe allocation during play.
      const angle = (i / this.shardCount) * Math.PI * 2 + 0.35;
      const dist = 30 + (i % 4) * 6.5;
      const dx = Math.cos(angle) * dist;
      const dy = Math.sin(angle) * dist * 0.82;
      const rot = (i % 2 === 0 ? 1 : -1) * (110 + (i % 5) * 46);
      this.shardFrames.push([
        { transform: 'translate(-50%, -50%) translate3d(0vmin, 0vmin, 0) rotate(0deg) scale(1.15)', opacity: 0.95 },
        { transform: `translate(-50%, -50%) translate3d(${dx.toFixed(2)}vmin, ${dy.toFixed(2)}vmin, 0) rotate(${rot}deg) scale(0.25)`, opacity: 0 },
      ]);
    }

    this.rimFrames = [
      { opacity: 0.95 },
      { opacity: 0 },
    ];
    this.hexFrames = [
      { opacity: Math.min(0.85, TUNING_CONFIG.shieldFeedback.hexOpacity), transform: 'scale(1.035)' },
      { opacity: 0, transform: 'scale(1.085)' },
    ];
    this.breakFrames = [
      { opacity: 1, transform: 'scale(0.9)' },
      { opacity: 0.72, transform: 'scale(1.04)', offset: 0.28 },
      { opacity: 0, transform: 'scale(1.16)' },
    ];

    this.container.appendChild(this.styleEl);
    this.container.appendChild(this.root);
  }

  /** Number of effects currently active (hit flare, break pop, recharge ripple). */
  get activeEffects(): number {
    if (this.disposed) return 0;
    let n = 0;
    if (this.hitAge < this.hitDuration) n++;
    if (this.breakAge < this.breakDuration) n++;
    if (this.rechargeGlow > 0.02) n++;
    return n;
  }

  /**
   * Trigger shield-hit feedback. Safe to call at any time, including before the
   * first update tick. `shieldRatio` is 0..1 after this hit.
   */
  onHit(amount: number, shieldBroken: boolean, shieldRatio: number, hitAngle = 0): void {
    if (this.disposed) return;
    const fb = TUNING_CONFIG.shieldFeedback;
    this.hitDuration = Math.max(0.05, fb.hitFlareDuration);
    this.breakDuration = Math.max(0.05, fb.breakPopDuration);
    this.dirDuration = Math.max(0.2, fb.hitFlareDuration * 1.2);
    if (Number.isFinite(hitAngle)) {
      this.dir.style.transform = `rotate(${(hitAngle * 180 / Math.PI).toFixed(1)}deg)`;
    }
    const dmg = Number.isFinite(amount) && amount > 0 ? amount : 10;
    this.hitAge = 0;
    this.hitStrength = Math.max(0.35, Math.min(1.25, 0.4 + dmg / 38));
    this.rechargeGlow = 0;
    this.rechargeFade = 0;

    if (this.canAnimate()) {
      this.runAnimation(this.hex, this.hexFrames, this.hitDuration * 1000, 0, 'ease-out');
      this.runAnimation(this.rim, this.rimFrames, this.hitDuration * 850, 0, 'ease-out');
    } else {
      this.rim.style.opacity = String(0.8 * this.hitStrength);
      this.hex.style.opacity = String(Math.min(0.85, fb.hexOpacity) * this.hitStrength);
    }

    const ratio = Number.isFinite(shieldRatio) ? Math.max(0, Math.min(1, shieldRatio)) : 0;
    if (shieldBroken) {
      this.breakAge = 0;
      this.breakStrength = 1;
      if (this.canAnimate()) {
        this.runAnimation(this.breakRim, this.breakFrames, this.breakDuration * 1000, 0, 'cubic-bezier(.16,.76,.28,1)');
        for (let i = 0; i < this.shards.length; i++) {
          // Break: every pooled shard bursts with a small stagger.
          this.runAnimation(this.shards[i], this.shardFrames[i], 560 + (i % 3) * 90, (i % 5) * 14, 'cubic-bezier(.12,.7,.25,1)');
        }
      } else {
        this.breakRim.style.opacity = '0.95';
        this.fallbackDecay = 1;
      }
    } else {
      // Normal hit: a few shards flare off toward the frame edge.
      const count = ratio <= 0.25 ? 6 : 3;
      for (let k = 0; k < count; k++) {
        const idx = (this.shardCursor + k * 3) % this.shards.length;
        if (this.canAnimate()) {
          this.runAnimation(this.shards[idx], this.shardFrames[idx], 300 + k * 34, k * 12, 'cubic-bezier(.14,.72,.3,1)');
        }
      }
      this.shardCursor = (this.shardCursor + count * 3 + 1) % this.shards.length;
    }
  }

  /**
   * Advance pooled effects. Writes only numeric state and the recharge glow
   * opacity; no new nodes, keyframes or arrays are created here.
   */
  update(dt: number, shield: number, maxShield: number, alive: boolean): void {
    if (this.disposed) return;
    const step = Number.isFinite(dt) && dt > 0 ? Math.min(0.1, dt) : 0;
    const fb = TUNING_CONFIG.shieldFeedback;
    this.hitDuration = Math.max(0.05, fb.hitFlareDuration);
    this.breakDuration = Math.max(0.05, fb.breakPopDuration);

    this.hitAge += step;
    this.breakAge += step;

    if (!alive) {
      this.rechargeGlow = 0;
      this.rechargeFade = 0;
      this.prevShield = -1;
      this.wasAlive = false;
      this.writeRechargeOpacity(0);
      this.writeVisorOpacity(0, 0);
      if (this.fallbackDecay > 0) {
        this.fallbackDecay = Math.max(0, this.fallbackDecay - step * 3.2);
        this.rim.style.opacity = '0';
        this.hex.style.opacity = '0';
        this.breakRim.style.opacity = String(this.fallbackDecay * 0.95);
      }
      return;
    }
    if (!this.wasAlive) {
      this.wasAlive = true;
      this.prevShield = shield;
      this.rechargeGlow = 0;
      this.rechargeFade = 0;
      return;
    }

    // Fallback decay for browsers without the Web Animations API.
    if (!this.canAnimate() && this.fallbackDecay > 0) {
      this.fallbackDecay = Math.max(0, this.fallbackDecay - step * 3.2);
      this.rim.style.opacity = '0';
      this.hex.style.opacity = '0';
      this.breakRim.style.opacity = String(this.fallbackDecay * 0.95);
    }

    const maxS = Number.isFinite(maxShield) ? maxShield : 0;
    const sh = Number.isFinite(shield) ? Math.max(0, shield) : 0;
    const ratio = maxS > 0 ? Math.max(0, Math.min(1, sh / maxS)) : 0;
    const recentHit = this.breakAge < this.breakDuration || this.hitAge < 0.12;
    const rising = this.prevShield >= 0 && sh > this.prevShield + 0.02;
    const canRecharge = maxS > 0 && ratio > 0 && ratio < 0.999 && !recentHit && this.hitAge > 0.18;

    if (canRecharge && (rising || this.rechargeFade > 0)) {
      // Recharge window is open: show a quiet ripple while the bar refills.
      this.rechargeFade = 1;
      this.rechargeGlow = Math.min(1, this.rechargeGlow + step * 5.5);
    } else {
      if (this.rechargeFade > 0) {
        this.rechargeFade = Math.max(0, this.rechargeFade - step * (ratio >= 0.999 ? 5.5 : 3));
      }
      this.rechargeGlow = Math.max(0, this.rechargeGlow - step * 4.2);
    }

    const pulse = 0.82 + 0.18 * Math.sin(this.hitAge * 9.0);
    const target = this.rechargeFade > 0 && canRecharge
      ? Math.min(0.9, fb.rechargeGlow * 1.9 + ratio * 0.38) * this.rechargeGlow * pulse * this.rechargeFade
      : Math.min(0.55, fb.rechargeGlow * 1.3) * this.rechargeGlow * pulse * this.rechargeFade;
    this.writeRechargeOpacity(Math.max(0, target));

    // Peripheral visor shimmer: recharge sweep, directional hit arc, break pulse.
    const breakGlow = this.breakAge < this.breakDuration ? 1 - this.breakAge / this.breakDuration : 0;
    const dirGlow = this.hitAge < this.dirDuration ? 1 - this.hitAge / this.dirDuration : 0;
    const visorTarget = Math.min(0.88, this.rechargeGlow * 0.58 + breakGlow * 0.72 + dirGlow * dirGlow * 0.32);
    const dirTarget = dirGlow > 0 ? Math.min(0.95, dirGlow * dirGlow * 0.92 * this.hitStrength) : 0;
    this.writeVisorOpacity(visorTarget, dirTarget);
    this.prevShield = sh;
  }

  private writeVisorOpacity(visor: number, dir: number): void {
    if (Math.abs(visor - this.lastVisorOpacity) > 0.008) {
      this.lastVisorOpacity = visor;
      this.visor.style.opacity = visor <= 0 ? '0' : visor.toFixed(3);
    }
    if (Math.abs(dir - this.lastDirOpacity) > 0.008) {
      this.lastDirOpacity = dir;
      this.dir.style.opacity = dir <= 0 ? '0' : dir.toFixed(3);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const a of this.animations) {
      try {
        a.cancel();
      } catch {
        // Ignore animations that already finished.
      }
    }
    this.animations.length = 0;
    this.shards.length = 0;
    this.shardFrames.length = 0;
    this.root.remove();
    this.styleEl.remove();
  }

  private canAnimate(): boolean {
    return typeof this.rim.animate === 'function';
  }

  private runAnimation(el: HTMLElement, frames: Keyframe[], durationMs: number, delayMs: number, easing: string): void {
    if (!this.canAnimate()) return;
    try {
      // Keep the live animation list small: compact finished entries occasionally.
      if (this.animations.length > this.shardCount * 4) {
        let w = 0;
        for (let i = 0; i < this.animations.length; i++) {
          const a = this.animations[i];
          if (a.playState === 'running') this.animations[w++] = a;
        }
        this.animations.length = w;
      }
      const anim = el.animate(frames, { duration: Math.max(30, durationMs), delay: Math.max(0, delayMs), easing, fill: 'none' });
      this.animations.push(anim);
      // Release finished animation objects so held references never grow unbounded.
      anim.onfinish = () => {
        const idx = this.animations.indexOf(anim);
        if (idx >= 0) this.animations.splice(idx, 1);
      };
    } catch {
      // WAAPI failure must never break gameplay.
    }
  }

  private writeRechargeOpacity(v: number): void {
    const q = Math.round(Math.max(0, Math.min(1, v)) * 100) / 100;
    if (q === this.lastRechargeOpacity) return;
    this.lastRechargeOpacity = q;
    this.recharge.style.opacity = q > 0.004 ? String(q) : '0';
  }
}
