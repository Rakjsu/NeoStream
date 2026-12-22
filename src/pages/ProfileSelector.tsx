import { useState, useEffect, useCallback } from 'react';
import { profileService } from '../services/profileService';
import { textoErroPin, escopoPinPerfil } from '../services/pinTentativas';
import type { Profile } from '../types/profile';
import { ProfileCard } from '../components/ProfileCard';
import { CreateProfileModal } from '../components/CreateProfileModal';
import { useLanguage } from '../services/languageService';
import { ACCENT_PRESETS } from '../services/themeService';
import { bloqueioParaApagar, chaveDoBloqueio, exigePinParaMexer } from '../services/protecaoDePerfil';

interface ProfileSelectorProps {
    onProfileSelected: () => void;
}

export function ProfileSelector({ onProfileSelected }: ProfileSelectorProps) {
    const [profiles, setProfiles] = useState<Profile[]>([]);
    const [showPinModal, setShowPinModal] = useState(false);
    const [selectedProfileForPin, setSelectedProfileForPin] = useState<Profile | null>(null);
    const [pinInput, setPinInput] = useState('');
    const [pinError, setPinError] = useState('');
    const [showCreateModal, setShowCreateModal] = useState(false);
    const [hoveredProfile, setHoveredProfile] = useState<string | null>(null);
    const [isManaging, setIsManaging] = useState(false);
    const [editingProfile, setEditingProfile] = useState<Profile | null>(null);
    const [showDeleteConfirm, setShowDeleteConfirm] = useState<Profile | null>(null);
    // Para que serve o PIN que está sendo pedido. Estado explícito: o mesmo
    // modal atende entrar, apagar e editar, e um propósito esquecido de uma
    // abertura anterior faria o PIN certo executar a ação errada.
    const [pinPara, setPinPara] = useState<'entrar' | 'apagar' | 'editar'>('entrar');
    const [edicaoPendente, setEdicaoPendente] = useState<{ profile: Profile; name: string; avatar: string } | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    // Aviso in-app das recusas desta tela (limite de perfis, bloqueio de
    // exclusao, cor de perfil protegido). Eram dialogos nativos do Chromium:
    // abrem fora do tema e PARAM o JS do renderer ate clicarem OK.
    const [aviso, setAviso] = useState('');
    const { t } = useLanguage();

    const loadProfiles = useCallback(() => {
        setIsLoading(true);
        // Simulate loading delay for animation
        setTimeout(() => {
            // The transient guest entry never shows as a regular card.
            const allProfiles = profileService.getAllProfiles().filter(p => !p.isGuest);
            setProfiles(allProfiles);
            setIsLoading(false);
        }, 500);
    }, []);

    useEffect(() => {
        const timeout = setTimeout(() => {
            // Mesmo filtro do loadProfiles: um convidado que sobrou gravado
            // (app fechado no meio da sessão) não é cartão de perfil.
            setProfiles(profileService.getAllProfiles().filter(p => !p.isGuest));
            setIsLoading(false);
        }, 500);

        return () => clearTimeout(timeout);
    }, []);

    const handleProfileClick = async (profile: Profile) => {
        if (isManaging) {
            setEditingProfile(profile);
            return;
        }

        if (profileService.hasPin(profile.id)) {
            pedirPin(profile, 'entrar');
        } else {
            profileService.setActiveProfile(profile.id);
            onProfileSelected();
        }
    };

    const pedirPin = (profile: Profile, para: 'entrar' | 'apagar' | 'editar') => {
        setSelectedProfileForPin(profile);
        setPinPara(para);
        setShowPinModal(true);
        setPinInput('');
        setPinError('');
    };

    const handlePinSubmit = async () => {
        if (!selectedProfileForPin) return;

        const isValid = await profileService.verifyPin(selectedProfileForPin.id, pinInput);
        if (!isValid) {
            setPinError(textoErroPin(escopoPinPerfil(selectedProfileForPin.id), t('parental', 'pinLocked'), t('nav', 'incorrectPin') + '. ' + t('profile', 'tryAgain') + '.'));
            setPinInput('');
            return;
        }

        setShowPinModal(false);
        if (pinPara === 'apagar') {
            setShowDeleteConfirm(selectedProfileForPin);
            return;
        }
        if (pinPara === 'editar') {
            if (edicaoPendente) aplicarEdicao(edicaoPendente);
            setEdicaoPendente(null);
            return;
        }
        profileService.setActiveProfile(selectedProfileForPin.id);
        onProfileSelected();
    };

    const handleAddProfile = () => {
        if (profiles.length >= 5) {
            // Cinto e suspensorio: o cartao "+" ja some em 5 perfis, entao
            // hoje ninguem chega aqui — mas a recusa avisa se aquilo mudar.
            setAviso(t('profile', 'profileCreationError'));
            return;
        }
        setShowCreateModal(true);
    };

    const handleDeleteProfile = (profile: Profile) => {
        // As MESMAS regras do gerenciador de dentro do app (protecaoDePerfil.ts):
        // esta tela é a que a criança vê, e só checava "sobrou mais de um?".
        const bloqueio = bloqueioParaApagar({
            perfil: profile,
            ativoId: profileService.getActiveProfile()?.id ?? null,
            total: profiles.length
        });
        if (bloqueio) {
            setAviso(t('profile', chaveDoBloqueio(bloqueio)));
            return;
        }
        if (exigePinParaMexer(profile)) {
            pedirPin(profile, 'apagar');
            return;
        }
        setShowDeleteConfirm(profile);
    };

    const confirmDelete = () => {
        if (showDeleteConfirm) {
            profileService.deleteProfile(showDeleteConfirm.id);
            loadProfiles();
            setShowDeleteConfirm(null);
        }
    };

    const aplicarEdicao = ({ profile, name, avatar }: { profile: Profile; name: string; avatar: string }) => {
        void profileService.updateProfile(profile.id, { name, avatar });
        loadProfiles();
        setEditingProfile(null);
    };

    const handleEditProfile = (profile: Profile, newName: string, newAvatar: string) => {
        // Trocar nome e avatar de um perfil protegido é mexer no perfil de
        // outra pessoa — e, ao contrário de apagar, sem nada que avise depois.
        if (exigePinParaMexer(profile)) {
            setEdicaoPendente({ profile, name: newName, avatar: newAvatar });
            pedirPin(profile, 'editar');
            return;
        }
        aplicarEdicao({ profile, name: newName, avatar: newAvatar });
    };

    return (
        <>
            <style>{profileSelectorStyles}</style>
            <div className="profile-selector-page">
                {/* Animated Background */}
                <div className="profile-backdrop">
                    <div className="backdrop-orb orb-1" />
                    <div className="backdrop-orb orb-2" />
                    <div className="backdrop-orb orb-3" />
                </div>

                {/* Logo */}
                <div className="app-logo">
                    <svg width="60" height="60" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
                        <defs>
                            <linearGradient id="profileLogoGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                                <stop offset="0%" style={{ stopColor: 'var(--ns-accent)' }} />
                                <stop offset="100%" style={{ stopColor: 'var(--ns-accent-grad-to)' }} />
                            </linearGradient>
                        </defs>
                        <path d="M 10,10 L 10,90 L 90,50 Z" fill="none" stroke="url(#profileLogoGrad)" strokeWidth="6" strokeLinejoin="round" />
                        <rect x="35" y="35" width="6" height="30" fill="url(#profileLogoGrad)" rx="3" />
                        <rect x="45" y="25" width="6" height="50" fill="url(#profileLogoGrad)" rx="3" />
                        <rect x="55" y="40" width="6" height="20" fill="url(#profileLogoGrad)" rx="3" />
                    </svg>
                </div>

                {/* Title */}
                <h1 className="profile-title">
                    <span className="title-icon">👋</span>
                    {t('profile', 'whoIsWatching')}
                </h1>

                {/* Profiles Grid */}
                <div className="profiles-container">
                    {/* Skeleton Loading Cards */}
                    {isLoading && (
                        <>
                            {[0, 1, 2].map((i) => (
                                <div
                                    key={`skeleton-${i}`}
                                    className="profile-card-skeleton"
                                    style={{ animationDelay: `${i * 0.1}s` }}
                                >
                                    <div className="skeleton-avatar" />
                                    <div className="skeleton-name" />
                                </div>
                            ))}
                        </>
                    )}

                    {/* Actual Profile Cards - Kids always last */}
                    {!isLoading && [...profiles].sort((a, b) => {
                        if (a.isKids && !b.isKids) return 1;
                        if (!a.isKids && b.isKids) return -1;
                        return 0;
                    }).map((profile, index) => (
                        <div
                            key={profile.id}
                            className={`profile-card-wrapper ${hoveredProfile === profile.id ? 'hovered' : ''} ${isManaging ? 'managing' : ''}`}
                            style={{ animationDelay: `${index * 0.1}s` }}
                            onMouseEnter={() => setHoveredProfile(profile.id)}
                            onMouseLeave={() => setHoveredProfile(null)}
                        >
                            <ProfileCard
                                profile={profile}
                                onClick={() => handleProfileClick(profile)}
                            />
                            {isManaging && (
                                <button
                                    className="delete-profile-btn"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        handleDeleteProfile(profile);
                                    }}
                                >
                                    🗑️
                                </button>
                            )}
                        </div>
                    ))}

                    {/* Add Profile Card */}
                    {profiles.length < 5 && !isManaging && (
                        <div
                            className="add-profile-card"
                            onClick={handleAddProfile}
                            style={{ animationDelay: `${profiles.length * 0.1}s` }}
                        >
                            <div className="add-icon-container">
                                <span className="add-icon">+</span>
                                <div className="add-icon-glow" />
                            </div>
                            <span className="add-label">{t('profile', 'addProfile')}</span>
                        </div>
                    )}
                </div>

                {/* Guest session: temporary profile, wiped on switch/logout */}
                {!isManaging && (
                    <button
                        className="manage-btn guest-btn"
                        onClick={() => {
                            profileService.startGuestSession();
                            onProfileSelected();
                        }}
                    >
                        <span>🎭</span>
                        <span>{t('profile', 'guestSession')}</span>
                    </button>
                )}

                {/* Manage Profiles Button */}
                <button
                    className={`manage-btn ${isManaging ? 'active' : ''}`}
                    onClick={() => setIsManaging(!isManaging)}
                >
                    <span>{isManaging ? '✓' : '⚙️'}</span>
                    <span>{isManaging ? t('profile', 'done') : t('profile', 'manageProfiles')}</span>
                </button>
            </div>

            {/* Delete Confirmation Modal */}
            {showDeleteConfirm && (
                <div className="pin-modal-overlay" onClick={() => setShowDeleteConfirm(null)}>
                    <div className="pin-modal" onClick={(e) => e.stopPropagation()}>
                        <div className="pin-modal-header">
                            <div className="pin-profile-icon">🗑️</div>
                            <h2>{t('profile', 'deleteProfile')}?</h2>
                            <p>{t('profile', 'confirmDelete').replace('este perfil', '')} <strong>{showDeleteConfirm.name}</strong>?</p>
                        </div>
                        <div className="pin-modal-buttons">
                            <button className="btn-cancel" onClick={() => setShowDeleteConfirm(null)}>
                                {t('profile', 'cancel')}
                            </button>
                            <button className="btn-submit btn-danger" onClick={confirmDelete}>
                                {t('profile', 'delete')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Edit Profile Modal */}
            {editingProfile && (
                <div className="pin-modal-overlay" onClick={() => setEditingProfile(null)}>
                    <div className="pin-modal" onClick={(e) => e.stopPropagation()}>
                        <div className="pin-modal-header">
                            <div className="pin-profile-icon">✏️</div>
                            <h2>{t('profile', 'editProfile')}</h2>
                        </div>
                        <div className="edit-profile-form">
                            <input
                                type="text"
                                className="edit-profile-input"
                                defaultValue={editingProfile.name}
                                placeholder={t('profile', 'profileName')}
                                id="edit-profile-name"
                            />
                            <div className="avatar-selector">
                                {['👤', '👨', '👩', '🧒', '👴', '👵', '🐱', '🐶', '🦊', '🐼', '🎮', '🎬'].map((avatar) => (
                                    <button
                                        key={avatar}
                                        className={`avatar-option ${editingProfile.avatar === avatar ? 'selected' : ''}`}
                                        onClick={() => {
                                            const input = document.getElementById('edit-profile-name') as HTMLInputElement;
                                            handleEditProfile(editingProfile, input?.value || editingProfile.name, avatar);
                                        }}
                                    >
                                        {avatar}
                                    </button>
                                ))}
                            </div>
                            {/* Profile accent color — becomes the app theme when the profile activates */}
                            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', marginTop: 12, flexWrap: 'wrap' }}>
                                {ACCENT_PRESETS.map((preset) => {
                                    const isActive = editingProfile.accentColor === preset.id;
                                    return (
                                        <button
                                            key={preset.id}
                                            title={preset.id}
                                            onClick={() => {
                                                const next = isActive ? '' : preset.id;
                                                if (exigePinParaMexer(editingProfile)) {
                                                    // Sem PIN, a cor do perfil do outro mudava na hora.
                                                    setAviso(t('profile', 'protectedProfile'));
                                                    return;
                                                }
                                                void profileService.updateProfile(editingProfile.id, { accentColor: next });
                                                setEditingProfile({ ...editingProfile, accentColor: next });
                                                loadProfiles();
                                            }}
                                            style={{
                                                width: 30,
                                                height: 30,
                                                borderRadius: '50%',
                                                cursor: 'pointer',
                                                background: `linear-gradient(135deg, ${preset.accent}, ${preset.gradTo})`,
                                                border: isActive ? '3px solid white' : '3px solid transparent',
                                                boxShadow: isActive ? `0 0 10px ${preset.accent}` : 'none',
                                                transition: 'all 0.15s ease'
                                            }}
                                        />
                                    );
                                })}
                            </div>
                        </div>
                        <div className="pin-modal-buttons">
                            <button className="btn-cancel" onClick={() => setEditingProfile(null)}>
                                {t('profile', 'cancel')}
                            </button>
                            <button
                                className="btn-submit"
                                onClick={() => {
                                    const input = document.getElementById('edit-profile-name') as HTMLInputElement;
                                    handleEditProfile(editingProfile, input?.value || editingProfile.name, editingProfile.avatar);
                                }}
                            >
                                {t('profile', 'save')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* PIN Modal */}
            {showPinModal && selectedProfileForPin && (
                <div className="pin-modal-overlay" onClick={() => setShowPinModal(false)}>
                    <div className="pin-modal" onClick={(e) => e.stopPropagation()}>
                        <div className="pin-modal-header">
                            <div className="pin-profile-icon">🔐</div>
                            <h2>{t('profile', 'enterPin')}</h2>
                            {pinPara !== 'entrar' && (
                                <p>{t('profile', pinPara === 'apagar' ? 'pinToDelete' : 'pinToEdit')}</p>
                            )}
                            <p>{t('profile', 'protectedProfile')}: <strong>{selectedProfileForPin.name}</strong></p>
                        </div>

                        <div
                            className="pin-input-container"
                            onClick={() => document.getElementById('pin-hidden-input')?.focus()}
                            style={{ cursor: 'text' }}
                        >
                            {[0, 1, 2, 3].map((index) => (
                                <div
                                    key={index}
                                    className={`pin-digit ${pinInput.length > index ? 'filled' : ''} ${pinError ? 'error' : ''}`}
                                >
                                    {pinInput[index] ? '•' : ''}
                                </div>
                            ))}
                        </div>

                        <input
                            id="pin-hidden-input"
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
                            className="hidden-pin-input"
                        />

                        {pinError && (
                            <p className="pin-error">
                                <span>⚠️</span> {pinError}
                            </p>
                        )}

                        <div className="pin-modal-buttons">
                            <button className="btn-cancel" onClick={() => setShowPinModal(false)}>
                                {t('profile', 'cancel')}
                            </button>
                            <button
                                className="btn-submit"
                                onClick={handlePinSubmit}
                                disabled={pinInput.length !== 4}
                            >
                                {t('nav', 'enter')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Create Profile Modal */}
            {showCreateModal && (
                <CreateProfileModal
                    onClose={() => setShowCreateModal(false)}
                    onProfileCreated={() => {
                        loadProfiles();
                        setShowCreateModal(false);
                    }}
                />
            )}

            {/* Por ultimo e acima do overlay dos modais (1000): a recusa da cor
                sai de DENTRO do modal de edicao. Fecha no clique, como o OK do
                dialogo nativo que ele substituiu. */}
            {aviso && (
                <div className="profile-aviso" role="alert" onClick={() => setAviso('')}>
                    <span aria-hidden="true">⚠️</span>
                    <span>{aviso}</span>
                </div>
            )}
        </>
    );
}

// CSS Styles
const profileSelectorStyles = `
/* Page Container */
.profile-selector-page {
    min-height: 100vh;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 40px;
    position: relative;
    overflow: hidden;
    background: linear-gradient(135deg, var(--ns-bg-deep) 0%, var(--ns-bg-panel) 50%, var(--ns-bg-tint) 100%);
}

/* Animated Background */
.profile-backdrop {
    position: absolute;
    inset: 0;
    pointer-events: none;
    overflow: hidden;
}

.backdrop-orb {
    position: absolute;
    border-radius: 50%;
    filter: blur(80px);
    opacity: 0.4;
    animation: orbFloat 15s ease-in-out infinite;
}

.orb-1 {
    width: 400px;
    height: 400px;
    background: radial-gradient(circle, var(--ns-accent) 0%, transparent 70%);
    top: -100px;
    left: -100px;
    animation-delay: 0s;
}

.orb-2 {
    width: 350px;
    height: 350px;
    background: radial-gradient(circle, var(--ns-accent-grad-to) 0%, transparent 70%);
    bottom: -50px;
    right: -50px;
    animation-delay: -5s;
}

.orb-3 {
    width: 300px;
    height: 300px;
    background: radial-gradient(circle, #3b82f6 0%, transparent 70%);
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    animation-delay: -10s;
}

@keyframes orbFloat {
    0%, 100% { transform: translate(0, 0) scale(1); }
    25% { transform: translate(30px, -30px) scale(1.1); }
    50% { transform: translate(-20px, 20px) scale(0.9); }
    75% { transform: translate(20px, 30px) scale(1.05); }
}

/* Logo */
.app-logo {
    margin-bottom: 24px;
    animation: logoFloat 4s ease-in-out infinite;
}

@keyframes logoFloat {
    0%, 100% { transform: translateY(0); }
    50% { transform: translateY(-10px); }
}

/* Title */
.profile-title {
    display: flex;
    align-items: center;
    gap: 16px;
    font-size: 48px;
    font-weight: 800;
    color: white;
    margin-bottom: 60px;
    text-align: center;
    letter-spacing: -0.02em;
    animation: fadeInDown 0.8s ease;
}

@keyframes fadeInDown {
    from {
        opacity: 0;
        transform: translateY(-30px);
    }
    to {
        opacity: 1;
        transform: translateY(0);
    }
}

.title-icon {
    font-size: 48px;
    animation: wave 2s ease-in-out infinite;
}

@keyframes wave {
    0%, 100% { transform: rotate(0deg); }
    25% { transform: rotate(20deg); }
    75% { transform: rotate(-10deg); }
}

/* Profiles Container */
.profiles-container {
    display: flex;
    flex-wrap: wrap;
    gap: 40px;
    justify-content: center;
    max-width: 1100px;
    margin-bottom: 48px;
}

/* Skeleton Loading Cards */
.profile-card-skeleton {
    width: 180px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 16px;
    padding: 24px;
    animation: skeletonFadeIn 0.6s ease backwards;
}

.skeleton-avatar {
    width: 120px;
    height: 120px;
    border-radius: 50%;
    background: linear-gradient(90deg, rgba(255,255,255,0.05) 25%, rgba(255,255,255,0.1) 50%, rgba(255,255,255,0.05) 75%);
    background-size: 200% 100%;
    animation: shimmer 1.5s infinite;
}

.skeleton-name {
    width: 100px;
    height: 20px;
    border-radius: 10px;
    background: linear-gradient(90deg, rgba(255,255,255,0.05) 25%, rgba(255,255,255,0.1) 50%, rgba(255,255,255,0.05) 75%);
    background-size: 200% 100%;
    animation: shimmer 1.5s infinite;
    animation-delay: 0.2s;
}

@keyframes shimmer {
    0% { background-position: -200% 0; }
    100% { background-position: 200% 0; }
}

@keyframes skeletonFadeIn {
    from { opacity: 0; transform: scale(0.95); }
    to { opacity: 1; transform: scale(1); }
}

/* Profile Card Wrapper */
.profile-card-wrapper {
    animation: cardSlideUp 0.6s ease backwards;
    transition: transform 0.4s cubic-bezier(0.34, 1.56, 0.64, 1);
}

@keyframes cardSlideUp {
    from {
        opacity: 0;
        transform: translateY(40px) scale(0.9);
    }
    to {
        opacity: 1;
        transform: translateY(0) scale(1);
    }
}

.profile-card-wrapper.hovered {
    transform: translateY(-10px) scale(1.05);
    z-index: 10;
}

/* Add Profile Card */
.add-profile-card {
    width: 180px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 16px;
    padding: 16px;
    cursor: pointer;
    animation: cardSlideUp 0.6s ease backwards;
    transition: transform 0.4s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.add-profile-card:hover {
    transform: translateY(-10px) scale(1.05);
}

.add-icon-container {
    position: relative;
    width: 150px;
    height: 150px;
    border-radius: 16px;
    border: 3px dashed rgba(var(--ns-accent-rgb), 0.4);
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(var(--ns-accent-rgb), 0.05);
    transition: all 0.3s ease;
}

.add-profile-card:hover .add-icon-container {
    border-color: rgba(var(--ns-accent-rgb), 0.7);
    background: rgba(var(--ns-accent-rgb), 0.1);
    border-style: solid;
}

.add-icon {
    font-size: 60px;
    color: rgba(var(--ns-accent-rgb), 0.5);
    font-weight: 300;
    transition: all 0.3s ease;
}

.add-profile-card:hover .add-icon {
    color: var(--ns-accent);
    transform: rotate(90deg) scale(1.1);
}

.add-icon-glow {
    position: absolute;
    inset: -10px;
    border-radius: 20px;
    background: radial-gradient(circle, rgba(var(--ns-accent-rgb), 0.2) 0%, transparent 70%);
    opacity: 0;
    transition: opacity 0.3s ease;
}

.add-profile-card:hover .add-icon-glow {
    opacity: 1;
}

.add-label {
    color: rgba(255, 255, 255, 0.6);
    font-size: 16px;
    font-weight: 600;
    transition: color 0.3s ease;
}

.add-profile-card:hover .add-label {
    color: white;
}

/* Manage Button */
.guest-btn {
    margin-bottom: 12px;
    opacity: 0.85;
}

.manage-btn {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 14px 28px;
    background: rgba(255, 255, 255, 0.05);
    border: 2px solid rgba(255, 255, 255, 0.15);
    border-radius: 14px;
    color: rgba(255, 255, 255, 0.7);
    font-size: 16px;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.3s ease;
    animation: fadeIn 0.8s ease 0.5s backwards;
}

@keyframes fadeIn {
    from { opacity: 0; }
    to { opacity: 1; }
}

.manage-btn:hover {
    background: rgba(255, 255, 255, 0.1);
    border-color: rgba(var(--ns-accent-rgb), 0.5);
    color: white;
    transform: translateY(-2px);
}

/* PIN Modal */
.pin-modal-overlay {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.9);
    backdrop-filter: blur(10px);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 1000;
    animation: fadeIn 0.3s ease;
}

.pin-modal {
    background: linear-gradient(135deg, #1e293b 0%, #0f172a 100%);
    border-radius: 24px;
    padding: 40px;
    max-width: 420px;
    width: 90%;
    border: 1px solid rgba(var(--ns-accent-rgb), 0.2);
    box-shadow: 0 25px 80px rgba(0, 0, 0, 0.5);
    animation: modalSlideIn 0.4s cubic-bezier(0.34, 1.56, 0.64, 1);
}

@keyframes modalSlideIn {
    from {
        opacity: 0;
        transform: translateY(-50px) scale(0.9);
    }
    to {
        opacity: 1;
        transform: translateY(0) scale(1);
    }
}

.pin-modal-header {
    text-align: center;
    margin-bottom: 32px;
}

.pin-profile-icon {
    font-size: 48px;
    margin-bottom: 16px;
    animation: lockBounce 1s ease;
}

@keyframes lockBounce {
    0%, 100% { transform: scale(1); }
    50% { transform: scale(1.2); }
}

.pin-modal-header h2 {
    font-size: 28px;
    font-weight: 700;
    color: white;
    margin: 0 0 8px 0;
}

.pin-modal-header p {
    color: rgba(255, 255, 255, 0.6);
    font-size: 14px;
    margin: 0;
}

.pin-modal-header strong {
    color: var(--ns-accent-light);
}

/* PIN Input */
.pin-input-container {
    display: flex;
    justify-content: center;
    gap: 16px;
    margin-bottom: 24px;
    position: relative;
}

.pin-digit {
    width: 60px;
    height: 70px;
    background: rgba(255, 255, 255, 0.05);
    border: 2px solid rgba(255, 255, 255, 0.2);
    border-radius: 14px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 32px;
    color: white;
    transition: all 0.3s ease;
}

.pin-digit.filled {
    border-color: var(--ns-accent);
    background: rgba(var(--ns-accent-rgb), 0.1);
    animation: digitFill 0.2s ease;
}

@keyframes digitFill {
    from { transform: scale(1.1); }
    to { transform: scale(1); }
}

.pin-digit.error {
    border-color: #ef4444;
    background: rgba(239, 68, 68, 0.1);
    animation: shake 0.5s ease;
}

@keyframes shake {
    0%, 100% { transform: translateX(0); }
    25% { transform: translateX(-8px); }
    75% { transform: translateX(8px); }
}

.hidden-pin-input {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 60px;
    opacity: 0;
    font-size: 32px;
    text-align: center;
    letter-spacing: 48px;
    padding-left: 24px;
    background: transparent;
    border: none;
    outline: none;
    color: transparent;
    caret-color: transparent;
}

/* PIN Error */
.pin-error {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    color: #f87171;
    font-size: 14px;
    margin-bottom: 24px;
    animation: fadeIn 0.3s ease;
}

/* PIN Modal Buttons */
.pin-modal-buttons {
    display: flex;
    gap: 16px;
}

.btn-cancel, .btn-submit {
    flex: 1;
    padding: 14px 24px;
    font-size: 16px;
    font-weight: 600;
    border-radius: 12px;
    cursor: pointer;
    transition: all 0.3s ease;
}

.btn-cancel {
    background: transparent;
    border: 2px solid rgba(255, 255, 255, 0.2);
    color: rgba(255, 255, 255, 0.8);
}

.btn-cancel:hover {
    border-color: rgba(255, 255, 255, 0.4);
    color: white;
}

.btn-submit {
    background: linear-gradient(135deg, var(--ns-accent) 0%, var(--ns-accent-grad-to) 100%);
    border: none;
    color: white;
    box-shadow: 0 8px 24px rgba(var(--ns-accent-rgb), 0.3);
}

.btn-submit:hover:not(:disabled) {
    transform: translateY(-2px);
    box-shadow: 0 12px 32px rgba(var(--ns-accent-rgb), 0.4);
}

.btn-submit:disabled {
    opacity: 0.5;
    cursor: not-allowed;
}

/* Responsive */
@media (max-width: 768px) {
    .profile-title {
        font-size: 32px;
        flex-direction: column;
        gap: 8px;
    }

    .profiles-container {
        gap: 24px;
    }

    .add-icon-container {
        width: 120px;
        height: 120px;
    }

    .add-icon {
        font-size: 48px;
    }
}

/* Profile Management Styles */
.profile-card-wrapper.managing {
    position: relative;
}

.profile-card-wrapper.managing::after {
    content: '✏️';
    position: absolute;
    top: 8px;
    left: 8px;
    background: rgba(var(--ns-accent-rgb), 0.9);
    border-radius: 50%;
    width: 32px;
    height: 32px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 16px;
    animation: bounceIn 0.3s ease;
}

.delete-profile-btn {
    position: absolute;
    top: 8px;
    right: 8px;
    width: 36px;
    height: 36px;
    background: rgba(239, 68, 68, 0.9);
    border: none;
    border-radius: 50%;
    cursor: pointer;
    font-size: 16px;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: all 0.3s ease;
    animation: bounceIn 0.3s ease;
    z-index: 10;
}

.delete-profile-btn:hover {
    background: #ef4444;
    transform: scale(1.15);
}

@keyframes bounceIn {
    from {
        transform: scale(0);
        opacity: 0;
    }
    to {
        transform: scale(1);
        opacity: 1;
    }
}

.manage-btn.active {
    background: linear-gradient(135deg, rgba(34, 197, 94, 0.2) 0%, rgba(16, 185, 129, 0.2) 100%);
    border-color: #22c55e;
    color: #22c55e;
}

.manage-btn.active:hover {
    background: linear-gradient(135deg, rgba(34, 197, 94, 0.3) 0%, rgba(16, 185, 129, 0.3) 100%);
}

.btn-danger {
    background: linear-gradient(135deg, #ef4444 0%, #dc2626 100%) !important;
}

.btn-danger:hover {
    box-shadow: 0 12px 32px rgba(239, 68, 68, 0.4) !important;
}

/* Edit Profile Form */
.edit-profile-form {
    display: flex;
    flex-direction: column;
    gap: 20px;
    margin-bottom: 24px;
}

.edit-profile-input {
    width: 100%;
    padding: 14px 16px;
    background: rgba(255, 255, 255, 0.08);
    border: 2px solid rgba(255, 255, 255, 0.2);
    border-radius: 12px;
    color: white;
    font-size: 16px;
    outline: none;
    transition: all 0.3s ease;
}

.edit-profile-input:focus {
    border-color: var(--ns-accent);
    background: rgba(var(--ns-accent-rgb), 0.1);
}

.avatar-selector {
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    gap: 10px;
}

.avatar-option {
    width: 48px;
    height: 48px;
    background: rgba(255, 255, 255, 0.08);
    border: 2px solid rgba(255, 255, 255, 0.2);
    border-radius: 12px;
    font-size: 24px;
    cursor: pointer;
    transition: all 0.3s ease;
    display: flex;
    align-items: center;
    justify-content: center;
}

.avatar-option:hover {
    border-color: rgba(var(--ns-accent-rgb), 0.5);
    background: rgba(var(--ns-accent-rgb), 0.1);
    transform: scale(1.1);
}

.avatar-option.selected {
    border-color: var(--ns-accent);
    background: rgba(var(--ns-accent-rgb), 0.2);
}

.profile-aviso {
    position: fixed;
    top: 24px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 10px;
    max-width: min(520px, 90vw);
    padding: 14px 18px;
    border-radius: 12px;
    background: rgba(239, 68, 68, 0.16);
    border: 1px solid rgba(239, 68, 68, 0.45);
    backdrop-filter: blur(8px);
    color: #fecaca;
    font-size: 15px;
    cursor: pointer;
    z-index: 1100;
    animation: fadeIn 0.3s ease;
}
`;
