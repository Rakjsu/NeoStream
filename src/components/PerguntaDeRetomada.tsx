import { ResumeModal } from './ResumeModal';
import type { PendingPlay } from '../hooks/usePlayFlow';

interface Props {
    pendingPlay: PendingPlay | null;
    onRetomar: () => void;
    onRecomecar: () => void;
    onCancelar: () => void;
}

/** Pergunta "retomar de onde parou?" usada por Favoritos, Ver depois e Home. */
export function PerguntaDeRetomada({ pendingPlay, onRetomar, onRecomecar, onCancelar }: Props) {
    if (!pendingPlay) return null;
    return (
        <ResumeModal
            seriesName={pendingPlay.name}
            seasonNumber={pendingPlay.season || 1}
            episodeNumber={pendingPlay.episode || 1}
            currentTime={pendingPlay.currentTime}
            duration={pendingPlay.duration}
            onResume={onRetomar}
            onRestart={onRecomecar}
            onCancel={onCancelar}
        />
    );
}
