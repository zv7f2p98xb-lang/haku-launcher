import { useState } from 'react';
import TitleBar from './components/TitleBar.jsx';
import LiveBackground from './components/LiveBackground.jsx';
import Sidebar from './components/Sidebar.jsx';
import HomeView from './views/HomeView.jsx';
import VersionsView from './views/VersionsView.jsx';
import SettingsView, { RAM_MAX, RAM_MIN } from './views/SettingsView.jsx';
import usePersistentState from './hooks/usePersistentState.js';
import useDownloadSimulation from './hooks/useDownloadSimulation.js';
import useLiveBackground from './hooks/useLiveBackground.js';
import useWindowActivity from './hooks/useWindowActivity.js';
import useBackgroundEffects from './hooks/useBackgroundEffects.js';
import { VERSIONS } from './data/versions.js';

export default function App() {
  const [tab, setTab] = useState('home');
  const [version, setVersion] = usePersistentState('haku.version', VERSIONS[0].id);
  const [ram, setRam] = usePersistentState('haku.ram', 4);
  const [username, setUsername] = usePersistentState('haku.username', '');
  const download = useDownloadSimulation();
  const background = useLiveBackground();
  const activity = useWindowActivity();
  const backgroundEffects = useBackgroundEffects();

  const safeRam = Math.min(RAM_MAX, Math.max(RAM_MIN, Number(ram) || 4));

  // Pencere küçültüldüğünde, gizlendiğinde veya oyun açıkken video durur.
  // GEÇİCİ: sahte akıştaki "HAZIR" anı, oyunun başlatıldığı an yerine kullanılıyor.
  const backgroundPaused =
    activity.minimized || activity.hidden || activity.gameRunning || download.status === 'ready';

  return (
    <div className="flex h-full flex-col">
      <TitleBar />
      <div className="flex min-h-0 flex-1">
        <Sidebar active={tab} onChange={setTab} />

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
              <HomeView version={version} onVersionChange={setVersion} download={download} />
            )}
            {tab === 'versions' && (
              <VersionsView
                version={version}
                onVersionChange={setVersion}
                onPlay={() => {
                  setTab('home');
                  download.start();
                }}
              />
            )}
            {tab === 'settings' && (
              <SettingsView
                ram={safeRam}
                onRamChange={setRam}
                username={username}
                onUsernameChange={setUsername}
                background={background}
                backgroundEffects={backgroundEffects}
              />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
