import { HashRouter, Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import { entrarNoInfantilPorHorario } from './services/infantilPorHorario';
import { catalogRefreshService } from './services/catalogRefreshService';
import { tvModeService } from './services/tvModeService';
import { collectBackup, sanitizeBackupPlaylists, sanitizeBackupOpenSubtitles, toBackupPlaylist, toPlaylistImport, type BackupPlaylist, type MainPlaylistPayload, type OpenSubtitlesCreds } from './services/backupService';
import { abrirArquivoRemoto, chaveDoConteudo, prepararArquivoDaSync, setMaquinasComOutraSenha } from './services/syncCipher';
import { mergeSyncData } from './services/syncMerge';
import { remapPlaylistScopedKeys, semEscopoDasRecusadas } from './services/playlistIdRemap';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Welcome } from './pages/Welcome';
import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { ProfileSelector } from './pages/ProfileSelector';
import { UpdateNotification } from './components/UpdateNotification';
import { pedirAberturaDeFicha } from './services/abrirFicha';
import { PostUpdateChangelog } from './components/PostUpdateChangelog';
import { WebRemoteBridge } from './components/WebRemoteBridge';
import { ReminderAutoTuneToast } from './components/ReminderAutoTuneToast';
import { EnderecoReservaToast } from './components/EnderecoReservaToast';
import { DvrNotifyBridge } from './components/DvrNotifyBridge';
import { GlobalCastIndicator } from './components/GlobalCastIndicator';
import { EpisodeToast } from './components/EpisodeToast';
import { MiniPlayerProvider } from './components/MiniPlayer';
import { CustomTitleBar } from './components/CustomTitleBar';
import { espelharPerfilNoMain, profileService } from './services/profileService';
import { SoParaAdultos } from './components/SoParaAdultos';
import { reminderService } from './services/reminderService';
import { scheduledRecordingService } from './services/scheduledRecordingService';
import { movieProgressService } from './services/movieProgressService';
import { activePlaylistService } from './services/activePlaylistService';
import { useState, useEffect, lazy, Suspense } from 'react';
import { useGamepadNavigation } from './hooks/useGamepadNavigation';
import { restaurarJanela } from './utils/windowChrome';

const Home = lazy(() => import('./pages/Home').then(m => ({ default: m.Home })));
const LiveTV = lazy(() => import('./pages/LiveTV').then(m => ({ default: m.LiveTV })));
const EpgGuide = lazy(() => import('./pages/EpgGuide').then(m => ({ default: m.EpgGuide })));
const VOD = lazy(() => import('./pages/VOD').then(m => ({ default: m.VOD })));
const Series = lazy(() => import('./pages/Series').then(m => ({ default: m.Series })));
const Settings = lazy(() => import('./pages/Settings').then(m => ({ default: m.Settings })));
const MyList = lazy(() => import('./pages/MyList').then(m => ({ default: m.MyList })));
const Downloads = lazy(() => import('./pages/Downloads').then(m => ({ default: m.Downloads })));
const History = lazy(() => import('./pages/History').then(m => ({ default: m.History })));
const PipWindow = lazy(() => import('./pages/PipWindow').then(m => ({ default: m.PipWindow })));
const MultiViewWindow = lazy(() => import('./pages/MultiViewWindow'));

function PageLoader() {
  return (
    <div className="h-full flex items-center justify-center" style={{ backgroundColor: '#0c0c0cff' }}>
      <div className="text-white text-xl">Carregando...</div>
    </div>
  );
}

// Schedules program-reminder timers on boot and navigates when the user
// clicks a fired native notification (main process sends 'notify:clicked').
function ProgramReminderBridge() {
  const navigate = useNavigate();

  useEffect(() => {
    reminderService.scheduleAll();
    scheduledRecordingService.init();

    const handleNotifyClicked = (_event: unknown, payload: unknown) => {
      const route = (payload as { route?: string } | undefined)?.route;
      if (route) navigate(route);
    };
    window.ipcRenderer.on('notify:clicked', handleNotifyClicked);
    return () => window.ipcRenderer.off('notify:clicked', handleNotifyClicked);
  }, [navigate]);

  // 🔁🔎 Regras de gravação automática e alertas por palavra-chave: varredura
  // própria do EPG, desacoplada da rolagem do Guia (boot atrasado + ciclo).
  // Import dinâmico: o serviço puxa o epgService e os mapas de EPG, que não
  // pertencem ao pacote inicial.
  useEffect(() => {
    void import('./services/epgVarreduraRegras').then(({ iniciarVarreduraEpg }) => iniciarVarreduraEpg());
  }, []);

  return null;
}

// A janela pode voltar da bandeja com estilos de animação pendentes no body
// (era a "tela cinza" ao reabrir: o X zerava a opacidade e o main só escondia).
// O main avisa em 'show' — por qualquer caminho de volta: menu da bandeja,
// duplo clique no ícone, second-instance, clique na notificação, web remote.
// Fica aqui, e não no CustomTitleBar, porque o title bar não monta durante o
// loading nem no seletor de perfis, e o listener precisa existir sempre.
function WindowShownBridge() {
  useEffect(() => {
    if (!window.ipcRenderer) return;
    const handler = () => restaurarJanela(document.body.style);
    window.ipcRenderer.on('window:shown', handler);
    return () => { window.ipcRenderer?.off('window:shown', handler); };
  }, []);
  return null;
}

// Wrapper component to use navigate hook inside App
function EpisodeToastWithNavigation() {
  const navigate = useNavigate();
  // Mesmo canal do painel de avisos: a página de Séries não lê `?id=`.
  return <EpisodeToast onNavigateToSeries={(seriesId) => navigate(pedirAberturaDeFicha('series', seriesId))} />;
}

// Wraps a route element in an error boundary that auto-resets on navigation
// (keyed by pathname), so a render crash in one page shows a fallback without
// taking down the shell.
function RouteBoundary({ name, children }: { name: string; children: React.ReactNode }) {
  const location = useLocation();
  return <ErrorBoundary name={name} resetKey={location.pathname}>{children}</ErrorBoundary>;
}

// Background catalog refresh clock (interval set in Settings -> Reproducao).
catalogRefreshService.start();

// Shared by auto-backup and machine sync: saved playlists in export shape.
async function exportPlaylistsForBackup(): Promise<BackupPlaylist[]> {
    try {
        const exported = await window.ipcRenderer.invoke('backup:export-playlists') as {
            success: boolean;
            playlists?: MainPlaylistPayload[];
        };
        if (exported.success && exported.playlists) {
            return exported.playlists.map(toBackupPlaylist);
        }
    } catch { /* export without playlists */ }
    return [];
}

// The user's OpenSubtitles credentials (main-process store) for the v3 backup.
async function exportOpenSubtitlesForBackup(): Promise<OpenSubtitlesCreds | undefined> {
    try {
        const cfg = await window.ipcRenderer.invoke('opensubtitles:get-config') as
            ({ success: boolean } & OpenSubtitlesCreds) | null;
        if (cfg?.success && cfg.apiKey) {
            return { apiKey: cfg.apiKey, username: cfg.username, password: cfg.password };
        }
    } catch { /* export without OpenSubtitles */ }
    return undefined;
}

// Auto-backup: the main-process clock asks, the renderer collects the same
// payload as the manual export and hands it back to be written to disk.
if (typeof window !== 'undefined' && window.ipcRenderer) {
    window.ipcRenderer.on('backup:auto-collect', () => {
        void (async () => {
            const payload = collectBackup(await exportPlaylistsForBackup(), await exportOpenSubtitlesForBackup());
            await window.ipcRenderer.invoke('backup:auto-save', { json: JSON.stringify(payload, null, 2) })
                .catch(() => undefined);
        })();
    });

    // Machine sync: main hands us the other machines' files; merge them into
    // localStorage (item unions / newest-wins — see syncMerge.ts), then write
    // our own file back with the merged state.
    window.ipcRenderer.on('sync:apply-remote', (_event, payload: { files?: { machineId: string; json: string }[]; password?: string | null; epoch?: number }) => {
        void (async () => {
            let totalAdded = 0;
            const comOutraSenha: string[] = [];
            for (const file of payload?.files ?? []) {
                try {
                    // Arquivo cifrado que não abre com a nossa senha fica como está: não é lido nem apagado.
                    const aberto = await abrirArquivoRemoto(file.json, payload?.password);
                    if (aberto === null) {
                        comOutraSenha.push(file.machineId);
                        continue;
                    }
                    const parsed = JSON.parse(aberto) as {
                        app?: string;
                        data?: Record<string, string>;
                        playlists?: unknown;
                    };
                    if (parsed?.app !== 'neostream' || parsed.data === null || typeof parsed.data !== 'object') continue;

                    // A IDENTIDADE entra ANTES dos dados: o merge é por CHAVE,
                    // então `__pl_<idDeLá>` tem de virar `__pl_<idDaqui>` antes
                    // de encontrar a chave local — remapear DEPOIS do merge já
                    // teria adotado a chave alheia como dado morto.
                    let idMap: Record<string, string> = {};
                    let doArquivo = parsed.data;
                    const playlists = sanitizeBackupPlaylists(parsed.playlists);
                    if (playlists.length > 0) {
                        const res = await window.ipcRenderer.invoke('backup:import-playlists', {
                            playlists: playlists.map(toPlaylistImport)
                        }).catch(() => undefined) as { idMap?: Record<string, string> } | undefined;
                        idMap = res?.idMap ?? {};
                        // A playlist APAGADA aqui continua na lista de lá, sem par
                        // no mapa: o escopo dela entraria como dado morto e voltaria
                        // pro disco (D088). Resposta crua: falha do import não apaga.
                        doArquivo = semEscopoDasRecusadas(parsed.data, playlists, res?.idMap);
                    }

                    const local: Record<string, string> = {};
                    for (let i = 0; i < localStorage.length; i++) {
                        const key = localStorage.key(i);
                        const value = key === null ? null : localStorage.getItem(key);
                        if (key !== null && value !== null) local[key] = value;
                    }
                    const result = mergeSyncData(local, remapPlaylistScopedKeys(doArquivo, idMap));
                    for (const [key, value] of Object.entries(result.changed)) {
                        localStorage.setItem(key, value);
                    }
                    totalAdded += result.addedItems + result.adoptedKeys;

                    // OpenSubtitles creds: adopt from the other machine only when
                    // we have none (same adopt-if-absent policy as scalar keys).
                    const remoteOs = sanitizeBackupOpenSubtitles((parsed as { openSubtitles?: unknown }).openSubtitles);
                    if (remoteOs) {
                        const localOs = await exportOpenSubtitlesForBackup();
                        if (!localOs) {
                            await window.ipcRenderer.invoke('opensubtitles:set-config', remoteOs).catch(() => undefined);
                        }
                    }
                } catch { /* skip corrupted remote file */ }
            }

            setMaquinasComOutraSenha(comOutraSenha);

            const merged = collectBackup(await exportPlaylistsForBackup(), await exportOpenSubtitlesForBackup());
            try {
                // Pergunta ao main ANTES de cifrar (600 mil iterações): se nada mudou, não gasta a cifra.
                const contentKey = await chaveDoConteudo(merged, !!payload?.password);
                const previa = await window.ipcRenderer.invoke('sync:save', { contentKey, epoch: payload?.epoch }) as { success?: boolean; precisa?: boolean } | undefined;
                if (previa?.success && previa.precisa) {
                    const arquivo = await prepararArquivoDaSync(merged, payload?.password);
                    await window.ipcRenderer.invoke('sync:save', { ...arquivo, epoch: payload?.epoch })
                        .catch(() => undefined);
                }
            } catch { /* cifra indisponível: não grava neste ciclo */ }

            if (totalAdded > 0) {
                window.dispatchEvent(new CustomEvent('neostream:sync-applied', { detail: { added: totalAdded } }));
            }
        })();
    });
}
// Annual Wrapped invite: once per December, if there's enough watch data.
if (typeof window !== 'undefined') {
    void import('./services/wrappedAnnual').then(({ wrappedAnnualService }) => {
        const payload = wrappedAnnualService.maybeNotify();
        if (payload) {
            void import('./services/episodeNotificationService').then(({ appNotificationService }) => {
                appNotificationService.addNotification({
                    type: 'wrapped_annual',
                    title: payload.title,
                    message: payload.message,
                });
            });
        }
    });
}

// Weekly usage summary: first boot of each week → native + in-app notification.
if (typeof window !== 'undefined') {
    void import('./services/weeklySummary').then(({ weeklySummaryService }) => {
        const payload = weeklySummaryService.maybeNotify();
        if (payload) {
            try {
                void window.ipcRenderer?.invoke('notify:show', { title: payload.title, body: payload.body })
                    .catch(() => undefined);
            } catch { /* preload antigo sem o canal */ }
            void import('./services/episodeNotificationService').then(({ appNotificationService }) => {
                appNotificationService.addNotification({
                    type: 'weekly_summary',
                    title: payload.title,
                    message: payload.body,
                });
            });
        }
    });
}

// TV mode scale/focus (Settings -> Aparencia).
tvModeService.apply();

function App() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [profileSelected, setProfileSelected] = useState(false);

  // Couch mode: navigate the whole app with a gamepad (D-pad/A/B/LB/RB).
  useGamepadNavigation();

  useEffect(() => {
    // Force refresh content by clearing cache timestamp
    localStorage.removeItem('contentLastFetch');

    // Best-effort sweep of expired certification cache (30-day TTL).
    void import('./services/indexedDBCache').then(({ indexedDBCache }) =>
      indexedDBCache.cleanupExpired()
    );

    // Best-effort sweep of unbounded localStorage keys (self-throttled to 24h).
    void import('./services/storageCleanup').then(({ runStorageCleanup }) =>
      runStorageCleanup()
    );

    // Weekly background refresh of the EPG fallback mappings from the repo
    // (applies on the next boot; static maps are the fallback if it fails).
    void import('./services/epgMappingsService').then(({ refreshFromRemote }) =>
      refreshFromRemote()
    );

    const boot = async () => {
      // Resolve the active playlist id FIRST so per-(profile,playlist) scoping
      // and the per-profile→per-playlist migrations below run with a known id
      // (a playlist switch reloads the app, so this re-runs each boot).
      await activePlaylistService.init();

      // Initialize profile service (migrate old data if needed)
      profileService.initialize();
      // O main precisa saber do perfil antes de a tela montar (download de
      // gravação pelo celular responde "não existe" até ser avisado).
      espelharPerfilNoMain();

      // One-time: split the legacy global movie-progress key into per-profile
      // keys (no-op once migrated). Runs after profiles exist.
      movieProgressService.migrateLegacyGlobalProgress();

      // 👶 Auto-kids por horário: dentro da janela, o boot cai direto no
      // primeiro perfil infantil (configurado no Controle Parental).
      entrarNoInfantilPorHorario();

      // Check if there's an active profile
      const activeProfile = profileService.getActiveProfile();
      setProfileSelected(!!activeProfile);
      // 👶 UI kids: perfil infantil ativa o visual lúdico (data-kids + CSS).
      document.documentElement.setAttribute('data-kids', activeProfile?.isKids ? '1' : '0');

      // Then check auth
      try {
        const result = await window.ipcRenderer.invoke('auth:check');
        setIsAuthenticated(result.authenticated);
      } catch (error) {
        console.error('Failed to check auth:', error);
        setIsAuthenticated(false);
      } finally {
        setLoading(false);
      }
    };

    void boot();
  }, []);

  const handleProfileSelected = () => {
    setProfileSelected(true);
    document.documentElement.setAttribute('data-kids', profileService.getActiveProfile()?.isKids ? '1' : '0');
    // Force navigation to dashboard after profile selection
    window.location.hash = '#/dashboard';
  };

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center" style={{ backgroundColor: '#0c0c0cff' }}>
        <div className="text-white text-xl">Carregando...</div>
      </div>
    );
  }

  // If authenticated but no profile selected, show ProfileSelector
  if (isAuthenticated && !profileSelected) {
    return <ProfileSelector onProfileSelected={handleProfileSelected} />;
  }

  return (
    <MiniPlayerProvider>
      <CustomTitleBar />
      <UpdateNotification />
      <PostUpdateChangelog />
      <HashRouter>
        <ProgramReminderBridge />
        <WindowShownBridge />
        <WebRemoteBridge />
        <DvrNotifyBridge />
        <GlobalCastIndicator />
        <EpisodeToastWithNavigation />
        <ReminderAutoTuneToast />
        <EnderecoReservaToast />
        <Suspense fallback={<PageLoader />}>
          <Routes>
            <Route path="/welcome" element={<RouteBoundary name="Welcome"><Welcome /></RouteBoundary>} />
            <Route path="/pip" element={<RouteBoundary name="PiP"><PipWindow /></RouteBoundary>} />
            <Route path="/multiview" element={<RouteBoundary name="MultiViewWindow"><MultiViewWindow /></RouteBoundary>} />
            <Route path="/login" element={<RouteBoundary name="Login"><Login /></RouteBoundary>} />
            <Route
              path="/dashboard"
              element={isAuthenticated ? <Dashboard /> : <Navigate to="/login" replace />}
            >
              <Route index element={<Navigate to="home" replace />} />
              <Route path="home" element={<RouteBoundary name="Home"><Home /></RouteBoundary>} />
              <Route path="live" element={<RouteBoundary name="LiveTV"><LiveTV /></RouteBoundary>} />
              <Route path="guide" element={<RouteBoundary name="EpgGuide"><EpgGuide /></RouteBoundary>} />
              <Route path="vod" element={<RouteBoundary name="VOD"><VOD /></RouteBoundary>} />
              <Route path="series" element={<RouteBoundary name="Series"><Series /></RouteBoundary>} />
              {/* 📚 Item 27: Ver depois + Favoritos viraram "Minha lista" (abas).
                  As duas rotas antigas continuam valendo (link salvo, atalho do
                  usuário), mas precisam dizer QUAL aba abrir: sem o ?tab= elas
                  caíam na aba que estivesse salva, e o link de Ver depois abria
                  Favoritos. */}
              <Route path="my-list" element={<RouteBoundary name="MyList"><MyList /></RouteBoundary>} />
              <Route path="watch-later" element={<Navigate to="/dashboard/my-list?tab=watchLater" replace />} />
              <Route path="favorites" element={<Navigate to="/dashboard/my-list?tab=favorites" replace />} />
              {/* 🔒 Downloads não existe no perfil infantil: a rota é a guarda de
                  TODOS os caminhos que levam até ela. */}
              <Route path="downloads" element={<SoParaAdultos><RouteBoundary name="Downloads"><Downloads /></RouteBoundary></SoParaAdultos>} />
              <Route path="history" element={<RouteBoundary name="History"><History /></RouteBoundary>} />
              <Route path="settings" element={<RouteBoundary name="Settings"><Settings /></RouteBoundary>} />
            </Route>
            <Route
              path="/"
              element={isAuthenticated ? <Navigate to="/dashboard" /> : <Navigate to="/welcome" />}
            />
          </Routes>
        </Suspense>
      </HashRouter>
    </MiniPlayerProvider>
  );
}

export default App;
