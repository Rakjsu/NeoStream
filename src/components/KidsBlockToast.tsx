import './KidsBlockToast.css';

/** Aviso fixo de "conteudo nao liberado para o perfil infantil" (Series e Filmes). */
export function KidsBlockToast({ message }: { message: string }) {
    return (
        <div className="kids-block-toast">
            <span className="toast-icon">🔒</span>
            <span className="toast-message">{message}</span>
        </div>
    );
}
