// 📚 Item 27 + 🎞️ Item 30: "Minha lista" — Favoritos, Ver depois e a Fila
// manual de reprodução numa página única com abas.
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Favorites } from './Favorites';
import { WatchLater } from './WatchLater';
import { queueService, type QueuedItem } from '../services/queueService';
import { useLanguage } from '../services/languageService';
import { usePortaoDasListas } from '../hooks/usePortaoDasListas';
import { resolveMyListTab, MY_LIST_TAB_KEY, type MyListTab } from './myListTab';

function QueuePanel() {
    const { t } = useLanguage();
    // 🔒 `todos` é a fila SALVA; `items` é o que este perfil pode ver. Mover e
    // remover agem por id na fila salva, sem bagunçar os escondidos.
    const [todos, setTodos] = useState<QueuedItem[]>(() => queueService.getAll());
    const { pronto, podeVer } = usePortaoDasListas();
    const items = useMemo(() => todos.filter(item => podeVer('movie', item.id, item.name)), [todos, podeVer]);

    // Mover um passo VISÍVEL: pula os escondidos que estiverem no caminho.
    const mover = (id: string, direcao: -1 | 1) => {
        const lista = queueService.getAll();
        const origem = lista.findIndex(item => item.id === id);
        let destino = origem + direcao;
        while (destino >= 0 && destino < lista.length && !podeVer('movie', lista[destino].id, lista[destino].name)) destino += direcao;
        if (origem < 0 || destino < 0 || destino >= lista.length) return;
        let atual = lista;
        for (let passo = Math.abs(destino - origem); passo > 0; passo--) atual = queueService.move(id, direcao);
        setTodos(atual);
    };

    if (!pronto) {
        return (
            <div style={{ padding: 60, textAlign: 'center', color: 'rgba(255,255,255,0.6)' }}>
                {t('common', 'loading')}
            </div>
        );
    }

    if (items.length === 0) {
        return (
            <div style={{ padding: 60, textAlign: 'center', color: 'rgba(255,255,255,0.6)' }}>
                <div style={{ fontSize: 40, marginBottom: 12 }}>🎞️</div>
                <div style={{ fontSize: 15, fontWeight: 600 }}>{t('myListPage', 'queueEmpty')}</div>
                <div style={{ fontSize: 13, marginTop: 6 }}>{t('myListPage', 'queueEmptyHint')}</div>
            </div>
        );
    }

    const buttonStyle: React.CSSProperties = {
        width: 30, height: 30, borderRadius: 8, border: '1px solid rgba(255,255,255,0.2)',
        background: 'rgba(255,255,255,0.06)', color: 'white', cursor: 'pointer', fontSize: 13,
    };

    return (
        <div style={{ padding: '18px 26px', display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 720 }}>
            <div style={{ color: 'rgba(255,255,255,0.55)', fontSize: 12 }}>{t('myListPage', 'queueHint')}</div>
            {items.map((item, index) => (
                <div
                    key={item.id}
                    style={{
                        display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px',
                        borderRadius: 12, background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)',
                    }}
                >
                    <span style={{ color: 'var(--ns-accent-light, #a78bfa)', fontWeight: 800, width: 24, textAlign: 'center' }}>{index + 1}</span>
                    {item.cover && <img src={item.cover} alt="" style={{ width: 34, height: 50, objectFit: 'cover', borderRadius: 6 }} />}
                    <span style={{ flex: 1, color: 'white', fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.name}</span>
                    <button style={buttonStyle} title="↑" onClick={() => mover(item.id, -1)}>↑</button>
                    <button style={buttonStyle} title="↓" onClick={() => mover(item.id, 1)}>↓</button>
                    <button style={{ ...buttonStyle, color: '#f87171' }} title="✕" onClick={() => setTodos(queueService.remove(item.id))}>✕</button>
                </div>
            ))}
        </div>
    );
}

export function MyList() {
    const { t } = useLanguage();
    // Deep-link: /dashboard/my-list?tab=watchLater — usado pelos atalhos da Home
    // e pelas rotas legadas watch-later/favorites (App.tsx). A regra de quem
    // vence mora em myListTab.ts, com teste.
    const [searchParams] = useSearchParams();
    const [tab, setTab] = useState<MyListTab>(() =>
        resolveMyListTab(searchParams.get('tab'), localStorage.getItem(MY_LIST_TAB_KEY)));

    const choose = (next: MyListTab) => {
        localStorage.setItem(MY_LIST_TAB_KEY, next);
        setTab(next);
    };

    const tabStyle = (active: boolean): React.CSSProperties => ({
        padding: '10px 22px',
        borderRadius: 999,
        border: active ? '1px solid rgba(255,255,255,0.35)' : '1px solid rgba(255,255,255,0.12)',
        background: active ? 'var(--ns-accent, #7c3aed)' : 'rgba(255,255,255,0.06)',
        color: 'white',
        fontSize: 14,
        fontWeight: 700,
        cursor: 'pointer',
    });

    // O painel (Dashboard) corta o que passa da altura da tela: quem rola é a
    // área abaixo das abas. O `key` faz cada aba abrir no topo.
    return (
        <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
            <div
                style={{
                    position: 'relative', flexShrink: 0, zIndex: 50,
                    display: 'flex', gap: 10, padding: '14px 24px',
                    background: 'rgba(10, 10, 22, 0.92)', backdropFilter: 'blur(8px)',
                    borderBottom: '1px solid rgba(255,255,255,0.08)',
                }}
            >
                <button style={tabStyle(tab === 'favorites')} onClick={() => choose('favorites')}>
                    ❤️ {t('myListPage', 'tabFavorites')}
                </button>
                <button style={tabStyle(tab === 'watchLater')} onClick={() => choose('watchLater')}>
                    🔖 {t('myListPage', 'tabWatchLater')}
                </button>
                <button style={tabStyle(tab === 'queue')} onClick={() => choose('queue')}>
                    🎞️ {t('myListPage', 'tabQueue')}
                </button>
            </div>
            <div key={tab} style={{ flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden' }}>
                {tab === 'favorites' && <Favorites />}
                {tab === 'watchLater' && <WatchLater />}
                {tab === 'queue' && <QueuePanel />}
            </div>
        </div>
    );
}
