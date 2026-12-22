import { useRef, useState } from 'react';
import { profileService } from '../services/profileService';
import { textoErroPin, escopoPinPerfil } from '../services/pinTentativas';
import type { Profile } from '../types/profile';
import { CreateProfileModal } from './CreateProfileModal';
import { ModalBase } from './ModalBase';
import { X, Edit2, Trash2, Plus, Lock, Check } from 'lucide-react';
import { useLanguage } from '../services/languageService';
import { bloqueioParaApagar, chaveDoBloqueio, exigePinParaMexer } from '../services/protecaoDePerfil';
import './ProfileManager.css';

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
