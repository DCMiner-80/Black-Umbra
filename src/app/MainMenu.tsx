import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import {
  ChevronDown,
  Clapperboard,
  Gamepad2,
  Hammer,
  HelpCircle,
  Play,
  Settings,
  Trophy,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { PlaylistId, PlayerProfile, QueueUpdate, RoomSettings, RoomSummary } from '../../shared/types';
import type { DailyChallengeBoard } from '../../shared/challenges';
import type { CareerData, Progress } from './progression';
import type { SocketStatus } from './socket';
import type { MenuTab } from './types';
import { CustomGamesTab } from './CustomGamesTab';
import { PlayTab } from './PlayTab';
import { DeveloperCredit, EmblemBadge, LogoMark } from './ui';

interface MainMenuProps {
  tab: MenuTab;
  onTab: (tab: MenuTab) => void;
  profile: PlayerProfile;
  career: CareerData;
  progress: Progress;
  connectedReady: boolean;
  socketStatus: SocketStatus;
  pingMs: number | null;
  roomsCount: number;
  rooms: RoomSummary[];
  queue: QueueUpdate;
  dailyChallenges?: DailyChallengeBoard | null;
  accountSignedIn?: boolean;
  activePanel: 'profile' | 'settings' | 'howto' | 'account' | null;
  onQueue: (playlist: PlaylistId) => void;
  onCancelQueue: () => void;
  onCreateRoom: (name: string, settings: RoomSettings) => void;
  onPractice: () => void;
  onJoinRoom: (args: { roomId?: string; code?: string }) => void;
  onRefreshRooms: () => void;
  onOpenForge: () => void;
  onOpenTheater: () => void;
  onOpenProfile: () => void;
  onOpenSettings: () => void;
  onOpenHowTo: () => void;
  onOpenAccount?: () => void;
}

export function MainMenu(props: MainMenuProps) {
  const {
    tab,
    onTab,
    profile,
    career,
    progress,
    connectedReady,
    socketStatus,
    pingMs,
    roomsCount,
    rooms,
    queue,
    dailyChallenges,
    accountSignedIn,
    activePanel,
    onQueue,
    onCancelQueue,
    onCreateRoom,
    onPractice,
    onJoinRoom,
    onRefreshRooms,
    onOpenForge,
    onOpenTheater,
    onOpenProfile,
    onOpenSettings,
    onOpenHowTo,
    onOpenAccount,
  } = props;

  const trailerVideoRef = useRef<HTMLVideoElement | null>(null);
  const [trailerSoundOn, setTrailerSoundOn] = useState(false);
  const [trailerCinema, setTrailerCinema] = useState(false);

  useEffect(() => {
    if (tab !== 'play') setTrailerCinema(false);
  }, [tab]);

  // Browsers block sound before the first click or key press. Start muted, then turn
  // the trailer sound on at the first interaction, or with the sound button.
  useEffect(() => {
    if (tab !== 'play' || trailerSoundOn) return;
    const enableSound = (event: Event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest?.('.trailer-sound-toggle')) return;
      setTrailerSoundOn(true);
    };
    window.addEventListener('pointerdown', enableSound, { once: true });
    window.addEventListener('keydown', enableSound, { once: true });
    return () => {
      window.removeEventListener('pointerdown', enableSound);
      window.removeEventListener('keydown', enableSound);
    };
  }, [tab, trailerSoundOn]);

  // If a browser blocks sound for this play call, fall back to muted playback.
  useEffect(() => {
    if (tab !== 'play') return;
    const video = trailerVideoRef.current;
    if (!video || !video.paused) return;
    void video.play().catch(() => setTrailerSoundOn(false));
  }, [tab, trailerSoundOn, trailerCinema]);

  // Unmute directly inside the click so phones (iOS and Android) treat it as a user gesture.
  const toggleTrailerSound = () => {
    const next = !trailerSoundOn;
    setTrailerSoundOn(next);
    const video = trailerVideoRef.current;
    if (!video) return;
    video.muted = trailerCinema || !next;
    if (next) {
      const started = video.play();
      if (started && typeof started.catch === 'function') {
        started.catch(() => {
          video.muted = true;
          setTrailerSoundOn(false);
        });
      }
    }
  };

  const connectionText = connectedReady
    ? 'ONLINE'
    : socketStatus === 'reconnecting'
      ? 'RECONNECTING'
      : socketStatus === 'offline'
        ? 'OFFLINE'
        : 'CONNECTING';

  return (
    <div className={`menu-shell menu-shell--${tab}`}>
      <div className={`menu-bg${tab === 'play' ? ' menu-bg--trailer' : ''}`} style={{ backgroundImage: `url(${tab === 'play' ? '/images/hero.jpg' : '/images/map-hero.jpg'})` }}>
        {tab === 'play' ? (
          <video
            ref={trailerVideoRef}
            className="menu-trailer-video"
            src="/video/menu-loop.mp4"
            poster="/images/trailer-poster.jpg"
            autoPlay
            muted={!trailerSoundOn || trailerCinema}
            loop
            playsInline
            preload="auto"
            aria-hidden="true"
            tabIndex={-1}
          />
        ) : null}
      </div>
      <div className="menu-bg-overlay" />
      <div className="menu-grid-overlay" />
      <div className="menu-scanline" />

      <header className="topbar">
        <button type="button" className="brand" onClick={() => onTab('play')} aria-label="BLACK UMBRA home">
          <LogoMark size={36} />
          <span className="brand-copy">
            <b>BLACK UMBRA</b>
            <em>TACTICAL OPERATIONS GROUP</em>
          </span>
        </button>

        <nav className="topnav" aria-label="Main navigation">
          <button type="button" className={`topnav-item${tab === 'play' && !activePanel ? ' is-active' : ''}`} onClick={() => onTab('play')}>
            <Play size={15} /> PLAY
          </button>
          <button type="button" className={`topnav-item${tab === 'custom' && !activePanel ? ' is-active' : ''}`} onClick={() => onTab('custom')}>
            <Users size={15} /> CUSTOM GAMES
          </button>
          <button type="button" className="topnav-item" onClick={onOpenForge}>
            <Hammer size={15} /> FORGE
          </button>
          <button type="button" className="topnav-item" onClick={onOpenTheater}>
            <Clapperboard size={15} /> THEATER
          </button>
          <button type="button" className={`topnav-item${activePanel === 'settings' ? ' is-active' : ''}`} onClick={onOpenSettings}>
            <Settings size={15} /> SETTINGS
          </button>
          <button type="button" className={`topnav-item${activePanel === 'howto' ? ' is-active' : ''}`} onClick={onOpenHowTo}>
            <HelpCircle size={15} /> HOW TO PLAY
          </button>
          <button type="button" className="topnav-item" onClick={() => onOpenAccount?.()}>
            <Trophy size={15} /> RANKINGS
          </button>
        </nav>

        <div className="topbar-right">
          <div className="connection-chip" title="Server connection">
            <span className={`conn-dot conn-dot--${connectedReady ? 'on' : socketStatus}`} />
            <span className="conn-text">{connectionText}</span>
            <span className="conn-ping">{pingMs !== null ? `${pingMs} ms` : '—'}</span>
          </div>
          <button type="button" className="profile-chip" onClick={onOpenProfile} title="Edit profile">
            <EmblemBadge emblem={profile.emblem} color={profile.color} size={34} />
            <span className="profile-chip-copy">
              <b>{profile.name}</b>
              <em>
                {progress.rank} · LVL {progress.level}
              </em>
            </span>
            <ChevronDown size={15} />
          </button>
          <button type="button" className="icon-btn topbar-gear" onClick={onOpenSettings} aria-label="Settings">
            <Settings size={18} />
          </button>
        </div>
      </header>

      <main className="menu-main">
        {tab === 'play' ? (
          <PlayTab
            profileName={profile.name}
            career={career}
            progress={progress}
            connectedReady={connectedReady}
            socketStatus={socketStatus}
            pingMs={pingMs}
            roomsCount={roomsCount}
            queue={queue}
            dailyChallenges={dailyChallenges}
            signedIn={accountSignedIn}
            onOpenAccount={onOpenAccount}
            onQueue={onQueue}
            onCancelQueue={onCancelQueue}
            onGoCustom={() => onTab('custom')}
            onPractice={onPractice}
            onOpenForge={onOpenForge}
            onOpenTheater={onOpenTheater}
            onOpenHowTo={onOpenHowTo}
            onTrailerOpenChange={setTrailerCinema}
          />
        ) : (
          <CustomGamesTab
            profileName={profile.name}
            connectedReady={connectedReady}
            rooms={rooms}
            onCreateRoom={onCreateRoom}
            onJoinRoom={onJoinRoom}
            onRefreshRooms={onRefreshRooms}
            onOpenForge={onOpenForge}
          />
        )}
      </main>

      {tab === 'play' ? (
        <>
          {!trailerSoundOn && !trailerCinema ? (
            <span className="trailer-sound-hint" aria-hidden="true">
              TAP FOR SOUND
            </span>
          ) : null}
          <button
            type="button"
            className={`trailer-sound-toggle${trailerSoundOn && !trailerCinema ? ' is-on' : ''}`}
            onClick={toggleTrailerSound}
            aria-pressed={trailerSoundOn}
            aria-label={trailerSoundOn ? 'Turn trailer sound off' : 'Turn trailer sound on'}
          >
            {trailerSoundOn ? <Volume2 size={16} /> : <VolumeX size={16} />}
            {trailerSoundOn ? 'TRAILER SOUND ON' : 'TRAILER SOUND OFF'}
          </button>
        </>
      ) : null}

      <DeveloperCredit />

      <footer className="menu-footer">
        <div className="footer-left">
          <span className={`footer-conn footer-conn--${connectedReady ? 'on' : 'off'}`}>
            <i /> {connectedReady ? 'NETWORK ONLINE' : connectionText}
          </span>
          <span>PING {pingMs !== null ? `${pingMs} ms` : '—'}</span>
          <span className="footer-sep">/</span>
          <span className="footer-build">BLACK UMBRA // v1.0 // ORIGINAL BUILD</span>
        </div>
        <div className="footer-right">
          <span>
            <Gamepad2 size={13} /> Keyboard + Mouse · Gamepad · Touch
          </span>
          <span className="footer-disclaimer">An original modern tactical arena shooter. Not affiliated with any existing franchise.</span>
        </div>
      </footer>

      <div className="menu-corner menu-corner--tl" style={{ '--corner-color': profile.color } as CSSProperties} />
      <div className="menu-corner menu-corner--br" style={{ '--corner-color': profile.color } as CSSProperties} />
    </div>
  );
}
