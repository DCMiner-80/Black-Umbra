import { useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import {
  ArrowRight,
  Bot,
  ChevronRight,
  CircleDot,
  Clapperboard,
  Crosshair,
  Crown,
  Flag,
  Hammer,
  Mic,
  Radio,
  Shield,
  Skull,
  Sparkles,
  Swords,
  Target,
  Users,
  Zap,
} from 'lucide-react';
import type { PlaylistId, QueueUpdate } from '../../shared/types';
import type { DailyChallengeBoard } from '../../shared/challenges';
import { MODES, PLAYLISTS, RANKS } from '../../shared/weapons';
import type { CareerData, Progress } from './progression';
import { kdRatio, winRate } from './progression';
import type { SocketStatus } from './socket';
import { TrailerModal } from './Modals';
import { DailyChallengesPanel } from './DailyChallengesPanel';
import { ModeGlyph, formatClock } from './ui';

const PLAYLIST_ICONS: Record<PlaylistId, typeof Zap> = {
  quick: Zap,
  slayer: Crosshair,
  objective: Flag,
  infection: Skull,
};

const PLAYLIST_META: Record<PlaylistId, { tag: string; size: string }> = {
  quick: { tag: 'BEST ENTRY POINT', size: 'SOLO OR SQUAD · BOTS FILL' },
  slayer: { tag: 'PURE COMBAT', size: 'TEAM DEATHMATCH · BOTS FILL' },
  objective: { tag: 'TEAMWORK', size: 'CTF · KOTH · ODDBALL' },
  infection: { tag: 'SURVIVAL', size: 'SURVIVORS VS INFECTED' },
};

const ORDER: PlaylistId[] = ['quick', 'slayer', 'objective', 'infection'];

interface PlayTabProps {
  profileName: string;
  career: CareerData;
  progress: Progress;
  connectedReady: boolean;
  socketStatus: SocketStatus;
  pingMs: number | null;
  roomsCount: number;
  queue: QueueUpdate;
  dailyChallenges?: DailyChallengeBoard | null;
  signedIn?: boolean;
  onOpenAccount?: () => void;
  onQueue: (playlist: PlaylistId) => void;
  onCancelQueue: () => void;
  onGoCustom: () => void;
  onPractice: () => void;
  onOpenForge: () => void;
  onOpenTheater: () => void;
  onOpenHowTo: () => void;
  onTrailerOpenChange?: (open: boolean) => void;
}

export function PlayTab({
  profileName,
  career,
  progress,
  connectedReady,
  socketStatus,
  pingMs,
  roomsCount,
  queue,
  dailyChallenges,
  signedIn,
  onOpenAccount,
  onQueue,
  onGoCustom,
  onPractice,
  onOpenForge,
  onOpenTheater,
  onOpenHowTo,
  onTrailerOpenChange,
}: PlayTabProps) {
  const playlistsRef = useRef<HTMLDivElement | null>(null);
  const [trailerOpen, setTrailerOpen] = useState(false);
  const setTrailerVisible = (open: boolean) => {
    setTrailerOpen(open);
    onTrailerOpenChange?.(open);
  };
  const nextRank = RANKS.find((r) => r.minXp > career.xp);
  const rankXpLeft = nextRank ? Math.max(0, nextRank.minXp - career.xp) : 0;
  const statusLabel = connectedReady ? 'ONLINE' : socketStatus === 'reconnecting' ? 'RECONNECTING' : 'CONNECTING';

  const scrollToPlaylists = () => {
    playlistsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const queueFor = (playlist: PlaylistId) => {
    if (!connectedReady || queue.inQueue) return;
    onQueue(playlist);
  };

  return (
    <div className="play-tab">
      <section className="play-hero">
        <div className="play-hero-copy">
          <div className="hero-kicker">
            <span className="hero-kicker-line" />
            TACTICAL OPERATIONS <span className="hero-kicker-sep">//</span> SEASON 01
          </div>
          <h1 className="hero-title" aria-label="BLACK UMBRA">
            <span>BLACK</span>
            <span className="hero-title-accent">UMBRA</span>
          </h1>
          <p className="hero-tagline">
            Deploy into fast tactical combat. Push the objective, control power weapons and coordinate
            with your squad over native voice chat.
          </p>
          <div className="hero-chips">
            <span>
              <Users size={14} /> ONLINE 5v5
            </span>
            <span>
              <Mic size={14} /> VOICE CHAT
            </span>
            <span>
              <Hammer size={14} /> FORGE
            </span>
            <span>
              <Clapperboard size={14} /> THEATER
            </span>
          </div>
          <div className="hero-actions">
            <button
              type="button"
              className="btn btn-primary btn-hero"
              onClick={scrollToPlaylists}
              disabled={!connectedReady}
            >
              <Swords size={19} /> FIND MATCH <ArrowRight size={17} />
            </button>
            <button type="button" className="btn btn-ghost btn-hero hero-trailer-btn" onClick={() => setTrailerVisible(true)}>
              <Clapperboard size={18} /> WATCH TRAILER
            </button>
            <button type="button" className="btn btn-ghost btn-hero" onClick={onGoCustom}>
              <Users size={18} /> CUSTOM GAME
            </button>
            <button type="button" className="btn btn-ghost btn-hero" onClick={onPractice} disabled={!connectedReady}>
              <Crosshair size={18} /> PRACTICE RANGE
            </button>
          </div>
          <div className="hero-note">
            <span className="live-dot" /> {profileName} on station · Bots fill empty slots · Solo friendly
          </div>
        </div>

        <aside className="hero-side">
          <div className="live-panel glass-panel">
            <div className="live-panel-head">
              <span className="eyebrow">LIVE OPERATIONS</span>
              <span className={`status-pill status-pill--${connectedReady ? 'good' : socketStatus === 'reconnecting' ? 'warn' : 'idle'}`}>
                <i /> {statusLabel}
              </span>
            </div>
            <div className="live-stats">
              <div>
                <span>PUBLIC LOBBIES</span>
                <b>{roomsCount.toString().padStart(2, '0')}</b>
              </div>
              <div>
                <span>NETWORK PING</span>
                <b>{pingMs !== null ? `${pingMs} ms` : '—'}</b>
              </div>
              <div>
                <span>VOICE LINK</span>
                <b className="accent-cyan">WEBRTC</b>
              </div>
            </div>
            <div className="live-divider" />
            <div className="live-objective">
              <Radio size={15} />
              <div>
                <b>QUICK PLAY IS OPEN</b>
                <span>Queue solo. A full squad of bots and players deploys in seconds.</span>
              </div>
            </div>
            <button type="button" className="btn btn-small btn-ghost btn-block" onClick={onOpenHowTo}>
              VIEW FIELD MANUAL <ChevronRight size={14} />
            </button>
          </div>

          <div className="briefing-card glass-panel">
            <img src="/images/map-hero.jpg" alt="Umbra Basin combat zone" />
            <div className="briefing-scrim" />
            <div className="briefing-copy">
              <span className="eyebrow">FEATURED COMBAT ZONE</span>
              <h3>UMBRA BASIN</h3>
              <p>Twilight canyon. Four lanes, a central ring and Raider vehicles on both flanks.</p>
            </div>
            <span className="briefing-index">01 / 03</span>
          </div>
        </aside>
      </section>

      <div className="play-content">
        <section className="career-strip glass-panel" aria-label="Career summary">
          <div className="career-identity">
            <div className="eyebrow">YOUR CAREER</div>
            <div className="career-rank-row">
              <b>{progress.rank}</b>
              <span>LEVEL {progress.level}</span>
            </div>
          </div>
          <div className="career-xp">
            <div className="career-xp-head">
              <span>ACCOUNT XP</span>
              <span>
                {progress.xpInLevel} / {progress.xpForNext}
                {nextRank ? ` · ${rankXpLeft} XP TO ${nextRank.name.toUpperCase()}` : ' · MAX RANK'}
              </span>
            </div>
            <div className="xp-track xp-track--lg">
              <div style={{ width: `${progress.percent}%` }} />
            </div>
          </div>
          <div className="career-metrics">
            <div>
              <b>{kdRatio(career.kills, career.deaths)}</b>
              <span>K / D</span>
            </div>
            <div>
              <b>{winRate(career.wins, career.matches)}</b>
              <span>WIN RATE</span>
            </div>
            <div>
              <b>{career.matches}</b>
              <span>MATCHES</span>
            </div>
            <div>
              <b>{career.wins}</b>
              <span>WINS</span>
            </div>
          </div>
        </section>

        <DailyChallengesPanel
          board={dailyChallenges}
          compact
          connected={connectedReady}
          signedIn={signedIn}
          onOpenAccount={onOpenAccount}
        />

        <div ref={playlistsRef} id="playlists" className="section-heading playlists-anchor">
          <div>
            <div className="eyebrow">STEP 01 // CHOOSE YOUR OP</div>
            <h2>DEPLOYMENT PLAYLISTS</h2>
          </div>
          <div className="section-heading-right playlists-hint">
            <Crosshair size={15} /> MATCHMAKING CREATES A ROOM AUTOMATICALLY
          </div>
        </div>

        <div className="playlist-grid">
          {ORDER.map((id) => {
            const pl = PLAYLISTS[id];
            const meta = PLAYLIST_META[id];
            const Icon = PLAYLIST_ICONS[id];
            const searching = queue.inQueue && queue.playlist === id;
            return (
              <article
                key={id}
                className={`playlist-card glass-panel${searching ? ' is-searching' : ''}`}
                style={{ '--pl-accent': pl.accent } as CSSProperties}
              >
                <div className="playlist-topline" />
                <div className="playlist-head">
                  <span className="playlist-icon">
                    <Icon size={24} />
                  </span>
                  <span className="playlist-tag">{meta.tag}</span>
                </div>
                <h3>{pl.name}</h3>
                <p className="playlist-desc">{pl.description}</p>
                <div className="playlist-modes">
                  {pl.modes.map((mode) => (
                    <span key={mode} className="mini-mode">
                      <ModeGlyph mode={mode} size={12} /> {MODES[mode].shortName}
                    </span>
                  ))}
                </div>
                <div className="playlist-foot">
                  <span className="playlist-size">
                    <Users size={13} /> {meta.size}
                  </span>
                  <button
                    type="button"
                    className="btn btn-playlist"
                    disabled={!connectedReady || queue.inQueue}
                    onClick={() => queueFor(id)}
                    title={!connectedReady ? 'Connecting to server…' : undefined}
                  >
                    {searching ? 'SEARCHING…' : queue.inQueue ? 'IN QUEUE' : 'DEPLOY'} <ArrowRight size={15} />
                  </button>
                </div>
              </article>
            );
          })}
        </div>

        {!connectedReady ? (
          <div className="inline-notice inline-notice--warn">
            <span className="spinner-dot" /> Connecting to the game server. Playlists unlock as soon as the link is ready.
          </div>
        ) : null}

        <div className="play-lower">
          <section className="modes-panel glass-panel">
            <div className="panel-title-row">
              <div>
                <div className="eyebrow">STEP 02 // KNOW THE RULES</div>
                <h2>GAME MODES</h2>
              </div>
              <button type="button" className="btn btn-small btn-ghost" onClick={onOpenHowTo}>
                Full briefing <ChevronRight size={14} />
              </button>
            </div>
            <div className="modes-grid">
              {(Object.keys(MODES) as (keyof typeof MODES)[]).map((modeId) => {
                const m = MODES[modeId];
                return (
                  <div key={modeId} className="mode-card" style={{ '--mode-accent': m.accent } as CSSProperties}>
                    <span className="mode-icon">
                      <ModeGlyph mode={modeId} size={18} />
                    </span>
                    <div className="mode-copy">
                      <b>{m.name}</b>
                      <p>{m.description}</p>
                    </div>
                    <span className="mode-goal">
                      {m.id === 'infection' ? `${formatClock(m.defaultTime)} SURVIVE` : `${m.defaultGoal} ${m.goalLabel}`}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>

          <aside className="toolkit-panel glass-panel">
            <div className="eyebrow">BEYOND MATCHMAKING</div>
            <h2>BUILD. RELIVE. IMPROVE.</h2>
            <button type="button" className="toolkit-link" onClick={onGoCustom}>
              <span className="toolkit-icon">
                <Users size={20} />
              </span>
              <span>
                <b>Custom Games</b>
                <em>Host a lobby, pick the map and rules, invite by code.</em>
              </span>
              <ChevronRight size={17} />
            </button>
            <button type="button" className="toolkit-link" onClick={onOpenForge}>
              <span className="toolkit-icon">
                <Hammer size={20} />
              </span>
              <span>
                <b>Forge</b>
                <em>Place walls, crates, towers and weapon pads. Playtest instantly.</em>
              </span>
              <ChevronRight size={17} />
            </button>
            <button type="button" className="toolkit-link" onClick={onOpenTheater}>
              <span className="toolkit-icon">
                <Clapperboard size={20} />
              </span>
              <span>
                <b>Theater</b>
                <em>Watch saved films, scrub the timeline and study every kill.</em>
              </span>
              <ChevronRight size={17} />
            </button>
            <div className="toolkit-features">
              <span>
                <Shield size={13} /> Regenerating shields
              </span>
              <span>
                <Bot size={13} /> Smart bots
              </span>
              <span>
                <Target size={13} /> Power weapons
              </span>
              <span>
                <Sparkles size={13} /> Bubble shields
              </span>
              <span>
                <Crown size={13} /> Objectives
              </span>
              <span>
                <Flag size={13} /> Raider vehicle
              </span>
            </div>
          </aside>
        </div>
      </div>
      {trailerOpen ? <TrailerModal onClose={() => setTrailerVisible(false)} /> : null}
    </div>
  );
}

export { CircleDot };
