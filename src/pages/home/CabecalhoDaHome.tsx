import type { Traduzir } from './types';

interface CabecalhoDaHomeProps {
    t: Traduzir;
    dataTexto: string;
    saudacao: string;
    horaTexto: string;
}

/** Cabeçalho da Home: data, saudação e relógio. */
export function CabecalhoDaHome({ t, dataTexto, saudacao, horaTexto }: CabecalhoDaHomeProps) {
    return (
        <div style={{ marginBottom: 32, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div>
                <div style={{
                    fontSize: '13px',
                    color: 'rgba(156, 163, 175, 1)',
                    marginBottom: '6px',
                    textTransform: 'capitalize'
                }}>
                    {dataTexto}
                </div>
                <h1 style={{
                    fontSize: '36px',
                    fontWeight: '700',
                    background: 'linear-gradient(135deg, #ffffff 0%, #94a3b8 100%)',
                    WebkitBackgroundClip: 'text',
                    WebkitTextFillColor: 'transparent',
                    marginBottom: '6px'
                }}>
                    {saudacao}! <span className="waving-hand">👋</span>
                </h1>
                <p style={{
                    fontSize: '14px',
                    color: 'rgba(156, 163, 175, 1)'
                }}>
                    {t('home', 'whatToWatch')}
                </p>
            </div>

            {/* Clock */}
            <div style={{ textAlign: 'right' }}>
                <div style={{
                    fontSize: '48px',
                    fontWeight: '300',
                    color: 'white',
                    letterSpacing: '-2px',
                    lineHeight: 1
                }}>
                    {horaTexto}
                </div>
            </div>
        </div>
    );
}
