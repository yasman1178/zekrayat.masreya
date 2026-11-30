export type SeriesGenre = 'دراما اجتماعية' | 'تراث وأساطير' | 'بوليسي وتشويق' | 'كوميديا كلاسيكية';

export type SocialPlatform = 'youtube' | 'facebook' | 'tiktok' | 'x';

export type ScheduleStatus = 'scheduled' | 'dispatched' | 'failed';

export interface Episode {
  episodeNumber: number;
  title: string;
  hookSubtitle: string;
  synopsis: string;
  durationEstimate: string;
  keyScenePrompt: string;
  audioUrl?: string;
}

export interface RadioSeries {
  id: string;
  rank: number;
  title: string;
  genre: SeriesGenre;
  year: number;
  cast: string[];
  author: string;
  director: string;
  searchPopularityNote: string;
  description: string;
  backdropImage: string;
  accentTone: string;
  totalEpisodes: number;
  episodes: Episode[];
}

export interface SeriesSummary extends Omit<RadioSeries, 'episodes'> {
  producedCount: number;
  scheduledCount: number;
  nextEpisodeNumber: number;
  linkedAudioCount: number;
}

export interface AudioEnhancementConfig {
  noiseReduction: number; // 0 to 100
  voiceClarity: number; // 0 to 100
  dynamicsCompression: number; // 0 to 100
  warmthTone: number; // 0 to 100
  normalizeLoudness: boolean;
}

export interface SeoMetadata {
  channelName: string;
  hookTitle: string;
  youtubeTitle: string;
  description: string;
  keywords: string[];
  hashtags: string[];
  artDirectionNote: string;
  coverImagePrompt: string;
  videoImagePrompt: string;
}

export interface ProductionRecord {
  key: string;
  seriesId: string;
  episodeNumber: number;
  status: 'draft' | 'ready' | 'scheduled';
  audioSourceType: 'upload' | 'ai_demo' | 'url_fetch' | null;
  audioFileName: string | null;
  audioSourceUrl?: string | null;
  demoTranscript: string | null;
  enhancement: AudioEnhancementConfig;
  coverBackdropUrl: string;
  videoBackdropUrl: string;
  seo: SeoMetadata;
  updatedAt: string;
}

export interface ScheduledPost {
  id: string;
  seriesId: string;
  seriesTitle: string;
  episodeNumber: number;
  episodeTitle: string;
  platform: SocialPlatform;
  scheduledAt: string;
  webhookUrl: string;
  status: ScheduleStatus;
  channelName: string;
  seoTitle: string;
  seoDescription: string;
  keywords: string[];
  hashtags: string[];
  thumbnailDataUrl?: string;
  lastDispatchAt?: string;
  lastResponseStatus?: number;
  errorMessage?: string;
  createdAt: string;
}
