import { useCallback, useEffect, useRef, useState } from 'react';
import TitleBar from './components/TitleBar.jsx';
import LiveBackground from './components/LiveBackground.jsx';
import Sidebar from './components/Sidebar.jsx';
import GameConsole from './components/GameConsole.jsx';
import HomeView from './views/HomeView.jsx';
import VersionsView from './views/VersionsView.jsx';
import SettingsView from './views/SettingsView.jsx';
import usePersistentState from './hooks/usePersistentState.js';
import useLiveBackground from './hooks/useLiveBackground.js';
import useWindowActivity from './hooks/useWindowActivity.js';
import useBackgroundEffects from './hooks/useBackgroundEffects.js';
import useGameSettings from './hooks/useGameSettings.js';
import useGame from './hooks/useGame.js';
import useVersions from './hooks/useVersions.js';

export default function App() {
  const [tab, setTab] = useState('home');
  const [version, setVersion] = usePersistentState('haku.version', '');
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [crash, setCrash] = useState(null);

  const gameSettings = useGameSettings();
  const { settings } = gameSettings;
  const game = useGame();
  const versions = useVersions({
    showSnapshots: settings.showSnapshots,
    showOldVersions: settings.showOldVersions,
    enabled: gameSettings.loaded,
    flushSettings: gameSettings.flush,
  });
  const background = useLiveBackground();
  const activity = useWindowActivity();
  const backgroundEffects = useBackgroundEffects();

  // Henüz sürüm seçilmediyse en son çıkan sürümü seç
  useEffect(() => {
    if (version) return;
    const fallback = versions.latest?.release ?? versions.versions[0]?.id;
    if (fallback) setVersion(fallback);
  }, [version, versions.latest, versions.versions, setVersion]);

  // Aşama geçişleri: konsolu otomatik aç, indirme bitince "Kurulu" işaretlerini yenile
  const { reload: reloadVersions } = versions;
  const prevPhase = useRef(game.phase);
  useEffect(() => {
    const prev = prevPhase.current;
    if (prev === game.phase) return;
    prevPhase.current = game.phase;
    if (prev === 'idle' && settings.showConsole) setConsoleOpen(true);
    if (prev !== 'running' && (game.phase === 'running' || game.phase === 'idle')) reloadVersions(false);
  }, [game.phase, settings.showConsole, reloadVersions]);

  // Oyun çöktüyse (çıkış kodu 0 değil) uyarı göster ve konsolu aç
  useEffect(() => {
    if (!game.lastExit) return;
    if (game.lastExit.crashed) {
      setCrash(game.lastExit);
      setConsoleOpen(true);
    } else {
      setCrash(null);
    }
  }, [game.lastExit]);

  const { launch, clearLaunchError } = game;
  const play = useCallback(
    (id) => {
      if (!id) return;
      setCrash(null);
      // Yazılıp henüz kaydedilmemiş ayarlar (ör. kullanıcı adı) başlatmadan önce gitsin
      gameSettings.flush();
      launch(id);
    },
    [gameSettings, launch],
  );

  const dismissAlert = useCallback(() => {
    setCrash(null);
    clearLaunchError();
  }, [clearLaunchError]);

  // Pencere küçültüldüğünde, gizlendiğinde, oyun açıkken veya Düşük Güç Modu'nda video durur.
  // Duraklatma videoyu sıfırlamaz: oyun kapanınca kaldığı yerden devam eder.
  const backgroundPaused =
    activity.minimized || activity.hidden || activity.gameRunning || game.running || settings.lowPowerMode;

  return (
    <div className="flex h-full flex-col">
      <TitleBar />
      <div className="flex min-h-0 flex-1">
        <Sidebar
          active={tab}
          onChange={setTab}
          consoleOpen={consoleOpen}
          onToggleConsole={() => setConsoleOpen((o) => !o)}
          gameActive={game.busy}
        />

        <main className="relative min-w-0 flex-1 bg-[#090C10]">
          {/* Video arka plan sekmelerden bağımsız olarak hep mount'lu kalır: sekme değişince
              yeniden yüklenmez, yalnızca gizlenip duraklatılır. */}
          <LiveBackground
            src={background.src}
            paused={backgroundPaused}
            hidden={tab !== 'home'}
            blur={backgroundEffects.blur}
            dim={backgroundEffects.dim}
          />

          <div className="relative z-10 h-full">
            {tab === 'home' && (
              <HomeView
                version={version}
                onVersionChange={setVersion}
                versions={versions}
                game={game}
                onPlay={() => play(version)}
                crash={crash}
                onDismissAlert={dismissAlert}
                onOpenSettings={() => setTab('settings')}
                onOpenConsole={() => setConsoleOpen(true)}
              />
            )}
            {tab === 'versions' && (
              <VersionsView
                version={version}
                onVersionChange={setVersion}
                versions={versions}
                filters={settings}
                busy={game.busy}
                onPlay={(id) => {
                  setVersion(id);
                  setTab('home');
                  play(id);
                }}
              />
            )}
            {tab === 'settings' && (
              <SettingsView
                gameSettings={gameSettings}
                version={version}
                game={game}
                background={background}
                backgroundEffects={backgroundEffects}
              />
            )}
          </div>

          {consoleOpen && <GameConsole phase={game.phase} onClose={() => setConsoleOpen(false)} />}
        </main>
      </div>
    </div>
  );
}
