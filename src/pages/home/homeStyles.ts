/** Folha de estilo da Home (movida de Home.tsx sem mudar uma regra). */
export const HOME_STYLES = `
                @keyframes pulse {
                    0%, 100% { opacity: 1; }
                    50% { opacity: 0.7; }
                }
                @keyframes shimmer {
                    0% { transform: translateX(-100%); }
                    100% { transform: translateX(100%); }
                }
                .waving-hand {
                    display: inline-block;
                    animation: wave 2.5s ease-in-out infinite;
                    transform-origin: 70% 70%;
                    -webkit-text-fill-color: initial;
                    background: none;
                }
                @keyframes wave {
                    0%, 60%, 100% { transform: rotate(0deg); }
                    10%, 30% { transform: rotate(14deg); }
                    20% { transform: rotate(-8deg); }
                    40% { transform: rotate(-4deg); }
                    50% { transform: rotate(10deg); }
                }
                #carousel-continue::-webkit-scrollbar,
                #carousel-series::-webkit-scrollbar,
                #carousel-movie::-webkit-scrollbar,
                #carousel-recommendations::-webkit-scrollbar {
                    display: none;
                }
                /* Navigation arrow animations */
                .nav-arrow {
                    position: relative;
                    overflow: hidden;
                }
                .nav-arrow::before {
                    content: '';
                    position: absolute;
                    top: 50%;
                    left: 50%;
                    width: 0;
                    height: 0;
                    background: radial-gradient(circle, rgba(var(--ns-accent-rgb), 0.6) 0%, transparent 70%);
                    border-radius: 50%;
                    transform: translate(-50%, -50%);
                    transition: width 0.3s, height 0.3s;
                }
                .nav-arrow:hover::before {
                    width: 60px;
                    height: 60px;
                }
                .nav-arrow:hover {
                    transform: scale(1.1);
                    border-color: rgba(var(--ns-accent-rgb), 0.5) !important;
                    box-shadow: 0 0 15px rgba(var(--ns-accent-rgb), 0.3);
                }
                .nav-arrow:active {
                    transform: scale(0.9);
                }
                .nav-arrow .arrow-icon {
                    display: inline-block;
                    transition: transform 0.2s;
                }
                .nav-arrow-left:hover .arrow-icon {
                    animation: arrowBounceLeft 0.5s ease infinite;
                }
                .nav-arrow-right:hover .arrow-icon {
                    animation: arrowBounceRight 0.5s ease infinite;
                }
                @keyframes arrowBounceLeft {
                    0%, 100% { transform: translateX(0); }
                    50% { transform: translateX(-3px); }
                }
                @keyframes arrowBounceRight {
                    0%, 100% { transform: translateX(0); }
                    50% { transform: translateX(3px); }
                }
                .content-card {
                    transform: scale(1);
                    box-shadow: none;
                    z-index: 1;
                    transition: all 0.3s ease;
                }
                .content-card:hover {
                    transform: scale(1.08);
                    box-shadow: 0 15px 40px rgba(0, 0, 0, 0.5);
                    z-index: 200;
                }
                .content-card .preview-overlay {
                    opacity: 0;
                    transition: opacity 0.3s;
                }
                .content-card:hover .preview-overlay {
                    opacity: 1;
                }
                .content-card .remove-btn {
                    opacity: 0;
                    transform: scale(0) rotate(-90deg);
                    transition: all 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
                    z-index: 300 !important;
                }
                .content-card:hover .remove-btn {
                    opacity: 1;
                    transform: scale(1) rotate(0deg);
                    animation: bounceIn 0.4s cubic-bezier(0.34, 1.56, 0.64, 1);
                }
                .content-card .remove-btn:hover {
                    transform: scale(1.2) rotate(90deg) !important;
                    background: #ef4444 !important;
                }
                .content-card .play-btn {
                    transition: all 0.4s cubic-bezier(0.34, 1.56, 0.64, 1);
                }
                .content-card:hover .play-btn {
                    transform: translate(-50%, -50%) scale(1) !important;
                    animation: playBounce 0.5s cubic-bezier(0.34, 1.56, 0.64, 1);
                }
                .content-card .play-btn:hover {
                    transform: translate(-50%, -50%) scale(1.15) !important;
                    box-shadow: 0 8px 30px rgba(var(--ns-accent-rgb), 0.7) !important;
                }
                @keyframes bounceIn {
                    0% { transform: scale(0) rotate(-90deg); }
                    50% { transform: scale(1.2) rotate(10deg); }
                    100% { transform: scale(1) rotate(0deg); }
                }
                @keyframes playBounce {
                    0% { transform: translate(-50%, -50%) scale(0); }
                    50% { transform: translate(-50%, -50%) scale(1.2); }
                    100% { transform: translate(-50%, -50%) scale(1); }
                }
                .kids-block-toast {
                    position: fixed;
                    bottom: 30px;
                    left: 50%;
                    transform: translateX(-50%);
                    background: linear-gradient(135deg, rgba(239, 68, 68, 0.95) 0%, rgba(185, 28, 28, 0.95) 100%);
                    color: white;
                    padding: 16px 32px;
                    border-radius: 16px;
                    display: flex;
                    align-items: center;
                    gap: 12px;
                    font-weight: 600;
                    box-shadow: 0 8px 32px rgba(239, 68, 68, 0.4);
                    z-index: 100000; /* acima do player (.player-backdrop, 99999) */
                    animation: toastSlideUp 0.3s ease, toastFadeOut 0.5s ease 2.5s forwards;
                }
                @keyframes toastSlideUp {
                    from { transform: translateX(-50%) translateY(100px); opacity: 0; }
                    to { transform: translateX(-50%) translateY(0); opacity: 1; }
                }
                @keyframes toastFadeOut {
                    to { opacity: 0; transform: translateX(-50%) translateY(20px); }
                }
                .content-card.checking {
                    opacity: 0.6;
                    pointer-events: none;
                }
                /* Home Scrollbar Styling */
                .home-scroll-container::-webkit-scrollbar {
                    width: 6px;
                }
                .home-scroll-container::-webkit-scrollbar-track {
                    background: transparent;
                }
                .home-scroll-container::-webkit-scrollbar-thumb {
                    background: linear-gradient(180deg, var(--ns-accent), var(--ns-accent-grad-to));
                    border-radius: 3px;
                }
            `;
