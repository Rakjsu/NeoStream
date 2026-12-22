import { useState, useRef, useEffect, useMemo } from 'react';
import { debounce } from '../utils/debounce';
import './AnimatedSearchBar.css';

interface AnimatedSearchBarProps {
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
}

const SEARCH_DEBOUNCE_MS = 300;

export function AnimatedSearchBar({ value, onChange, placeholder = "Buscar..." }: AnimatedSearchBarProps) {
    const [isExpanded, setIsExpanded] = useState(false);
    const [isFocused, setIsFocused] = useState(false);
    // The input shows keystrokes immediately; the (expensive) parent filter
    // only runs after the user pauses typing.
    const [draft, setDraft] = useState(value);
    const inputRef = useRef<HTMLInputElement>(null);

    const debouncedOnChange = useMemo(() => debounce(onChange, SEARCH_DEBOUNCE_MS), [onChange]);
    useEffect(() => () => debouncedOnChange.cancel(), [debouncedOnChange]);

    // Keep the draft in sync when the parent clears/sets the value externally.
    // (Deferred to a microtask — render-phase setState trips cascading renders.)
    useEffect(() => {
        queueMicrotask(() => setDraft(value));
    }, [value]);

    useEffect(() => {
        if (isExpanded && inputRef.current) {
            inputRef.current.focus();
        }
    }, [isExpanded]);

    const handleInput = (next: string) => {
        setDraft(next);
        debouncedOnChange(next);
    };

    const handleToggle = () => {
        if (isExpanded && draft === '') {
            setIsExpanded(false);
        } else if (isExpanded && draft !== '') {
            debouncedOnChange.cancel();
            setDraft('');
            onChange('');
        } else {
            setIsExpanded(true);
        }
    };

    const handleBlur = () => {
        setIsFocused(false);
        if (draft === '') {
            setTimeout(() => setIsExpanded(false), 200);
        }
    };

    return (
        <>

            <div className="search-container">
                <div className={`search-input-wrapper ${isFocused ? 'focused' : ''}`}>
                    <input
                        ref={inputRef}
                        type="text"
                        value={draft}
                        onChange={(e) => handleInput(e.target.value)}
                        onFocus={() => setIsFocused(true)}
                        onBlur={handleBlur}
                        placeholder={placeholder}
                        className="search-input"
                        style={{
                            width: isExpanded ? '320px' : '0px',
                            padding: isExpanded ? '16px 60px 16px 24px' : '0px',
                            opacity: isExpanded ? 1 : 0,
                            transform: isExpanded ? 'scaleX(1)' : 'scaleX(0)',
                            transformOrigin: 'right center'
                        }}
                    />
                </div>

                <button
                    onClick={handleToggle}
                    className={`search-btn ${isExpanded ? 'expanded' : ''}`}
                    style={{
                        marginLeft: isExpanded ? '-52px' : '0'
                    }}
                >
                    {isExpanded && draft ? (
                        <svg
                            className="search-btn-icon clear-icon"
                            width="22"
                            height="22"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="white"
                            strokeWidth="2.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                        >
                            <line x1="18" y1="6" x2="6" y2="18" />
                            <line x1="6" y1="6" x2="18" y2="18" />
                        </svg>
                    ) : (
                        <svg
                            className="search-btn-icon"
                            width="22"
                            height="22"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="white"
                            strokeWidth="2.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                        >
                            <circle cx="11" cy="11" r="7" />
                            <path d="m21 21-4.35-4.35" />
                        </svg>
                    )}
                </button>
            </div>
        </>
    );
}

