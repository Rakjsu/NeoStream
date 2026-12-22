export type { LiveStream, Category as LiveCategory } from '../../types/streams';

export interface EPGProgram {
    id: string;
    start: string;
    end: string;
    title: string;
    description?: string;
    channel_id: string;
}

export interface MiniPlayerExpandDetail {
    contentId?: string;
    contentType?: string;
    currentTime?: number;
}
