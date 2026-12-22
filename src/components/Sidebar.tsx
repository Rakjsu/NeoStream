import { useNavigate, useLocation } from 'react-router-dom';
import { Tv, Film, PlaySquare, Settings, LogOut, Home, Users, Heart, Check, Download, History, Search, CalendarRange } from 'lucide-react';
import { GLOBAL_SEARCH_OPEN_EVENT } from './GlobalSearch';
import { profileService } from '../services/profileService';
import { textoErroPin, escopoPinPerfil } from '../services/pinTentativas';
import { limparSessao } from '../services/chavesDeSessao';
import { useState, useEffect } from 'react';
import { UpdateNotificationBadge } from './UpdateNotificationBadge';
import { UpdateModal } from './UpdateModal';
import { ModalBase } from './ModalBase';
import { pedirAberturaDeFicha } from '../services/abrirFicha';
import { ProfileManager } from './ProfileManager';
import { updateService } from '../services/updateService';
import { NotificationsPanel } from './NotificationsPanel';
import { useLanguage } from '../services/languageService';
import type { UpdateInfo } from '../types/update';
import type { Profile } from '../types/profile';
import './Sidebar.css';

export function Sidebar() {
    const navigate = useNavigate();
    const location = useLocation();
    const [activeProfile, setActiveProfile] = useState(() => profileService.getActiveProfile());
    const [showUpdateModal, setShowUpdateModal] = useState(false);
    const [confirmandoSaida, setConfirmandoSaida] = useState(false);
    const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
    const [hoveredItem, setHoveredItem] = useState<string | null>(null);
    const [showProfilePopup, setShowProfilePopup] = useState(false);
    const [showProfileManager, setShowProfileManager] = useState(false);
    const [profiles, setProfiles] = useState<Profile[]>(() => profileService.getAllProfiles());

    // PIN verification states
    const [pendingProfile, setPendingProfile] = useState<Profile | null>(null);
    const [pinInput, setPinInput] = useState('');
    const [pinError, setPinError] = useState('');
    const { t } = useLanguage();

    useEffect(() => {
        // Listen for update available to store updateInfo
        const cleanup = updateService.onUpdateAvailable((info) => {
            setUpdateInfo(info);
        });

        return cleanup;
    }, []);

    // Profile transition state
    const [isTransitioning, setIsTransitioning] = useState(false);

    const handleSwitchProfile = (profile: Profile) => {
        // Check if profile has PIN
        if (profile.pin) {
            setPendingProfile(profile);
            setPinInput('');
            setPinError('');
            setShowProfilePopup(false);
        } else {
            // Trigger transition animation
            setIsTransitioning(true);
            setShowProfilePopup(false);
            setTimeout(() => {
                profileService.setActiveProfile(profile.id);
                setActiveProfile(profile);
                setIsTransitioning(false);
                // Reload page to refresh Continue Watching and Favorites
                window.location.reload();
            }, 300);
        }
    };

    const handlePinSubmit = async () => {
        if (!pendingProfile || pinInput.length !== 4) return;

        const isValid = await profileService.verifyPin(pendingProfile.id, pinInput);
        if (isValid) {
            // Trigger transition animation
            setIsTransitioning(true);
            setPendingProfile(null);
            setTimeout(() => {
                profileService.setActiveProfile(pendingProfile.id);
                setActiveProfile(pendingProfile);
                setIsTransitioning(false);
                // Reload page to refresh Continue Watching and Favorites
                window.location.reload();
            }, 300);
        } else {
            setPinError(textoErroPin(escopoPinPerfil(pendingProfile.id), t('parental', 'pinLocked'), t('nav', 'incorrectPin')));
            setPinInput('');
        }
    };

    const handleUpdateBadgeClick = () => {
        setShowUpdateModal(true);
    };

    const menuItems = [
        { icon: Home, label: t('nav', 'home'), path: '/dashboard/home', emoji: '🏠', gradient: 'linear-gradient(135deg, #f59e0b, #d97706)' },
        { icon: Tv, label: t('nav', 'liveTV'), path: '/dashboard/live', emoji: '📺', gradient: 'linear-gradient(135deg, #a855f7, #7c3aed)' },
        { icon: CalendarRange, label: t('nav', 'guide'), path: '/dashboard/guide', emoji: '🗓️', gradient: 'linear-gradient(135deg, #8b5cf6, #6d28d9)' },
        { icon: Film, label: t('nav', 'movies'), path: '/dashboard/vod', emoji: '🎬', gradient: 'linear-gradient(135deg, #3b82f6, #1d4ed8)' },
        { icon: PlaySquare, label: t('nav', 'series'), path: '/dashboard/series', emoji: '📺', gradient: 'linear-gradient(135deg, #ec4899, #db2777)' },
        { icon: Heart, label: t('nav', 'myList'), path: '/dashboard/my-list', emoji: '❤️', gradient: 'linear-gradient(135deg, #ef4444, #dc2626)' },
        { icon: Download, label: t('nav', 'downloads'), path: '/dashboard/downloads', emoji: '📥', gradient: 'linear-gradient(135deg, #06b6d4, #0891b2)' },
        { icon: History, label: t('nav', 'history'), path: '/dashboard/history', emoji: '🕘', gradient: 'linear-gradient(135deg, #14b8a6, #0d9488)' },
        { icon: Settings, label: t('nav', 'settings'), path: '/dashboard/settings', emoji: '⚙️', gradient: 'linear-gradient(135deg, #6b7280, #4b5563)' },
        // 🔒 Perfil infantil não tem Downloads (a rota também redireciona).
    ].filter(item => !(activeProfile?.isKids && item.path === '/dashboard/downloads'));

    // 🚪 Sair da conta solta a SESSÃO — não esquece o usuário. Era
    // `localStorage.clear()`: levava junto perfis, favoritos, progresso,
    // histórico, tags, marcadores, atalhos e aparência, de todos os perfis e
    // de todas as listas (enquanto o main, no `auth:logout`, preserva as
    // playlists de propósito). Ver services/chavesDeSessao.ts.
    const handleLogout = async () => {
        if (!confirmandoSaida) {
            // Dois toques: o primeiro arma, o segundo sai. Mesmo padrão do
            // "Remover" da tela de Playlists — um clique sem volta numa ação
            // que muda tudo de lugar é armadilha.
            setConfirmandoSaida(true);
            return;
        }
        setConfirmandoSaida(false);
        limparSessao(localStorage);
        profileService.clearActiveProfile();
        await window.ipcRenderer.invoke('auth:logout');
        navigate('/welcome');
    };

    return (
        <>
            <style>{sidebarStyles}</style>

            {/* Profile Popup Overlay - must be before sidebar for correct stacking */}
            {showProfilePopup && (
                <div
                    className="profile-popup-overlay"
                    onClick={() => setShowProfilePopup(false)}
                />
            )}

            {/* Profile Transition Overlay */}
            {isTransitioning && (
                <div className="profile-transition-overlay">
                    <div className="profile-transition-content">
                        <div className="profile-transition-spinner" />
                        <span>{t('nav', 'switchingProfile')}</span>
                    </div>
                </div>
            )}

            <div className="sidebar">
                {/* Animated Background */}
                <div className="sidebar-bg">
                    <div className="bg-gradient" />
                    <div className="bg-glow" />
                </div>

                {/* Logo */}
                <div className="logo-container">
                    <div className="logo-wrapper">
                        <svg className="logo-svg" width="44" height="44" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
                            <defs>
                                <linearGradient id="logoGradient" x1="0%" y1="0%" x2="100%" y2="100%">
                                    <stop offset="0%" style={{ stopColor: 'var(--ns-accent)' }} />
                                    <stop offset="100%" style={{ stopColor: 'var(--ns-accent-grad-to)' }} />
                                </linearGradient>
                            </defs>
                            <path d="M 10,10 L 10,90 L 90,50 Z" fill="none" stroke="url(#logoGradient)" strokeWidth="6" strokeLinejoin="round" />
                            <rect className="bar bar-1" x="35" y="35" width="6" height="30" fill="url(#logoGradient)" rx="3" />
                            <rect className="bar bar-2" x="45" y="25" width="6" height="50" fill="url(#logoGradient)" rx="3" />
                            <rect className="bar bar-3" x="55" y="40" width="6" height="20" fill="url(#logoGradient)" rx="3" />
                        </svg>
                        <div className="logo-ring" />
                    </div>
                </div>

                {/* Navigation */}
                <nav className="nav-container">
                    {/* Global Search (Ctrl+K) */}
                    <button
                        onClick={() => window.dispatchEvent(new Event(GLOBAL_SEARCH_OPEN_EVENT))}
                        onMouseEnter={() => setHoveredItem('search')}
                        onMouseLeave={() => setHoveredItem(null)}
                        className="nav-item"
                        title={`${t('search', 'openSearch')} (Ctrl+K)`}
                    >
                        <div
                            className="item-glow"
                            style={{
                                background: 'linear-gradient(135deg, var(--ns-accent), var(--ns-accent-grad-to))',
                                opacity: hoveredItem === 'search' ? 0.15 : 0
                            }}
                        />
                        <div className="item-icon-wrapper">
                            <Search
                                className="item-icon"
                                style={{
                                    stroke: hoveredItem === 'search' ? 'var(--ns-accent-light)' : 'rgba(255,255,255,0.7)'
                                }}
                            />
                        </div>
                        <div className={`tooltip ${hoveredItem === 'search' ? 'visible' : ''}`}>
                            <span className="tooltip-emoji">🔍</span>
                            <span className="tooltip-label">{t('search', 'openSearch')} · Ctrl+K</span>
                        </div>
                    </button>

                    {menuItems.map((item, index) => {
                        const isActive = location.pathname.startsWith(item.path);
                        const isHovered = hoveredItem === item.path;

                        return (
                            <button
                                key={item.path}
                                onClick={() => navigate(item.path)}
                                onMouseEnter={() => setHoveredItem(item.path)}
                                onMouseLeave={() => setHoveredItem(null)}
                                className={`nav-item ${isActive ? 'active' : ''}`}
                                style={{ animationDelay: `${index * 0.05}s` }}
                                title={item.label}
                            >
                                {/* Background Glow */}
                                <div
                                    className="item-glow"
                                    style={{
                                        background: item.gradient,
                                        opacity: isActive ? 0.2 : isHovered ? 0.15 : 0
                                    }}
                                />

                                {/* Icon */}
                                <div className="item-icon-wrapper">
                                    <item.icon
                                        className="item-icon"
                                        style={{
                                            stroke: isActive ? '#fff' : isHovered ? 'var(--ns-accent-light)' : 'rgba(255,255,255,0.7)'
                                        }}
                                    />
                                </div>

                                {/* Active Indicator */}
                                {isActive && (
                                    <div className="active-indicator">
                                        <div className="indicator-bar" style={{ background: item.gradient }} />
                                    </div>
                                )}

                                {/* Tooltip */}
                                <div className={`tooltip ${isHovered ? 'visible' : ''}`}>
                                    <span className="tooltip-emoji">{item.emoji}</span>
                                    <span className="tooltip-label">{item.label}</span>
                                </div>
                            </button>
                        );
                    })}
                </nav>

                {/* Bottom Section */}
                <div className="bottom-section">
                    {/* Update Badge */}
                    <UpdateNotificationBadge onClick={handleUpdateBadgeClick} />

                    {/* Episode Notifications */}
                    <NotificationsPanel
                        onNavigateToSeries={(seriesId) => {
                            // `?id=` não era lido por ninguém: a página de
                            // Séries abre a ficha pelo canal do abrirFicha.
                            navigate(pedirAberturaDeFicha('series', seriesId));
                        }}
                        onNavigateToDownloads={() => {
                            // Perfil infantil não tem a página: o clique não leva a lugar nenhum.
                            if (!activeProfile?.isKids) navigate('/dashboard/downloads');
                        }}
                        onNavigateToGuide={() => {
                            navigate('/dashboard/guide');
                        }}
                    />

                    {/* Profile */}
                    {activeProfile && (
                        <button
                            className="profile-btn"
                            onClick={() => setShowProfilePopup(!showProfilePopup)}
                            onMouseEnter={() => setHoveredItem('profile')}
                            onMouseLeave={() => setHoveredItem(null)}
                            title={t('nav', 'switchProfile')}
                        >
                            <div className="profile-ring" />
                            <div className="profile-inner">
                                <svg width="26" height="26" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
                                    <defs>
                                        <linearGradient id="profileGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                                            <stop offset="0%" style={{ stopColor: 'var(--ns-accent)' }} />
                                            <stop offset="100%" style={{ stopColor: 'var(--ns-accent-grad-to)' }} />
                                        </linearGradient>
                                    </defs>
                                    <circle cx="50" cy="35" r="14" fill="none" stroke="url(#profileGrad)" strokeWidth="6" />
                                    <path d="M 20,85 C 20,65 30,55 50,55 C 70,55 80,65 80,85" fill="none" stroke="url(#profileGrad)" strokeWidth="6" strokeLinecap="round" />
                                </svg>
                            </div>
                            {/* Profile Tooltip */}
                            <div className={`tooltip ${hoveredItem === 'profile' && !showProfilePopup ? 'visible' : ''}`}>
                                <span className="tooltip-emoji">👤</span>
                                <span className="tooltip-label">{activeProfile.name}</span>
                            </div>
                        </button>
                    )}


                    {/* Logout */}
                    <button
                        className={`logout-btn${confirmandoSaida ? ' armado' : ''}`}
                        onClick={handleLogout}
                        onMouseEnter={() => setHoveredItem('logout')}
                        onMouseLeave={() => setHoveredItem(null)}
                        onBlur={() => setConfirmandoSaida(false)}
                        title={confirmandoSaida ? t('nav', 'logoutConfirm') : t('nav', 'logout')}
                    >
                        <LogOut className="logout-icon" />
                        {/* Logout Tooltip */}
                        <div className={`tooltip danger ${hoveredItem === 'logout' ? 'visible' : ''}`}>
                            <span className="tooltip-emoji">{confirmandoSaida ? '❓' : '🚪'}</span>
                            <span className="tooltip-label">
                                {confirmandoSaida ? t('nav', 'logoutConfirm') : t('nav', 'logout')}
                            </span>
                        </div>
                    </button>
                </div>
            </div>

            {/* Profile Popup - must be outside sidebar for correct z-index stacking */}
            {showProfilePopup && (
                <div className="profile-popup">
                    <div className="profile-popup-header">
                        <Users size={18} />
                        <span>{t('nav', 'switchProfile')}</span>
                    </div>
                    <div className="profile-popup-list">
                        {/* Filter out Kids profiles - they can only be switched via ProfileManager */}
                        {profiles.filter(p => !p.isKids).map((profile) => {
                            const isImageAvatar = profile.avatar?.startsWith('data:image') || profile.avatar?.startsWith('http');
                            return (
                                <button
                                    key={profile.id}
                                    className={`profile-popup-item ${activeProfile?.id === profile.id ? 'active' : ''}`}
                                    onClick={() => handleSwitchProfile(profile)}
                                >
                                    <div className="profile-popup-avatar">
                                        {isImageAvatar ? (
                                            <img src={profile.avatar} alt={profile.name} style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: '50%' }} />
                                        ) : (
                                            profile.avatar || '👤'
                                        )}
                                    </div>
                                    <span className="profile-popup-name">{profile.name}</span>
                                    {activeProfile?.id === profile.id && (
                                        <span className="profile-popup-check">✓</span>
                                    )}
                                </button>
                            );
                        })}
                    </div>
                    <button
                        className="profile-popup-settings"
                        onClick={() => {
                            setShowProfilePopup(false);
                            setShowProfileManager(true);
                        }}
                    >
                        <Settings size={16} />
                        <span>{t('nav', 'manageProfiles')}</span>
                    </button>
                </div>
            )}

            {/* Update Modal */}
            <UpdateModal
                isOpen={showUpdateModal}
                onClose={() => setShowUpdateModal(false)}
                updateInfo={updateInfo}
            />

            {/* Profile Manager Modal */}
            {showProfileManager && (
                <ProfileManager
                    onClose={() => {
                        setShowProfileManager(false);
                        setProfiles(profileService.getAllProfiles());
                        setActiveProfile(profileService.getActiveProfile());
                    }}
                />
            )}

            {/* PIN Verification Modal */}
            {pendingProfile && (
                <ModalBase className="sidebar-pin-overlay" aoFechar={() => setPendingProfile(null)} aoClicarFora={() => setPendingProfile(null)} rotulo={t('nav', 'enterPin')}>
                    <div className="sidebar-pin-modal" onClick={(e) => e.stopPropagation()}>
                        <div className="sidebar-pin-header">
                            <span className="sidebar-pin-icon">🔐</span>
                            <h2>{t('nav', 'enterPin')}</h2>
                            <p>{t('nav', 'profile')}: <strong>{pendingProfile.name}</strong></p>
                        </div>

                        <div
                            className="sidebar-pin-container"
                            onClick={() => document.getElementById('sidebar-pin-input')?.focus()}
                        >
                            {[0, 1, 2, 3].map((index) => (
                                <div
                                    key={index}
                                    className={`sidebar-pin-digit ${pinInput.length > index ? 'filled' : ''} ${pinError ? 'error' : ''}`}
                                >
                                    {pinInput[index] ? '•' : ''}
                                </div>
                            ))}
                        </div>

                        <input
                            id="sidebar-pin-input"
                            type="password"
                            maxLength={4}
                            value={pinInput}
                            onChange={(e) => {
                                setPinInput(e.target.value.replace(/\D/g, ''));
                                setPinError('');
                            }}
                            onKeyPress={(e) => {
                                if (e.key === 'Enter' && pinInput.length === 4) {
                                    handlePinSubmit();
                                }
                            }}
                            autoFocus
                            className="sidebar-pin-hidden-input"
                        />

                        {pinError && (
                            <p className="sidebar-pin-error">
                                <span>⚠️</span> {pinError}
                            </p>
                        )}

                        <div className="sidebar-pin-buttons">
                            <button className="sidebar-pin-btn cancel" onClick={() => setPendingProfile(null)}>
                                {t('nav', 'cancel')}
                            </button>
                            <button
                                className="sidebar-pin-btn submit"
                                onClick={handlePinSubmit}
                                disabled={pinInput.length !== 4}
                            >
                                <Check size={18} />
                                {t('nav', 'enter')}
                            </button>
                        </div>
                    </div>
                </ModalBase>
            )}
        </>
    );
}

// So o que divide o nome `.nav-item` com a tela de Configuracoes fica aqui (o resto esta em Sidebar.css):
// um .css importado entra na cascata em outra ordem que este <style>, e a tela de Configuracoes
// tem regras `.nav-item` proprias que hoje vencem as da barra por virem depois no documento.
const sidebarStyles = `
.nav-item {
    position: relative;
    width: 52px;
    height: 52px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    border: none;
    border-radius: 16px;
    cursor: pointer;
    transition: all 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
    animation: sidebarItemFadeIn 0.4s ease backwards;
}
.nav-item:hover {
    transform: scale(1.1);
}
.nav-item:active {
    transform: scale(0.95);
}
.nav-item.active {
    background: rgba(255, 255, 255, 0.05);
}
`;
