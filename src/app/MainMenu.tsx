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
import { DEFAULT_SETTINGS } from '../../shared/types';
import type { PlaylistId, PlayerProfile, QueueUpdate, RoomSettings, RoomSummary } from '../../shared/types';
import type { DailyChallengeBoard } from '../../shared/challenges';
import type { CareerData, Progress } from './progression';
import type { SocketStatus } from './socket';
import type { MenuTab } from './types';
import { CustomGamesTab } from './CustomGamesTab';
import { PlayTab } from './PlayTab';
import { ArenaMusic } from './arenaMusic';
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
  /** Effective menu music level uses Master Volume x Music Volume from Settings. */
  musicVolume?: number;
  masterVolume?: number;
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
    musicVolume = DEFAULT_SETTINGS.musicVolume,
    masterVolume = DEFAULT_SETTINGS.masterVolume,
  } = props;

  const musicRef = useRef<ArenaMusic | null>(null);
  const musicAttemptRef = useRef(0);
  const [musicOn, setMusicOn] = useState(false);
  const [trailerCinema, setTrailerCinema] = useState(false);
  const suppressed = trailerCinema || activePanel === 'settings';
  const effectiveMusicVolume = musicVolume * masterVolume;

  useEffect(() => {
    if (tab !== 'play') setTrailerCinema(false);
  }, [tab]);

  useEffect(() => {
    const music = new ArenaMusic();
    musicRef.current = music;
    return () => {
      musicAttemptRef.current += 1;
      music.dispose();
      musicRef.current = null;
    };
  }, []);

  useEffect(() => {
    musicRef.current?.setVolume(effectiveMusicVolume);
  }, [effectiveMusicVolume]);

  // The arena score plays under every menu tab. Hold it while the trailer or Settings is open.
  useEffect(() => {
    musicRef.current?.setSuppressed(suppressed);
  }, [suppressed]);

  // Browsers block audio before the first click or key press. Start the arena score
  // at the first interaction, or with the MENU MUSIC button.
  const playMenuMusic = () => {
    const attempt = ++musicAttemptRef.current;
    setMusicOn(true);
    const music = musicRef.current;
    if (!music) return;
    void music.play().then((started) => {
      if (musicAttemptRef.current === attempt && !started) setMusicOn(false);
    });
  };

  useEffect(() => {
    if (musicOn || activePanel === 'settings') return;
    const enableMusic = (event: Event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest?.('.menu-music-toggle, .modal-card, [data-no-music-autostart]')) return;
      playMenuMusic();
    };
    window.addEventListener('pointerdown', enableMusic, { once: true });
    window.addEventListener('keydown', enableMusic, { once: true });
    return () => {
      window.removeEventListener('pointerdown', enableMusic);
      window.removeEventListener('keydown', enableMusic);
    };
  }, [musicOn, activePanel]);

  // Start or stop directly inside the click so phones (iOS and Android) treat it as a user gesture.
  const toggleMenuMusic = () => {
    if (musicOn) {
      musicAttemptRef.current += 1;
      setMusicOn(false);
      musicRef.current?.stop();
    } else {
      playMenuMusic();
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
    <div className={`menu-shell menu-shell--${tab}`} data-menu-music={musicOn ? (suppressed ? 'paused' : 'on') : 'off'}>
      <div className={`menu-bg${tab === 'play' ? ' menu-bg--trailer' : ''}`} style={{ backgroundImage: `url(${tab === 'play' ? '/images/hero.jpg' : '/images/map-hero.jpg'})` }}>
        {tab === 'play' ? (
          <video
            className="menu-trailer-video"
            src="/video/menu-loop.mp4"
            poster="/images/trailer-poster.jpg"
            autoPlay
            muted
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
          <button type="button" className={`topnav-item${activePanel === 'settings' ? ' is-active' : ''}`} onClick={onOpenSettings} data-no-music-autostart>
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
          <button type="button" className="icon-btn topbar-gear" onClick={onOpenSettings} aria-label="Settings" data-no-music-autostart>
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

      {!musicOn && !suppressed ? (
        <span className="menu-music-hint" aria-hidden="true">
          TAP FOR SOUND
        </span>
      ) : null}
      <button
        type="button"
        className={`menu-music-toggle${musicOn && !suppressed ? ' is-on' : ''}`}
        onClick={toggleMenuMusic}
        aria-pressed={musicOn}
        aria-label={musicOn ? 'Turn menu music off' : 'Turn menu music on'}
      >
        {musicOn ? <Volume2 size={16} /> : <VolumeX size={16} />}
        {musicOn ? 'MENU MUSIC ON' : 'MENU MUSIC OFF'}
      </button>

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
