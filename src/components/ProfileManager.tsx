import { useRef, useState } from 'react';
import { profileService } from '../services/profileService';
import { textoErroPin, escopoPinPerfil } from '../services/pinTentativas';
import type { Profile } from '../types/profile';
import { CreateProfileModal } from './CreateProfileModal';
import { ModalBase } from './ModalBase';
import { X, Edit2, Trash2, Plus, Lock, Check } from 'lucide-react';
import { useLanguage } from '../services/languageService';
import { bloqueioParaApagar, chaveDoBloqueio, exigePinParaMexer } from '../services/protecaoDePerfil';

interface ProfileManagerProps {
    onClose: () => void;
}

export function ProfileManager({ onClose }: ProfileManagerProps) {
    const [profiles, setProfiles] = useState<Profile[]>(profileService.getAllProfiles());
    const [editingProfile, setEditingProfile] = useState<Profile | null>(null);
    const [showCreateModal, setShowCreateModal] = useState(false);
    const [deleteConfirm, setDeleteConfirm] = useState<Profile | null>(null);
    const [editName, setEditName] = useState('');
    const [editAvatar, setEditAvatar] = useState('');
    // 🖼️ Avatar com imagem própria no editor (mesmo fluxo da criação)
    const [editError, setEditError] = useState('');
    const editFileRef = useRef<HTMLInputElement>(null);

    // PIN verification states
    const [pendingActivation, setPendingActivation] = useState<Profile | null>(null);
    const [pinInput, setPinInput] = useState('');
    const [pinError, setPinError] = useState('');

    // Delete PIN verification states
    const [pendingDelete, setPendingDelete] = useState<Profile | null>(null);
    const [deletePinInput, setDeletePinInput] = useState('');
    const [deletePinError, setDeletePinError] = useState('');

    // Aviso in-app das recusas de exclusao (perfil ativo, ultimo, infantil).
    // Era um dialogo nativo do Chromium: numa janela sem moldura ele abre fora
    // do tema e PARA o JS do renderer ate alguem clicar OK.
    const [aviso, setAviso] = useState('');

    const activeProfile = profileService.getActiveProfile();
    const { t } = useLanguage();

    const avatarOptions = ['👤', '👨', '👩', '🧒', '👴', '👵', '🐱', '🐶', '🦊', '🐼', '🎮', '🎬', '🎧', '🎸', '⚽', '🏀'];

    const handleDeleteProfile = (profile: Profile) => {
        // Regras compartilhadas com a tela de boot (protecaoDePerfil.ts): eram
        // duas cópias, e a de lá tinha só um dos quatro testes.
        const bloqueio = bloqueioParaApagar({
            perfil: profile,
            ativoId: activeProfile?.id ?? null,
            total: profiles.length
        });
        if (bloqueio) {
            setAviso(t('profile', chaveDoBloqueio(bloqueio)));
            return;
        }

        // Check if profile has PIN - require verification
        if (exigePinParaMexer(profile)) {
            setPendingDelete(profile);
            setDeletePinInput('');
            setDeletePinError('');
        } else {
            setDeleteConfirm(profile);
        }
    };

    const handleDeletePinSubmit = async () => {
        if (!pendingDelete || deletePinInput.length !== 4) return;

        const isValid = await profileService.verifyPin(pendingDelete.id, deletePinInput);
        if (isValid) {
            profileService.deleteProfile(pendingDelete.id);
            setProfiles(profileService.getAllProfiles());
            setPendingDelete(null);
        } else {
            setDeletePinError(textoErroPin(escopoPinPerfil(pendingDelete.id), t('parental', 'pinLocked'), t('parental', 'pinIncorrect')));
            setDeletePinInput('');
        }
    };

    const confirmDelete = () => {
        if (deleteConfirm) {
            profileService.deleteProfile(deleteConfirm.id);
            setProfiles(profileService.getAllProfiles());
            setDeleteConfirm(null);
        }
    };

    const handleProfileCreated = () => {
        setProfiles(profileService.getAllProfiles());
        setShowCreateModal(false);
    };

    // Edit PIN states
    const [showEditPin, setShowEditPin] = useState(false);
    const [pinEditStep, setPinEditStep] = useState<'verify' | 'new' | 'confirm'>('verify');
    const [currentPinInput, setCurrentPinInput] = useState('');
    const [newPinInput, setNewPinInput] = useState('');
    const [confirmPinInput, setConfirmPinInput] = useState('');
    const [editPinError, setEditPinError] = useState('');

    const handleStartEditPin = () => {
        if (editingProfile?.pin) {
            setPinEditStep('verify');
        } else {
            setPinEditStep('new');
        }
        setCurrentPinInput('');
        setNewPinInput('');
        setConfirmPinInput('');
        setEditPinError('');
        setShowEditPin(true);
    };

    const handleEditPinSubmit = async () => {
        if (!editingProfile) return;

        if (pinEditStep === 'verify') {
            const isValid = await profileService.verifyPin(editingProfile.id, currentPinInput);
            if (isValid) {
                setPinEditStep('new');
                setEditPinError('');
            } else {
                setEditPinError(textoErroPin(escopoPinPerfil(editingProfile.id), t('parental', 'pinLocked'), t('profile', 'currentPinIncorrect')));
                setCurrentPinInput('');
            }
        } else if (pinEditStep === 'new') {
            if (newPinInput.length === 4) {
                setPinEditStep('confirm');
                setEditPinError('');
            }
        } else if (pinEditStep === 'confirm') {
            if (confirmPinInput === newPinInput) {
                await profileService.updateProfile(editingProfile.id, { pin: newPinInput });
                setShowEditPin(false);
                const updatedProfiles = profileService.getAllProfiles();
                setProfiles(updatedProfiles);
                // Update editingProfile to refresh button text
                const updatedProfile = updatedProfiles.find(p => p.id === editingProfile.id);
                if (updatedProfile) setEditingProfile(updatedProfile);
            } else {
                setEditPinError(t('profile', 'pinsDoNotMatch'));
                setConfirmPinInput('');
            }
        }
    };

    const handleRemovePin = async () => {
        if (!editingProfile) return;

        if (editingProfile.pin) {
            const isValid = await profileService.verifyPin(editingProfile.id, currentPinInput);
            if (isValid) {
                await profileService.updateProfile(editingProfile.id, { pin: null });
                setShowEditPin(false);
                const updatedProfiles = profileService.getAllProfiles();
                setProfiles(updatedProfiles);
                // Update editingProfile to refresh button text
                const updatedProfile = updatedProfiles.find(p => p.id === editingProfile.id);
                if (updatedProfile) setEditingProfile(updatedProfile);
            } else {
                setEditPinError(textoErroPin(escopoPinPerfil(editingProfile.id), t('parental', 'pinLocked'), t('parental', 'pinIncorrect')));
                setCurrentPinInput('');
            }
        }
    };

    const handleEditClick = (profile: Profile) => {
        setEditingProfile(profile);
        setEditName(profile.name);
        setEditAvatar(profile.avatar);
        setEditError('');
    };

    const handleEditImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        // Mesmo teto de 50KB da criação — o avatar vive em base64 no localStorage.
        if (file.size > 50 * 1024) {
            setEditError(t('profile', 'imageTooBig'));
            return;
        }
        const reader = new FileReader();
        reader.onloadend = () => {
            setEditAvatar(reader.result as string);
            setEditError('');
        };
        reader.readAsDataURL(file);
    };

    const handleActivateProfile = (profile: Profile) => {
        // Check if profile has PIN
        if (profile.pin) {
            setPendingActivation(profile);
            setPinInput('');
            setPinError('');
        } else {
            // No PIN, activate directly
            profileService.setActiveProfile(profile.id);
            setProfiles(profileService.getAllProfiles());
            onClose();
            // Reload to refresh Continue Watching and Favorites
            window.location.reload();
        }
    };

    const handlePinSubmit = async () => {
        if (!pendingActivation || pinInput.length !== 4) return;

        const isValid = await profileService.verifyPin(pendingActivation.id, pinInput);
        if (isValid) {
            profileService.setActiveProfile(pendingActivation.id);
            setProfiles(profileService.getAllProfiles());
            setPendingActivation(null);
            onClose();
            // Reload to refresh Continue Watching and Favorites
            window.location.reload();
        } else {
            setPinError(textoErroPin(escopoPinPerfil(pendingActivation.id), t('parental', 'pinLocked'), t('parental', 'pinIncorrect')));
            setPinInput('');
        }
    };

    /**
     * 👶 Quem pode ligar/desligar o modo infantil DESTE cartão.
     *
     * Era o único campo do perfil sem porta de entrada nenhuma: o tipo
     * `UpdateProfileData` declarava `isKids`, o `createProfile` já gravava, e
     * mesmo assim nenhuma tela mandava o campo. Quem já tinha perfis quando o
     * app nasceu ficava preso ao `kids-default` do primeiro boot — sem
     * converter ninguém e sem um segundo perfil infantil (dois irmãos).
     *
     * Duas recusas, e cada uma tem dono:
     * • de dentro de um perfil infantil, ninguém mexe nisto — senão a própria
     *   criança se promove a adulto num clique (mesma régua do botão "pôr na
     *   lista kids" da LiveTV, escondido quando `isKidsProfile`);
     * • nunca o perfil EM USO: os portões de conteúdo leem
     *   `getActiveProfile().isKids` no render (Home, VOD, Séries, LiveTV,
     *   player), então virar infantil por baixo do app em execução deixaria a
     *   tela filtrando pelo valor antigo até alguém recarregar.
     *
     * A segunda recusa já cobre o convidado de graça: sair da sessão dele
     * APAGA a entrada da lista (`setActiveProfile`/`clearActiveProfile`), então
     * o cartão de convidado só existe enquanto ele é o perfil em uso.
     */
    const podeAlternarKids = (profile: Profile) =>
        !activeProfile?.isKids && profile.id !== activeProfile?.id;

    /**
     * O cartão inteiro troca de perfil no clique, por isso o interruptor
     * precisa segurar o evento (`stopPropagation` em quem chama).
     */
    const alternarKids = async (profile: Profile) => {
        await profileService.updateProfile(profile.id, { isKids: !profile.isKids });
        setProfiles(profileService.getAllProfiles());
    };

    const handleSaveEdit = async () => {
        if (editingProfile && editName.trim()) {
            await profileService.updateProfile(editingProfile.id, {
                name: editName.trim(),
                avatar: editAvatar
            });
            setProfiles(profileService.getAllProfiles());
            setEditingProfile(null);
        }
    };

    return (
        <>
            <style>{profileManagerStyles}</style>
            <ModalBase className="profile-manager-overlay" aoFechar={onClose} rotulo={t('profile', 'manageProfiles')}>
                {/* Animated Background */}
                <div className="pm-backdrop">
                    <div className="pm-orb pm-orb-1" />
                    <div className="pm-orb pm-orb-2" />
                    <div className="pm-orb pm-orb-3" />
                </div>

                {/* Header */}
                <div className="pm-header">
                    <h1 className="pm-title">
                        <span className="pm-title-icon">👥</span>
                        {t('profile', 'manageProfiles')}
                    </h1>
                    <button className="pm-close-btn" onClick={onClose}>
                        <X size={24} />
                    </button>
                </div>

                {/* Profiles Grid */}
                <div className="pm-profiles-grid">
                    {/* Sort: Kids profiles always last */}
                    {[...profiles].sort((a, b) => {
                        if (a.isKids && !b.isKids) return 1;
                        if (!a.isKids && b.isKids) return -1;
                        return 0;
                    }).map((profile, index) => {
                        const isActive = profile.id === activeProfile?.id;
                        const isImageAvatar = profile.avatar.startsWith('data:image') || profile.avatar.startsWith('http');

                        return (
                            <div
                                key={profile.id}
                                className={`pm-profile-card ${isActive ? 'active' : ''}`}
                                style={{ animationDelay: `${index * 0.1}s`, cursor: isActive ? 'default' : 'pointer' }}
                                onClick={() => !isActive && handleActivateProfile(profile)}
                            >
                                {/* Active Badge */}
                                {isActive && (
                                    <div className="pm-active-badge">
                                        <Check size={12} />
                                        <span>{t('profile', 'active')}</span>
                                    </div>
                                )}

                                {/* Avatar */}
                                <div className="pm-avatar">
                                    {isImageAvatar ? (
                                        <img src={profile.avatar} alt={profile.name} />
                                    ) : (
                                        <span className="pm-avatar-emoji">{profile.avatar}</span>
                                    )}
                                </div>

                                {/* Name */}
                                <h3 className="pm-profile-name">
                                    {profile.name}
                                    {podeAlternarKids(profile) ? (
                                        <button
                                            type="button"
                                            className={`pm-kids-badge pm-kids-toggle${profile.isKids ? '' : ' off'}`}
                                            aria-pressed={profile.isKids === true}
                                            onClick={(e) => { e.stopPropagation(); void alternarKids(profile); }}
                                        >
                                            👶 Kids
                                        </button>
                                    ) : profile.isKids && (
                                        <span className="pm-kids-badge">👶 Kids</span>
                                    )}
                                </h3>

                                {/* PIN Indicator */}
                                {profile.pin && (
                                    <div className="pm-pin-indicator">
                                        <Lock size={14} />
                                        <span>{t('profile', 'pinActive')}</span>
                                    </div>
                                )}

                                {/* Action Buttons */}
                                {/* Hide Edit/Delete buttons for Kids profile */}
                                {!profile.isKids && (
                                    <div className="pm-actions">
                                        <button
                                            className="pm-btn pm-btn-edit"
                                            onClick={(e) => { e.stopPropagation(); handleEditClick(profile); }}
                                        >
                                            <Edit2 size={16} />
                                            <span>{t('profile', 'edit')}</span>
                                        </button>
                                        <button
                                            className="pm-btn pm-btn-delete"
                                            onClick={(e) => { e.stopPropagation(); handleDeleteProfile(profile); }}
                                            disabled={isActive || profiles.length <= 1}
                                        >
                                            <Trash2 size={16} />
                                            <span>{t('profile', 'delete')}</span>
                                        </button>
                                    </div>
                                )}
                            </div>
                        );
                    })}

                    {/* Add New Profile Card */}
                    {profiles.length < 5 && (
                        <button
                            className="pm-add-card"
                            onClick={() => setShowCreateModal(true)}
                            style={{ animationDelay: `${profiles.length * 0.1}s` }}
                        >
                            <div className="pm-add-icon">
                                <Plus size={40} />
                            </div>
                            <span className="pm-add-label">{t('profile', 'addProfile')}</span>
                        </button>
                    )}
                </div>
            </ModalBase>

            {/* Create Profile Modal */}
            {showCreateModal && (
                <CreateProfileModal
                    onClose={() => setShowCreateModal(false)}
                    onProfileCreated={handleProfileCreated}
                />
            )}

            {/* Edit Profile Modal */}
            {editingProfile && (
                <ModalBase className="pm-modal-overlay" aoFechar={() => setEditingProfile(null)} aoClicarFora={() => setEditingProfile(null)} rotulo={t('profile', 'editProfile')}>
                    <div className="pm-modal" onClick={(e) => e.stopPropagation()}>
                        <div className="pm-modal-header">
                            <span className="pm-modal-icon">✏️</span>
                            <h2>{t('profile', 'editProfile')}</h2>
                        </div>

                        <div className="pm-edit-form">
                            <label className="pm-label">{t('profile', 'profileName')}</label>
                            <input
                                type="text"
                                className="pm-input"
                                value={editName}
                                onChange={(e) => setEditName(e.target.value)}
                                placeholder={t('profile', 'enterName')}
                                maxLength={20}
                            />

                            <label className="pm-label">{t('profile', 'avatar')}</label>
                            <div className="pm-avatar-grid">
                                {avatarOptions.map((avatar) => (
                                    <button
                                        key={avatar}
                                        className={`pm-avatar-option ${editAvatar === avatar ? 'selected' : ''}`}
                                        onClick={() => setEditAvatar(avatar)}
                                    >
                                        {avatar}
                                    </button>
                                ))}
                            </div>

                            {/* 🖼️ Imagem própria como avatar */}
                            <input
                                ref={editFileRef}
                                type="file"
                                accept="image/*"
                                onChange={handleEditImageUpload}
                                style={{ display: 'none' }}
                            />
                            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                                {(editAvatar.startsWith('data:image') || editAvatar.startsWith('http')) && (
                                    <img
                                        src={editAvatar}
                                        alt=""
                                        style={{ width: 48, height: 48, borderRadius: 10, objectFit: 'cover', border: '2px solid var(--ns-accent)', flexShrink: 0 }}
                                    />
                                )}
                                <button
                                    className="pm-edit-pin-btn"
                                    style={{ marginTop: 0, flex: 1 }}
                                    onClick={() => editFileRef.current?.click()}
                                >
                                    🖼️ {(editAvatar.startsWith('data:image') || editAvatar.startsWith('http')) ? t('profile', 'changeImage') : t('profile', 'image')}
                                </button>
                            </div>
                            {editError && (
                                <p style={{ color: '#ef4444', fontSize: 13, margin: 0 }}>{editError}</p>
                            )}

                            {/* Edit PIN Button */}
                            <button
                                className="pm-edit-pin-btn"
                                onClick={handleStartEditPin}
                            >
                                <Lock size={16} />
                                {editingProfile.pin ? t('parental', 'changePin') + ' PIN' : t('profile', 'addPin')}
                            </button>
                        </div>

                        <div className="pm-modal-buttons">
                            <button className="pm-btn pm-btn-cancel" onClick={() => setEditingProfile(null)}>
                                {t('profile', 'cancel')}
                            </button>
                            <button
                                className="pm-btn pm-btn-save"
                                onClick={handleSaveEdit}
                                disabled={!editName.trim()}
                            >
                                <Check size={18} />
                                {t('profile', 'save')}
                            </button>
                        </div>
                    </div>
                </ModalBase>
            )}

            {/* Delete Confirmation Modal */}
            {deleteConfirm && (
                <ModalBase className="pm-modal-overlay" aoFechar={() => setDeleteConfirm(null)} aoClicarFora={() => setDeleteConfirm(null)} rotulo={t('profile', 'deleteProfile')}>
                    <div className="pm-modal pm-modal-delete" onClick={(e) => e.stopPropagation()}>
                        <div className="pm-modal-header">
                            <span className="pm-modal-icon danger">🗑️</span>
                            <h2>{t('profile', 'confirmDeleteTitle')}</h2>
                        </div>

                        <p className="pm-delete-msg">
                            <strong>{deleteConfirm.name}</strong>
                            <br />
                            <span className="pm-delete-warning">{t('profile', 'confirmDeleteMessage')}</span>
                        </p>

                        <div className="pm-modal-buttons">
                            <button className="pm-btn pm-btn-cancel" onClick={() => setDeleteConfirm(null)}>
                                {t('profile', 'confirmDeleteCancel')}
                            </button>
                            <button className="pm-btn pm-btn-danger" onClick={confirmDelete}>
                                <Trash2 size={18} />
                                {t('profile', 'confirmDeleteConfirm')}
                            </button>
                        </div>
                    </div>
                </ModalBase>
            )}

            {/* PIN Verification Modal */}
            {pendingActivation && (
                <ModalBase className="pm-pin-overlay" aoFechar={() => setPendingActivation(null)} aoClicarFora={() => setPendingActivation(null)} rotulo={t('profile', 'enterPin')}>
                    <div className="pm-pin-modal" onClick={(e) => e.stopPropagation()}>
                        <div className="pm-pin-header">
                            <span className="pm-pin-icon">🔐</span>
                            <h2>{t('profile', 'enterPin')}</h2>
                            <p>{t('profile', 'protectedProfile').replace('Perfil protegido', 'Perfil')}: <strong>{pendingActivation.name}</strong></p>
                        </div>

                        <div
                            className="pm-pin-input-container"
                            onClick={() => document.getElementById('pm-pin-input')?.focus()}
                        >
                            {[0, 1, 2, 3].map((index) => (
                                <div
                                    key={index}
                                    className={`pm-pin-digit ${pinInput.length > index ? 'filled' : ''} ${pinError ? 'error' : ''}`}
                                >
                                    {pinInput[index] ? '•' : ''}
                                </div>
                            ))}
                        </div>

                        <input
                            id="pm-pin-input"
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
                            className="pm-hidden-pin-input"
                        />

                        {pinError && (
                            <p className="pm-pin-error">
                                <span>⚠️</span> {pinError}
                            </p>
                        )}

                        <div className="pm-pin-buttons">
                            <button className="pm-pin-btn cancel" onClick={() => setPendingActivation(null)}>
                                {t('profile', 'cancel')}
                            </button>
                            <button
                                className="pm-pin-btn submit"
                                onClick={handlePinSubmit}
                                disabled={pinInput.length !== 4}
                            >
                                <Check size={18} />
                                {t('profile', 'enter')}
                            </button>
                        </div>
                    </div>
                </ModalBase>
            )}

            {/* Delete PIN Verification Modal */}
            {pendingDelete && (
                <ModalBase className="pm-pin-overlay" aoFechar={() => setPendingDelete(null)} aoClicarFora={() => setPendingDelete(null)} rotulo={t('profile', 'enterPinToDelete')}>
                    <div className="pm-pin-modal" onClick={(e) => e.stopPropagation()}>
                        <div className="pm-pin-header">
                            <span className="pm-pin-icon">🗑️</span>
                            <h2>{t('profile', 'confirmDeletion')}</h2>
                            <p>{t('profile', 'enterPinToDelete')} <strong>{pendingDelete.name}</strong></p>
                        </div>

                        <div
                            className="pm-pin-input-container"
                            onClick={() => document.getElementById('pm-delete-pin-input')?.focus()}
                        >
                            {[0, 1, 2, 3].map((index) => (
                                <div
                                    key={index}
                                    className={`pm-pin-digit ${deletePinInput.length > index ? 'filled' : ''} ${deletePinError ? 'error' : ''}`}
                                >
                                    {deletePinInput[index] ? '•' : ''}
                                </div>
                            ))}
                        </div>

                        <input
                            id="pm-delete-pin-input"
                            type="password"
                            maxLength={4}
                            value={deletePinInput}
                            onChange={(e) => {
                                setDeletePinInput(e.target.value.replace(/\D/g, ''));
                                setDeletePinError('');
                            }}
                            onKeyPress={(e) => {
                                if (e.key === 'Enter' && deletePinInput.length === 4) {
                                    handleDeletePinSubmit();
                                }
                            }}
                            autoFocus
                            className="pm-hidden-pin-input"
                        />

                        {deletePinError && (
                            <p className="pm-pin-error">
                                <span>⚠️</span> {deletePinError}
                            </p>
                        )}

                        <div className="pm-pin-buttons">
                            <button className="pm-pin-btn cancel" onClick={() => setPendingDelete(null)}>
                                {t('profile', 'cancel')}
                            </button>
                            <button
                                className="pm-pin-btn submit"
                                style={{ background: 'linear-gradient(135deg, #ef4444, #dc2626)' }}
                                onClick={handleDeletePinSubmit}
                                disabled={deletePinInput.length !== 4}
                            >
                                <Trash2 size={18} />
                                {t('profile', 'delete')}
                            </button>
                        </div>
                    </div>
                </ModalBase>
            )}

            {/* Edit PIN Modal */}
            {showEditPin && editingProfile && (
                <ModalBase className="pm-pin-overlay" aoFechar={() => setShowEditPin(false)} aoClicarFora={() => setShowEditPin(false)} rotulo={t('profile', 'enterPin')}>
                    <div className="pm-pin-modal" onClick={(e) => e.stopPropagation()}>
                        <div className="pm-pin-header">
                            <span className="pm-pin-icon">🔑</span>
                            <h2>
                                {pinEditStep === 'verify' && t('profile', 'currentPin')}
                                {pinEditStep === 'new' && t('profile', 'newPin')}
                                {pinEditStep === 'confirm' && t('profile', 'confirmPin')}
                            </h2>
                            <p>
                                {pinEditStep === 'verify' && t('profile', 'enterCurrentPin')}
                                {pinEditStep === 'new' && t('profile', 'enterNewPin')}
                                {pinEditStep === 'confirm' && t('profile', 'reenterNewPin')}
                            </p>
                        </div>

                        <div
                            className="pm-pin-input-container"
                            onClick={() => document.getElementById('pm-edit-pin-input')?.focus()}
                        >
                            {[0, 1, 2, 3].map((index) => {
                                const value = pinEditStep === 'verify' ? currentPinInput :
                                    pinEditStep === 'new' ? newPinInput : confirmPinInput;
                                return (
                                    <div
                                        key={index}
                                        className={`pm-pin-digit ${value.length > index ? 'filled' : ''} ${editPinError ? 'error' : ''}`}
                                    >
                                        {value[index] ? '•' : ''}
                                    </div>
                                );
                            })}
                        </div>

                        <input
                            id="pm-edit-pin-input"
                            type="password"
                            maxLength={4}
                            value={pinEditStep === 'verify' ? currentPinInput : pinEditStep === 'new' ? newPinInput : confirmPinInput}
                            onChange={(e) => {
                                const val = e.target.value.replace(/\D/g, '');
                                setEditPinError('');
                                if (pinEditStep === 'verify') setCurrentPinInput(val);
                                else if (pinEditStep === 'new') setNewPinInput(val);
                                else setConfirmPinInput(val);
                            }}
                            onKeyPress={(e) => {
                                const val = pinEditStep === 'verify' ? currentPinInput : pinEditStep === 'new' ? newPinInput : confirmPinInput;
                                if (e.key === 'Enter' && val.length === 4) {
                                    handleEditPinSubmit();
                                }
                            }}
                            autoFocus
                            className="pm-hidden-pin-input"
                        />

                        {editPinError && (
                            <p className="pm-pin-error">
                                <span>⚠️</span> {editPinError}
                            </p>
                        )}

                        <div className="pm-pin-buttons">
                            <button className="pm-pin-btn cancel" onClick={() => setShowEditPin(false)}>
                                {t('profile', 'cancel')}
                            </button>
                            {pinEditStep === 'verify' && editingProfile.pin && (
                                <button
                                    className="pm-pin-btn submit"
                                    style={{ background: 'linear-gradient(135deg, #ef4444, #dc2626)' }}
                                    onClick={handleRemovePin}
                                    disabled={currentPinInput.length !== 4}
                                >
                                    <Trash2 size={18} />
                                    {t('profile', 'removePin')}
                                </button>
                            )}
                            <button
                                className="pm-pin-btn submit"
                                onClick={handleEditPinSubmit}
                                disabled={(pinEditStep === 'verify' ? currentPinInput : pinEditStep === 'new' ? newPinInput : confirmPinInput).length !== 4}
                            >
                                <Check size={18} />
                                {pinEditStep === 'confirm' ? t('profile', 'save') : t('profile', 'continue')}
                            </button>
                        </div>
                    </div>
                </ModalBase>
            )}

            {/* Fica por ultimo no fragmento e com z-index acima dos modais
                (10002): a recusa pode sair de dentro de um deles. Fecha no
                clique, como o OK do dialogo nativo que ele substituiu. */}
            {aviso && (
                <div className="pm-aviso" role="alert" onClick={() => setAviso('')}>
                    <span aria-hidden="true">⚠️</span>
                    <span>{aviso}</span>
                    <button className="pm-aviso-ok" aria-label={t('common', 'close')} onClick={() => setAviso('')}>
                        <X size={16} />
                    </button>
                </div>
            )}
        </>
    );
}

// CSS Styles
const profileManagerStyles = `
            /* Overlay */
            .profile-manager-overlay {
                position: fixed;
            inset: 0;
            background: linear-gradient(135deg, var(--ns-bg-deep) 0%, var(--ns-bg-panel) 50%, var(--ns-bg-tint) 100%);
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            z-index: 10000;
            padding: 40px;
            overflow-y: auto;
            animation: pmFadeIn 0.4s ease;
}

            @keyframes pmFadeIn {
                from {opacity: 0; }
            to {opacity: 1; }
}

            /* Animated Background */
            .pm-backdrop {
                position: absolute;
            inset: 0;
            pointer-events: none;
            overflow: hidden;
}

            .pm-orb {
                position: absolute;
            border-radius: 50%;
            filter: blur(80px);
            opacity: 0.4;
            animation: pmOrbFloat 15s ease-in-out infinite;
}

            .pm-orb-1 {
                width: 400px;
            height: 400px;
            background: radial-gradient(circle, var(--ns-accent) 0%, transparent 70%);
            top: -100px;
            left: -100px;
}

            .pm-orb-2 {
                width: 350px;
            height: 350px;
            background: radial-gradient(circle, var(--ns-accent-grad-to) 0%, transparent 70%);
            bottom: -50px;
            right: -50px;
            animation-delay: -5s;
}

            .pm-orb-3 {
                width: 300px;
            height: 300px;
            background: radial-gradient(circle, #3b82f6 0%, transparent 70%);
            top: 50%;
            left: 50%;
            transform: translate(-50%, -50%);
            animation-delay: -10s;
}

            @keyframes pmOrbFloat {
                0 %, 100 % { transform: translate(0, 0) scale(1); }
    25% {transform: translate(30px, -30px) scale(1.1); }
            50% {transform: translate(-20px, 20px) scale(0.9); }
            75% {transform: translate(20px, 30px) scale(1.05); }
}

            /* Header */
            .pm-header {
                width: 100%;
            max-width: 1200px;
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin-bottom: 40px;
            position: relative;
            z-index: 1;
            animation: pmSlideDown 0.6s ease;
}

            @keyframes pmSlideDown {
                from {opacity: 0; transform: translateY(-30px); }
            to {opacity: 1; transform: translateY(0); }
}

            .pm-title {
                display: flex;
            align-items: center;
            gap: 16px;
            color: white;
            font-size: 36px;
            font-weight: 800;
            letter-spacing: -0.02em;
}

            .pm-title-icon {
                font - size: 40px;
            animation: pmWave 2s ease-in-out infinite;
}

            @keyframes pmWave {
                0 %, 100 % { transform: rotate(0deg); }
    25% {transform: rotate(15deg); }
            75% {transform: rotate(-10deg); }
}

            .pm-close-btn {
                width: 48px;
            height: 48px;
            border-radius: 50%;
            background: rgba(255, 255, 255, 0.1);
            border: 2px solid rgba(255, 255, 255, 0.2);
            color: white;
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: center;
            transition: all 0.3s ease;
}

            .pm-close-btn:hover {
                background: rgba(255, 255, 255, 0.2);
            border-color: rgba(255, 255, 255, 0.4);
            transform: rotate(90deg);
}

            /* Profiles Grid - Dynamic horizontal layout */
            .pm-profiles-grid {
                width: 100%;
            max-width: 1400px;
            display: flex;
            flex-wrap: wrap;
            justify-content: center;
            gap: 24px;
            position: relative;
            z-index: 1;
}

            /* Profile Card */
            .pm-profile-card {
                position: relative;
            display: flex;
            flex-direction: column;
            align-items: center;
            gap: 16px;
            padding: 28px 20px;
            border-radius: 16px;
            background: rgba(255, 255, 255, 0.05);
            border: 2px solid rgba(255, 255, 255, 0.1);
            transition: all 0.4s cubic-bezier(0.34, 1.56, 0.64, 1);
            animation: pmCardSlideUp 0.6s ease backwards;
            width: 230px;
            flex-shrink: 0;
}

            @keyframes pmCardSlideUp {
                from {opacity: 0; transform: translateY(40px) scale(0.9); }
            to {opacity: 1; transform: translateY(0) scale(1); }
}

            .pm-profile-card:hover {
                transform: translateY(-8px);
            background: rgba(255, 255, 255, 0.08);
            border-color: rgba(var(--ns-accent-rgb), 0.4);
            box-shadow: 0 20px 40px rgba(0, 0, 0, 0.3);
}

            .pm-profile-card.active {
                background: rgba(59, 130, 246, 0.15);
            border-color: #3b82f6;
}

            /* Active Badge */
            .pm-active-badge {
                position: absolute;
            top: 12px;
            right: 12px;
            display: flex;
            align-items: center;
            gap: 4px;
            background: linear-gradient(135deg, #3b82f6, #2563eb);
            color: white;
            padding: 6px 10px;
            border-radius: 20px;
            font-size: 12px;
            font-weight: 600;
            animation: pmBadgePop 0.4s cubic-bezier(0.34, 1.56, 0.64, 1);
}

            @keyframes pmBadgePop {
                from {transform: scale(0); }
            to {transform: scale(1); }
}

            /* Avatar */
            .pm-avatar {
                width: 100px;
            height: 100px;
            border-radius: 50%;
            overflow: hidden;
            background: linear-gradient(135deg, rgba(var(--ns-accent-rgb), 0.2), rgba(var(--ns-accent-grad-to-rgb), 0.2));
            border: 3px solid rgba(255, 255, 255, 0.2);
            display: flex;
            align-items: center;
            justify-content: center;
            transition: all 0.3s ease;
}

            .pm-profile-card:hover .pm-avatar {
                border - color: rgba(var(--ns-accent-rgb), 0.6);
            transform: scale(1.05);
}

            .pm-avatar img {
                width: 100%;
            height: 100%;
            object-fit: cover;
}

            .pm-avatar-emoji {
                font-size: 60px;
}

            /* Profile Name */
            .pm-profile-name {
                color: white;
            font-size: 18px;
            font-weight: 600;
            text-align: center;
            max-width: 100%;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
}

/* Kids Badge */
.pm-kids-badge {
    display: inline-block;
    margin-left: 8px;
    padding: 2px 8px;
    font-size: 11px;
    font-weight: 700;
    border-radius: 20px;
    background: linear-gradient(135deg, #ec4899, #db2777);
    color: white;
    vertical-align: middle;
}

/* O MESMO crachá, agora clicável — aceso = perfil infantil, apagado = comum.
   Reaproveitar o rótulo que já estava na tela mantém o texto igual nos três
   idiomas sem inventar chave de tradução nova. */
.pm-kids-toggle {
    border: none;
    cursor: pointer;
    font-family: inherit;
    line-height: inherit;
}

.pm-kids-toggle.off {
    background: rgba(255, 255, 255, 0.12);
    color: rgba(255, 255, 255, 0.55);
}

            /* PIN Indicator */
            .pm-pin-indicator {
                display: flex;
            align-items: center;
            gap: 6px;
            color: #9ca3af;
            font-size: 13px;
}

            /* Action Buttons */
            .pm-actions {
                display: flex;
            gap: 8px;
            width: 100%;
            margin-top: 8px;
}

            .pm-btn {
                flex: 1;
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 6px;
            padding: 10px 14px;
            border: none;
            border-radius: 10px;
            font-size: 13px;
            font-weight: 600;
            cursor: pointer;
            transition: all 0.3s ease;
}

            .pm-btn-edit {
                background: linear-gradient(135deg, rgba(59, 130, 246, 0.8), rgba(37, 99, 235, 0.8));
            color: white;
}

            .pm-btn-edit:hover {
                background: linear-gradient(135deg, #3b82f6, #2563eb);
            transform: translateY(-2px);
            box-shadow: 0 8px 20px rgba(59, 130, 246, 0.3);
}

            .pm-btn-activate {
                background: linear-gradient(135deg, rgba(34, 197, 94, 0.8), rgba(22, 163, 74, 0.8));
            color: white;
}

            .pm-btn-activate:hover {
                background: linear-gradient(135deg, #22c55e, #16a34a);
            transform: translateY(-2px);
            box-shadow: 0 8px 20px rgba(34, 197, 94, 0.3);
}

            .pm-btn-delete {
                background: rgba(239, 68, 68, 0.15);
            color: #f87171;
}

            .pm-btn-delete:hover:not(:disabled) {
                background: rgba(239, 68, 68, 0.9);
            color: white;
            transform: translateY(-2px);
}

            .pm-btn-delete:disabled {
                opacity: 0.3;
            cursor: not-allowed;
}

            /* Add Profile Card */
            .pm-add-card {
                display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            gap: 16px;
            padding: 28px 20px;
            min-height: 280px;
            border-radius: 16px;
            background: rgba(255, 255, 255, 0.03);
            border: 3px dashed rgba(var(--ns-accent-rgb), 0.3);
            cursor: pointer;
            transition: all 0.4s cubic-bezier(0.34, 1.56, 0.64, 1);
            animation: pmCardSlideUp 0.6s ease backwards;
}

            .pm-add-card:hover {
                background: rgba(var(--ns-accent-rgb), 0.1);
            border-color: var(--ns-accent);
            transform: translateY(-8px) scale(1.02);
}

            .pm-add-icon {
                width: 80px;
            height: 80px;
            border-radius: 50%;
            background: linear-gradient(135deg, rgba(var(--ns-accent-rgb), 0.2), rgba(var(--ns-accent-grad-to-rgb), 0.2));
            display: flex;
            align-items: center;
            justify-content: center;
            color: rgba(var(--ns-accent-rgb), 0.8);
            transition: all 0.3s ease;
}

            .pm-add-card:hover .pm-add-icon {
                background: linear-gradient(135deg, var(--ns-accent), var(--ns-accent-grad-to));
            color: white;
            transform: rotate(90deg) scale(1.1);
}

            .pm-add-label {
                color: rgba(255, 255, 255, 0.6);
            font-size: 16px;
            font-weight: 600;
            transition: color 0.3s ease;
}

            .pm-add-card:hover .pm-add-label {
                color: white;
}

/* Edit PIN Button */
.pm-edit-pin-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    width: 100%;
    padding: 12px 16px;
    margin-top: 16px;
    background: rgba(var(--ns-accent-rgb), 0.15);
    border: 1px solid rgba(var(--ns-accent-rgb), 0.3);
    border-radius: 12px;
    color: var(--ns-accent-light);
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.2s ease;
}

.pm-edit-pin-btn:hover {
    background: rgba(var(--ns-accent-rgb), 0.3);
    border-color: rgba(var(--ns-accent-rgb), 0.5);
    color: white;
    transform: translateY(-2px);
}

            /* Modal Overlay */
            .pm-modal-overlay {
                position: fixed;
            inset: 0;
            background: rgba(0, 0, 0, 0.85);
            backdrop-filter: blur(8px);
            display: flex;
            align-items: center;
            justify-content: center;
            z-index: 10001;
            animation: pmFadeIn 0.3s ease;
}

            /* Modal */
            .pm-modal {
                background: linear-gradient(135deg, #1e293b 0%, #0f172a 100%);
            border-radius: 24px;
            padding: 32px;
            max-width: 480px;
            width: 90%;
            border: 1px solid rgba(var(--ns-accent-rgb), 0.2);
            box-shadow: 0 25px 80px rgba(0, 0, 0, 0.5);
            animation: pmModalSlide 0.4s cubic-bezier(0.34, 1.56, 0.64, 1);
}

            @keyframes pmModalSlide {
                from {opacity: 0; transform: translateY(-50px) scale(0.9); }
            to {opacity: 1; transform: translateY(0) scale(1); }
}

            .pm-modal-header {
                text - align: center;
            margin-bottom: 28px;
}

            .pm-modal-icon {
                font - size: 48px;
            display: block;
            margin-bottom: 12px;
}

            .pm-modal-icon.danger {
                animation: pmShake 0.5s ease;
}

            @keyframes pmShake {
                0 %, 100 % { transform: translateX(0); }
    25% {transform: translateX(-8px); }
            75% {transform: translateX(8px); }
}

            .pm-modal h2 {
                color: white;
            font-size: 24px;
            font-weight: 700;
}

            /* Edit Form */
            .pm-edit-form {
                display: flex;
            flex-direction: column;
            gap: 16px;
            margin-bottom: 28px;
}

            .pm-label {
                color: #9ca3af;
            font-size: 13px;
            font-weight: 600;
            text-transform: uppercase;
            letter-spacing: 0.5px;
}

            .pm-input {
                width: 100%;
            padding: 14px 16px;
            background: rgba(255, 255, 255, 0.08);
            border: 2px solid rgba(255, 255, 255, 0.15);
            border-radius: 12px;
            color: white;
            font-size: 16px;
            outline: none;
            transition: all 0.3s ease;
}

            .pm-input:focus {
                border - color: var(--ns-accent);
            background: rgba(var(--ns-accent-rgb), 0.1);
}

            .pm-avatar-grid {
                display: grid;
            grid-template-columns: repeat(8, 1fr);
            gap: 8px;
}

            .pm-avatar-option {
                width: 44px;
            height: 44px;
            background: rgba(255, 255, 255, 0.08);
            border: 2px solid rgba(255, 255, 255, 0.15);
            border-radius: 10px;
            font-size: 22px;
            cursor: pointer;
            transition: all 0.2s ease;
            display: flex;
            align-items: center;
            justify-content: center;
}

            .pm-avatar-option:hover {
                border - color: rgba(var(--ns-accent-rgb), 0.5);
            background: rgba(var(--ns-accent-rgb), 0.1);
            transform: scale(1.1);
}

            .pm-avatar-option.selected {
                border - color: var(--ns-accent);
            background: rgba(var(--ns-accent-rgb), 0.3);
            transform: scale(1.1);
}

            /* Delete Message */
            .pm-delete-msg {
                color: #9ca3af;
            text-align: center;
            line-height: 1.6;
            margin-bottom: 28px;
}

            .pm-delete-msg strong {
                color: white;
}

            .pm-delete-warning {
                color: #f87171;
            font-size: 13px;
            display: block;
            margin-top: 8px;
}

            /* Modal Buttons */
            .pm-modal-buttons {
                display: flex;
            gap: 12px;
}

            .pm-btn-cancel {
                flex: 1;
            background: rgba(255, 255, 255, 0.1);
            color: rgba(255, 255, 255, 0.8);
            border: 2px solid rgba(255, 255, 255, 0.2);
}

            .pm-btn-cancel:hover {
                background: rgba(255, 255, 255, 0.15);
            border-color: rgba(255, 255, 255, 0.4);
            color: white;
}

            .pm-btn-save {
                flex: 1;
            background: linear-gradient(135deg, var(--ns-accent), var(--ns-accent-grad-to));
            color: white;
            box-shadow: 0 8px 24px rgba(var(--ns-accent-rgb), 0.3);
}

            .pm-btn-save:hover:not(:disabled) {
                transform: translateY(-2px);
            box-shadow: 0 12px 32px rgba(var(--ns-accent-rgb), 0.4);
}

            .pm-btn-save:disabled {
                opacity: 0.5;
            cursor: not-allowed;
}

            .pm-btn-danger {
                flex: 1;
            background: linear-gradient(135deg, #ef4444, #dc2626);
            color: white;
            box-shadow: 0 8px 24px rgba(239, 68, 68, 0.3);
}

            .pm-btn-danger:hover {
                transform: translateY(-2px);
            box-shadow: 0 12px 32px rgba(239, 68, 68, 0.4);
}

/* PIN Verification Modal */
.pm-pin-overlay {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.9);
    backdrop-filter: blur(8px);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 10002;
    animation: pmPinFadeIn 0.3s ease;
}

@keyframes pmPinFadeIn {
    from { opacity: 0; }
    to { opacity: 1; }
}

.pm-pin-modal {
    background: linear-gradient(135deg, #1e293b 0%, #0f172a 100%);
    border-radius: 20px;
    padding: 32px;
    max-width: 480px;
    width: 95%;
    border: 1px solid rgba(var(--ns-accent-rgb), 0.3);
    box-shadow: 0 25px 80px rgba(0, 0, 0, 0.5);
    animation: pmPinModalSlide 0.4s cubic-bezier(0.34, 1.56, 0.64, 1);
}

@keyframes pmPinModalSlide {
    from { opacity: 0; transform: translateY(-30px) scale(0.95); }
    to { opacity: 1; transform: translateY(0) scale(1); }
}

.pm-pin-header {
    text-align: center;
    margin-bottom: 24px;
}

.pm-pin-icon {
    font-size: 48px;
    display: block;
    margin-bottom: 12px;
    animation: pmPinBounce 0.6s ease;
}

@keyframes pmPinBounce {
    0%, 100% { transform: translateY(0); }
    50% { transform: translateY(-10px); }
}

.pm-pin-header h2 {
    color: white;
    font-size: 24px;
    font-weight: 700;
    margin: 0 0 8px 0;
}

.pm-pin-header p {
    color: #9ca3af;
    font-size: 14px;
    margin: 0;
}

.pm-pin-header strong {
    color: var(--ns-accent-light);
}

.pm-pin-input-container {
    display: flex;
    justify-content: center;
    gap: 12px;
    margin: 24px 0;
    position: relative;
    cursor: text;
}

.pm-pin-digit {
    width: 56px;
    height: 64px;
    background: rgba(255, 255, 255, 0.05);
    border: 2px solid rgba(255, 255, 255, 0.2);
    border-radius: 14px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 32px;
    color: white;
    transition: all 0.2s ease;
}

.pm-pin-digit.filled {
    border-color: rgba(var(--ns-accent-rgb), 0.7);
    background: rgba(var(--ns-accent-rgb), 0.15);
    animation: pmPinPop 0.2s ease;
}

@keyframes pmPinPop {
    0% { transform: scale(1); }
    50% { transform: scale(1.1); }
    100% { transform: scale(1); }
}

.pm-pin-digit.error {
    border-color: rgba(239, 68, 68, 0.7);
    animation: pmPinShake 0.5s ease;
}

@keyframes pmPinShake {
    0%, 100% { transform: translateX(0); }
    20% { transform: translateX(-8px); }
    40% { transform: translateX(8px); }
    60% { transform: translateX(-8px); }
    80% { transform: translateX(8px); }
}

.pm-hidden-pin-input {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 64px;
    opacity: 0;
    font-size: 32px;
    text-align: center;
    background: transparent;
    border: none;
    outline: none;
}

.pm-pin-error {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    color: #f87171;
    font-size: 14px;
    margin-bottom: 16px;
    animation: pmPinFadeIn 0.3s ease;
}

.pm-pin-buttons {
    display: flex;
    gap: 12px;
    margin-top: 24px;
}

.pm-pin-btn {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 14px 20px;
    border-radius: 12px;
    font-size: 15px;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.2s ease;
    border: none;
}

.pm-pin-btn.cancel {
    background: rgba(255, 255, 255, 0.1);
    color: #9ca3af;
}

.pm-pin-btn.cancel:hover {
    background: rgba(255, 255, 255, 0.15);
    color: white;
}

.pm-pin-btn.submit {
    background: linear-gradient(135deg, var(--ns-accent), var(--ns-accent-dark));
    color: white;
}

.pm-pin-btn.submit:hover:not(:disabled) {
    transform: translateY(-2px);
    box-shadow: 0 8px 24px rgba(var(--ns-accent-rgb), 0.4);
}

.pm-pin-btn.submit:disabled {
    opacity: 0.5;
    cursor: not-allowed;
}

            /* Responsive */
            @media (max-width: 768px) {
    .profile - manager - overlay {
                padding: 20px;
    }

            .pm-title {
                font - size: 24px;
    }

            .pm-profiles-grid {
                grid - template - columns: repeat(auto-fill, minmax(160px, 1fr));
            gap: 16px;
    }

            .pm-avatar-grid {
                grid - template - columns: repeat(6, 1fr);
    }
}

    .pm-aviso {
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
        z-index: 10003;
        animation: pmPinFadeIn 0.3s ease;
    }

    .pm-aviso-ok {
        display: flex;
        align-items: center;
        background: transparent;
        border: none;
        color: inherit;
        cursor: pointer;
        padding: 0;
    }
            `;
