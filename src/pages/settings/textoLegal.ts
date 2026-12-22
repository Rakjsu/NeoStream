import type { SupportedLanguage } from '../../services/languageService';

/**
 * Termos de Uso e Politica de Privacidade nas tres linguas do app.
 *
 * O texto em portugues e o original; en e es sao traducoes fieis (mesma
 * estrutura, mesmo sentido, nenhuma clausula a mais ou a menos). `**texto**`
 * vira negrito. Os titulos saem numerados pela tela (1., 2., ...).
 */
export interface SecaoLegal {
    titulo: string;
    /** Frase antes da lista (ou o paragrafo todo, quando nao ha lista). */
    texto: string;
    /** Frase que abre a lista num tom de aviso (verde, como o "NAO coletamos"). */
    destaque?: boolean;
    itens?: string[];
}

export interface DocumentoLegal {
    titulo: string;
    ultimaAtualizacao: string;
    dataDaAtualizacao: string;
    secoes: SecaoLegal[];
}

export interface TextoLegal {
    termos: DocumentoLegal;
    privacidade: DocumentoLegal;
}

const pt: TextoLegal = {
    termos: {
        titulo: 'Termos de Uso',
        ultimaAtualizacao: 'Última atualização:',
        dataDaAtualizacao: '09 de Dezembro de 2025',
        secoes: [
            {
                titulo: 'Aceitação dos Termos',
                texto: 'Ao utilizar o NeoStream, você concorda com estes Termos de Uso. O aplicativo é destinado exclusivamente para uso pessoal e não comercial.',
            },
            {
                titulo: 'Descrição do Serviço',
                texto: 'O NeoStream é um player de mídia que permite visualizar conteúdo IPTV através de listas M3U fornecidas pelo usuário. Não fornecemos, hospedamos ou distribuímos qualquer conteúdo de mídia.',
            },
            {
                titulo: 'Responsabilidade do Usuário',
                texto: 'Você é responsável por:',
                itens: [
                    'Garantir que possui direitos legais sobre o conteúdo acessado',
                    'Cumprir as leis de direitos autorais do seu país',
                    'Manter suas credenciais de acesso seguras',
                    'Usar o aplicativo de forma ética e responsável',
                ],
            },
            {
                titulo: 'Uso do Controle Parental',
                texto: 'O recurso de controle parental é fornecido como ferramenta auxiliar. Os pais/responsáveis devem supervisionar o uso do aplicativo por menores.',
            },
            {
                titulo: 'Limitação de Responsabilidade',
                texto: 'O NeoStream é fornecido "como está", sem garantias. Não nos responsabilizamos por:',
                itens: [
                    'Conteúdo de terceiros acessado através do aplicativo',
                    'Interrupções no serviço de streaming',
                    'Perdas de dados ou problemas técnicos',
                ],
            },
            {
                titulo: 'Modificações',
                texto: 'Reservamo-nos o direito de modificar estes termos a qualquer momento. Alterações significativas serão comunicadas através do aplicativo.',
            },
        ],
    },
    privacidade: {
        titulo: 'Política de Privacidade',
        ultimaAtualizacao: 'Última atualização:',
        dataDaAtualizacao: '09 de Dezembro de 2025',
        secoes: [
            {
                titulo: 'Dados que Coletamos',
                texto: 'O NeoStream coleta e armazena **localmente no seu dispositivo**:',
                itens: [
                    'Credenciais de conexão IPTV (sem criptografia própria — protegidas pelo seu usuário do sistema operacional)',
                    'Preferências de configuração',
                    'Histórico de reprodução e progresso',
                    'Configurações de controle parental',
                    'Cache de classificações de conteúdo',
                ],
            },
            {
                titulo: 'Armazenamento Local',
                texto: 'Todos os dados são armazenados **exclusivamente no seu dispositivo** usando:',
                itens: [
                    'LocalStorage para configurações',
                    'IndexedDB para cache de conteúdo',
                    'SessionStorage para dados temporários',
                ],
            },
            {
                titulo: 'Comunicações Externas',
                texto: 'O aplicativo faz conexões externas apenas para:',
                itens: [
                    'Seu servidor IPTV (fornecido por você)',
                    'API do TMDB para metadados e classificações',
                    'Verificação de atualizações (opcional)',
                ],
            },
            {
                titulo: 'Não Coletamos',
                texto: '❌ NÃO coletamos, transmitimos ou vendemos:',
                destaque: true,
                itens: [
                    'Informações pessoais identificáveis',
                    'Dados de localização',
                    'Histórico de navegação',
                    'Informações de contatos',
                    'Dados analíticos ou telemetria',
                ],
            },
            {
                titulo: 'Seus Direitos',
                texto: 'Você pode a qualquer momento:',
                itens: [
                    'Limpar todos os dados locais nas configurações',
                    'Desinstalar o aplicativo para remover todos os dados',
                    'Exportar seus dados (histórico, favoritos)',
                ],
            },
            {
                titulo: 'Contato',
                texto: 'Para questões sobre privacidade, entre em contato através do suporte do aplicativo.',
            },
        ],
    },
};

const en: TextoLegal = {
    termos: {
        titulo: 'Terms of Use',
        ultimaAtualizacao: 'Last updated:',
        dataDaAtualizacao: 'December 9, 2025',
        secoes: [
            {
                titulo: 'Acceptance of the Terms',
                texto: 'By using NeoStream, you agree to these Terms of Use. The application is intended exclusively for personal, non-commercial use.',
            },
            {
                titulo: 'Description of the Service',
                texto: 'NeoStream is a media player that lets you watch IPTV content through M3U playlists supplied by the user. We do not provide, host, or distribute any media content.',
            },
            {
                titulo: 'User Responsibility',
                texto: 'You are responsible for:',
                itens: [
                    'Ensuring that you hold the legal rights to the content you access',
                    'Complying with the copyright laws of your country',
                    'Keeping your access credentials secure',
                    'Using the application in an ethical and responsible manner',
                ],
            },
            {
                titulo: 'Use of Parental Controls',
                texto: 'The parental control feature is provided as an auxiliary tool. Parents/guardians must supervise the use of the application by minors.',
            },
            {
                titulo: 'Limitation of Liability',
                texto: 'NeoStream is provided "as is", without warranties. We are not liable for:',
                itens: [
                    'Third-party content accessed through the application',
                    'Interruptions in the streaming service',
                    'Data loss or technical problems',
                ],
            },
            {
                titulo: 'Modifications',
                texto: 'We reserve the right to modify these terms at any time. Significant changes will be communicated through the application.',
            },
        ],
    },
    privacidade: {
        titulo: 'Privacy Policy',
        ultimaAtualizacao: 'Last updated:',
        dataDaAtualizacao: 'December 9, 2025',
        secoes: [
            {
                titulo: 'Data We Collect',
                texto: 'NeoStream collects and stores **locally on your device**:',
                itens: [
                    'IPTV connection credentials (without our own encryption — protected by your operating system user account)',
                    'Configuration preferences',
                    'Playback history and progress',
                    'Parental control settings',
                    'Cache of content ratings',
                ],
            },
            {
                titulo: 'Local Storage',
                texto: 'All data is stored **exclusively on your device** using:',
                itens: [
                    'LocalStorage for settings',
                    'IndexedDB for content cache',
                    'SessionStorage for temporary data',
                ],
            },
            {
                titulo: 'External Communications',
                texto: 'The application makes external connections only to:',
                itens: [
                    'Your IPTV server (provided by you)',
                    'TMDB API for metadata and ratings',
                    'Update checks (optional)',
                ],
            },
            {
                titulo: 'What We Do Not Collect',
                texto: '❌ We do NOT collect, transmit, or sell:',
                destaque: true,
                itens: [
                    'Personally identifiable information',
                    'Location data',
                    'Browsing history',
                    'Contact information',
                    'Analytics data or telemetry',
                ],
            },
            {
                titulo: 'Your Rights',
                texto: 'You may at any time:',
                itens: [
                    'Clear all local data in the settings',
                    'Uninstall the application to remove all data',
                    'Export your data (history, favorites)',
                ],
            },
            {
                titulo: 'Contact',
                texto: 'For privacy questions, please contact us through the application support.',
            },
        ],
    },
};

const es: TextoLegal = {
    termos: {
        titulo: 'Términos de Uso',
        ultimaAtualizacao: 'Última actualización:',
        dataDaAtualizacao: '9 de diciembre de 2025',
        secoes: [
            {
                titulo: 'Aceptación de los Términos',
                texto: 'Al utilizar NeoStream, aceptas estos Términos de Uso. La aplicación está destinada exclusivamente al uso personal y no comercial.',
            },
            {
                titulo: 'Descripción del Servicio',
                texto: 'NeoStream es un reproductor multimedia que permite ver contenido IPTV mediante listas M3U proporcionadas por el usuario. No proporcionamos, alojamos ni distribuimos ningún contenido multimedia.',
            },
            {
                titulo: 'Responsabilidad del Usuario',
                texto: 'Eres responsable de:',
                itens: [
                    'Asegurarte de tener los derechos legales sobre el contenido al que accedes',
                    'Cumplir las leyes de derechos de autor de tu país',
                    'Mantener seguras tus credenciales de acceso',
                    'Usar la aplicación de forma ética y responsable',
                ],
            },
            {
                titulo: 'Uso del Control Parental',
                texto: 'La función de control parental se ofrece como herramienta auxiliar. Los padres/tutores deben supervisar el uso de la aplicación por parte de menores.',
            },
            {
                titulo: 'Limitación de Responsabilidad',
                texto: 'NeoStream se proporciona "tal cual", sin garantías. No nos hacemos responsables de:',
                itens: [
                    'Contenido de terceros al que se acceda a través de la aplicación',
                    'Interrupciones en el servicio de streaming',
                    'Pérdidas de datos o problemas técnicos',
                ],
            },
            {
                titulo: 'Modificaciones',
                texto: 'Nos reservamos el derecho de modificar estos términos en cualquier momento. Los cambios significativos se comunicarán a través de la aplicación.',
            },
        ],
    },
    privacidade: {
        titulo: 'Política de Privacidad',
        ultimaAtualizacao: 'Última actualización:',
        dataDaAtualizacao: '9 de diciembre de 2025',
        secoes: [
            {
                titulo: 'Datos que Recopilamos',
                texto: 'NeoStream recopila y almacena **localmente en tu dispositivo**:',
                itens: [
                    'Credenciales de conexión IPTV (sin cifrado propio — protegidas por tu usuario del sistema operativo)',
                    'Preferencias de configuración',
                    'Historial de reproducción y progreso',
                    'Ajustes de control parental',
                    'Caché de clasificaciones de contenido',
                ],
            },
            {
                titulo: 'Almacenamiento Local',
                texto: 'Todos los datos se almacenan **exclusivamente en tu dispositivo** mediante:',
                itens: [
                    'LocalStorage para configuraciones',
                    'IndexedDB para la caché de contenido',
                    'SessionStorage para datos temporales',
                ],
            },
            {
                titulo: 'Comunicaciones Externas',
                texto: 'La aplicación realiza conexiones externas únicamente a:',
                itens: [
                    'Tu servidor IPTV (proporcionado por ti)',
                    'API de TMDB para metadatos y clasificaciones',
                    'Búsqueda de actualizaciones (opcional)',
                ],
            },
            {
                titulo: 'Lo que No Recopilamos',
                texto: '❌ NO recopilamos, transmitimos ni vendemos:',
                destaque: true,
                itens: [
                    'Información personal identificable',
                    'Datos de ubicación',
                    'Historial de navegación',
                    'Información de contactos',
                    'Datos analíticos ni telemetría',
                ],
            },
            {
                titulo: 'Tus Derechos',
                texto: 'Puedes en cualquier momento:',
                itens: [
                    'Borrar todos los datos locales en los ajustes',
                    'Desinstalar la aplicación para eliminar todos los datos',
                    'Exportar tus datos (historial, favoritos)',
                ],
            },
            {
                titulo: 'Contacto',
                texto: 'Para consultas sobre privacidad, ponte en contacto a través del soporte de la aplicación.',
            },
        ],
    },
};

export const TEXTO_LEGAL: Record<SupportedLanguage, TextoLegal> = { pt, en, es };
