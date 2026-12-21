export interface LiveStream {
    num: number;
    name: string;
    stream_type: string;
    stream_id: number;
    stream_icon: string;
    epg_channel_id: string;
    added: string;
    category_id: string;
    custom_sid: string;
    tv_archive: number;
    direct_source: string;
    tv_archive_duration: number;
}

export interface LiveCategory {
    category_id: string;
    category_name: string;
    parent_id: number;
}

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
