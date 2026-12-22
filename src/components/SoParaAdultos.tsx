import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { profileService } from '../services/profileService';

/**
 * 🔒 Rota que o perfil infantil não tem (Downloads): quem chega por qualquer
 * caminho (menu, notificação de gravação, atalho da Home, link salvo) cai no
 * Início. O perfil só muda com reload, então ler o perfil ativo na hora de
 * montar basta; perfil adulto vê a página como sempre.
 */
export function SoParaAdultos({ children }: { children: ReactNode }) {
    if (profileService.getActiveProfile()?.isKids) return <Navigate to="/dashboard/home" replace />;
    return <>{children}</>;
}
