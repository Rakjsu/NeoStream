import type { ItemDaHome as ItemDoPortao } from '../../hooks/useHomeContentGate';
import { descreverItemDaHome } from '../../hooks/useHomeContentGate';
import { contentKeysOf, normalizeContentName } from '../../services/contentGate';
import { renderContentCard, type ContextoDoCard } from './renderContentCard';
import type { ContinueWatchingItem, HomeContentItem, MovieData, SeriesData } from './types';

export interface ContextoDaFileira extends ContextoDoCard {
    isVisible: boolean;
    isKidsProfile: boolean;
    hiddenItems: Set<string>;
    passaNoPortao: (item: ItemDoPortao) => boolean;
    removeFromContinue: (itemId: string, itemType: 'series' | 'movie') => void;
    blockRecommendation: (item: HomeContentItem) => void;
}

/**
 * Fileira (carrossel) com rolagem por setas. Função simples (NÃO componente):
 * chamada inline para o React reconciliar os elementos no lugar — sem remontar
 * a cada render, a posição de rolagem do carrossel sobrevive.
 */
export function renderContentSection(ctx: ContextoDaFileira, { title, items, type, showProgress = false, sectionIndex = 0 }: {
    title: string;
    items: HomeContentItem[];
    type: 'continue' | 'series' | 'movie' | 'recommendations';
    showProgress?: boolean;
    sectionIndex?: number;
}) {
    const { isVisible, isKidsProfile, hiddenItems, passaNoPortao, removeFromContinue, blockRecommendation } = ctx;

    // Filter out hidden items for Kids profile (chave: normalizeContentName,
    // a mesma do indexedDBCache e do portão).
    const visibleItems = items.filter(item => {
        // Nome, categoria e tipo do item DESTA fileira. A tradução mora no
        // hook (e é testada lá) porque é ela que decide se o portão julga
        // com a categoria certa ou com as mãos vazias.
        const alvo = descreverItemDaHome(item, type);

        // Oculto descoberto AGORA: o clique acrescenta a chave em
        // `hiddenItems`, e é isso que faz o card sumir sem recarregar a
        // Home. O portão abaixo só conhece o que já estava gravado.
        if (isKidsProfile && hiddenItems.has(`${alvo.kind}_${normalizeContentName(alvo.name)}`)) return false;
        // Chave antiga (antes da N135): o que o usuario ocultou segue oculto.
        if (isKidsProfile && contentKeysOf(alvo.name).some(chave => hiddenItems.has(`${alvo.kind}_${chave}`))) return false;

        // 🔒 Portão parental/infantil — o mesmo das grades de Filmes e
        // Séries. Sem ele estas fileiras saíam do catálogo cru.
        return passaNoPortao(alvo);
    });

    if (visibleItems.length === 0) return null;

    // The arrows find their carousel track through the section root —
    // no element state needed (this is a plain render function).
    const scroll = (e: React.MouseEvent<HTMLButtonElement>, direction: 'left' | 'right') => {
        const container = e.currentTarget.closest('[data-carousel-section]')?.querySelector<HTMLDivElement>('[data-carousel-track]');
        if (!container) return;
        const scrollAmount = 340; // ~2 cards
        const newPosition = direction === 'left'
            ? Math.max(0, container.scrollLeft - scrollAmount)
            : container.scrollLeft + scrollAmount;
        container.scrollTo({ left: newPosition, behavior: 'smooth' });
    };

    return (
        <div
            data-carousel-section
            style={{
                marginBottom: 32,
                position: 'relative',
                opacity: isVisible ? 1 : 0,
                transform: isVisible ? 'translateY(0)' : 'translateY(30px)',
                transition: `all 0.6s ease ${sectionIndex * 0.15}s`
            }}
        >
            <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 16
            }}>
                <h2 style={{
                    fontSize: 18,
                    fontWeight: 600,
                    color: 'white',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    margin: 0
                }}>
                    {title}
                    <span style={{
                        fontSize: 12,
                        color: 'rgba(255, 255, 255, 0.5)',
                        fontWeight: 400
                    }}>({visibleItems.length})</span>
                </h2>

                {/* Navigation arrows */}
                <div style={{ display: 'flex', gap: 8 }}>
                    <button
                        className="nav-arrow nav-arrow-left"
                        onClick={(e) => scroll(e, 'left')}
                        style={{
                            width: 36,
                            height: 36,
                            borderRadius: '50%',
                            background: 'rgba(255, 255, 255, 0.1)',
                            border: '1px solid rgba(255, 255, 255, 0.2)',
                            color: 'white',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: 16,
                            transition: 'all 0.2s'
                        }}
                        onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(var(--ns-accent-rgb), 0.4)'}
                        onMouseLeave={(e) => e.currentTarget.style.background = 'rgba(255, 255, 255, 0.1)'}
                    >
                        <span className="arrow-icon">←</span>
                    </button>
                    <button
                        className="nav-arrow nav-arrow-right"
                        onClick={(e) => scroll(e, 'right')}
                        style={{
                            width: 36,
                            height: 36,
                            borderRadius: '50%',
                            background: 'rgba(255, 255, 255, 0.1)',
                            border: '1px solid rgba(255, 255, 255, 0.2)',
                            color: 'white',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: 16,
                            transition: 'all 0.2s'
                        }}
                        onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(var(--ns-accent-rgb), 0.4)'}
                        onMouseLeave={(e) => e.currentTarget.style.background = 'rgba(255, 255, 255, 0.1)'}
                    >
                        <span className="arrow-icon">→</span>
                    </button>
                </div>
            </div>

            {/* Carousel container */}
            <div
                data-carousel-track
                style={{
                    display: 'flex',
                    gap: 16,
                    overflowX: 'auto',
                    overflowY: 'visible',
                    paddingBottom: 20,
                    paddingTop: 20,
                    scrollBehavior: 'smooth',
                    scrollbarWidth: 'none',
                    msOverflowStyle: 'none'
                }}
            >
                {visibleItems.slice(0, 30).map((item, index) => {
                    const isSeries = 'series_id' in item;
                    const isContinueItem = type === 'continue';
                    const continueItem = item as ContinueWatchingItem;
                    const itemId = isContinueItem
                        ? continueItem.id
                        : (isSeries ? (item as SeriesData).series_id : (item as MovieData).stream_id);
                    const cardType = type === 'recommendations'
                        ? (isSeries ? 'series' : 'movie')
                        : type === 'continue' ? type : type;

                    return renderContentCard(ctx, {
                        key: `${type}-${itemId}-${index}`,
                        item,
                        type: cardType as 'continue' | 'series' | 'movie',
                        showProgress,
                        rating: isSeries ? (item as SeriesData).rating : (item as MovieData).rating,
                        onRemove: isContinueItem
                            ? () => removeFromContinue(continueItem.id, continueItem.type)
                            : type === 'recommendations'
                                ? () => blockRecommendation(item)
                                : undefined
                    });
                })}
            </div>

            {/* Gradient fade edges */}
            <div style={{
                position: 'absolute',
                top: 48,
                left: 0,
                width: 40,
                height: 'calc(100% - 48px)',
                background: 'linear-gradient(90deg, rgba(15, 15, 35, 1) 0%, transparent 100%)',
                pointerEvents: 'none',
                opacity: 0.5,
                transition: 'opacity 0.3s'
            }} />
            <div style={{
                position: 'absolute',
                top: 48,
                right: 0,
                width: 40,
                height: 'calc(100% - 48px)',
                background: 'linear-gradient(270deg, rgba(15, 15, 35, 1) 0%, transparent 100%)',
                pointerEvents: 'none'
            }} />
        </div >
    );
}
