/** CSS da grade de canais da TV ao vivo (cards, grade responsiva e barra de rolagem). */
export const LIVE_GRID_CSS = `
                        .channel-card {
                            transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
                            transform-origin: center;
                            animation: channelFadeIn 0.4s ease backwards;
                        }
                        @keyframes channelFadeIn {
                            from { opacity: 0; transform: translateY(10px) scale(0.98); }
                            to { opacity: 1; transform: translateY(0) scale(1); }
                        }
                        .channel-card:hover {
                            transform: translateY(-4px) scale(1.02);
                            background: linear-gradient(135deg, rgba(59, 130, 246, 0.2) 0%, rgba(31, 41, 55, 0.95) 100%) !important;
                            border-color: rgba(59, 130, 246, 0.4) !important;
                            box-shadow: 0 15px 40px -10px rgba(59, 130, 246, 0.35);
                        }
                        .channel-card:hover .channel-logo { transform: scale(1.1); }
                        .channel-logo { transition: transform 0.3s ease; }
                        .channel-card:active { transform: translateY(-2px) scale(0.98); }
                        .channels-grid {
                            display: grid;
                            grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
                            gap: 16px;
                            overflow: hidden;
                            padding-right: 8px;
                        }
                        @media (max-width: 1200px) {
                            .channels-grid { grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); }
                        }
                        @media (max-width: 768px) {
                            .channels-grid { grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 12px; }
                        }
                        @media (max-width: 480px) {
                            .channels-grid { grid-template-columns: 1fr; }
                        }
                        /* LiveTV Scrollbar Styling */
                        .livetv-scroll-container::-webkit-scrollbar {
                            width: 6px;
                        }
                        .livetv-scroll-container::-webkit-scrollbar-track {
                            background: transparent;
                        }
                        .livetv-scroll-container::-webkit-scrollbar-thumb {
                            background: linear-gradient(180deg, var(--ns-accent), var(--ns-accent-grad-to));
                            border-radius: 3px;
                        }
                    `;
