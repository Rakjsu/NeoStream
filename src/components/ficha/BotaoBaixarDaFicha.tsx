import { useLanguage } from '../../services/languageService';
import type { EstadoDoBotaoBaixar } from './fichaCompartilhado';

interface Props {
    downloadStatus: EstadoDoBotaoBaixar;
    downloadProgress: number;
    onClick: () => void | Promise<void>;
}

/** Botão "Baixar" da ficha (filme: acompanha o download; série: abre o seletor). */
export function BotaoBaixarDaFicha({ downloadStatus, downloadProgress, onClick }: Props) {
    const { t } = useLanguage();
    return (
        <button
            onClick={onClick}
            disabled={downloadStatus === 'downloading'}
            style={{
                padding: '14px 20px',
                borderRadius: 12,
                border: downloadStatus === 'completed'
                    ? '2px solid #06b6d4'
                    : '2px solid rgba(255, 255, 255, 0.2)',
                background: downloadStatus === 'completed'
                    ? 'rgba(6, 182, 212, 0.2)'
                    : downloadStatus === 'downloading' || downloadStatus === 'queued'
                        ? 'rgba(6, 182, 212, 0.1)'
                        : 'rgba(255, 255, 255, 0.08)',
                color: downloadStatus === 'completed'
                    ? '#67e8f9'
                    : 'white',
                fontSize: 14,
                fontWeight: 600,
                cursor: downloadStatus === 'downloading' ? 'wait' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                transition: 'all 0.2s',
                opacity: downloadStatus === 'downloading' ? 0.7 : 1
            }}
            title={downloadStatus === 'completed' ? t('contentModal', 'downloaded') : t('contentModal', 'downloadTooltip')}
        >
            {downloadStatus === 'completed' ? '✓' : downloadStatus === 'downloading' || downloadStatus === 'queued' ? '⏳' : '📥'}
            {downloadStatus === 'completed'
                ? t('contentModal', 'downloaded')
                : downloadStatus === 'downloading'
                    ? `${downloadProgress}%`
                    : downloadStatus === 'queued'
                        ? t('contentModal', 'downloadQueued')
                        : t('contentModal', 'download')
            }
        </button>
    );
}
