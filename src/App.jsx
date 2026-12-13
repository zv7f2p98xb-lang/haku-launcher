import { useCallback, useEffect, useRef, useState } from 'react';
import TitleBar from './components/TitleBar.jsx';
import LiveBackground from './components/LiveBackground.jsx';
import Sidebar from './components/Sidebar.jsx';
import GameConsole from './components/GameConsole.jsx';
import HomeView from './views/HomeView.jsx';
import VersionsView from './views/VersionsView.jsx';
import SettingsView from './views/SettingsView.jsx';
import UpdatePrompt from './components/UpdatePrompt.jsx';
import { useUpdates } from './hooks/useUpdates.js';
import { configureSfx, playError, playLaunch, playSuccess } from './audio/sfx.js';
import ProfilesView from './views/ProfilesView.jsx';
import LibraryView from './views/LibraryView.jsx';
import FriendsView from './views/FriendsView.jsx';
import CommunityView from './views/CommunityView.jsx';
import { VoiceProvider } from './voice/VoiceContext.jsx';
import { IncomingCalls, VoiceBar } from './components/Voice.jsx';
import { useSocial } from './hooks/useSocial.js';
import CreateProfileDialog from './components/CreateProfileDialog.jsx';
import ImportModpackDialog from './components/ImportModpackDialog.jsx';
import DropOverlay from './components/DropOverlay.jsx';
import usePersistentState from './hooks/usePersistentState.js';
import useLiveBackground from './hooks/useLiveBackground.js';
import useWindowActivity from './hooks/useWindowActivity.js';
import useBackgroundEffects from './hooks/useBackgroundEffects.js';
import useGameSettings from './hooks/useGameSettings.js';
import useGame from './hooks/useGame.js';
import useVersions from './hooks/useVersions.js';
import useProfiles from './hooks/useProfiles.js';
import useAccounts from './hooks/useAccounts.js';
import useServers from './hooks/useServers.js';
import usePlaytime from './hooks/usePlaytime.js';
import { useLanguage } from './i18n/LanguageContext.jsx';

export default function App() {
  const [tab, setTab] = useState('home');
  // Ayarlar'ın belirli bir bölümüne gitme isteği (ör. çökme kartından Java); nonce aynı bölüme tekrar gitmeyi sağlar
  const [settingsFocus, setSettingsFocus] = useState(null);
  const openSettings = (section) => {
    setTab('settings');
    if (typeof section === 'string') setSettingsFocus({ section, nonce: Date.now() });
  };
  const [version, setVersion] = usePersistentState('haku.version', '');
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [crash, setCrash] = useState(null);
  // Ana sayfada başlatılacak profil ('' ise sürüm seçicideki vanilla sürüm)
  const [profileId, setProfileId] = usePersistentState('haku.profile', '');
  // Profiller sekmesinde ayrıntısı açık olan profil
  const [viewedProfile, setViewedProfile] = useState(null);
  const [dialog, setDialog] = useState(null); // { type: 'create' } | { type: 'import', pack }
  const [dragging, setDragging] = useState(false);
  const { t } = useLanguage();
  const profiles = useProfiles();
  const accounts = useAccounts();
  const servers = useServers();
  const playtime = usePlaytime();

  const gameSettings = useGameSettings();
  const { settings } = gameSettings;
  const game = useGame();
  const updates = useUpdates();
  const social = useSocial();
  const refreshSocial = social.refresh;
  const socialSignedIn = Boolean(social.user);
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
    // İndirme bitti, oyun açılıyor
    if (prev === 'downloading' && game.phase === 'launching') playSuccess();
  }, [game.phase, settings.showConsole, reloadVersions]);

  // Friends sekmesi açılınca güncel listeyi çek
  useEffect(() => {
    if (tab === 'friends' && socialSignedIn) refreshSocial();
  }, [tab, socialSignedIn, refreshSocial]);

  // Ses motorunu kayıtlı ayarlarla eşitle
  useEffect(() => {
    configureSfx({ enabled: settings.uiSounds, volume: settings.uiSoundVolume });
  }, [settings.uiSounds, settings.uiSoundVolume]);

  // Hata sesleri: her yeni hata nesnesi için bir kez (yeniden çizimler aynı nesneyi taşır)
  useEffect(() => {
    if (game.launchError) playError();
  }, [game.launchError]);
  useEffect(() => {
    if (crash) playError();
  }, [crash]);
  useEffect(() => {
    if (!game.repairResult) return;
    if (game.repairResult.ok) playSuccess();
    else playError();
  }, [game.repairResult]);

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

  const { launch, launchProfile, clearLaunchError, repair } = game;
  const play = useCallback(
    (id, options) => {
      if (!id) return;
      setCrash(null);
      // Yazılıp henüz kaydedilmemiş ayarlar (ör. kullanıcı adı) başlatmadan önce gitsin
      gameSettings.flush();
      playLaunch();
      launch(id, options);
    },
    [gameSettings, launch],
  );
  const playProfile = useCallback(
    (id, options) => {
      setCrash(null);
      gameSettings.flush();
      playLaunch();
      launchProfile(id, options);
    },
    [gameSettings, launchProfile],
  );

  // Silinmiş bir profil seçili kaldıysa vanilla sürüme dön
  const activeProfile = profiles.profiles.find((p) => p.id === profileId) ?? null;
  useEffect(() => {
    if (profiles.loaded && profileId && !activeProfile) setProfileId('');
  }, [profiles.loaded, profileId, activeProfile, setProfileId]);

  const selectVersion = useCallback(
    (id) => {
      setVersion(id);
      setProfileId('');
    },
    [setVersion, setProfileId],
  );

  // --- Modpaketi: dosya seçici ya da pencereye sürükle-bırak ---
  const openPack = useCallback(async (getPack) => {
    const pack = await getPack();
    if (!pack || pack.canceled) return;
    setTab('profiles');
    setDialog({ type: 'import', pack });
  }, []);
  const chooseModpack = useCallback(
    () =>
      openPack(() =>
        window.haku?.profiles.chooseModpack({ title: t('profiles.import.dialogTitle'), button: t('profiles.import.dialogButton') }),
      ),
    [openPack, t],
  );

  const isPackDrag = (e) => [...(e.dataTransfer?.items ?? [])].some((i) => i.kind === 'file');
  const onDragOver = (e) => {
    e.preventDefault();
    if (isPackDrag(e) && !dialog) setDragging(true);
  };
  const onDragLeave = (e) => {
    if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false);
  };
  const onDrop = (e) => {
    // Electron bırakılan dosyaya gitmesin
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer?.files?.[0];
    if (!file || dialog || !window.haku?.profiles) return;
    if (!/\.(mrpack|zip)$/i.test(file.name)) {
      setTab('profiles');
      setDialog({ type: 'import', pack: { error: 'invalidPack' } });
      return;
    }
    const path = window.haku.profiles.pathForFile(file);
    openPack(async () => ({ path, ...(await window.haku.profiles.inspectModpack(path)) }));
  };

  const onProfileReady = (res) => {
    setDialog(null);
    setViewedProfile(res.profile.id);
    setProfileId(res.profile.id);
  };

  const dismissAlert = useCallback(() => {
    setCrash(null);
    clearLaunchError();
  }, [clearLaunchError]);

  // Pencere küçültüldüğünde, gizlendiğinde, oyun açıkken veya Düşük Güç Modu'nda video durur.
  // Duraklatma videoyu sıfırlamaz: oyun kapanınca kaldığı yerden devam eder.
  const backgroundPaused =
    activity.minimized || activity.hidden || activity.gameRunning || game.running || settings.lowPowerMode;

  return (
    <VoiceProvider signedIn={Boolean(social.user)}>
    <div className="flex h-full flex-col" onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
      <TitleBar />
      <div className="flex min-h-0 flex-1">
        <Sidebar
          active={tab}
          onChange={setTab}
          consoleOpen={consoleOpen}
          onToggleConsole={() => setConsoleOpen((o) => !o)}
          gameActive={game.busy}
          friendRequests={social.incoming.length}
          unreadMessages={social.unreadMessages}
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
                onVersionChange={selectVersion}
                profiles={profiles.profiles}
                activeProfile={activeProfile}
                onProfileChange={setProfileId}
                versions={versions}
                game={game}
                onPlay={() => (activeProfile ? playProfile(activeProfile.id) : play(version))}
                servers={servers}
                onJoinServer={(server) =>
                  activeProfile ? playProfile(activeProfile.id, { serverId: server.id }) : play(version, { serverId: server.id })
                }
                socialSignedIn={socialSignedIn}
                onJoinFriend={async (world, profile) => {
                  if (profile) {
                    // Katılınan profil seçili profil olsun: oyun kapanınca ana sayfa aynı profili göstersin
                    setProfileId(profile.id);
                    playProfile(profile.id, { friendWorld: { address: world.address, name: world.username } });
                    return { ok: true };
                  }
                  const loaderNames = { vanilla: 'Vanilla', fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge' };
                  const name = (world.profileName || `${loaderNames[world.loader] ?? world.loader} ${world.mcVersion}`).slice(0, 48);
                  const res = await profiles.create({ name, mcVersion: world.mcVersion, loader: world.loader });
                  if (!res?.ok || !res.profile) return { error: res?.error ?? 'unknown' };
                  setProfileId(res.profile.id);
                  playProfile(res.profile.id, { friendWorld: { address: world.address, name: world.username } });
                  return { ok: true };
                }}
                crash={crash}
                onDismissAlert={dismissAlert}
                onOpenSettings={openSettings}
                onOpenConsole={() => setConsoleOpen(true)}
                onOpenProfile={(id) => {
                  setViewedProfile(id);
                  setTab('profiles');
                }}
                onRepair={(id) => {
                  dismissAlert();
                  repair(id);
                }}
                playtimeMs={activeProfile ? playtime.profiles[activeProfile.id]?.ms : playtime.versions[version]?.ms}
              />
            )}
            {tab === 'versions' && (
              <VersionsView
                version={version}
                onVersionChange={selectVersion}
                versions={versions}
                filters={settings}
                onCreateProfile={() => setDialog({ type: 'create' })}
                playtime={playtime}
                busy={game.busy}
                onPlay={(id) => {
                  selectVersion(id);
                  setTab('home');
                  play(id);
                }}
              />
            )}
            {tab === 'profiles' && (
              <ProfilesView
                profiles={profiles}
                selectedId={viewedProfile ?? profileId}
                onSelect={setViewedProfile}
                game={game}
                onPlay={(id) => {
                  setProfileId(id);
                  setTab('home');
                  playProfile(id);
                }}
                onCreate={(opts) =>
                  setDialog({
                    type: 'create',
                    mcVersion: typeof opts?.mcVersion === 'string' ? opts.mcVersion : undefined,
                    loader: typeof opts?.loader === 'string' ? opts.loader : undefined,
                  })
                }
                onImport={chooseModpack}
                playtime={playtime}
              />
            )}
            {tab === 'library' && (
              <LibraryView
                profiles={profiles.profiles}
                playtime={playtime}
                defaultScope={
                  activeProfile ? `profile-${activeProfile.id}` : settings.isolateVersions && version ? `version-${version}` : 'root'
                }
              />
            )}
            {tab === 'community' && <CommunityView social={social} profiles={profiles} onGoToFriends={() => setTab('friends')} />}
            {tab === 'friends' && (
              <FriendsView
                social={social}
                profiles={profiles}
                gameBusy={game.busy}
                onJoinWorld={(world, profile, from) => {
                  // Grup duyurusundaki dünyaya / sunucuya katıl: uyumlu profil varsa onunla, yoksa seçili profil/sürümle
                  const options =
                    world.type === 'lan'
                      ? { friendWorld: { address: world.address, name: from ?? '' } }
                      : { serverAddress: { address: world.address, name: world.name ?? world.address } };
                  if (profile) {
                    setProfileId(profile.id);
                    playProfile(profile.id, options);
                  } else if (activeProfile) playProfile(activeProfile.id, options);
                  else if (version) play(version, options);
                  else return;
                  setTab('home');
                }}
                onOpenProfile={(id) => {
                  setViewedProfile(id);
                  setTab('profiles');
                }}
              />
            )}
            {tab === 'settings' && (
              <SettingsView
                gameSettings={gameSettings}
                accounts={accounts}
                version={version}
                game={game}
                background={background}
                backgroundEffects={backgroundEffects}
                updates={updates}
                focus={settingsFocus}
              />
            )}
          </div>

          {consoleOpen && <GameConsole phase={game.phase} onClose={() => setConsoleOpen(false)} />}
          <UpdatePrompt updates={updates} gameBusy={game.busy || game.phase === 'running'} />

          {dialog?.type === 'create' && (
            <CreateProfileDialog
              versions={versions.versions}
              defaultVersion={dialog.mcVersion || version}
              defaultLoader={dialog.loader || 'fabric'}
              profiles={profiles}
              onClose={() => setDialog(null)}
              onCreated={onProfileReady}
            />
          )}
          {dialog?.type === 'import' && (
            <ImportModpackDialog
              pack={dialog.pack}
              profiles={profiles}
              onClose={() => setDialog(null)}
              onImported={onProfileReady}
            />
          )}
          {dragging && <DropOverlay />}
        </main>
      </div>
      <VoiceBar social={social} />
      <IncomingCalls social={social} onOpenFriends={() => setTab('friends')} />
    </div>
    </VoiceProvider>
  );
}
