import { useState, useEffect } from 'react';
import { downloadService } from '../../services/downloadService';
import { getDvrMaxConcurrent, margemInicialMs, folgaFinalMs, MARGEM_MAXIMA_MIN } from '../../services/scheduledRecordingService';
import type { Traduz } from './tipos';

/** ⚙️ Fila de downloads: limite simultâneo + modo madrugada + config da gravação agendada. */
export function QueueSettingsCard({ t }: { t: Traduz }) {
    // ⚙️ Config da fila de downloads (D66).
    const [maxConc, setMaxConc] = useState(() => downloadService.getMaxConcurrent());
    // 🔌 Teto do provedor: a fila já o respeita sozinha (downloadService), mas
    // sem dizer nada a escolha de "4 simultâneos" ficaria na tela valendo 1, e
    // o usuário culparia o app. `null` = provedor não declara; `undefined` =
    // ainda perguntando.
    const [limiteProvedor, setLimiteProvedor] = useState<number | null | undefined>(undefined);
    useEffect(() => {
        let vivo = true;
        void downloadService.ensureProviderMaxConnections().then(n => { if (vivo) setLimiteProvedor(n); });
        return () => { vivo = false; };
    }, []);
    // ⏺ Gravação agendada. Os três leem o storage direto: o serviço vive no
    // renderer e lê a mesma chave a cada disparo, então não há o que sincronizar.
    const [dvrMax, setDvrMax] = useState(() => getDvrMaxConcurrent());
    const [margemInicio, setMargemInicio] = useState(() => Math.round(margemInicialMs() / 60000));
    const [margemFim, setMargemFim] = useState(() => Math.round(folgaFinalMs() / 60000));
    const [nightOnly, setNightOnlyState] = useState(() => downloadService.isNightOnly());
    const [smartDl, setSmartDlState] = useState(() => downloadService.isSmartDownloads());

    return (
            <div className="storage-card" style={{ marginBottom: 16 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 20, flexWrap: 'wrap' }}>
                    <label style={{ color: 'rgba(255,255,255,0.75)', fontSize: 13, display: 'flex', alignItems: 'center', gap: 8 }}>
                        ⬇ {t('downloads', 'maxConcurrent')}
                        <select
                            className="setting-select"
                            value={maxConc}
                            onChange={(e) => {
                                const n = Number(e.target.value);
                                setMaxConc(n);
                                downloadService.setMaxConcurrent(n);
                            }}
                        >
                            <option value={1}>1</option>
                            <option value={2}>2</option>
                            <option value={3}>3</option>
                            <option value={4}>4</option>
                        </select>
                    </label>
                    {typeof limiteProvedor === 'number' && limiteProvedor < maxConc && (
                        <span style={{ color: '#fbbf24', fontSize: 12 }}>
                            {t('downloads', 'providerLimit').replace('{n}', String(limiteProvedor))}
                        </span>
                    )}
                    {/* ⏺ Gravação agendada: o limite de simultâneas e as
                        margens não tinham NENHUM controle na interface — e o
                        aviso de conflito da Agenda manda "ajustar o limite".
                        Ficam aqui, ao lado do controle irmão de downloads. */}
                    <label style={{ color: 'rgba(255,255,255,0.75)', fontSize: 13, display: 'flex', alignItems: 'center', gap: 8 }}>
                        ⏺ {t('downloads', 'dvrMaxConcurrent')}
                        <select
                            className="setting-select"
                            value={dvrMax}
                            onChange={(e) => {
                                const n = Number(e.target.value);
                                setDvrMax(n);
                                try { localStorage.setItem('neostream_dvr_max_concurrent', String(n)); } catch { /* quota */ }
                            }}
                        >
                            <option value={1}>1</option>
                            <option value={2}>2</option>
                            <option value={3}>3</option>
                            <option value={4}>4</option>
                        </select>
                    </label>
                    <label style={{ color: 'rgba(255,255,255,0.75)', fontSize: 13, display: 'flex', alignItems: 'center', gap: 8 }} title={t('downloads', 'dvrMarginsDesc')}>
                        {t('downloads', 'dvrStartMargin')}
                        <input
                            type="number"
                            min={0}
                            max={MARGEM_MAXIMA_MIN}
                            value={margemInicio}
                            onChange={(e) => {
                                const n = Math.max(0, Math.min(MARGEM_MAXIMA_MIN, Number(e.target.value) || 0));
                                setMargemInicio(n);
                                try { localStorage.setItem('neostream_dvr_start_margin_min', String(n)); } catch { /* quota */ }
                            }}
                            style={{ width: 56, padding: '4px 6px', borderRadius: 6, border: '1px solid rgba(255,255,255,0.2)', background: 'rgba(0,0,0,0.3)', color: 'white' }}
                        />
                    </label>
                    <label style={{ color: 'rgba(255,255,255,0.75)', fontSize: 13, display: 'flex', alignItems: 'center', gap: 8 }} title={t('downloads', 'dvrMarginsDesc')}>
                        {t('downloads', 'dvrEndPadding')}
                        <input
                            type="number"
                            min={0}
                            max={MARGEM_MAXIMA_MIN}
                            value={margemFim}
                            onChange={(e) => {
                                const n = Math.max(0, Math.min(MARGEM_MAXIMA_MIN, Number(e.target.value) || 0));
                                setMargemFim(n);
                                try { localStorage.setItem('neostream_dvr_end_padding_min', String(n)); } catch { /* quota */ }
                            }}
                            style={{ width: 56, padding: '4px 6px', borderRadius: 6, border: '1px solid rgba(255,255,255,0.2)', background: 'rgba(0,0,0,0.3)', color: 'white' }}
                        />
                    </label>
                    <label style={{ color: 'rgba(255,255,255,0.75)', fontSize: 13, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }} title={t('downloads', 'nightOnlyDesc')}>
                        <input
                            type="checkbox"
                            checked={nightOnly}
                            onChange={(e) => {
                                setNightOnlyState(e.target.checked);
                                downloadService.setNightOnly(e.target.checked);
                            }}
                        />
                        🌙 {t('downloads', 'nightOnly')}
                    </label>
                    <label style={{ color: 'rgba(255,255,255,0.75)', fontSize: 13, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }} title={t('downloads', 'smartDlDesc')}>
                        <input
                            type="checkbox"
                            checked={smartDl}
                            onChange={(e) => {
                                setSmartDlState(e.target.checked);
                                downloadService.setSmartDownloads(e.target.checked);
                            }}
                        />
                        🧠 {t('downloads', 'smartDl')}
                    </label>
                </div>
            </div>
    );
}
