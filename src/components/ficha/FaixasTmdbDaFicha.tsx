import { fetchPersonFilmography, type TMDBCollection, type TMDBSimilarItem, type TMDBCastMember } from '../../services/tmdb';
import { useLanguage } from '../../services/languageService';

type AbrirItemDoCatalogo = (kind: 'vod' | 'series', catalogId: string) => void;
type ItemNoCatalogo = { item: TMDBSimilarItem; catalogId: string };

/** 🎬 Coleção TMDB (franquia). */
export function FaixaDaColecao({ collection, tmdbId, collectionInCatalog, collectionIndexKnown, contentId, openCatalogItem }: {
    collection: TMDBCollection;
    tmdbId: number | undefined;
    collectionInCatalog: Map<number, string>;
    collectionIndexKnown: boolean;
    contentId: string;
    openCatalogItem: AbrirItemDoCatalogo;
}) {
    const { t } = useLanguage();
    return (
        <div style={{ marginTop: 24 }}>
            <h3 style={{ color: 'white', fontSize: 15, fontWeight: 700, marginBottom: 10 }}>
                🎬 {collection.name}
            </h3>
            <div style={{ display: 'flex', gap: 10, overflowX: 'auto', paddingBottom: 6 }}>
                {collection.parts.map(part => {
                    const isCurrent = part.id === tmdbId;
                    const catalogId = collectionInCatalog.get(part.id);
                    // Remake de mesmo título ("Halloween" 1978 × 2018) normaliza
                    // igual e cai no id DESTA ficha: botão só a reabriria.
                    const opensThisSheet = catalogId === contentId;
                    // Apagada só quando o índice JÁ respondeu COM filmes e a parte
                    // não está nele. Provedor fora do ar devolve o índice vazio
                    // (resolvido, não rejeitado): aí não dá pra afirmar nada.
                    const missing = !isCurrent && collectionIndexKnown && !catalogId;
                    const cardBody = (<>
                        {part.poster_path ? (
                            <img
                                src={`https://image.tmdb.org/t/p/w185${part.poster_path}`}
                                alt={part.title}
                                loading="lazy"
                                style={{
                                    width: 92, height: 138, objectFit: 'cover', borderRadius: 8,
                                    border: part.id === tmdbId
                                        ? '2px solid var(--ns-accent)'
                                        : '2px solid transparent'
                                }}
                            />
                        ) : (
                            <div style={{ width: 92, height: 138, borderRadius: 8, background: 'rgba(255,255,255,0.06)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 24 }}>🎬</div>
                        )}
                        <p style={{ color: 'rgba(255,255,255,0.7)', fontSize: 11, marginTop: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {part.title}{part.release_date ? ` (${part.release_date.slice(0, 4)})` : ''}
                        </p>
                    </>);
                    // Mesmo par dos Parecidos: existe no app e não é o filme
                    // aberto → botão que abre a ficha dele.
                    if (catalogId && !isCurrent && !opensThisSheet) {
                        return (
                            <button
                                key={part.id}
                                onClick={() => openCatalogItem('vod', catalogId)}
                                title={part.title}
                                style={{ width: 92, flexShrink: 0, background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left' }}
                            >
                                {cardBody}
                            </button>
                        );
                    }
                    return (
                        <div
                            key={part.id}
                            style={{ width: 92, flexShrink: 0, ...(missing ? { opacity: 0.4 } : {}) }}
                            title={missing ? `${part.title} — ${t('contentModal', 'notInCatalog')}` : part.title}
                        >
                            {cardBody}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

/** 🍿 Parecidos com este (TMDB /similar, só o que existe no app). */
export function FaixaDeParecidos({ similarInCatalog, contentType, openCatalogItem }: {
    similarInCatalog: ItemNoCatalogo[];
    contentType: 'series' | 'movie';
    openCatalogItem: AbrirItemDoCatalogo;
}) {
    const { t } = useLanguage();
    return (
        <div style={{ marginTop: 24 }}>
            <h3 style={{ color: 'white', fontSize: 15, fontWeight: 700, marginBottom: 10 }}>
                🍿 {t('contentModal', 'similarTitle')}
            </h3>
            <div style={{ display: 'flex', gap: 10, overflowX: 'auto', paddingBottom: 6 }}>
                {similarInCatalog.map(({ item, catalogId }) => (
                    <button
                        key={item.id}
                        onClick={() => openCatalogItem(contentType === 'movie' ? 'vod' : 'series', catalogId)}
                        title={item.title}
                        style={{ width: 92, flexShrink: 0, background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left' }}
                    >
                        <img
                            src={`https://image.tmdb.org/t/p/w185${item.poster_path}`}
                            alt={item.title}
                            loading="lazy"
                            style={{ width: 92, height: 138, objectFit: 'cover', borderRadius: 8 }}
                        />
                        <p style={{ color: 'rgba(255,255,255,0.7)', fontSize: 11, marginTop: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {item.title}
                        </p>
                    </button>
                ))}
            </div>
        </div>
    );
}

/** 🎭 Elenco (clicável → filmografia da pessoa). */
export function FaixaDoElenco({ castList, setFilmography }: {
    castList: TMDBCastMember[];
    setFilmography: (f: { name: string; items: TMDBSimilarItem[] }) => void;
}) {
    const { t } = useLanguage();
    return (
        <div style={{ marginTop: 24 }}>
            <h3 style={{ color: 'white', fontSize: 15, fontWeight: 700, marginBottom: 10 }}>
                🎭 {t('contentModal', 'castTitle')}
            </h3>
            <div style={{ display: 'flex', gap: 10, overflowX: 'auto', paddingBottom: 6 }}>
                {castList.map(member => (
                    <button
                        key={member.id}
                        onClick={() => { void fetchPersonFilmography(member.id).then(items => setFilmography({ name: member.name, items })); }}
                        title={member.character ? `${member.name} (${member.character})` : member.name}
                        style={{ width: 84, flexShrink: 0, background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'center' }}
                    >
                        {member.profile_path ? (
                            <img
                                src={`https://image.tmdb.org/t/p/w185${member.profile_path}`}
                                alt={member.name}
                                loading="lazy"
                                style={{ width: 72, height: 72, objectFit: 'cover', borderRadius: '50%' }}
                            />
                        ) : (
                            <div style={{ width: 72, height: 72, borderRadius: '50%', background: 'rgba(255,255,255,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto', fontSize: 24 }}>🎭</div>
                        )}
                        <p style={{ color: 'rgba(255,255,255,0.75)', fontSize: 11, marginTop: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {member.name}
                        </p>
                    </button>
                ))}
            </div>
        </div>
    );
}

/** 🎬 Filmografia da pessoa clicada (só o que existe no app). */
export function FaixaDaFilmografia({ filmography, filmographyInCatalog, openCatalogItem }: {
    filmography: { name: string; items: TMDBSimilarItem[] };
    filmographyInCatalog: ItemNoCatalogo[];
    openCatalogItem: AbrirItemDoCatalogo;
}) {
    const { t } = useLanguage();
    return (
        <div style={{ marginTop: 16 }}>
            <h3 style={{ color: 'white', fontSize: 15, fontWeight: 700, marginBottom: 10 }}>
                🎬 {t('contentModal', 'filmographyOf').replace('{name}', filmography.name)}
            </h3>
            <div style={{ display: 'flex', gap: 10, overflowX: 'auto', paddingBottom: 6 }}>
                {filmographyInCatalog.map(({ item, catalogId }) => (
                    <button
                        key={item.id}
                        onClick={() => openCatalogItem('vod', catalogId)}
                        title={item.title}
                        style={{ width: 92, flexShrink: 0, background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left' }}
                    >
                        <img
                            src={`https://image.tmdb.org/t/p/w185${item.poster_path}`}
                            alt={item.title}
                            loading="lazy"
                            style={{ width: 92, height: 138, objectFit: 'cover', borderRadius: 8 }}
                        />
                        <p style={{ color: 'rgba(255,255,255,0.7)', fontSize: 11, marginTop: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {item.title}
                        </p>
                    </button>
                ))}
            </div>
        </div>
    );
}
