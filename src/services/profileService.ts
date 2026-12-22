import type { Profile, ProfilesData, CreateProfileData, UpdateProfileData } from '../types/profile';
import { syncTombstones, tombstoneItemKey } from './syncTombstones';
import { logParentalEvent } from './parentalLogService';
import { parentalService } from './parentalService';
import { readJson } from './storageJsonCache';
import { randomSaltHex, hashPinSalgado, hashPinLegado } from './pinCrypto';
import { bloqueioRestanteMs, registrarFalhaPin, registrarAcertoPin, escopoPinPerfil } from './pinTentativas';

const STORAGE_KEY = 'neostream_profiles';
const MAX_PROFILES = 5;
const GUEST_SESSION_KEY = 'neostream_guest_session';

/** PIN novo: sorteia o sal e devolve o par pra gravar junto. */
async function novoPinHash(pin: string): Promise<{ pin: string; pinSalt: string }> {
    const pinSalt = randomSaltHex();
    return { pin: await hashPinSalgado(pin, pinSalt), pinSalt };
}

/**
 * 🔒 Fecha as janelas que o RELOAD da troca de perfil não leva junto.
 *
 * O PiP externo e a janela destacada de multi-view são outras janelas (outros
 * renderers): `window.location.reload()` só recarrega a principal, e elas
 * seguiam tocando o conteúdo do perfil ANTERIOR. Ao entrar num perfil infantil
 * (ou em qualquer perfil com o controle parental ligado) elas fecham. Entre
 * perfis adultos sem parental nada muda.
 *
 * Melhor esforço: falha de IPC (canal ausente num preload antigo, janela já
 * fechada) nunca trava a troca. Vale para toda porta de entrada, porque mora
 * no `setActiveProfile` (e na sessão de convidado, que é outra porta).
 */
function fecharJanelasDestacadas(perfil: Profile): void {
    if (!perfil.isKids && !parentalService.getConfig().enabled) return;
    for (const canal of ['pip:close', 'multiview:close']) {
        try {
            const pedido = window.ipcRenderer?.invoke(canal) as Promise<unknown> | undefined;
            void pedido?.catch(() => undefined);
        } catch { /* sem IPC (testes, preload antigo): a troca segue */ }
    }
}

/**
 * O guia de canais que o celular recebeu é o do perfil ANTERIOR. A página que o
 * publica o limpa ao sair, mas trocar de perfil recarrega o app sem desmontar
 * nada: o main seguia entregando aos celulares a lista do outro perfil.
 */
function esquecerGuiaDoCelular(): void {
    try {
        window.ipcRenderer?.send('web-remote:guide', { channels: [], playingId: '', epg: null });
    } catch { /* sem IPC: nada a limpar */ }
}

// Get all data from storage
// getActiveProfile() é chamado várias vezes por card das grades (todo serviço
// de estado do usuário começa por ele), então a leitura passa pelo cache de
// parse — que revalida pela string crua e devolve o mesmo objeto enquanto o
// texto não muda. Todos os mutadores daqui leem, mutam e SALVAM em seguida.
function getStorageData(): ProfilesData {
    return readJson<ProfilesData>(STORAGE_KEY, { profiles: [], activeProfileId: null });
}

/**
 * 🔒 Conta ao processo principal se o perfil em uso pode entregar gravações.
 *
 * O celular baixa gravação direto do servidor do controle web (`/recording`),
 * sem passar por tela nenhuma. No perfil infantil a página Downloads some, e
 * sem este espelho o endereço continuava entregando qualquer gravação a quem
 * tem o PIN do controle. Sem perfil (tela de escolha) também fecha: sair do
 * perfil infantil não pode ser o jeito de abrir. Sem IPC (testes) não faz nada.
 */
export function espelharPerfilNoMain(): void {
    try {
        const perfil = profileService.getActiveProfile();
        window.ipcRenderer?.send('web-remote:perfil', { gravacoes: perfil !== null && !perfil.isKids });
    } catch { /* sem IPC: o servidor segue com o que sabia */ }
}

// Save data to storage
function saveStorageData(data: ProfilesData): void {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
        // Trocar, criar, editar ou sair: tudo que muda o perfil passa por aqui.
        espelharPerfilNoMain();
    } catch (error) {
        console.error('Error saving profiles to storage:', error);
    }
}

/**
 * Campos que já existiram no perfil e não têm mais leitor. `preferredQuality`
 * era a "qualidade preferida da TV ao vivo": o player ao vivo gravava a cada
 * troca de qualidade e ninguém lia (#D174). Perfil salvo por versão antiga —
 * e backup antigo restaurado, ou perfil adotado do sync de outra máquina —
 * ainda traz a chave, então ela é podada no boot (`initialize`), como o
 * `filterByTMDB` do parental (#D078).
 */
const CHAVES_APOSENTADAS = ['preferredQuality'] as const;

/** Tira as chaves aposentadas de todos os perfis; só grava se tirou alguma. */
function podarChavesAposentadas(): void {
    const data = getStorageData();
    let podou = false;
    for (const perfil of data.profiles as unknown as Record<string, unknown>[]) {
        for (const chave of CHAVES_APOSENTADAS) {
            if (chave in perfil) {
                delete perfil[chave];
                podou = true;
            }
        }
    }
    if (podou) saveStorageData(data);
}

export const GUEST_PROFILE_ID = 'guest';

/**
 * A chave é dado do perfil `profileId`? Os dois formatos que o app usa:
 * `<base>_<id>` (usage_stats, playbackConfig, limite diário, agenda de
 * gravação…) e `<base>_<id>__pl_<playlistId>` (favoritos, Minha Lista,
 * progresso — dono do formato: `playlistScopedKeyFor`).
 *
 * Compara o texto ANTES do `__pl_`, sem regex: o id vem do storage e do sync,
 * e um padrão solto como `_<id>(__pl_|$)` casaria o SUFIXO de playlist de
 * outro perfil — apagar o perfil `default` levaria junto
 * `neostream_profile_<outro>__pl_default` (`default` é o fallback do id de
 * playlist em activePlaylistService).
 */
function chaveDoPerfil(key: string, profileId: string): boolean {
    const sep = key.indexOf('__pl_');
    const semPlaylist = sep === -1 ? key : key.slice(0, sep);
    return semPlaylist.endsWith(`_${profileId}`);
}

/** Apaga do localStorage toda chave por perfil de `profileId` (ver chaveDoPerfil). */
function purgeProfileData(profileId: string): void {
    const doomed: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && chaveDoPerfil(key, profileId)) doomed.push(key);
    }
    doomed.forEach(key => localStorage.removeItem(key));
}

/** Wipe every per-profile localStorage key belonging to the guest profile. */
function purgeGuestData(): void {
    purgeProfileData(GUEST_PROFILE_ID);
}

/**
 * Marca "a sessão de convidado nasceu NESTE carregamento do app".
 *
 * `sessionStorage` morre junto com a janela mas sobrevive ao
 * `window.location.reload()` que o app dá por dentro (trocar de playlist,
 * entrar) — que é exatamente a semântica que falta aqui. Mesmo padrão do
 * `parentalService.unlockSession`.
 */
function marcarSessaoConvidado(): void {
    try { sessionStorage.setItem(GUEST_SESSION_KEY, '1'); } catch { /* storage indisponível */ }
}

/** Falso também quando o storage não responde: nunca purgar no escuro. */
function sessaoConvidadoOrfa(): boolean {
    try { return sessionStorage.getItem(GUEST_SESSION_KEY) !== '1'; } catch { return false; }
}

/**
 * O PiP e o multi-view abrem uma BrowserWindow que carrega o MESMO
 * `index.html`: rodam o boot inteiro do App num browsing context novo, de
 * `sessionStorage` VAZIO, com o app vivo. Sem esta guarda, abrir o PiP no meio
 * de uma sessão de convidado seria lido como "app reaberto" e apagaria os
 * dados dele na cara da pessoa.
 *
 * Janela nova que carregue o `index.html` = mais uma linha nesta lista.
 */
function janelaSecundaria(): boolean {
    const hash = window.location.hash;
    return hash.startsWith('#/pip') || hash.startsWith('#/multiview');
}

// Generate unique ID
function generateId(): string {
    return Date.now().toString(36) + Math.random().toString(36).substring(2);
}

/**
 * Reescreve um PIN legado no formato salgado. Roda no acerto do PIN — o único
 * instante em que o app conhece o PIN em texto.
 *
 * Relê o storage DEPOIS do hash de propósito: o blob `neostream_profiles` tem
 * outros escritores (o `sync:apply-remote` do App.tsx e o `saveProfile` do
 * watchLater), e gravar um snapshot capturado antes do await desfaria a escrita
 * deles em silêncio.
 */
async function ressalgar(profileId: string, pin: string): Promise<void> {
    const pinSalt = randomSaltHex();
    const salgado = await hashPinSalgado(pin, pinSalt);
    const fresh = getStorageData();
    const alvo = fresh.profiles.find(p => p.id === profileId);
    if (!alvo) return;
    alvo.pin = salgado;
    alvo.pinSalt = pinSalt;
    saveStorageData(fresh);
}

export const profileService = {
    // Get all profiles
    getAllProfiles(): Profile[] {
        const data = getStorageData();
        return data.profiles;
    },

    // Get active profile
    getActiveProfile(): Profile | null {
        const data = getStorageData();
        if (!data.activeProfileId) return null;
        return data.profiles.find(p => p.id === data.activeProfileId) || null;
    },

    // Set active profile
    setActiveProfile(profileId: string): boolean {
        const data = getStorageData();
        const profile = data.profiles.find(p => p.id === profileId);
        if (!profile) return false;

        // Leaving the guest session: wipe its data and drop the entry.
        if (data.activeProfileId === GUEST_PROFILE_ID && profileId !== GUEST_PROFILE_ID) {
            purgeGuestData();
            data.profiles = data.profiles.filter(p => p.id !== GUEST_PROFILE_ID);
        }

        const mudou = data.activeProfileId !== profileId;
        data.activeProfileId = profileId;
        profile.lastUsed = new Date().toISOString();
        saveStorageData(data);

        // 🔒 Trocar de perfil TRANCA a liberação parental de CONTEÚDO da sessão.
        //
        // `unlockSession()` grava em `sessionStorage`, que sobrevive ao
        // `window.location.reload()` que o app dá por dentro — inclusive ao
        // reload de entrar em outro perfil. Sem esta linha, o adulto libera o
        // conteúdo com o PIN, passa o controle para o perfil infantil e a
        // liberação ia junto: o gate inteiro (`isParentalActive`) lê essa
        // mesma chave de sessão, sem olhar quem está usando o app.
        //
        // Tranca também ao reentrar no MESMO perfil, de propósito: falhar
        // FECHADO é o lado certo de um portão parental, e a comparação
        // `activeProfileId !== profileId` só economizaria uma escrita.
        parentalService.lockSession();
        // Só quando o perfil MUDA: o PiP e o multi-view destacado são o mesmo
        // app em outra janela, e o modo infantil por horário reativa o perfil no
        // boot de cada uma — a janela se fechava sozinha logo depois de abrir.
        if (mudou) {
            fecharJanelasDestacadas(profile);
            esquecerGuiaDoCelular();
        }

        // Profile-personalized accent: switching profiles re-themes the app —
        // como CAMADA. Chamar `setTheme` aqui reescrevia a cor que o dono
        // escolheu em Aparência, e o perfil SEM cor não restaurava nada: ficava
        // a cor do último perfil colorido que passou por aqui. E dá pra
        // acontecer sem ninguém clicar em nada — o modo infantil por horário
        // troca de perfil sozinho no boot.
        void import('./themeService').then(({ themeService, ACCENT_PRESETS }) => {
            const preset = ACCENT_PRESETS.find(p => p.id === profile.accentColor);
            themeService.setProfileAccent(preset ? preset.id : null);
        });
        return true;
    },

    // Clear active profile (logout)
    clearActiveProfile(): void {
        const data = getStorageData();
        if (data.activeProfileId === GUEST_PROFILE_ID) {
            purgeGuestData();
            data.profiles = data.profiles.filter(p => p.id !== GUEST_PROFILE_ID);
        }
        data.activeProfileId = null;
        saveStorageData(data);
        // 🔒 Sair do perfil também tranca a liberação parental de CONTEÚDO
        // (ver setActiveProfile). A `sessionStorage` sobrevive ao logout: sem
        // isto, quem entra depois pela tela de perfis — como convidado, que
        // não passa por setActiveProfile — herdava o catálogo liberado.
        parentalService.lockSession();
    },

    /**
     * Start a fresh guest session: temporary profile that leaves no trace —
     * any previous guest data is wiped now, and again when the session ends
     * (profile switch or logout). Doesn't count toward the profile limit.
     */
    startGuestSession(): Profile {
        purgeGuestData();
        const data = getStorageData();
        const now = new Date().toISOString();
        const guest: Profile = {
            id: GUEST_PROFILE_ID,
            name: 'Convidado',
            avatar: '🎭',
            isGuest: true,
            watchLater: [],
            continueWatching: [],
            createdAt: now,
            lastUsed: now
        };
        data.profiles = [...data.profiles.filter(p => p.id !== GUEST_PROFILE_ID), guest];
        data.activeProfileId = GUEST_PROFILE_ID;
        saveStorageData(data);
        marcarSessaoConvidado();
        // 🔒 Entrar como convidado é trocar de perfil, só que por outra porta:
        // a liberação de conteúdo do dono não vai junto (ver setActiveProfile).
        parentalService.lockSession();
        fecharJanelasDestacadas(guest);
        esquecerGuiaDoCelular();
        return guest;
    },

    /** True while a guest session is active. */
    isGuestActive(): boolean {
        return this.getActiveProfile()?.isGuest === true;
    },

    // Create new profile
    async createProfile(profileData: CreateProfileData): Promise<Profile | null> {
        const data = getStorageData();

        // Check limit (the transient guest entry doesn't count)
        if (data.profiles.filter(p => !p.isGuest).length >= MAX_PROFILES) {
            console.error(`Cannot create profile: maximum of ${MAX_PROFILES} profiles reached`);
            return null;
        }

        // Validate name
        if (!profileData.name || profileData.name.trim().length === 0) {
            console.error('Profile name is required');
            return null;
        }

        if (profileData.name.length > 20) {
            console.error('Profile name must be 20 characters or less');
            return null;
        }

        const now = new Date().toISOString();
        const newProfile: Profile = {
            id: generateId(),
            name: profileData.name.trim(),
            avatar: profileData.avatar,
            ...(profileData.pin ? await novoPinHash(profileData.pin) : {}),
            isKids: profileData.isKids || false,
            accentColor: profileData.accentColor,
            watchLater: [],
            continueWatching: [],
            createdAt: now,
            lastUsed: now
        };

        data.profiles.push(newProfile);

        // If this is the first profile, set it as active
        if (data.profiles.length === 1) {
            data.activeProfileId = newProfile.id;
        }

        saveStorageData(data);
        return newProfile;
    },

    // Update profile
    async updateProfile(profileId: string, updates: UpdateProfileData): Promise<boolean> {
        const data = getStorageData();
        const profile = data.profiles.find(p => p.id === profileId);
        if (!profile) return false;

        if (updates.name !== undefined) {
            if (updates.name.trim().length === 0 || updates.name.length > 20) {
                console.error('Invalid profile name');
                return false;
            }
            profile.name = updates.name.trim();
        }

        if (updates.avatar !== undefined) {
            profile.avatar = updates.avatar;
        }

        if (updates.pin !== undefined) {
            if (updates.pin === null) {
                // Remove PIN — o sal vai junto, senão sobra sal órfão apontando
                // pra um formato que não existe mais neste registro.
                delete profile.pin;
                delete profile.pinSalt;
            } else {
                const novo = await novoPinHash(updates.pin);
                profile.pin = novo.pin;
                profile.pinSalt = novo.pinSalt;
            }
        }

        // 👶 Virar infantil (ou deixar de ser). O campo já existia em
        // `UpdateProfileData` e o `createProfile` já o gravava, mas aqui ele era
        // descartado em silêncio: `updateProfile(id, { isKids: true })` devolvia
        // `true` e o perfil continuava adulto — um contrato que mentia.
        if (updates.isKids !== undefined) {
            profile.isKids = updates.isKids;
            // Sair do modo infantil larga a whitelist de canais. Ela é gerida
            // EM CONJUNTO (`toggleKidsChannel` escreve em todos os perfis kids
            // de uma vez) e só é lida por `getKidsAllowedChannelIds`, que ignora
            // quem não é kids: presa num perfil adulto ela fica invisível, para
            // de receber as remoções do responsável e, no dia em que o perfil
            // voltasse a ser infantil, ressuscitaria canais já tirados de lá.
            if (!updates.isKids) delete profile.allowedChannelIds;
        }

        if (updates.accentColor !== undefined) {
            profile.accentColor = updates.accentColor;
        }

        saveStorageData(data);
        return true;
    },

    // Delete profile
    deleteProfile(profileId: string): boolean {
        const data = getStorageData();

        // Cannot delete active profile
        if (data.activeProfileId === profileId) {
            console.error('Cannot delete active profile');
            return false;
        }

        const index = data.profiles.findIndex(p => p.id === profileId);
        if (index === -1) return false;

        data.profiles.splice(index, 1);
        saveStorageData(data);
        // A confirmação promete "o progresso de exibição e os favoritos deste
        // perfil serão perdidos": sem isto só a entrada saía do registro e
        // favoritos, progresso, estatísticas, limite diário e agenda de
        // gravação ficavam órfãos no disco — e voltavam inteiros para um
        // perfil que reaparecesse com o mesmo id. O perfil ATIVO nunca chega
        // aqui (guarda acima), então nenhuma tela está lendo essas chaves.
        purgeProfileData(profileId);
        // Ledger de deleções: sem tombstone o unionById do sync trata o perfil
        // como "novidade do outro lado" e ele volta no ciclo seguinte.
        syncTombstones.record(STORAGE_KEY, tombstoneItemKey(profileId));
        return true;
    },

    // Verify PIN
    async verifyPin(profileId: string, pin: string): Promise<boolean> {
        const profile = getStorageData().profiles.find(p => p.id === profileId);
        if (!profile) return false;

        // No PIN set
        if (!profile.pin) return true;

        // Muitas tentativas erradas: nem confere o hash enquanto durar o bloqueio.
        const escopo = escopoPinPerfil(profileId);
        if (bloqueioRestanteMs(escopo) > 0) return false;

        // O critério é "o hash salgado bateu?", NÃO "existe pinSalt?". Um perfil
        // pode chegar aqui com sal presente e hash no formato antigo: ele nasce
        // migrado numa máquina, viaja inteiro pelo sync, e uma build antiga na
        // outra ponta regrava só o `pin`. Decidir pela presença do sal deixaria
        // esse perfil TRANCADO pra sempre — e apagar ou editar o perfil também
        // pede PIN, nas duas telas de gerenciar (ver protecaoDePerfil.ts; até
        // 09/2026 a tela de boot não pedia nada).
        let ok = profile.pinSalt
            ? (await hashPinSalgado(pin, profile.pinSalt)) === profile.pin
            : false;

        if (!ok && (await hashPinLegado(pin)) === profile.pin) {
            ok = true;
            await ressalgar(profileId, pin);
        }

        if (ok) registrarAcertoPin(escopo); else registrarFalhaPin(escopo);
        logParentalEvent(ok ? 'pin_ok' : 'pin_fail', `PIN do perfil ${profile.name}`);
        return ok;
    },

    // Check if profile has PIN
    /** 👶 União das whitelists de canais de todos os perfis kids. */
    getKidsAllowedChannelIds(): Set<string> {
        const data = getStorageData();
        const ids = new Set<string>();
        for (const profile of data.profiles) {
            if (!profile.isKids) continue;
            for (const id of profile.allowedChannelIds ?? []) ids.add(id);
        }
        return ids;
    },

    /**
     * Alterna um canal na whitelist dos perfis kids: presente em algum →
     * remove de todos; ausente → adiciona a todos (gestão em conjunto).
     */
    toggleKidsChannel(streamId: string): { allowed: boolean; kidsCount: number } {
        const data = getStorageData();
        const kids = data.profiles.filter(p => p.isKids);
        if (kids.length === 0) return { allowed: false, kidsCount: 0 };
        const present = kids.some(p => (p.allowedChannelIds ?? []).includes(streamId));
        for (const profile of kids) {
            const current = new Set(profile.allowedChannelIds ?? []);
            if (present) current.delete(streamId);
            else current.add(streamId);
            profile.allowedChannelIds = [...current];
        }
        saveStorageData(data);
        return { allowed: !present, kidsCount: kids.length };
    },

    hasPin(profileId: string): boolean {
        const data = getStorageData();
        const profile = data.profiles.find(p => p.id === profileId);
        return profile ? !!profile.pin : false;
    },

    // Migrate existing Watch Later data to default profile
    migrateExistingData(): void {
        const data = getStorageData();

        // Only migrate if no profiles exist
        if (data.profiles.length > 0) return;

        try {
            // Check for old Watch Later data
            const oldWatchLater = localStorage.getItem('watchLater');
            if (oldWatchLater) {
                const items = JSON.parse(oldWatchLater);

                // Create default profile with old data
                const now = new Date().toISOString();
                const defaultProfile: Profile = {
                    id: 'default',
                    name: 'Default',
                    avatar: '👤',
                    watchLater: items,
                    continueWatching: [],
                    createdAt: now,
                    lastUsed: now
                };

                data.profiles.push(defaultProfile);
                data.activeProfileId = 'default';
                saveStorageData(data);

                // Remove old data
                localStorage.removeItem('watchLater');
            }
        } catch (error) {
            console.error('Error migrating existing data:', error);
        }
    },

    // Initialize (call on app start)
    initialize(): void {
        // A sessão de convidado só vale enquanto o app está aberto: um boot sem
        // a marca = app reaberto, então encerra e purga, que é o que o botão
        // promete ("Entrar como convidado (sem histórico)"). Antes reabrir o
        // app caía DENTRO da sessão antiga, com o histórico dela intacto.
        //
        // Vem ANTES do migrateExistingData de propósito: se o convidado era a
        // única entrada, o ramo `profiles.length === 0` recria o kids-default
        // em vez de deixar a tela de perfis vazia.
        if (!janelaSecundaria()
            && getStorageData().activeProfileId === GUEST_PROFILE_ID
            && sessaoConvidadoOrfa()) {
            this.clearActiveProfile();
        }

        this.migrateExistingData();
        podarChavesAposentadas();

        // Create default Kids profile if no profiles exist
        const data = getStorageData();
        if (data.profiles.length === 0) {
            const now = new Date().toISOString();
            const kidsProfile: Profile = {
                id: 'kids-default',
                name: 'Kids',
                avatar: '👶',
                isKids: true,
                watchLater: [],
                continueWatching: [],
                createdAt: now,
                lastUsed: now
            };
            data.profiles.push(kidsProfile);
            saveStorageData(data);
        }
    }
};
