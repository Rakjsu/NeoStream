import { useEffect, useRef, useState } from 'react';
import { useLanguage } from '../../services/languageService';
import { getTmdbApiKey, setTmdbApiKey, validateTmdbApiKey } from '../../services/tmdbKey';
import { disconnectTrakt, fetchTraktProfile, getTraktCreds, isTraktConnected, pollDeviceToken, setTraktCreds, startDeviceAuth, type TraktCreds } from '../../services/traktService';
import { runTraktBackfill } from '../../services/traktBackfillService';

interface OsConfig { apiKey: string; username: string; password: string }

/**
 * Settings > APIs: the user's own TMDB API key.
 *
 * The app no longer ships a bundled key — metadata (covers, plots, ratings,
 * trailers, parental certification, recommendation genres) only works after
 * the user pastes their own free key from themoviedb.org. New playlists
 * redirect here (onboarding) while no key is configured.
 */
export function ApiKeysSection({ onboarding = false }: { onboarding?: boolean }) {
    const { t } = useLanguage();

    const [key, setKey] = useState(() => getTmdbApiKey());
    const [configured, setConfigured] = useState(() => getTmdbApiKey().length > 0);
    const [testing, setTesting] = useState(false);
    const [feedback, setFeedback] = useState<'idle' | 'saved' | 'ok' | 'fail'>('idle');

    const handleSave = () => {
        setTmdbApiKey(key);
        setConfigured(getTmdbApiKey().length > 0);
        setFeedback('saved');
    };

    const handleTest = async () => {
        setTesting(true);
        setFeedback('idle');
        const ok = await validateTmdbApiKey(key);
        setTesting(false);
        setFeedback(ok ? 'ok' : 'fail');
        // Uma chave que a TMDB aceitou merece ser salva junto.
        if (ok) {
            setTmdbApiKey(key);
            setConfigured(true);
        }
    };

    const openTmdbSite = () => {
        void window.ipcRenderer.invoke('shell:open-external', { url: 'https://www.themoviedb.org/settings/api' });
    };

    // OpenSubtitles (busca de legendas online) — credenciais guardadas no main
    // (electron-store); opcional, o player funciona sem.
    const [os, setOs] = useState<OsConfig>({ apiKey: '', username: '', password: '' });
    const [osConfigured, setOsConfigured] = useState(false);
    const [osTesting, setOsTesting] = useState(false);
    const [osFeedback, setOsFeedback] = useState<'idle' | 'saved' | 'ok' | 'fail'>('idle');

    useEffect(() => {
        void (async () => {
            const cfg = await window.ipcRenderer.invoke('opensubtitles:get-config').catch(() => null) as
                ({ success: boolean } & OsConfig) | null;
            if (cfg?.success) {
                setOs({ apiKey: cfg.apiKey, username: cfg.username, password: cfg.password });
                setOsConfigured(!!cfg.apiKey);
            }
        })();
    }, []);

    const handleOsSave = async () => {
        await window.ipcRenderer.invoke('opensubtitles:set-config', os).catch(() => null);
        setOsConfigured(!!os.apiKey.trim());
        setOsFeedback('saved');
    };

    // O proxy do main lê as credenciais do store, então o teste salva o que
    // está no formulário e tenta o /login de verdade na OpenSubtitles.
    const handleOsTest = async () => {
        setOsTesting(true);
        setOsFeedback('idle');
        await window.ipcRenderer.invoke('opensubtitles:set-config', os).catch(() => null);
        setOsConfigured(!!os.apiKey.trim());
        const res = await window.ipcRenderer.invoke('opensubtitles:request', { endpoint: '/login', method: 'POST' })
            .catch(() => null) as { success: boolean; data?: { token?: string } } | null;
        setOsTesting(false);
        setOsFeedback(res?.success && res.data?.token ? 'ok' : 'fail');
    };

    const openOsSite = () => {
        void window.ipcRenderer.invoke('shell:open-external', { url: 'https://www.opensubtitles.com/consumers' });
    };

    // Trakt.tv (device code) — credenciais próprias no localStorage; conectar
    // abre trakt.tv/activate e fica perguntando até o usuário autorizar lá.
    const [trakt, setTrakt] = useState<TraktCreds>(() => getTraktCreds());
    const [traktOn, setTraktOn] = useState(() => isTraktConnected());
    const [traktUser, setTraktUser] = useState('');
    const [backfillMsg, setBackfillMsg] = useState<'idle' | 'running' | 'done' | 'partial'>('idle');
    const [traktCode, setTraktCode] = useState('');
    const [traktMsg, setTraktMsg] = useState<'idle' | 'saved' | 'fail'>('idle');

    useEffect(() => {
        if (traktOn) void fetchTraktProfile().then(setTraktUser);
    }, [traktOn]);

    const handleTraktSave = () => {
        setTraktCreds(trakt);
        setTraktMsg('saved');
    };

    // 🎬 Envia o histórico local (pré-conexão) pro Trakt; re-executável.
    const handleTraktBackfill = async () => {
        setBackfillMsg('running');
        const report = await runTraktBackfill(true).catch(() => null);
        if (!report) { setBackfillMsg('idle'); return; }
        setBackfillMsg(report.complete ? 'done' : 'partial');
    };

    // Pergunta de tempos em tempos se o usuario ja autorizou no site. O timer
    // fica numa ref para poder ser cancelado ao sair da tela, ao reconectar ou
    // pelo botao Cancelar; sem isso a consulta seguia viva depois de sair.
    const traktTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const traktRunRef = useRef(0);

    const stopTraktPolling = () => {
        traktRunRef.current += 1;
        if (traktTimerRef.current) { clearTimeout(traktTimerRef.current); traktTimerRef.current = null; }
    };

    useEffect(() => () => { stopTraktPolling(); }, []);

    const handleTraktCancel = () => {
        stopTraktPolling();
        setTraktCode('');
    };

    const handleTraktConnect = async () => {
        stopTraktPolling();
        const run = traktRunRef.current;
        setTraktCreds(trakt);
        setTraktMsg('idle');
        const auth = await startDeviceAuth();
        if (run !== traktRunRef.current) return;
        if (!auth) { setTraktMsg('fail'); return; }
        setTraktCode(auth.userCode);
        void window.ipcRenderer.invoke('shell:open-external', { url: auth.verificationUrl });
        const deadline = Date.now() + auth.expiresIn * 1000;
        const schedule = () => {
            traktTimerRef.current = setTimeout(() => { void tick(); }, auth.intervalSec * 1000);
        };
        const tick = async () => {
            traktTimerRef.current = null;
            if (run !== traktRunRef.current) return;
            if (Date.now() > deadline) { setTraktCode(''); return; }
            const result = await pollDeviceToken(auth.deviceCode);
            if (run !== traktRunRef.current) return;
            if (result === 'ok') {
                setTraktCode('');
                setTraktOn(true);
                // Backfill automático: manda o que já foi assistido neste PC.
                void handleTraktBackfill();
                return;
            }
            if (result === 'error') { setTraktCode(''); setTraktMsg('fail'); return; }
            schedule();
        };
        schedule();
    };

    const osSteps = [1, 2, 3].map(n => t('apiKeys', `osStep${n}`));

    const steps = [1, 2, 3, 4].map(n => t('apiKeys', `step${n}`));

    return (
        <div className="section-card">
            <style>{apiKeysStyles}</style>
            <div className="section-header">
                <div className="section-icon" style={{ background: 'linear-gradient(135deg, #ca8a04, #eab308)' }}>🔑</div>
                <div>
                    <h2>{t('apiKeys', 'title')}</h2>
                    <p>{t('apiKeys', 'description')}</p>
                </div>
            </div>

            {onboarding && !configured && (
                <div className="apikeys-onboarding">
                    <strong>🎉 {t('apiKeys', 'onboardingTitle')}</strong>
                    <p>{t('apiKeys', 'onboardingText')}</p>
                </div>
            )}

            <div className="settings-group">
                <div className="setting-item">
                    <div className="setting-info">
                        <label>🎬 TMDB (The Movie Database)</label>
                        <p>{t('apiKeys', 'whyText')}</p>
                    </div>
                    <span className={`apikeys-status ${configured ? 'ok' : 'missing'}`}>
                        {configured ? `✓ ${t('apiKeys', 'statusConfigured')}` : `○ ${t('apiKeys', 'statusMissing')}`}
                    </span>
                </div>

                <div className="apikeys-form">
                    <label className="apikeys-label" htmlFor="tmdb-key">{t('apiKeys', 'keyLabel')}</label>
                    <input
                        id="tmdb-key"
                        className="apikeys-input"
                        type="text"
                        value={key}
                        placeholder={t('apiKeys', 'keyPlaceholder')}
                        autoComplete="off"
                        spellCheck={false}
                        onChange={(e) => { setKey(e.target.value); setFeedback('idle'); }}
                    />
                    <div className="apikeys-actions">
                        <button className="apikeys-btn primary" onClick={handleSave}>
                            {t('apiKeys', 'save')}
                        </button>
                        <button className="apikeys-btn" onClick={() => { void handleTest(); }} disabled={testing || !key.trim()}>
                            {testing ? t('apiKeys', 'testing') : t('apiKeys', 'test')}
                        </button>
                        {feedback === 'saved' && <span className="apikeys-feedback ok">✓ {t('apiKeys', 'saved')}</span>}
                        {feedback === 'ok' && <span className="apikeys-feedback ok">✓ {t('apiKeys', 'testOk')}</span>}
                        {feedback === 'fail' && <span className="apikeys-feedback err">✗ {t('apiKeys', 'testFail')}</span>}
                    </div>
                </div>

                <div className="apikeys-how">
                    <h3>{t('apiKeys', 'howTitle')}</h3>
                    <ol>
                        {steps.map((step, i) => <li key={i}>{step}</li>)}
                    </ol>
                    <button className="apikeys-btn primary" onClick={openTmdbSite}>
                        🌐 {t('apiKeys', 'openSite')}
                    </button>
                </div>

                <div className="setting-item" style={{ marginTop: 18 }}>
                    <div className="setting-info">
                        <label>💬 OpenSubtitles</label>
                        <p>{t('apiKeys', 'osWhyText')}</p>
                    </div>
                    <span className={`apikeys-status ${osConfigured ? 'ok' : 'missing'}`}>
                        {osConfigured ? `✓ ${t('apiKeys', 'statusConfigured')}` : `○ ${t('apiKeys', 'osStatusOptional')}`}
                    </span>
                </div>

                <div className="apikeys-form">
                    <label className="apikeys-label" htmlFor="os-key">{t('apiKeys', 'osKeyLabel')}</label>
                    <input
                        id="os-key" className="apikeys-input" type="text" value={os.apiKey}
                        placeholder={t('apiKeys', 'keyPlaceholder')} autoComplete="off" spellCheck={false}
                        onChange={(e) => { setOs({ ...os, apiKey: e.target.value }); setOsFeedback('idle'); }}
                    />
                    <label className="apikeys-label" htmlFor="os-user" style={{ marginTop: 10 }}>{t('apiKeys', 'osUserLabel')}</label>
                    <input
                        id="os-user" className="apikeys-input" type="text" value={os.username}
                        autoComplete="off" spellCheck={false}
                        onChange={(e) => { setOs({ ...os, username: e.target.value }); setOsFeedback('idle'); }}
                    />
                    <label className="apikeys-label" htmlFor="os-pass" style={{ marginTop: 10 }}>{t('apiKeys', 'osPassLabel')}</label>
                    <input
                        id="os-pass" className="apikeys-input" type="password" value={os.password}
                        autoComplete="off"
                        onChange={(e) => { setOs({ ...os, password: e.target.value }); setOsFeedback('idle'); }}
                    />
                    <div className="apikeys-actions">
                        <button className="apikeys-btn primary" onClick={() => { void handleOsSave(); }}>
                            {t('apiKeys', 'save')}
                        </button>
                        <button className="apikeys-btn" onClick={() => { void handleOsTest(); }} disabled={osTesting || !os.apiKey.trim()}>
                            {osTesting ? t('apiKeys', 'testing') : t('apiKeys', 'osTest')}
                        </button>
                        {osFeedback === 'saved' && <span className="apikeys-feedback ok">✓ {t('apiKeys', 'saved')}</span>}
                        {osFeedback === 'ok' && <span className="apikeys-feedback ok">✓ {t('apiKeys', 'osTestOk')}</span>}
                        {osFeedback === 'fail' && <span className="apikeys-feedback err">✗ {t('apiKeys', 'osTestFail')}</span>}
                    </div>
                </div>

                <div className="apikeys-how">
                    <h3>{t('apiKeys', 'osHowTitle')}</h3>
                    <ol>
                        {osSteps.map((step, i) => <li key={i}>{step}</li>)}
                    </ol>
                    <button className="apikeys-btn primary" onClick={openOsSite}>
                        🌐 {t('apiKeys', 'osOpenSite')}
                    </button>
                </div>

                <div className="setting-item" style={{ marginTop: 18 }}>
                    <div className="setting-info">
                        <label>🎬 Trakt.tv</label>
                        <p>{t('apiKeys', 'traktWhyText')}</p>
                    </div>
                    <span className={`apikeys-status ${traktOn ? 'ok' : 'missing'}`}>
                        {traktOn
                            ? `✓ ${t('apiKeys', 'traktConnected')}${traktUser ? ` @${traktUser}` : ''}`
                            : `○ ${t('apiKeys', 'osStatusOptional')}`}
                    </span>
                </div>

                <div className="apikeys-form">
                    <label className="apikeys-label" htmlFor="trakt-id">Client ID</label>
                    <input
                        id="trakt-id" className="apikeys-input" type="text" value={trakt.clientId}
                        autoComplete="off" spellCheck={false}
                        onChange={(e) => { setTrakt({ ...trakt, clientId: e.target.value }); setTraktMsg('idle'); }}
                    />
                    <label className="apikeys-label" htmlFor="trakt-secret" style={{ marginTop: 10 }}>Client Secret</label>
                    <input
                        id="trakt-secret" className="apikeys-input" type="password" value={trakt.clientSecret}
                        autoComplete="off"
                        onChange={(e) => { setTrakt({ ...trakt, clientSecret: e.target.value }); setTraktMsg('idle'); }}
                    />
                    <div className="apikeys-actions">
                        <button className="apikeys-btn primary" onClick={handleTraktSave}>{t('apiKeys', 'save')}</button>
                        {traktOn ? (
                            <>
                                <button
                                    className="apikeys-btn"
                                    onClick={() => { void handleTraktBackfill(); }}
                                    disabled={backfillMsg === 'running'}
                                >
                                    {backfillMsg === 'running' ? t('apiKeys', 'traktBackfillRunning') : t('apiKeys', 'traktBackfillBtn')}
                                </button>
                                <button className="apikeys-btn" onClick={() => { disconnectTrakt(); setTraktOn(false); setTraktUser(''); }}>
                                    {t('apiKeys', 'traktDisconnect')}
                                </button>
                            </>
                        ) : (
                            <button
                                className="apikeys-btn"
                                onClick={() => { void handleTraktConnect(); }}
                                disabled={!!traktCode || !trakt.clientId.trim() || !trakt.clientSecret.trim()}
                            >
                                {traktCode ? `${t('apiKeys', 'traktWaiting')} ${traktCode}` : t('apiKeys', 'traktConnect')}
                            </button>
                        )}
                        {!traktOn && traktCode && (
                            <button className="apikeys-btn" onClick={handleTraktCancel}>
                                {t('apiKeys', 'traktCancel')}
                            </button>
                        )}
                        {traktMsg === 'saved' && <span className="apikeys-feedback ok">✓ {t('apiKeys', 'saved')}</span>}
                        {traktMsg === 'fail' && <span className="apikeys-feedback err">✗ {t('apiKeys', 'traktFail')}</span>}
                        {backfillMsg === 'done' && <span className="apikeys-feedback ok">✓ {t('apiKeys', 'traktBackfillDone')}</span>}
                        {backfillMsg === 'partial' && <span className="apikeys-feedback ok">✓ {t('apiKeys', 'traktBackfillPartial')}</span>}
                    </div>
                    <p className="apikeys-label" style={{ marginTop: 10 }}>{t('apiKeys', 'traktHint')}</p>
                </div>

                <div className="certificate-warning">
                    🔒 {t('apiKeys', 'privacyNote')}
                </div>
            </div>
        </div>
    );
}

const apiKeysStyles = `
.apikeys-onboarding {
    background: linear-gradient(135deg, rgba(202,138,4,.18), rgba(234,179,8,.08));
    border: 1px solid rgba(234,179,8,.4);
    border-radius: 12px;
    padding: 14px 18px;
    margin-bottom: 18px;
}
.apikeys-onboarding p { margin: 6px 0 0; color: rgba(255,255,255,.75); font-size: 14px; }
.apikeys-status { flex: none; font-size: 13px; font-weight: 600; white-space: nowrap; }
.apikeys-status.ok { color: #34d399; }
.apikeys-status.missing { color: #fbbf24; }
.apikeys-form { padding: 14px 4px; }
.apikeys-label { display: block; font-size: 13px; color: rgba(255,255,255,.6); margin-bottom: 8px; }
.apikeys-input {
    width: 100%; max-width: 520px; padding: 12px 14px; border-radius: 10px;
    border: 1px solid rgba(255,255,255,.15); background: rgba(255,255,255,.06);
    color: #fff; font-size: 14px; font-family: monospace; letter-spacing: .5px;
}
.apikeys-actions { display: flex; align-items: center; gap: 10px; margin-top: 12px; flex-wrap: wrap; }
.apikeys-btn {
    padding: 10px 18px; border-radius: 10px; border: 1px solid rgba(255,255,255,.15);
    background: rgba(255,255,255,.08); color: #fff; font-size: 14px; font-weight: 600; cursor: pointer;
}
.apikeys-btn.primary { background: linear-gradient(135deg, #ca8a04, #eab308); border-color: transparent; color: #1c1917; }
.apikeys-btn:disabled { opacity: .5; cursor: default; }
.apikeys-feedback { font-size: 13px; font-weight: 600; }
.apikeys-feedback.ok { color: #34d399; }
.apikeys-feedback.err { color: #fca5a5; }
.apikeys-how { padding: 8px 4px 14px; }
.apikeys-how h3 { font-size: 15px; margin: 8px 0; }
.apikeys-how ol { margin: 0 0 14px; padding-left: 22px; color: rgba(255,255,255,.75); font-size: 14px; line-height: 1.9; }
`;
