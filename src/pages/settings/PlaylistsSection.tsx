import { useEffect, useState } from 'react';
import { useLanguage } from '../../services/languageService';
import { playlistService, type PlaylistSummary } from '../../services/playlistService';
import { textoDoErroDeLogin } from '../../services/xtreamLoginError';
import { ehSoEnderecoDeServidor } from '../../utils/enderecoDeServidor';
import { parseMobileBackupAccounts } from '../../services/crossBackup';
import { qrToSvg } from '../../utils/qrEncoder';
import { lerMaxConexoes } from '../../utils/providerConnections';
import { avisarReservaForaDoAr } from '../../services/avisoDaReserva';

/**
 * Settings > Playlists: list saved playlists, add a new one, edit, switch
 * between them and remove. Switching/adding (and editing the active one's
 * credentials) reloads the renderer into the dashboard so every page
 * refetches from the new provider.
 */
export function PlaylistsSection() {
    const { t } = useLanguage();

    const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
    const [loading, setLoading] = useState(true);
    const [busyId, setBusyId] = useState<string | null>(null);
    // ✏️ Renomear: passa pelo `playlistService` como switch/remove/update —
    // a superfície IPC das playlists mora num arquivo só.
    const [renamingId, setRenamingId] = useState<string | null>(null);
    const [renameDraft, setRenameDraft] = useState('');

    const commitRename = async (id: string, nomeAtual: string) => {
        const nome = renameDraft.trim();
        setRenamingId(null);
        if (!nome || nome === nomeAtual) return;
        const res = await playlistService.rename(id, nome)
            .catch(() => ({ success: false }));
        if (res?.success) await refresh();
        else setError(t('playlists', 'renameFailed'));
    };

    const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
    const [error, setError] = useState('');

    // Add form
    const [showAddForm, setShowAddForm] = useState(false);
    const [adding, setAdding] = useState(false);
    const [form, setForm] = useState({ name: '', url: '', username: '', password: '', mac: '', reserveUrl: '' });
    const [addType, setAddType] = useState<'xtream' | 'm3u' | 'stalker'>('xtream');
    // ✏️ Editar: o MESMO formulário de adicionar, pré-preenchido. A gravação é
    // por id no main (`playlists:update`) — favoritos e progresso são guardados
    // por id de playlist, e "remover + adicionar de novo" os perdia.
    const [editingId, setEditingId] = useState<string | null>(null);

    // 🔗 Ecossistema: QR pro celular + importação do backup do mobile
    const [showQr, setShowQr] = useState(false);
    // O QR carrega um token de uso único (não mais o PIN permanente): abrir
    // este painel é o que libera a exportação das contas no controle web.
    const [setupHandoff, setSetupHandoff] = useState<{ url: string; token: string } | null>(null);
    // 🔌 Quantas conexões o provedor da lista ATIVA aceita. Vinha no
    // `user_info` de todo login e ia só pro log — e é a informação que explica
    // metade das reclamações de "o download morreu sozinho" (a maioria dos
    // planos vende UMA conexão).
    const [conexoesDoProvedor, setConexoesDoProvedor] = useState<number | null>(null);
    const [importingMobile, setImportingMobile] = useState(false);
    const [importMsg, setImportMsg] = useState('');
    // 🔒 Backup do celular protegido por senha: o texto cifrado fica aqui
    // enquanto a tela pede a senha. Antes disto o import simplesmente parava e
    // mandava o usuário reexportar sem senha no celular — sendo que o celular
    // EXIGE senha quando o backup leva conta de provedor, que é justamente o
    // que este import quer.
    const [backupCifrado, setBackupCifrado] = useState<string | null>(null);
    const [senhaBackup, setSenhaBackup] = useState('');
    const [decifrando, setDecifrando] = useState(false);

    const refresh = async () => {
        setLoading(true);
        try {
            setPlaylists(await playlistService.list());
        } catch (err) {
            console.error('Failed to list playlists:', err);
        } finally {
            setLoading(false);
        }
    };

    // O `user_info` da lista ativa (o mesmo canal com cache/TTL que o banner de
    // expiração da Home usa — sem tráfego novo pro provedor). Só a ativa: é
    // dela que temos as credenciais em mãos.
    useEffect(() => {
        let vivo = true;
        void (async () => {
            try {
                const status = await window.ipcRenderer.invoke('auth:refresh-user-info') as
                    { success?: boolean; user?: unknown };
                if (vivo && status?.success) setConexoesDoProvedor(lerMaxConexoes(status.user));
            } catch { /* provedor fora do ar: o card fica sem o dado */ }
        })();
        return () => { vivo = false; };
    }, []);

    useEffect(() => {
        // Deferred: refresh flips loading state synchronously on entry.
        queueMicrotask(() => { void refresh(); });
    }, []);

    useEffect(() => {
        if (!showQr) return;
        let cancelled = false;
        window.ipcRenderer.invoke('web-remote:arm-setup')
            .then((res: { success?: boolean; url?: string | null; token?: string }) => {
                if (cancelled) return;
                setSetupHandoff(res?.success && res.url && res.token ? { url: res.url, token: res.token } : null);
            })
            .catch(() => {
                if (!cancelled) setSetupHandoff(null);
            });
        return () => { cancelled = true; };
    }, [showQr]);

    const hostOf = (url: string) => {
        try {
            return new URL(url).host;
        } catch {
            return url;
        }
    };

    const handleSwitch = async (id: string) => {
        setError('');
        setBusyId(id);
        try {
            const result = await playlistService.switchTo(id);
            if (result.success) {
                playlistService.reloadIntoDashboard();
            } else {
                setError(result.error || t('playlists', 'switchError'));
            }
        } catch {
            setError(t('playlists', 'switchError'));
        } finally {
            setBusyId(null);
        }
    };

    const handleRemove = async (id: string) => {
        if (confirmRemoveId !== id) {
            setConfirmRemoveId(id);
            return;
        }
        setConfirmRemoveId(null);
        setError('');
        setBusyId(id);
        try {
            const wasActive = playlists.find(p => p.id === id)?.active === true;
            const result = await playlistService.remove(id);
            if (!result.success) {
                setError(result.error || t('playlists', 'removeError'));
                return;
            }
            if (wasActive) {
                // Active provider changed (fallback playlist or logged out):
                // restart the renderer so every page refetches.
                playlistService.reloadIntoDashboard();
                return;
            }
            await refresh();
        } catch {
            setError(t('playlists', 'removeError'));
        } finally {
            setBusyId(null);
        }
    };

    /** Parse + gravação, comum ao arquivo aberto e ao arquivo decifrado. */
    const importarContasDoBackup = async (json: string): Promise<void> => {
        const parsed = parseMobileBackupAccounts(json);
        if (parsed.error || parsed.accounts.length === 0) {
            setError(t('playlists', 'importMobileInvalid'));
            return;
        }
        const result = await window.ipcRenderer.invoke('playlists:import-mobile', { accounts: parsed.accounts }) as { success: boolean; imported?: number };
        if (result.success) {
            setImportMsg(t('playlists', 'importMobileDone').replace('{n}', String(result.imported ?? 0)));
            setBackupCifrado(null);
            setSenhaBackup('');
            await refresh();
        } else {
            setError(t('playlists', 'importMobileInvalid'));
        }
    };

    const handleImportMobile = async () => {
        setError('');
        setImportMsg('');
        setBackupCifrado(null);
        setSenhaBackup('');
        setImportingMobile(true);
        try {
            const file = await window.ipcRenderer.invoke('backup:load-file') as { success: boolean; canceled?: boolean; json?: string };
            if (!file.success || !file.json) return;
            if (parseMobileBackupAccounts(file.json).error === 'encrypted') {
                // Guarda o arquivo e pede a senha — o decifrar acontece no main
                // (a cifra do celular usa MD5, que a Web Crypto não oferece).
                setBackupCifrado(file.json);
                return;
            }
            await importarContasDoBackup(file.json);
        } catch {
            setError(t('playlists', 'importMobileInvalid'));
        } finally {
            setImportingMobile(false);
        }
    };

    const handleDecifrarBackup = async () => {
        if (!backupCifrado || !senhaBackup) return;
        setError('');
        setDecifrando(true);
        try {
            const res = await window.ipcRenderer.invoke('backup:decrypt-mobile', {
                text: backupCifrado,
                password: senhaBackup,
            }) as { ok?: boolean; json?: string };
            if (!res?.ok || !res.json) {
                // Senha errada e arquivo corrompido chegam iguais aqui: o
                // formato do celular (AES-CBC) não autentica a cifra, então
                // nem o main sabe distinguir os dois.
                setError(t('playlists', 'importMobileWrongPassword'));
                return;
            }
            await importarContasDoBackup(res.json);
        } catch {
            setError(t('playlists', 'importMobileInvalid'));
        } finally {
            setDecifrando(false);
        }
    };

    /**
     * Abrir a lista de um arquivo do computador. Sai do fluxo do formulário de
     * propósito: o campo de URL é `required`, e aqui não há URL nenhuma.
     */
    const handleAddFromFile = async () => {
        setError('');
        setAdding(true);
        try {
            const result = await playlistService.addM3uFromFile({ name: form.name.trim() || undefined });
            if (result.success) {
                playlistService.reloadIntoDashboard(true);
            } else if (!result.canceled) {
                setError(result.error || t('playlists', 'addError'));
            }
        } finally {
            setAdding(false);
        }
    };

    const closeForm = () => {
        setShowAddForm(false);
        setEditingId(null);
        setForm({ name: '', url: '', username: '', password: '', mac: '', reserveUrl: '' });
    };

    const startEdit = (playlist: PlaylistSummary) => {
        setError('');
        setAddType(playlist.type);
        setForm({
            name: playlist.name,
            url: playlist.url,
            username: playlist.type === 'xtream' ? playlist.username : '',
            // A senha não chega ao renderer (de propósito): vazio = manter.
            password: '',
            mac: playlist.type === 'stalker' ? playlist.username : '',
            reserveUrl: playlist.type === 'xtream' ? playlist.reserveUrl ?? '' : ''
        });
        setEditingId(playlist.id);
        setShowAddForm(true);
    };

    /**
     * M3U de ARQUIVO não tem o que editar aqui: o main só lê caminho que a
     * pessoa escolheu no diálogo do sistema, nunca uma string do formulário.
     * Trocar o arquivo é "Abrir arquivo…" de novo; renomear inline continua.
     */
    const podeEditar = (playlist: PlaylistSummary) =>
        playlist.type !== 'm3u' || /^https?:\/\//i.test(playlist.url);

    // A mesma frase da tela de login, no idioma do app. Aparecia o erro cru do
    // pedido ("HTTP 404: Not Found", "getaddrinfo ENOTFOUND …").
    const textoDaFalha = (erro: string | undefined, reserva: string) =>
        (erro ? textoDoErroDeLogin(erro, t, erro) : reserva);

    const handleEdit = async (id: string) => {
        setError('');
        setAdding(true);
        try {
            const result = await playlistService.update(id, addType === 'm3u'
                ? { name: form.name.trim(), url: form.url.trim() }
                : addType === 'stalker'
                    ? { name: form.name.trim(), url: form.url.trim(), mac: form.mac.trim() }
                    : { name: form.name.trim(), url: form.url.trim(), username: form.username.trim(), password: form.password, reserveUrl: form.reserveUrl.trim() });
            if (!result.success) {
                setError(result.reserveInvalid ? t('playlists', 'reserveInvalid') : textoDaFalha(result.error, t('playlists', 'editError')));
                return;
            }
            if (result.reserveWarning) avisarReservaForaDoAr();
            if (result.reloadRequired) {
                // A ativa trocou de credencial: todo o app refaz o catálogo.
                // Sem o convite da TMDB — a lista não é nova.
                playlistService.reloadIntoDashboard(false);
                return;
            }
            closeForm();
            await refresh();
        } catch {
            setError(t('playlists', 'editError'));
        } finally {
            setAdding(false);
        }
    };

    const handleAdd = async (e: React.FormEvent) => {
        e.preventDefault();
        if (editingId) {
            await handleEdit(editingId);
            return;
        }
        setError('');
        setAdding(true);
        try {
            if (addType === 'm3u') {
                const m3uResult = await playlistService.addM3u({
                    name: form.name.trim() || undefined,
                    url: form.url.trim()
                });
                if (m3uResult.success) {
                    playlistService.reloadIntoDashboard(true);
                } else {
                    setError(ehSoEnderecoDeServidor(form.url)
                        ? t('welcome', 'm3uIsServer').replace('{option}', () => 'Xtream Codes')
                        : textoDaFalha(m3uResult.error, t('playlists', 'addError')));
                }
                return;
            }
            if (addType === 'stalker') {
                const stalkerResult = await playlistService.addStalker({
                    name: form.name.trim() || undefined,
                    url: form.url.trim(),
                    mac: form.mac.trim()
                });
                if (stalkerResult.success) {
                    playlistService.reloadIntoDashboard(true);
                } else {
                    setError(textoDaFalha(stalkerResult.error, t('playlists', 'addError')));
                }
                return;
            }
            const result = await playlistService.add({
                name: form.name.trim() || undefined,
                url: form.url.trim(),
                username: form.username.trim(),
                password: form.password,
                ...(form.reserveUrl.trim() ? { reserveUrl: form.reserveUrl.trim() } : {})
            });
            if (result.success) {
                if (result.reserveWarning) avisarReservaForaDoAr();
                playlistService.reloadIntoDashboard(true);
            } else {
                setError(result.reserveInvalid ? t('playlists', 'reserveInvalid') : textoDaFalha(result.error, t('playlists', 'addError')));
            }
        } catch {
            setError(t('playlists', 'addError'));
        } finally {
            setAdding(false);
        }
    };

    return (
        <div className="section-card">
            <style>{playlistsStyles}</style>
            <div className="section-header">
                <div className="section-icon" style={{ background: 'linear-gradient(135deg, var(--ns-accent-dark), var(--ns-accent))' }}>📺</div>
                <div>
                    <h2>{t('playlists', 'title')}</h2>
                    <p>{t('playlists', 'description')}</p>
                </div>
            </div>

            {error && <div className="playlists-error">{error}</div>}

            <div className="settings-group">
                {loading ? (
                    <p className="playlists-empty">{t('common', 'loading')}</p>
                ) : playlists.length === 0 ? (
                    <p className="playlists-empty">{t('playlists', 'empty')}</p>
                ) : (
                    <div className="playlists-list">
                        {playlists.map((playlist) => (
                            <div key={playlist.id} className={`playlists-item ${playlist.active ? 'active' : ''}`}>
                                <div className="playlists-item-info">
                                    <div className="playlists-item-name">
                                        {renamingId === playlist.id ? (
                                            <input
                                                autoFocus
                                                value={renameDraft}
                                                onChange={(e) => setRenameDraft(e.target.value)}
                                                onBlur={() => void commitRename(playlist.id, playlist.name)}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter') e.currentTarget.blur();
                                                    // Esc desiste: sem isto, sair da edição exigiria
                                                    // apagar o texto de volta na mão.
                                                    if (e.key === 'Escape') { setRenamingId(null); }
                                                }}
                                                style={{ flex: 1, minWidth: 0, padding: '4px 8px', borderRadius: 6, border: '1px solid rgba(255,255,255,0.2)', background: 'rgba(0,0,0,0.3)', color: 'white', fontSize: 14 }}
                                            />
                                        ) : (
                                            <>
                                                {playlist.name}
                                                <button
                                                    className="playlists-btn"
                                                    title={t('playlists', 'rename')}
                                                    aria-label={t('playlists', 'rename')}
                                                    onClick={() => { setRenamingId(playlist.id); setRenameDraft(playlist.name); }}
                                                    style={{ padding: '2px 6px', fontSize: 12, opacity: 0.7 }}
                                                >
                                                    ✏️
                                                </button>
                                            </>
                                        )}
                                        {/* O badge fica FORA do ternário: entrar em modo de edição
                                            na playlist ativa não pode sumir com ele. */}
                                        {playlist.active && (
                                            <span className="playlists-badge">{t('playlists', 'activeBadge')}</span>
                                        )}
                                    </div>
                                    <div className="playlists-item-meta">
                                        {playlist.type === 'm3u'
                                            ? <>M3U · {hostOf(playlist.url)}</>
                                            : playlist.type === 'stalker'
                                                ? <>Stalker · {hostOf(playlist.url)} · {playlist.username}</>
                                                : <>{hostOf(playlist.url)} · {playlist.username}</>}
                                        {/* Só na ativa: o `user_info` que temos em mãos é o dela. */}
                                        {playlist.active && conexoesDoProvedor !== null && (
                                            <> · 🔌 {t('playlists', 'connections').replace('{n}', String(conexoesDoProvedor))}</>
                                        )}
                                    </div>
                                </div>
                                <div className="playlists-item-actions">
                                    {!playlist.active && (
                                        <button
                                            className="playlists-btn playlists-btn-primary"
                                            disabled={busyId !== null || renamingId !== null}
                                            onClick={() => handleSwitch(playlist.id)}
                                        >
                                            {busyId === playlist.id ? t('playlists', 'switching') : t('playlists', 'switch')}
                                        </button>
                                    )}
                                    {podeEditar(playlist) && (
                                        <button
                                            className="playlists-btn"
                                            disabled={busyId !== null || renamingId !== null}
                                            onClick={() => startEdit(playlist)}
                                        >
                                            {t('playlists', 'edit')}
                                        </button>
                                    )}
                                    <button
                                        className="playlists-btn playlists-btn-danger"
                                        disabled={busyId !== null || renamingId !== null}
                                        onClick={() => handleRemove(playlist.id)}
                                        onBlur={() => setConfirmRemoveId(null)}
                                    >
                                        {confirmRemoveId === playlist.id
                                            ? t('playlists', 'confirmRemove')
                                            : t('playlists', 'remove')}
                                    </button>
                                </div>
                            </div>
                        ))}
                    </div>
                )}

                {!showAddForm ? (
                    <button className="playlists-btn playlists-btn-add" onClick={() => setShowAddForm(true)}>
                        + {t('playlists', 'add')}
                    </button>
                ) : (
                    <form className="playlists-add-form" onSubmit={handleAdd}>
                        <h3>{editingId ? t('playlists', 'editTitle') : t('playlists', 'addTitle')}</h3>
                        {/* O tipo é da entrada: editar não troca Xtream por M3U. */}
                        {!editingId && <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
                            {(['xtream', 'm3u', 'stalker'] as const).map(kind => (
                                <button
                                    key={kind}
                                    type="button"
                                    onClick={() => setAddType(kind)}
                                    style={{
                                        flex: 1,
                                        padding: '9px 12px',
                                        borderRadius: 10,
                                        border: addType === kind ? '1px solid var(--ns-accent)' : '1px solid rgba(255,255,255,0.2)',
                                        background: addType === kind ? 'rgba(var(--ns-accent-rgb), 0.2)' : 'transparent',
                                        color: 'white',
                                        fontSize: 13,
                                        fontWeight: 600,
                                        cursor: 'pointer'
                                    }}
                                >
                                    {kind === 'xtream' ? 'Xtream Codes' : kind === 'm3u' ? 'M3U' : 'Stalker/MAC'}
                                </button>
                            ))}
                        </div>}
                        {editingId && (
                            <p style={{ color: 'rgba(255,255,255,0.5)', fontSize: 12, margin: '0 0 10px' }}>
                                {t('playlists', 'editHint')}
                            </p>
                        )}
                        {!editingId && addType === 'm3u' && (
                            <p style={{ color: 'rgba(255,255,255,0.5)', fontSize: 12, margin: '0 0 10px' }}>
                                {t('playlists', 'm3uHint')}
                            </p>
                        )}
                        {!editingId && addType === 'stalker' && (
                            <p style={{ color: 'rgba(255,255,255,0.5)', fontSize: 12, margin: '0 0 10px' }}>
                                {t('playlists', 'stalkerHint')}
                            </p>
                        )}
                        <input
                            type="text"
                            placeholder={t('playlists', 'namePlaceholder')}
                            value={form.name}
                            onChange={(e) => setForm({ ...form, name: e.target.value })}
                            disabled={adding}
                        />
                        <input
                            type="text"
                            required
                            placeholder="http://example.com:8080"
                            value={form.url}
                            onChange={(e) => setForm({ ...form, url: e.target.value })}
                            disabled={adding}
                        />
                        {addType === 'stalker' && (
                            <input
                                type="text"
                                required
                                placeholder="00:1A:79:XX:XX:XX"
                                value={form.mac}
                                onChange={(e) => setForm({ ...form, mac: e.target.value })}
                                disabled={adding}
                            />
                        )}
                        {addType === 'xtream' && (
                            <>
                                <input
                                    type="text"
                                    required
                                    placeholder={t('login', 'username')}
                                    value={form.username}
                                    onChange={(e) => setForm({ ...form, username: e.target.value })}
                                    disabled={adding}
                                />
                                <input
                                    type="password"
                                    required={!editingId}
                                    placeholder={editingId ? t('playlists', 'passwordKeepHint') : t('login', 'password')}
                                    value={form.password}
                                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                                    disabled={adding}
                                />
                                <input
                                    type="text"
                                    placeholder={t('playlists', 'reservePlaceholder')}
                                    aria-label={t('playlists', 'reservePlaceholder')}
                                    value={form.reserveUrl}
                                    onChange={(e) => setForm({ ...form, reserveUrl: e.target.value })}
                                    disabled={adding}
                                />
                                <p style={{ color: 'rgba(255,255,255,0.5)', fontSize: 12, margin: '0 0 10px' }}>
                                    {t('playlists', 'reserveHint')}
                                </p>
                            </>
                        )}
                        <div className="playlists-add-actions">
                            <button
                                type="button"
                                className="playlists-btn"
                                onClick={() => (editingId ? closeForm() : setShowAddForm(false))}
                                disabled={adding}
                            >
                                {t('common', 'close')}
                            </button>
                            {!editingId && addType === 'm3u' && (
                                <button
                                    type="button"
                                    className="playlists-btn"
                                    onClick={() => void handleAddFromFile()}
                                    disabled={adding}
                                >
                                    📂 {t('playlists', 'm3uFromFile')}
                                </button>
                            )}
                            <button type="submit" className="playlists-btn playlists-btn-primary" disabled={adding}>
                                {adding
                                    ? t('playlists', 'adding')
                                    : editingId ? t('playlists', 'saveEdit') : t('playlists', 'addConfirm')}
                            </button>
                        </div>
                    </form>
                )}

                {/* 🔗 Ecossistema: levar contas pro celular + importar backup do mobile */}
                <div style={{ display: 'flex', gap: 10, marginTop: 12, flexWrap: 'wrap' }}>
                    <button className="playlists-btn" onClick={() => setShowQr(v => !v)}>
                        📱 {t('playlists', 'toPhone')}
                    </button>
                    <button className="playlists-btn" onClick={handleImportMobile} disabled={importingMobile}>
                        📥 {importingMobile ? t('common', 'loading') : t('playlists', 'importMobile')}
                    </button>
                </div>
                {backupCifrado && (
                    <form
                        onSubmit={(e) => { e.preventDefault(); void handleDecifrarBackup(); }}
                        style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 10 }}
                    >
                        <label htmlFor="senha-backup-celular" style={{ color: 'rgba(255,255,255,0.75)', fontSize: 13 }}>
                            🔒 {t('playlists', 'importMobilePasswordLabel')}
                        </label>
                        <input
                            id="senha-backup-celular"
                            type="password"
                            autoFocus
                            value={senhaBackup}
                            onChange={(e) => setSenhaBackup(e.target.value)}
                            placeholder={t('playlists', 'importMobilePasswordHint')}
                            style={{
                                padding: '8px 12px', borderRadius: 8, minWidth: 220,
                                border: '1px solid rgba(255,255,255,0.2)',
                                background: 'rgba(255,255,255,0.06)', color: 'white', fontSize: 13,
                            }}
                        />
                        <button type="submit" className="playlists-btn playlists-btn-primary" disabled={decifrando || !senhaBackup}>
                            {decifrando ? t('common', 'loading') : t('playlists', 'importMobileUnlock')}
                        </button>
                        <button
                            type="button"
                            className="playlists-btn"
                            onClick={() => { setBackupCifrado(null); setSenhaBackup(''); setError(''); }}
                        >
                            {t('common', 'cancel')}
                        </button>
                    </form>
                )}
                {importMsg && (
                    <p style={{ color: '#34d399', fontSize: 13, margin: '10px 2px 0' }}>{importMsg}</p>
                )}
                {showQr && (() => {
                    // A URL do controle vem com barra no fim: concatenar direto
                    // gerava `//setup`, que o servidor não reconhece como rota.
                    const setupUrl = setupHandoff
                        ? `${setupHandoff.url.replace(/\/+$/, '')}/setup?t=${setupHandoff.token}`
                        : null;
                    let setupQr: string | null = null;
                    if (setupUrl) {
                        try { setupQr = qrToSvg(setupUrl, 4); } catch { setupQr = null; }
                    }
                    return (
                        <div style={{
                            marginTop: 12,
                            padding: 16,
                            borderRadius: 14,
                            background: 'rgba(255,255,255,0.04)',
                            border: '1px solid rgba(255,255,255,0.1)',
                            display: 'flex',
                            gap: 16,
                            alignItems: 'center'
                        }}>
                            {setupQr ? (
                                <>
                                    <div
                                        style={{ width: 132, height: 132, flexShrink: 0, borderRadius: 8, overflow: 'hidden' }}
                                        dangerouslySetInnerHTML={{ __html: setupQr }}
                                    />
                                    <p style={{ color: 'rgba(255,255,255,0.7)', fontSize: 13, margin: 0 }}>
                                        {t('playlists', 'toPhoneHint')}
                                    </p>
                                </>
                            ) : (
                                <p style={{ color: 'rgba(255,255,255,0.7)', fontSize: 13, margin: 0 }}>
                                    {t('playlists', 'toPhoneNeedRemote')}
                                </p>
                            )}
                        </div>
                    );
                })()}
            </div>
        </div>
    );
}

const playlistsStyles = `
.playlists-error {
    margin-bottom: 16px;
    padding: 12px 16px;
    background: rgba(239, 68, 68, 0.1);
    border: 1px solid rgba(239, 68, 68, 0.3);
    border-radius: 10px;
    color: #fca5a5;
    font-size: 14px;
}

.playlists-empty {
    color: rgba(255,255,255,0.5);
    font-size: 14px;
}

.playlists-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-bottom: 16px;
}

.playlists-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 14px 16px;
    background: rgba(255,255,255,0.04);
    border: 1px solid rgba(255,255,255,0.08);
    border-radius: 12px;
}

.playlists-item.active {
    border-color: rgba(99, 102, 241, 0.5);
    background: rgba(99, 102, 241, 0.08);
}

.playlists-item-name {
    display: flex;
    align-items: center;
    gap: 8px;
    font-weight: 600;
    color: #fff;
    font-size: 15px;
}

.playlists-badge {
    padding: 2px 8px;
    background: linear-gradient(135deg, var(--ns-accent-dark), var(--ns-accent));
    border-radius: 8px;
    font-size: 11px;
    font-weight: 600;
    color: #fff;
}

.playlists-item-meta {
    margin-top: 2px;
    font-size: 13px;
    color: rgba(255,255,255,0.5);
}

.playlists-item-actions {
    display: flex;
    gap: 8px;
    flex-shrink: 0;
}

.playlists-btn {
    padding: 8px 14px;
    border: 1px solid rgba(255,255,255,0.12);
    border-radius: 10px;
    background: rgba(255,255,255,0.06);
    color: rgba(255,255,255,0.85);
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.2s ease;
}

.playlists-btn:hover:not(:disabled) {
    background: rgba(255,255,255,0.12);
}

.playlists-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
}

.playlists-btn-primary {
    background: linear-gradient(135deg, var(--ns-accent-dark), var(--ns-accent));
    border-color: transparent;
    color: #fff;
}

.playlists-btn-danger {
    border-color: rgba(239, 68, 68, 0.4);
    color: #fca5a5;
}

.playlists-btn-danger:hover:not(:disabled) {
    background: rgba(239, 68, 68, 0.15);
}

.playlists-btn-add {
    width: 100%;
}

.playlists-add-form {
    margin-top: 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 16px;
    background: rgba(255,255,255,0.03);
    border: 1px solid rgba(255,255,255,0.08);
    border-radius: 12px;
}

.playlists-add-form h3 {
    margin: 0 0 4px;
    font-size: 15px;
    color: #fff;
}

.playlists-add-form input {
    padding: 12px 14px;
    background: rgba(255,255,255,0.05);
    border: 1px solid rgba(255,255,255,0.1);
    border-radius: 10px;
    color: #fff;
    font-size: 14px;
    outline: none;
}

.playlists-add-form input:focus {
    border-color: rgba(99, 102, 241, 0.5);
}

.playlists-add-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 4px;
}
`;
