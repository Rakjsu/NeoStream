import { useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { ConfirmClear } from '../../components/ConfirmClear';
import { Play, FolderOpen, Trash2 } from 'lucide-react';
import { downloadService } from '../../services/downloadService';
import { languageService } from '../../services/languageService';
import { recElapsedLabel, toggleProtectedRecording } from '../../services/dvrSweep';
import { urlDeArquivoLocal } from '../../utils/urlDeArquivoLocal';
import type { ActiveRec, RecordingFile, ResultadoFaxina, Traduz } from './tipos';

interface RecordingsPanelProps {
    t: Traduz;
    recordings: RecordingFile[];
    setPlayingRecording: (rec: RecordingFile) => void;
    protectedRecs: Set<string>;
    setProtectedRecs: (recs: Set<string>) => void;
    activeRecs: ActiveRec[];
    setActiveRecs: Dispatch<SetStateAction<ActiveRec[]>>;
    recTick: number;
    renamingPath: string | null;
    setRenamingPath: (path: string | null) => void;
    renameValue: string;
    setRenameValue: (value: string) => void;
    convertingPath: string | null;
    setConvertingPath: (path: string | null) => void;
    dvrMsg: string | null;
    /** Mostra o aviso e o apaga sozinho (ms=0 deixa fixo ate o proximo aviso). */
    avisarDvr: (msg: string, ms?: number) => void;
    faxina: ResultadoFaxina | null;
    thumbs: Record<string, string>;
    loadRecordings: (varrer?: boolean) => Promise<void>;
    confirmRename: () => Promise<void>;
}

/** ⏺ Painel de Gravações (arquivos do DVR + gravações ao vivo). */
export function RecordingsPanel({
    t, recordings, setPlayingRecording, protectedRecs, setProtectedRecs, activeRecs, setActiveRecs, recTick,
    renamingPath, setRenamingPath, renameValue, setRenameValue, convertingPath, setConvertingPath,
    dvrMsg, avisarDvr, faxina, thumbs, loadRecordings, confirmRename,
}: RecordingsPanelProps) {
    // Lixeira em dois tempos: o clique só escolhe a gravação, quem apaga é o
    // botão do diálogo. Guarda o caminho (não o objeto): a lista recarrega a
    // cada poucos segundos e o estado da gravação tem de ser o de AGORA.
    const [apagandoPath, setApagandoPath] = useState<string | null>(null);
    // Duplo clique em "Excluir" chega antes do diálogo fechar na tela.
    const apagandoAgora = useRef(false);
    const alvo = apagandoPath ? recordings.find(r => r.path === apagandoPath) : undefined;
    // Se enquanto o diálogo estava aberto ela foi protegida, voltou a gravar
    // ou sumiu da lista, o diálogo some junto: nada de apagar às cegas.
    const alvoValido = alvo !== undefined && !alvo.recording && !protectedRecs.has(alvo.path);
    // E esquece a escolha: sem isto ele reabriria sozinho quando a gravação
    // terminasse ou perdesse a proteção.
    if (apagandoPath !== null && !alvoValido) setApagandoPath(null);

    const apagarAlvo = async () => {
        if (!alvo || !alvoValido || apagandoAgora.current) return;
        apagandoAgora.current = true;
        setApagandoPath(null);
        try {
            const result = await window.ipcRenderer.invoke('dvr:delete-file', { path: alvo.path }) as { success: boolean; error?: string };
            void loadRecordings();
            // "Gravação em andamento", "caminho fora da pasta",
            // arquivo travado pelo antivírus: hoje a lista só
            // recarregava e a gravação continuava lá.
            if (!result?.success) {
                avisarDvr(result?.error || t('downloads', 'deleteFail'));
            }
        } finally {
            apagandoAgora.current = false;
        }
    };

    return (
            <div style={{
                margin: '0 0 20px',
                padding: 18,
                borderRadius: 16,
                background: 'rgba(239, 68, 68, 0.06)',
                border: '1px solid rgba(239, 68, 68, 0.25)'
            }}>
                {/* ⏺ Item 16: painel ao vivo das gravações em andamento */}
                {activeRecs.length > 0 && (
                    <div style={{ marginBottom: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
                        <div style={{ color: '#fca5a5', fontSize: 13, fontWeight: 800 }}>
                            🔴 {t('downloads', 'activeRecs')} ({activeRecs.length})
                        </div>
                        {activeRecs.map(rec => (
                            <div
                                key={rec.id}
                                style={{
                                    display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px',
                                    borderRadius: 12, background: 'rgba(239, 68, 68, 0.12)',
                                    border: '1px solid rgba(239, 68, 68, 0.4)',
                                }}
                            >
                                <span style={{ width: 10, height: 10, borderRadius: '50%', background: '#ef4444', animation: 'pulse 1.2s infinite' }} />
                                <span style={{ flex: 1, color: 'white', fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{rec.channelName}</span>
                                <span style={{ color: '#fca5a5', fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>{recElapsedLabel(rec.startedAt, recTick)}</span>
                                <span style={{ color: 'rgba(255,255,255,0.6)', fontSize: 12, minWidth: 70, textAlign: 'right' }}>{(rec.sizeBytes / 1048576).toFixed(1)} MB</span>
                                <button
                                    onClick={() => {
                                        void window.ipcRenderer.invoke('dvr:stop', { id: rec.id }).then(() => {
                                            setActiveRecs(prev => prev.filter(r => r.id !== rec.id));
                                            void loadRecordings();
                                        });
                                    }}
                                    style={{ padding: '6px 14px', borderRadius: 8, border: '1px solid rgba(239,68,68,0.6)', background: 'rgba(239,68,68,0.25)', color: 'white', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}
                                >
                                    ⏹ {t('downloads', 'stopRec')}
                                </button>
                            </div>
                        ))}
                    </div>
                )}
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
                    <h3 style={{ color: 'white', fontSize: 16, margin: 0 }}>⏺ {t('downloads', 'recordings')}</h3>
                    <button
                        onClick={() => window.ipcRenderer.invoke('dvr:open-folder')}
                        style={{ marginLeft: 'auto', padding: '6px 12px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.2)', background: 'transparent', color: 'rgba(255,255,255,0.7)', fontSize: 12, cursor: 'pointer' }}
                    >
                        <FolderOpen size={13} style={{ verticalAlign: -2, marginRight: 5 }} />
                        {t('downloads', 'openFolder')}
                    </button>
                </div>
                {dvrMsg && (
                    <p style={{ color: 'var(--ns-accent-light)', fontSize: 12, margin: '0 0 8px' }}>{dvrMsg}</p>
                )}
                {faxina && (
                    <p role="status" style={{ color: 'rgba(255,255,255,0.75)', fontSize: 12, margin: '0 0 8px' }}>
                        {[
                            faxina.apagadas > 0
                                ? t('downloads', 'sweepDone').replace('{n}', String(faxina.apagadas)).replace('{d}', String(faxina.dias))
                                : '',
                            faxina.falhas > 0
                                ? t('downloads', 'sweepFailed').replace('{n}', String(faxina.falhas)).replace('{erro}', () => faxina.erro || t('downloads', 'deleteFail'))
                                : '',
                        ].filter(Boolean).join(' · ')}
                    </p>
                )}
                {recordings.length === 0 ? (
                    <p style={{ color: 'rgba(255,255,255,0.5)', fontSize: 13, margin: 0 }}>
                        {t('downloads', 'noRecordings')}
                    </p>
                ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {recordings.map(rec => (
                            <div key={rec.path} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 12px', borderRadius: 10, background: 'rgba(0,0,0,0.25)' }}>
                                {thumbs[rec.path] && !rec.recording ? (
                                    <img
                                        src={urlDeArquivoLocal(thumbs[rec.path])}
                                        alt=""
                                        style={{ width: 56, height: 32, objectFit: 'cover', borderRadius: 6, flexShrink: 0 }}
                                    />
                                ) : (
                                    <span style={{ fontSize: 16, flexShrink: 0 }}>{rec.recording ? '🔴' : '📼'}</span>
                                )}
                                <div style={{ flex: 1, minWidth: 0 }}>
                                    {renamingPath === rec.path ? (
                                        <input
                                            autoFocus
                                            value={renameValue}
                                            onChange={e => setRenameValue(e.target.value)}
                                            onKeyDown={e => {
                                                if (e.key === 'Enter') void confirmRename();
                                                if (e.key === 'Escape') setRenamingPath(null);
                                            }}
                                            onBlur={() => void confirmRename()}
                                            style={{ width: '100%', padding: '4px 8px', borderRadius: 6, border: '1px solid rgba(var(--ns-accent-rgb), 0.6)', background: 'rgba(0,0,0,0.4)', color: 'white', fontSize: 13 }}
                                        />
                                    ) : (
                                        <div title={rec.path} style={{ color: 'white', fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                            {protectedRecs.has(rec.path) && <span title={t('downloads', 'recProtect')}>🔐 </span>}
                                            {rec.name.replace(/\.(ts|mp4)$/i, '')}
                                        </div>
                                    )}
                                    <div style={{ color: 'rgba(255,255,255,0.45)', fontSize: 11 }}>
                                        {downloadService.formatBytes(rec.sizeBytes)} · {new Date(rec.mtimeMs).toLocaleString(languageService.getLocale())}
                                        {rec.recording && <span style={{ color: '#ef4444', fontWeight: 700 }}> · GRAVANDO</span>}
                                    </div>
                                </div>
                                <button
                                    onClick={() => setPlayingRecording(rec)}
                                    title={t('liveTV', 'watchNow')}
                                    style={{ padding: '8px 14px', borderRadius: 8, border: 'none', background: 'linear-gradient(135deg, var(--ns-accent), var(--ns-accent-grad-to))', color: 'white', fontSize: 12, fontWeight: 700, cursor: 'pointer', flexShrink: 0 }}
                                >
                                    <Play size={12} style={{ verticalAlign: -2, marginRight: 4 }} fill="white" />
                                    {t('liveTV', 'watchNow')}
                                </button>
                                <button
                                    onClick={() => {
                                        setRenamingPath(rec.path);
                                        setRenameValue(rec.name.replace(/\.(ts|mp4)$/i, ''));
                                    }}
                                    disabled={rec.recording}
                                    title={t('downloads', 'renameRec')}
                                    style={{ padding: 8, borderRadius: 8, border: '1px solid rgba(255,255,255,0.2)', background: 'transparent', color: 'rgba(255,255,255,0.7)', cursor: rec.recording ? 'not-allowed' : 'pointer', opacity: rec.recording ? 0.4 : 1, flexShrink: 0 }}
                                >
                                    ✏️
                                </button>
                                <button
                                    onClick={() => setProtectedRecs(new Set(toggleProtectedRecording(rec.path)))}
                                    title={protectedRecs.has(rec.path) ? t('downloads', 'recUnprotect') : t('downloads', 'recProtect')}
                                    style={{ padding: 8, borderRadius: 8, border: protectedRecs.has(rec.path) ? '1px solid rgba(251, 191, 36, 0.5)' : '1px solid rgba(255,255,255,0.2)', background: 'transparent', color: protectedRecs.has(rec.path) ? '#fbbf24' : 'rgba(255,255,255,0.7)', cursor: 'pointer', flexShrink: 0 }}
                                >
                                    {protectedRecs.has(rec.path) ? '🔐' : '🔓'}
                                </button>
                                <button
                                    onClick={() => void window.ipcRenderer.invoke('dvr:show-in-folder', { path: rec.path })}
                                    title={t('downloads', 'showInFolder')}
                                    style={{ padding: 8, borderRadius: 8, border: '1px solid rgba(255,255,255,0.2)', background: 'transparent', color: 'rgba(255,255,255,0.7)', cursor: 'pointer', flexShrink: 0 }}
                                >
                                    📂
                                </button>
                                {rec.name.toLowerCase().endsWith('.ts') && (
                                    <button
                                        onClick={async () => {
                                            if (rec.recording || convertingPath) return;
                                            setConvertingPath(rec.path);
                                            avisarDvr(t('downloads', 'converting'), 0);
                                            const result = await window.ipcRenderer.invoke('dvr:convert-mp4', { path: rec.path }) as { success: boolean; error?: string };
                                            setConvertingPath(null);
                                            if (result?.success) {
                                                avisarDvr(t('downloads', 'convertDone'));
                                                void loadRecordings();
                                            } else {
                                                avisarDvr(result?.error || t('downloads', 'convertFail'));
                                            }
                                        }}
                                        disabled={rec.recording || convertingPath !== null}
                                        title={t('downloads', 'convertMp4')}
                                        style={{ padding: 8, borderRadius: 8, border: '1px solid rgba(255,255,255,0.2)', background: 'transparent', color: 'rgba(255,255,255,0.7)', cursor: rec.recording || convertingPath ? 'not-allowed' : 'pointer', opacity: rec.recording ? 0.4 : 1, flexShrink: 0 }}
                                    >
                                        {convertingPath === rec.path ? '⏳' : '🎞️'}
                                    </button>
                                )}
                                <button
                                    onClick={async () => {
                                        const result = await window.ipcRenderer.invoke('dvr:export-file', { path: rec.path }) as { success: boolean; canceled?: boolean; error?: string };
                                        // Fechar o diálogo de "salvar como" não é falha.
                                        if (result?.canceled) return;
                                        avisarDvr(result?.success
                                            ? t('downloads', 'exportDone')
                                            : (result?.error || t('downloads', 'exportFail')));
                                    }}
                                    disabled={rec.recording}
                                    title={t('downloads', 'exportRec')}
                                    style={{ padding: 8, borderRadius: 8, border: '1px solid rgba(255,255,255,0.2)', background: 'transparent', color: 'rgba(255,255,255,0.7)', cursor: rec.recording ? 'not-allowed' : 'pointer', opacity: rec.recording ? 0.4 : 1, flexShrink: 0 }}
                                >
                                    📤
                                </button>
                                <button
                                    onClick={() => {
                                        if (rec.recording) return;
                                        // Protegida (🔐) não sai pela lixeira, igual ao controle do celular.
                                        if (protectedRecs.has(rec.path)) {
                                            avisarDvr(t('downloads', 'deleteProtected'));
                                            return;
                                        }
                                        setApagandoPath(rec.path);
                                    }}
                                    disabled={rec.recording}
                                    title={t('downloads', 'delete')}
                                    style={{ padding: 8, borderRadius: 8, border: '1px solid rgba(239,68,68,0.4)', background: 'transparent', color: '#fca5a5', cursor: rec.recording ? 'not-allowed' : 'pointer', opacity: rec.recording ? 0.4 : 1, flexShrink: 0 }}
                                >
                                    <Trash2 size={14} />
                                </button>
                            </div>
                        ))}
                    </div>
                )}
                <ConfirmClear
                    aberto={alvoValido}
                    titulo={t('downloads', 'deleteRecTitle').replace('{nome}', () => alvo?.name.replace(/\.(ts|mp4)$/i, '') ?? '')}
                    rotuloConfirmar={t('downloads', 'delete')}
                    aoConfirmar={() => void apagarAlvo()}
                    aoFechar={() => setApagandoPath(null)}
                />
            </div>
    );
}
