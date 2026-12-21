import { useEffect, useState } from 'react';

// Channel card approximate dimensions
const CARD_WIDTH = 200; // min-width of grid column
const CARD_HEIGHT = 80; // approximate card height with gap
const GRID_GAP = 16; // gap between cards

/** Quantos cards cabem na janela (colunas x linhas + folga) — recalcula ao redimensionar. */
export function useItemsPerPage() {
    const [visibleCount, setVisibleCount] = useState(0);
    const [itemsPerPage, setItemsPerPage] = useState(48); // Default fallback

    // Calculate items per page based on window dimensions
    useEffect(() => {
        const calculateItemsPerPage = () => {
            // Use window dimensions directly - more reliable
            const availableWidth = window.innerWidth - 100; // sidebar + padding
            const availableHeight = window.innerHeight - 150; // header + padding

            // Calculate how many columns fit
            const columns = Math.max(1, Math.floor(availableWidth / (CARD_WIDTH + GRID_GAP)));
            // Calculate how many rows fit + buffer for scroll
            const rows = Math.max(3, Math.ceil(availableHeight / (CARD_HEIGHT + GRID_GAP)) + 3);

            const calculatedItems = columns * rows;

            setItemsPerPage(calculatedItems);
            setVisibleCount(calculatedItems);
        };

        // Initial calculation
        calculateItemsPerPage();

        // Recalculate after layout is ready. O timer é desarmado na desmontagem:
        // solto, ele disparava depois de a tela sair (e, nos testes, depois de o
        // jsdom ser desmontado: "window is not defined" no CI).
        const recalculo = setTimeout(calculateItemsPerPage, 200);

        // Listen to window resize
        window.addEventListener('resize', calculateItemsPerPage);

        return () => {
            clearTimeout(recalculo);
            window.removeEventListener('resize', calculateItemsPerPage);
        };
    }, []);

    return { itemsPerPage, visibleCount, setVisibleCount };
}
