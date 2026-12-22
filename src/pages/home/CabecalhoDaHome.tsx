import { useEffect, useState } from 'react';
import type { Traduzir } from './types';

interface CabecalhoDaHomeProps {
    t: Traduzir;
}

const formatarHora = (data: Date, t: Traduzir) =>
    data.toLocaleTimeString(t('home', 'locale'), { hour: '2-digit', minute: '2-digit' });

const formatarData = (data: Date, t: Traduzir) =>
    data.toLocaleDateString(t('home', 'locale'), { weekday: 'long', day: 'numeric', month: 'long' });

const saudacaoDaHora = (data: Date, t: Traduzir) => {
    const hora = data.getHours();
    if (hora < 12) return t('home', 'goodMorning');
    if (hora < 18) return t('home', 'goodAfternoon');
    return t('home', 'goodEvening');
};

/**
 * Cabeçalho da Home: data, saudação e relógio. O relógio mora AQUI (N108):
 * com o estado na página, cada minuto re-renderizava a Home inteira.
 */
export function CabecalhoDaHome({ t }: CabecalhoDaHomeProps) {
    const [agora, setAgora] = useState(() => new Date());
    useEffect(() => {
        const intervalo = setInterval(() => setAgora(new Date()), 60000);
        return () => clearInterval(intervalo);
    }, []);
    const dataTexto = formatarData(agora, t);
    const saudacao = saudacaoDaHora(agora, t);
    const horaTexto = formatarHora(agora, t);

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
