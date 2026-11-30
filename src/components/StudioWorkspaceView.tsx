import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  AudioLines,
  CalendarPlus,
  Check,
  Copy,
  Download,
  FileAudio,
  Film,
  Image as ImageIcon,
  Link2,
  Pause,
  Play,
  Sliders,
  Sparkles,
  Square,
  Upload,
} from 'lucide-react';
import type {
  AudioEnhancementConfig,
  Episode,
  ProductionRecord,
  RadioSeries,
  SeoMetadata,
  SocialPlatform,
} from '../types.ts';
import {
  audioBufferToWavBlob,
  base64ToArrayBuffer,
  buildAudioEnhancementChain,
  formatTimecode,
  renderEnhancedAudioBuffer,
} from '../utils/audioProcessor.ts';
import {
  loadImageElement,
  renderCoverImage,
  renderVideoBackdrop,
  renderVideoPlayerFrame,
} from '../utils/canvasArtEngine.ts';
import { exportEpisodeVideo, type VideoExportResult } from '../utils/videoExporter.ts';

interface StudioWorkspaceViewProps {
  series: RadioSeries;
  episode: Episode;
  initialProduction: ProductionRecord;
  defaultWebhookUrl: string;
  onChangeEpisode: (episodeNumber: number) => void;
  onSaveProduction: (record: ProductionRecord) => Promise<void>;
  onAddSchedule: (payload: {
    seriesId: string;
    seriesTitle: string;
    episodeNumber: number;
    episodeTitle: string;
    platform: SocialPlatform;
    scheduledAt: string;
    webhookUrl: string;
    channelName: string;
    seoTitle: string;
    seoDescription: string;
    keywords: string[];
    hashtags: string[];
    thumbnailDataUrl?: string;
  }) => Promise<void>;
  onNavigateToScheduler: () => void;
}

type StudioStage = 'audio' | 'visuals' | 'video_seo' | 'schedule';

const BACKDROP_PRESETS = [
  { label: 'أجواء القاهرة الكلاسيكية', url: '/images/backdrop_cairo_drama_1796056042318.jpg' },
  { label: 'ملحمة النيل والتراث', url: '/images/backdrop_folk_epic_1796056040150.jpg' },
  { label: 'تحقيقات بوليسية ليلية', url: '/images/backdrop_mystery_noir_1796056040027.jpg' },
  { label: 'صالون الراديو الكوميدي', url: '/images/backdrop_classic_comedy_1796056042689.jpg' },
  { label: 'استوديو ماسبيرو التاريخي', url: '/images/maspero_studio_hero_1796056039868.jpg' },
];

async function readJsonSafe<T>(res: Response): Promise<T> {
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(
      res.ok
        ? 'استجابة الخادم ليست بصيغة JSON صالحة.'
        : `تعذر إتمام الطلب (رمز ${res.status}): تأكد من تشغيل مسارات /api على الخادم.`
    );
  }
}

export default function StudioWorkspaceView({
  series,
  episode,
  initialProduction,
  defaultWebhookUrl,
  onChangeEpisode,
  onSaveProduction,
  onAddSchedule,
  onNavigateToScheduler,
}: StudioWorkspaceViewProps) {
  const [stage, setStage] = useState<StudioStage>('audio');
  const [production, setProduction] = useState<ProductionRecord>(initialProduction);

  // Audio state
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [audioUrlInput, setAudioUrlInput] = useState(initialProduction.audioSourceUrl || '');
  const [isFetchingUrlAudio, setIsFetchingUrlAudio] = useState(false);
  const [isGeneratingAudio, setIsGeneratingAudio] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [listenMode, setListenMode] = useState<'enhanced' | 'original'>('enhanced');
  const [currentTime, setCurrentTime] = useState(0);
  const [isExportingWav, setIsExportingWav] = useState(false);

  // Visuals & Prompts state
  const [loadedCoverBg, setLoadedCoverBg] = useState<HTMLImageElement | null>(null);
  const [loadedVideoBg, setLoadedVideoBg] = useState<HTMLImageElement | null>(null);
  const [coverDataUrl, setCoverDataUrl] = useState<string>('');
  const [videoBgDataUrl, setVideoBgDataUrl] = useState<string>('');
  const [copiedPrompt, setCopiedPrompt] = useState<'cover' | 'video' | null>(null);

  // SEO & Export state
  const [isGeneratingSeo, setIsGeneratingSeo] = useState(false);
  const [seoError, setSeoError] = useState<string | null>(null);
  const [copiedSeo, setCopiedSeo] = useState(false);
  const [exportProgress, setExportProgress] = useState<{
    active: boolean;
    phase: string;
    percent: number;
    elapsed: number;
    total: number;
  }>({ active: false, phase: '', percent: 0, elapsed: 0, total: 0 });
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportedVideo, setExportedVideo] = useState<VideoExportResult | null>(null);

  // Schedule state
  const [platform, setPlatform] = useState<SocialPlatform>('youtube');
  const [scheduledAt, setScheduledAt] = useState(() => {
    const d = new Date(Date.now() + 3600 * 1000);
    d.setMinutes(0, 0, 0);
    const localIso = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    return localIso;
  });
  const [webhookUrl, setWebhookUrl] = useState(defaultWebhookUrl);
  const [isScheduling, setIsScheduling] = useState(false);
  const [scheduleSuccess, setScheduleSuccess] = useState(false);

  // Refs
  const coverCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const backdropCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoPreviewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const playStartCtxTimeRef = useRef<number>(0);
  const playOffsetRef = useRef<number>(0);
  const rafRef = useRef<number>(0);
  const exportAbortRef = useRef<AbortController | null>(null);

  const stopPlayback = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.onended = null;
        sourceNodeRef.current.stop();
      } catch {
        // ignore
      }
      sourceNodeRef.current = null;
    }
    setIsPlaying(false);
  }, []);

  const fetchAudioFromUrl = useCallback(
    async (targetUrl: string, recordSnapshot: ProductionRecord) => {
      const cleaned = targetUrl.trim();
      if (!cleaned) return;
      setIsFetchingUrlAudio(true);
      setAudioError(null);
      stopPlayback();

      try {
        const res = await fetch(`/api/audio/fetch?url=${encodeURIComponent(cleaned)}`);
        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          throw new Error(errJson.error || `تعذر جلب الملف الصوتي من الرابط (رمز ${res.status}).`);
        }

        const arrayBuf = await res.arrayBuffer();
        const ctx = new AudioContext();
        const decoded = await ctx.decodeAudioData(arrayBuf);
        await ctx.close();

        setAudioBuffer(decoded);
        setCurrentTime(0);

        const urlFilename = cleaned.split('/').pop()?.split('?')[0] || `episode_${episode.episodeNumber}.mp3`;
        const updated: ProductionRecord = {
          ...recordSnapshot,
          audioSourceType: 'url_fetch',
          audioSourceUrl: cleaned,
          audioFileName: decodeURIComponent(urlFilename),
          status: recordSnapshot.status === 'draft' ? 'ready' : recordSnapshot.status,
        };
        setProduction(updated);
        await onSaveProduction(updated);
      } catch (err) {
        setAudioError(
          err instanceof Error
            ? err.message
            : 'تعذر جلب الملف الصوتي من الرابط. تأكد من أن الرابط مباشر لملف صوتي (MP3/WAV).'
        );
      } finally {
        setIsFetchingUrlAudio(false);
      }
    },
    [episode.episodeNumber, onSaveProduction, stopPlayback]
  );

  // Reset workspace when episode changes & auto-fetch audio if link exists
  useEffect(() => {
    stopPlayback();
    setProduction(initialProduction);
    setAudioUrlInput(initialProduction.audioSourceUrl || '');
    setAudioBuffer(null);
    setAudioError(null);
    setCurrentTime(0);
    setExportedVideo((prev) => {
      if (prev?.videoUrl) URL.revokeObjectURL(prev.videoUrl);
      return null;
    });
    setExportError(null);
    setScheduleSuccess(false);
    setStage('audio');

    if (initialProduction.audioSourceUrl) {
      fetchAudioFromUrl(initialProduction.audioSourceUrl, initialProduction);
    }
  }, [initialProduction, fetchAudioFromUrl, stopPlayback]);

  useEffect(() => {
    if (defaultWebhookUrl && !webhookUrl) {
      setWebhookUrl(defaultWebhookUrl);
    }
  }, [defaultWebhookUrl, webhookUrl]);

  // Load backdrop images
  useEffect(() => {
    let active = true;
    loadImageElement(production.coverBackdropUrl).then((img) => {
      if (active) setLoadedCoverBg(img);
    });
    return () => {
      active = false;
    };
  }, [production.coverBackdropUrl]);

  useEffect(() => {
    let active = true;
    loadImageElement(production.videoBackdropUrl).then((img) => {
      if (active) setLoadedVideoBg(img);
    });
    return () => {
      active = false;
    };
  }, [production.videoBackdropUrl]);

  // Redraw Image 1 (Dramatic Poster Cover)
  useEffect(() => {
    const canvas = coverCanvasRef.current;
    if (!canvas) return;
    renderCoverImage(canvas, {
      backdropImage: loadedCoverBg,
      seriesTitle: series.title,
      episodeNumber: episode.episodeNumber,
      episodeTitle: episode.title,
      hookTitle: production.seo.hookTitle,
      castText: series.cast.slice(0, 3).join(' · '),
      genre: series.genre,
      channelName: production.seo.channelName || 'زكريات مصرية',
    });
    try {
      setCoverDataUrl(canvas.toDataURL('image/png'));
    } catch {
      // ignore
    }
  }, [loadedCoverBg, series, episode, production.seo.hookTitle, production.seo.channelName, stage]);

  // Redraw Image 2 (Video Backdrop)
  useEffect(() => {
    const canvas = backdropCanvasRef.current;
    if (!canvas) return;
    renderVideoBackdrop(
      canvas,
      loadedVideoBg,
      series.title,
      episode.episodeNumber,
      production.seo.channelName || 'زكريات مصرية'
    );
    try {
      setVideoBgDataUrl(canvas.toDataURL('image/png'));
    } catch {
      // ignore
    }
  }, [loadedVideoBg, series.title, episode.episodeNumber, production.seo.channelName, stage]);

  const drawStaticVideoPreview = useCallback(() => {
    const canvas = videoPreviewCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const idleFreq = new Uint8Array(64);
    for (let i = 0; i < 40; i++) {
      idleFreq[i] = Math.round(28 + Math.sin(i * 0.4) * 18);
    }
    renderVideoPlayerFrame(ctx, 1280, 720, {
      backdropImage: loadedVideoBg,
      seriesTitle: series.title,
      episodeNumber: episode.episodeNumber,
      episodeTitle: episode.title,
      channelName: production.seo.channelName || 'زكريات مصرية',
      currentTime,
      duration: audioBuffer?.duration ?? 0,
      frequencyData: idleFreq,
      isEnhanced: listenMode === 'enhanced',
    });
  }, [loadedVideoBg, series.title, episode.episodeNumber, episode.title, production.seo.channelName, currentTime, audioBuffer, listenMode]);

  useEffect(() => {
    if (!isPlaying) {
      drawStaticVideoPreview();
    }
  }, [isPlaying, drawStaticVideoPreview, stage]);

  useEffect(() => {
    return () => {
      stopPlayback();
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
      }
    };
  }, [stopPlayback]);

  const startPlayback = useCallback(
    async (modeOverride?: 'enhanced' | 'original', offsetOverride?: number) => {
      if (!audioBuffer) return;
      stopPlayback();

      const mode = modeOverride ?? listenMode;
      const offset = offsetOverride ?? (currentTime >= audioBuffer.duration ? 0 : currentTime);

      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        audioCtxRef.current = new AudioContext();
      }
      const ctx = audioCtxRef.current;
      await ctx.resume();

      const source = ctx.createBufferSource();
      source.buffer = audioBuffer;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.78;

      if (mode === 'enhanced') {
        const chain = buildAudioEnhancementChain(ctx, production.enhancement);
        source.connect(chain.input);
        chain.output.connect(analyser);
      } else {
        source.connect(analyser);
      }
      analyser.connect(ctx.destination);

      sourceNodeRef.current = source;
      analyserRef.current = analyser;
      playStartCtxTimeRef.current = ctx.currentTime;
      playOffsetRef.current = offset;

      const freqData = new Uint8Array(analyser.frequencyBinCount);

      source.onended = () => {
        setIsPlaying(false);
        setCurrentTime(0);
        playOffsetRef.current = 0;
        if (rafRef.current) cancelAnimationFrame(rafRef.current);
      };

      const tick = () => {
        if (!audioCtxRef.current || !analyserRef.current) return;
        const elapsed = playOffsetRef.current + (audioCtxRef.current.currentTime - playStartCtxTimeRef.current);
        const clamped = Math.min(audioBuffer.duration, elapsed);
        setCurrentTime(clamped);

        analyserRef.current.getByteFrequencyData(freqData);
        const previewCanvas = videoPreviewCanvasRef.current;
        if (previewCanvas) {
          const pCtx = previewCanvas.getContext('2d');
          if (pCtx) {
            renderVideoPlayerFrame(pCtx, 1280, 720, {
              backdropImage: loadedVideoBg,
              seriesTitle: series.title,
              episodeNumber: episode.episodeNumber,
              episodeTitle: episode.title,
              channelName: production.seo.channelName || 'زكريات مصرية',
              currentTime: clamped,
              duration: audioBuffer.duration,
              frequencyData: freqData,
              isEnhanced: mode === 'enhanced',
            });
          }
        }

        if (clamped < audioBuffer.duration) {
          rafRef.current = requestAnimationFrame(tick);
        }
      };

      source.start(0, offset);
      setIsPlaying(true);
      rafRef.current = requestAnimationFrame(tick);
    },
    [audioBuffer, currentTime, listenMode, loadedVideoBg, production.enhancement, production.seo.channelName, series.title, episode.episodeNumber, episode.title, stopPlayback]
  );

  const togglePlayPause = () => {
    if (isPlaying) {
      stopPlayback();
    } else {
      startPlayback();
    }
  };

  const handleToggleListenMode = (mode: 'enhanced' | 'original') => {
    setListenMode(mode);
    if (isPlaying) {
      startPlayback(mode, currentTime);
    }
  };

  const handleUploadAudioFile = async (file: File | undefined) => {
    if (!file) return;
    setAudioError(null);
    stopPlayback();
    try {
      const arrayBuf = await file.arrayBuffer();
      const ctx = new AudioContext();
      const decoded = await ctx.decodeAudioData(arrayBuf);
      await ctx.close();
      setAudioBuffer(decoded);
      setCurrentTime(0);

      const updated: ProductionRecord = {
        ...production,
        audioSourceType: 'upload',
        audioFileName: file.name,
        status: production.status === 'draft' ? 'ready' : production.status,
      };
      setProduction(updated);
      await onSaveProduction(updated);
    } catch {
      setAudioError('تعذر فك تشفير الملف الصوتي. يرجى اختيار ملف MP3 أو WAV أو M4A صالح.');
    }
  };

  const handleGenerateDemoAudio = async () => {
    setIsGeneratingAudio(true);
    setAudioError(null);
    stopPlayback();
    try {
      const res = await fetch('/api/gemini/demo-audio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          seriesId: series.id,
          episodeNumber: episode.episodeNumber,
        }),
      });
      const data = await readJsonSafe<{ audioBase64?: string; transcript?: string; error?: string }>(res);
      if (!res.ok || !data.audioBase64) {
        throw new Error(data.error || 'تعذر توليد العينة الصوتية.');
      }

      const wavBuf = base64ToArrayBuffer(data.audioBase64);
      const ctx = new AudioContext();
      const decoded = await ctx.decodeAudioData(wavBuf);
      await ctx.close();

      setAudioBuffer(decoded);
      setCurrentTime(0);

      const updated: ProductionRecord = {
        ...production,
        audioSourceType: 'ai_demo',
        audioFileName: `عينة_إذاعية_${series.id}_ح${episode.episodeNumber}.wav`,
        demoTranscript: data.transcript || null,
        status: production.status === 'draft' ? 'ready' : production.status,
      };
      setProduction(updated);
      await onSaveProduction(updated);
    } catch (err) {
      setAudioError(err instanceof Error ? err.message : 'فشل توليد العينة الصوتية.');
    } finally {
      setIsGeneratingAudio(false);
    }
  };

  const handleAttachCustomImage = (target: 'cover' | 'video', file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = String(reader.result || '');
      if (!dataUrl) return;
      const updated: ProductionRecord = {
        ...production,
        coverBackdropUrl: target === 'cover' ? dataUrl : production.coverBackdropUrl,
        videoBackdropUrl: target === 'video' ? dataUrl : production.videoBackdropUrl,
      };
      setProduction(updated);
      await onSaveProduction(updated);
    };
    reader.readAsDataURL(file);
  };

  const handleDownloadEnhancedWav = async () => {
    if (!audioBuffer) return;
    setIsExportingWav(true);
    try {
      const enhanced = await renderEnhancedAudioBuffer(audioBuffer, production.enhancement);
      const wavBlob = audioBufferToWavBlob(enhanced);
      const url = URL.createObjectURL(wavBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `enhanced_${series.id}_ep${episode.episodeNumber}.wav`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setIsExportingWav(false);
    }
  };

  const handleGenerateSeoAndPrompts = async () => {
    setIsGeneratingSeo(true);
    setSeoError(null);
    try {
      const res = await fetch('/api/gemini/seo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          seriesId: series.id,
          episodeNumber: episode.episodeNumber,
        }),
      });
      const data = await readJsonSafe<{ seo?: SeoMetadata; error?: string }>(res);
      if (!res.ok || !data.seo) {
        throw new Error(data.error || 'تعذر توليد بيانات السيو والبرمبتات.');
      }

      const updated: ProductionRecord = {
        ...production,
        seo: data.seo,
      };
      setProduction(updated);
      await onSaveProduction(updated);
    } catch (err) {
      setSeoError(err instanceof Error ? err.message : 'تعذر توليد البيانات.');
    } finally {
      setIsGeneratingSeo(false);
    }
  };

  const handleCopyPrompt = async (type: 'cover' | 'video') => {
    const text = type === 'cover' ? production.seo.coverImagePrompt : production.seo.videoImagePrompt;
    await navigator.clipboard.writeText(text);
    setCopiedPrompt(type);
    setTimeout(() => setCopiedPrompt(null), 2000);
  };

  const handleExportVideo = async () => {
    if (!audioBuffer) {
      setExportError('يرجى جلب رابط الصوت أو رفع ملف صوتي أو توليد عينة في الخطوة الأولى.');
      return;
    }

    stopPlayback();
    setExportError(null);
    if (exportedVideo?.videoUrl) {
      URL.revokeObjectURL(exportedVideo.videoUrl);
      setExportedVideo(null);
    }

    const abortController = new AbortController();
    exportAbortRef.current = abortController;

    try {
      setExportProgress({
        active: true,
        phase: 'المرحلة 1/2: تنقية الصوت من التلوث السمعي وزيادة الدقة...',
        percent: 5,
        elapsed: 0,
        total: audioBuffer.duration,
      });

      const enhancedBuffer = await renderEnhancedAudioBuffer(audioBuffer, production.enhancement);

      setExportProgress({
        active: true,
        phase: 'المرحلة 2/2: دمج الصوت المحسّن مع الخلفية والمشغل التفاعلي (16:9)...',
        percent: 10,
        elapsed: 0,
        total: enhancedBuffer.duration,
      });

      const result = await exportEpisodeVideo({
        enhancedBuffer,
        backdropImage: loadedVideoBg,
        seriesTitle: series.title,
        episodeNumber: episode.episodeNumber,
        episodeTitle: episode.title,
        channelName: production.seo.channelName || 'زكريات مصرية',
        isEnhanced: true,
        abortSignal: abortController.signal,
        onProgress: (percent, elapsedSec, totalSec) => {
          setExportProgress({
            active: true,
            phase: 'المرحلة 2/2: تصنيع الفيديو وربط المشغل الصوتي...',
            percent: Math.max(10, percent),
            elapsed: elapsedSec,
            total: totalSec,
          });
        },
      });

      setExportedVideo(result);
      const updated: ProductionRecord = {
        ...production,
        status: production.status === 'scheduled' ? 'scheduled' : 'ready',
      };
      setProduction(updated);
      await onSaveProduction(updated);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'فشل تصنيع الفيديو.');
    } finally {
      setExportProgress((prev) => ({ ...prev, active: false }));
      exportAbortRef.current = null;
    }
  };

  const handleCompleteAndContinueNext = async () => {
    const updated: ProductionRecord = {
      ...production,
      status: production.status === 'scheduled' ? 'scheduled' : 'ready',
    };
    await onSaveProduction(updated);
    if (episode.episodeNumber < 30) {
      onChangeEpisode(episode.episodeNumber + 1);
    }
  };

  const updateEnhancement = (patch: Partial<AudioEnhancementConfig>) => {
    setProduction((prev) => ({
      ...prev,
      enhancement: { ...prev.enhancement, ...patch },
    }));
  };

  const updateSeo = (patch: Partial<SeoMetadata>) => {
    setProduction((prev) => ({
      ...prev,
      seo: { ...prev.seo, ...patch },
    }));
  };

  const handleCopyFullSeo = async () => {
    const fullText = [
      `القناة: ${production.seo.channelName}`,
      `العنوان: ${production.seo.youtubeTitle}`,
      '',
      production.seo.description,
      '',
      `الكلمات المفتاحية: ${production.seo.keywords.join('، ')}`,
      `الهاشتاجات: ${production.seo.hashtags.join(' ')}`,
    ].join('\n');
    await navigator.clipboard.writeText(fullText);
    setCopiedSeo(true);
    setTimeout(() => setCopiedSeo(false), 2000);
  };

  const handleDownloadSeoTxt = () => {
    const fullText = [
      `اسم القناة: ${production.seo.channelName}`,
      `المسلسل: ${series.title}`,
      `الحلقة: ${episode.episodeNumber} - ${episode.title}`,
      ``,
      `عنوان الفيديو (SEO):`,
      production.seo.youtubeTitle,
      ``,
      `الوصف التفصيلي:`,
      production.seo.description,
      ``,
      `الكلمات المفتاحية:`,
      production.seo.keywords.join(', '),
      ``,
      `الهاشتاجات:`,
      production.seo.hashtags.join(' '),
    ].join('\n');
    const blob = new Blob([fullText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `seo_${series.id}_ep${episode.episodeNumber}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCreateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsScheduling(true);
    setScheduleSuccess(false);
    try {
      await onSaveProduction(production);
      await onAddSchedule({
        seriesId: series.id,
        seriesTitle: series.title,
        episodeNumber: episode.episodeNumber,
        episodeTitle: episode.title,
        platform,
        scheduledAt: new Date(scheduledAt).toISOString(),
        webhookUrl: webhookUrl.trim(),
        channelName: production.seo.channelName || 'زكريات مصرية',
        seoTitle: production.seo.youtubeTitle,
        seoDescription: production.seo.description,
        keywords: production.seo.keywords,
        hashtags: production.seo.hashtags,
        thumbnailDataUrl: coverDataUrl || undefined,
      });
      setScheduleSuccess(true);
    } finally {
      setIsScheduling(false);
    }
  };

  const stageItems: Array<{ id: StudioStage; num: string; label: string }> = useMemo(
    () => [
      { id: 'audio', num: '01', label: 'الصوت والتنقية' },
      { id: 'visuals', num: '02', label: 'البوستر والبرمبتات (16:9)' },
      { id: 'video_seo', num: '03', label: 'الفيديو والسيو والتصدير' },
      { id: 'schedule', num: '04', label: 'الجدولة التلقائية' },
    ],
    []
  );

  return (
    <div className="space-y-6">
      {/* Episode Context Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-[#2B251E]">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#A69D8E]">
            <span className="text-[#D4AF37] font-semibold">{series.title}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular">الحلقة {String(episode.episodeNumber).padStart(2, '0')} من 30</span>
            <span aria-hidden="true">·</span>
            <span>قناة {production.seo.channelName}</span>
          </div>
          <h1 className="font-display text-2xl lg:text-3xl font-bold text-[#F5EFE6]">
            {episode.title}
          </h1>
          <p className="text-xs text-[#A69D8E] max-w-3xl">{episode.synopsis}</p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={episode.episodeNumber <= 1}
            onClick={() => onChangeEpisode(episode.episodeNumber - 1)}
            className="px-3 py-2 rounded-lg border border-[#2B251E] hover:border-[#D4AF37] disabled:opacity-35 text-xs font-medium text-[#F5EFE6] cursor-pointer whitespace-nowrap"
          >
            الحلقة السابقة
          </button>
          <button
            type="button"
            disabled={episode.episodeNumber >= 30}
            onClick={() => onChangeEpisode(episode.episodeNumber + 1)}
            className="px-3 py-2 rounded-lg border border-[#2B251E] hover:border-[#D4AF37] disabled:opacity-35 text-xs font-medium text-[#F5EFE6] cursor-pointer whitespace-nowrap"
          >
            الحلقة التالية
          </button>
          <button
            type="button"
            onClick={() => onSaveProduction(production)}
            className="px-4 py-2 rounded-lg bg-[#1E1A16] border border-[#2B251E] hover:border-[#D4AF37] text-xs font-semibold text-[#D4AF37] cursor-pointer whitespace-nowrap"
          >
            حفظ المسودة
          </button>
        </div>
      </div>

      {/* Pipeline Stage Navigation */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 p-1.5 rounded-xl border border-[#2B251E] bg-[#171411]">
        {stageItems.map((item) => {
          const active = stage === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setStage(item.id)}
              className={`px-4 py-2.5 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap ${
                active
                  ? 'bg-[#D4AF37] text-[#0D0B09]'
                  : 'text-[#A69D8E] hover:text-[#F5EFE6] hover:bg-[#1E1A16]'
              }`}
            >
              <span className="font-mono-tabular">{item.num}.</span>
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* STAGE 1: AUDIO FETCH / UPLOAD / DEMO & NOISE REDUCTION */}
      {stage === 'audio' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-6 p-6 rounded-xl border border-[#2B251E] bg-[#171411] space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-[#F5EFE6] flex items-center gap-2">
                <FileAudio className="w-5 h-5 text-[#D4AF37]" />
                <span>جلب الملف الصوتي للحلقة</span>
              </h2>
              <p className="text-xs text-[#A69D8E] mt-1">
                إذا كانت الحلقة مرتبطة برابط تحميل، يتم جلبها تلقائياً عبر الخادم. يمكنك أيضاً لصق رابط MP3/WAV مباشر، أو الرفع من جهازك، أو توليد صوت تجريبي عبر خطة Gemini المجانية.
              </p>
            </div>

            {/* Direct Archive Audio URL Fetcher */}
            <div className="p-4 rounded-xl border border-[#2B251E] bg-[#0D0B09] space-y-2.5">
              <label className="text-xs font-semibold text-[#F5EFE6] flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5 text-[#D4AF37]" />
                <span>رابط تحميل الحلقة (يُحفظ في مكتبة المسلسل):</span>
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="url"
                  dir="ltr"
                  value={audioUrlInput}
                  onChange={(e) => setAudioUrlInput(e.target.value)}
                  placeholder="https://archive.org/download/.../episode.mp3"
                  className="flex-1 bg-[#171411] border border-[#2B251E] rounded-lg px-3 py-2 text-xs text-[#F5EFE6] placeholder:text-[#787063] focus:outline-none focus:border-[#D4AF37]"
                />
                <button
                  type="button"
                  disabled={!audioUrlInput.trim() || isFetchingUrlAudio}
                  onClick={() => fetchAudioFromUrl(audioUrlInput, production)}
                  className="px-4 py-2 rounded-lg bg-[#D4AF37] hover:bg-[#E5C158] disabled:opacity-40 text-[#0D0B09] text-xs font-bold whitespace-nowrap cursor-pointer"
                >
                  {isFetchingUrlAudio ? 'جاري الجلب...' : 'جلب وحفظ الصوت'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex flex-col items-center justify-center gap-2 p-4 rounded-xl border border-dashed border-[#3B3328] hover:border-[#D4AF37] bg-[#0D0B09] cursor-pointer transition-colors text-center">
                <Upload className="w-5 h-5 text-[#D4AF37]" />
                <span className="text-xs font-semibold text-[#F5EFE6]">رفع ملف صوتي من الجهاز</span>
                <span className="text-[11px] text-[#787063]">MP3 / WAV / M4A</span>
                <input
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={(e) => handleUploadAudioFile(e.target.files?.[0])}
                />
              </label>

              <button
                type="button"
                disabled={isGeneratingAudio}
                onClick={handleGenerateDemoAudio}
                className="flex flex-col items-center justify-center gap-2 p-4 rounded-xl border border-[#2B251E] hover:border-[#D4AF37] bg-[#1E1A16] disabled:opacity-50 cursor-pointer transition-colors text-center"
              >
                <Sparkles className="w-5 h-5 text-[#D4AF37]" />
                <span className="text-xs font-semibold text-[#F5EFE6]">
                  {isGeneratingAudio ? 'جاري التسجيل...' : 'عينة إذاعية بالذكاء الاصطناعي'}
                </span>
                <span className="text-[11px] text-[#A69D8E]">نموذج Gemini المجاني السريع</span>
              </button>
            </div>

            {(!isFetchingUrlAudio && !audioBuffer && !initialProduction.audioSourceUrl) && (
              <div className="p-4 rounded-xl border border-amber-500/40 bg-amber-950/25 space-y-2">
                <p className="text-xs font-semibold text-amber-200">
                  تنبيه خاص بالحلقة {episode.episodeNumber}: لم يتم العثور على ملف هذه الحلقة في أرشيف الإنترنت العام.
                </p>
                <p className="text-[11px] text-amber-200/80">
                  يمكنك رفع الملف الصوتي يدوياً لهذه الحلقة من جهازك بالأسفل لاستكمال المعالجة وإنتاج الفيديو.
                </p>
              </div>
            )}

            {audioError && (
              <div className="p-4 rounded-xl border border-amber-500/40 bg-amber-950/25 space-y-2">
                <p className="text-xs font-semibold text-amber-200">
                  تنبيه خاص بالحلقة {episode.episodeNumber}: {audioError}
                </p>
                <p className="text-[11px] text-amber-200/80">
                  يرجى رفع الملف الصوتي يدوياً لهذه الحلقة من جهازك للمتابعة.
                </p>
              </div>
            )}

            {isFetchingUrlAudio ? (
              <div className="p-5 rounded-xl border border-[#D4AF37]/40 bg-[#0D0B09] text-center space-y-2">
                <p className="text-xs font-semibold text-[#D4AF37]">
                  جاري جلب الملف الصوتي للحلقة {episode.episodeNumber} وفك تشفيره...
                </p>
              </div>
            ) : audioBuffer ? (
              <div className="p-4 rounded-xl border border-[#2B251E] bg-[#0D0B09] space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs text-[#D4AF37]">الملف الصوتي المحمّل</p>
                    <p className="text-sm font-medium text-[#F5EFE6] truncate mt-0.5">
                      {production.audioFileName || 'ملف صوتي جاهز'}
                    </p>
                  </div>
                  <span className="font-mono-tabular text-xs text-[#A69D8E] shrink-0">
                    {formatTimecode(audioBuffer.duration)} · {audioBuffer.sampleRate} Hz
                  </span>
                </div>

                <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#2B251E]">
                  <div className="flex items-center gap-1 p-1 bg-[#171411] border border-[#2B251E] rounded-lg">
                    <button
                      type="button"
                      onClick={() => handleToggleListenMode('enhanced')}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                        listenMode === 'enhanced' ? 'bg-[#D4AF37] text-[#0D0B09]' : 'text-[#A69D8E]'
                      }`}
                    >
                      الصوت المحسّن
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleListenMode('original')}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                        listenMode === 'original' ? 'bg-[#D4AF37] text-[#0D0B09]' : 'text-[#A69D8E]'
                      }`}
                    >
                      التسجيل الأصلي
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={togglePlayPause}
                      className="px-3 py-1.5 rounded-lg bg-[#D4AF37] hover:bg-[#E5C158] text-[#0D0B09] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                      <span>{isPlaying ? 'إيقاف مؤقت' : 'استماع'}</span>
                    </button>
                    {isPlaying && (
                      <button
                        type="button"
                        onClick={() => {
                          stopPlayback();
                          setCurrentTime(0);
                        }}
                        aria-label="إيقاف"
                        className="p-1.5 rounded-lg border border-[#2B251E] text-[#A69D8E] hover:text-[#F5EFE6] cursor-pointer"
                      >
                        <Square className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="h-1.5 w-full rounded-full bg-[#1E1A16] overflow-hidden">
                    <div
                      className="h-full bg-[#D4AF37] transition-all duration-100"
                      style={{
                        width: `${audioBuffer.duration > 0 ? Math.min(100, (currentTime / audioBuffer.duration) * 100) : 0}%`,
                      }}
                    />
                  </div>
                  <div className="flex justify-between font-mono-tabular text-[11px] text-[#787063]">
                    <span>{formatTimecode(currentTime)}</span>
                    <span>{formatTimecode(audioBuffer.duration)}</span>
                  </div>
                </div>

                {production.demoTranscript && (
                  <div className="pt-3 border-t border-[#2B251E]">
                    <p className="text-[11px] text-[#D4AF37] mb-1">نص العينة الإذاعية:</p>
                    <p className="text-xs text-[#A69D8E] whitespace-pre-line leading-relaxed">
                      {production.demoTranscript}
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <div className="p-5 rounded-xl border border-[#2B251E] bg-[#0D0B09] text-center space-y-1">
                <AudioLines className="w-6 h-6 text-[#787063] mx-auto" />
                <p className="text-xs text-[#A69D8E]">
                  أدخل رابط تحميل الحلقة أعلاه أو ارفع ملفاً صوتياً للبدء الفوري.
                </p>
              </div>
            )}
          </div>

          <div className="lg:col-span-6 p-6 rounded-xl border border-[#2B251E] bg-[#171411] space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-[#F5EFE6] flex items-center gap-2">
                  <Sliders className="w-5 h-5 text-[#D4AF37]" />
                  <span>تنقية التلوث السمعي وتحسين الجودة</span>
                </h2>
                <p className="text-xs text-[#A69D8E] mt-1">
                  تُطبق الفلاتر قبل تصنيع الفيديو لرفع نقاء الحوار وإزالة التشويش والهمهمة.
                </p>
              </div>

              <button
                type="button"
                disabled={!audioBuffer || isExportingWav}
                onClick={handleDownloadEnhancedWav}
                className="px-3 py-1.5 rounded-lg border border-[#2B251E] hover:border-[#D4AF37] disabled:opacity-40 text-xs font-medium text-[#F5EFE6] cursor-pointer whitespace-nowrap flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isExportingWav ? 'جاري الحفظ...' : 'تحميل الصوت المنقّى'}</span>
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <div className="flex justify-between text-xs mb-1.5">
                  <span className="text-[#F5EFE6]">تقليل التلوث السمعي وعزل الضوضاء</span>
                  <span className="font-mono-tabular text-[#D4AF37]">{production.enhancement.noiseReduction}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={production.enhancement.noiseReduction}
                  onChange={(e) => updateEnhancement({ noiseReduction: Number(e.target.value) })}
                  className="w-full accent-[#D4AF37] cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1.5">
                  <span className="text-[#F5EFE6]">زيادة دقة الصوت ووضوح الحوار</span>
                  <span className="font-mono-tabular text-[#D4AF37]">{production.enhancement.voiceClarity}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={production.enhancement.voiceClarity}
                  onChange={(e) => updateEnhancement({ voiceClarity: Number(e.target.value) })}
                  className="w-full accent-[#D4AF37] cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1.5">
                  <span className="text-[#F5EFE6]">توازن الديناميكية ومستوى الصوت</span>
                  <span className="font-mono-tabular text-[#D4AF37]">{production.enhancement.dynamicsCompression}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={production.enhancement.dynamicsCompression}
                  onChange={(e) => updateEnhancement({ dynamicsCompression: Number(e.target.value) })}
                  className="w-full accent-[#D4AF37] cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1.5">
                  <span className="text-[#F5EFE6]">دفء النبرة الإذاعية</span>
                  <span className="font-mono-tabular text-[#D4AF37]">{production.enhancement.warmthTone}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={production.enhancement.warmthTone}
                  onChange={(e) => updateEnhancement({ warmthTone: Number(e.target.value) })}
                  className="w-full accent-[#D4AF37] cursor-pointer"
                />
              </div>

              <label className="flex items-center justify-between pt-3 border-t border-[#2B251E] cursor-pointer">
                <span className="text-xs text-[#F5EFE6]">توحيد الذروة الصوتية النهائية (-1 dBFS)</span>
                <input
                  type="checkbox"
                  checked={production.enhancement.normalizeLoudness}
                  onChange={(e) => updateEnhancement({ normalizeLoudness: e.target.checked })}
                  className="w-4 h-4 accent-[#D4AF37]"
                />
              </label>
            </div>

            <div className="pt-4 border-t border-[#2B251E] flex justify-end">
              <button
                type="button"
                onClick={() => setStage('visuals')}
                className="px-5 py-2.5 rounded-lg bg-[#D4AF37] hover:bg-[#E5C158] text-[#0D0B09] text-xs font-semibold cursor-pointer"
              >
                التالي: تصميم البوستر وبرمبتات الصور
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STAGE 2: HIGH-CONTRAST POSTER DESIGN + IMAGE PROMPTS + UPLOAD/ATTACH */}
      {stage === 'visuals' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl border border-[#2B251E] bg-[#171411]">
            <p className="text-xs text-[#A69D8E]">
              يمكنك استخدام برمبتات التصميم الجاهزة بالأسفل لتوليد لوحات مخصصة وإرفاقها مباشرة في المشروع، أو التبديل بين خلفيات الاستوديو الفاخرة.
            </p>
            <button
              type="button"
              disabled={isGeneratingSeo}
              onClick={handleGenerateSeoAndPrompts}
              className="px-4 py-2 rounded-lg bg-[#D4AF37] hover:bg-[#E5C158] text-[#0D0B09] text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{isGeneratingSeo ? 'جاري التحديث...' : 'توليد/تحديث البرمبتات والسيو (Gemini مجاني)'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            {/* Image 1: Dramatic Poster Cover */}
            <div className="p-5 rounded-xl border border-[#2B251E] bg-[#171411] space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs text-[#D4AF37]">الصورة الأولى · بوستر الغلاف الدرامي (16:9)</p>
                  <h3 className="text-base font-semibold text-[#F5EFE6]">
                    الصورة المصغرة عالية الجاذبية لليوتيوب
                  </h3>
                </div>
                <a
                  href={coverDataUrl || '#'}
                  download={`cover_${series.id}_ep${episode.episodeNumber}.png`}
                  className="px-3 py-1.5 rounded-lg bg-[#D4AF37] hover:bg-[#E5C158] text-[#0D0B09] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>تحميل البوستر</span>
                </a>
              </div>

              <div className="aspect-video rounded-lg overflow-hidden border border-[#2B251E] bg-[#0D0B09]">
                <canvas ref={coverCanvasRef} className="w-full h-full object-contain block" />
              </div>

              <div className="space-y-3 pt-1">
                <div>
                  <label className="block text-xs text-[#A69D8E] mb-1">
                    العنوان المشوق على البوستر (يُحدّث فوراً):
                  </label>
                  <input
                    type="text"
                    value={production.seo.hookTitle}
                    onChange={(e) => updateSeo({ hookTitle: e.target.value })}
                    className="w-full bg-[#0D0B09] border border-[#2B251E] rounded-lg px-3 py-2 text-sm text-[#F5EFE6] focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <select
                    value={
                      BACKDROP_PRESETS.some((b) => b.url === production.coverBackdropUrl)
                        ? production.coverBackdropUrl
                        : ''
                    }
                    onChange={(e) => {
                      if (e.target.value) {
                        setProduction((p) => ({ ...p, coverBackdropUrl: e.target.value }));
                      }
                    }}
                    className="bg-[#0D0B09] border border-[#2B251E] rounded-lg px-3 py-1.5 text-xs text-[#F5EFE6] focus:outline-none focus:border-[#D4AF37]"
                  >
                    <option value="">صورة مرفقة مخصصة</option>
                    {BACKDROP_PRESETS.map((b) => (
                      <option key={b.url} value={b.url}>
                        {b.label}
                      </option>
                    ))}
                  </select>

                  <label className="px-3 py-1.5 rounded-lg border border-[#D4AF37] text-xs font-semibold text-[#D4AF37] hover:bg-[#D4AF37]/10 cursor-pointer flex items-center gap-1.5">
                    <Upload className="w-3.5 h-3.5" />
                    <span>إرفاق صورة للغلاف من جهازك</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => handleAttachCustomImage('cover', e.target.files?.[0])}
                    />
                  </label>
                </div>

                {/* Copyable AI Prompt for Image 1 */}
                <div className="p-3 rounded-lg border border-[#2B251E] bg-[#0D0B09] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-[#D4AF37]">
                      برمبت توليد الصورة الأولى (انسخه لتوليد الصورة وإرفاقها):
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopyPrompt('cover')}
                      className="px-2.5 py-1 rounded bg-[#1E1A16] border border-[#2B251E] hover:border-[#D4AF37] text-[11px] text-[#F5EFE6] flex items-center gap-1 cursor-pointer"
                    >
                      {copiedPrompt === 'cover' ? <Check className="w-3 h-3 text-[#D4AF37]" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedPrompt === 'cover' ? 'تم النسخ' : 'نسخ البرمبت'}</span>
                    </button>
                  </div>
                  <textarea
                    rows={3}
                    dir="ltr"
                    value={production.seo.coverImagePrompt}
                    onChange={(e) => updateSeo({ coverImagePrompt: e.target.value })}
                    className="w-full bg-[#171411] border border-[#2B251E] rounded p-2 text-[11px] font-mono text-[#A69D8E] focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>
              </div>
            </div>

            {/* Image 2: Full Video Backdrop */}
            <div className="p-5 rounded-xl border border-[#2B251E] bg-[#171411] space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs text-[#D4AF37]">الصورة الثانية · خلفية كامل الفيديو (16:9)</p>
                  <h3 className="text-base font-semibold text-[#F5EFE6]">
                    الخلفية السينمائية الحاضنة للمشغل الصوتي
                  </h3>
                </div>
                <a
                  href={videoBgDataUrl || '#'}
                  download={`backdrop_${series.id}_ep${episode.episodeNumber}.png`}
                  className="px-3 py-1.5 rounded-lg border border-[#2B251E] hover:border-[#D4AF37] text-[#F5EFE6] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>تحميل الخلفية</span>
                </a>
              </div>

              <div className="aspect-video rounded-lg overflow-hidden border border-[#2B251E] bg-[#0D0B09]">
                <canvas ref={backdropCanvasRef} className="w-full h-full object-contain block" />
              </div>

              <div className="space-y-3 pt-1">
                <p className="text-xs text-[#A69D8E]">
                  تظهر هذه اللوحة بكامل الفيديو مع حركة هادئة وتحتضن المشغل الصوتي التفاعلي الذهبي في الأسفل.
                </p>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <select
                    value={
                      BACKDROP_PRESETS.some((b) => b.url === production.videoBackdropUrl)
                        ? production.videoBackdropUrl
                        : ''
                    }
                    onChange={(e) => {
                      if (e.target.value) {
                        setProduction((p) => ({ ...p, videoBackdropUrl: e.target.value }));
                      }
                    }}
                    className="bg-[#0D0B09] border border-[#2B251E] rounded-lg px-3 py-1.5 text-xs text-[#F5EFE6] focus:outline-none focus:border-[#D4AF37]"
                  >
                    <option value="">صورة مرفقة مخصصة</option>
                    {BACKDROP_PRESETS.map((b) => (
                      <option key={b.url} value={b.url}>
                        {b.label}
                      </option>
                    ))}
                  </select>

                  <label className="px-3 py-1.5 rounded-lg border border-[#D4AF37] text-xs font-semibold text-[#D4AF37] hover:bg-[#D4AF37]/10 cursor-pointer flex items-center gap-1.5">
                    <Upload className="w-3.5 h-3.5" />
                    <span>إرفاق صورة خلفية الفيديو</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => handleAttachCustomImage('video', e.target.files?.[0])}
                    />
                  </label>
                </div>

                {/* Copyable AI Prompt for Image 2 */}
                <div className="p-3 rounded-lg border border-[#2B251E] bg-[#0D0B09] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-[#D4AF37]">
                      برمبت توليد الصورة الثانية (خلفية الفيديو 16:9):
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopyPrompt('video')}
                      className="px-2.5 py-1 rounded bg-[#1E1A16] border border-[#2B251E] hover:border-[#D4AF37] text-[11px] text-[#F5EFE6] flex items-center gap-1 cursor-pointer"
                    >
                      {copiedPrompt === 'video' ? <Check className="w-3 h-3 text-[#D4AF37]" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedPrompt === 'video' ? 'تم النسخ' : 'نسخ البرمبت'}</span>
                    </button>
                  </div>
                  <textarea
                    rows={3}
                    dir="ltr"
                    value={production.seo.videoImagePrompt}
                    onChange={(e) => updateSeo({ videoImagePrompt: e.target.value })}
                    className="w-full bg-[#171411] border border-[#2B251E] rounded p-2 text-[11px] font-mono text-[#A69D8E] focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="flex justify-between items-center pt-2">
            <button
              type="button"
              onClick={() => setStage('audio')}
              className="px-4 py-2 rounded-lg border border-[#2B251E] text-xs text-[#A69D8E] hover:text-[#F5EFE6] cursor-pointer"
            >
              السابق: الصوت والتنقية
            </button>
            <button
              type="button"
              onClick={() => setStage('video_seo')}
              className="px-5 py-2.5 rounded-lg bg-[#D4AF37] hover:bg-[#E5C158] text-[#0D0B09] text-xs font-semibold cursor-pointer"
            >
              التالي: معاينة الفيديو والسيو والتصدير
            </button>
          </div>
        </div>
      )}

      {/* STAGE 3: VIDEO COMPOSER, VOICE-REACTIVE PLAYER, SEO & CONTINUITY */}
      {stage === 'video_seo' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <div className="xl:col-span-7 space-y-5">
            <div className="p-5 rounded-xl border border-[#2B251E] bg-[#171411] space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs text-[#D4AF37]">معاينة الفيديو النهائي (16:9 HD)</p>
                  <h2 className="text-base font-semibold text-[#F5EFE6]">
                    المشغل الصوتي العاكس لنبرات الصوت داخل الفيديو
                  </h2>
                </div>
                {audioBuffer && (
                  <button
                    type="button"
                    onClick={togglePlayPause}
                    className="px-4 py-2 rounded-lg bg-[#1E1A16] border border-[#2B251E] hover:border-[#D4AF37] text-xs font-semibold text-[#D4AF37] flex items-center gap-1.5 cursor-pointer"
                  >
                    {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    <span>{isPlaying ? 'إيقاف المعاينة' : 'تشغيل المعاينة الحية'}</span>
                  </button>
                )}
              </div>

              <div className="aspect-video rounded-lg overflow-hidden border border-[#2B251E] bg-[#0D0B09]">
                <canvas
                  ref={videoPreviewCanvasRef}
                  width={1280}
                  height={720}
                  className="w-full h-full object-contain block"
                />
              </div>

              {!audioBuffer && (
                <div className="p-3 rounded-lg border border-amber-500/30 bg-amber-950/20 flex items-center justify-between gap-3">
                  <span className="text-xs text-amber-200">
                    يرجى جلب أو رفع ملف الصوت أولاً لتشغيل المعاينة وتصنيع الفيديو.
                  </span>
                  <button
                    type="button"
                    onClick={() => setStage('audio')}
                    className="px-3 py-1.5 rounded-md bg-[#D4AF37] text-[#0D0B09] text-xs font-semibold shrink-0 cursor-pointer"
                  >
                    الانتقال للصوت
                  </button>
                </div>
              )}

              <div className="pt-2 border-t border-[#2B251E] space-y-3">
                {exportError && (
                  <div className="p-3 rounded-lg border border-red-500/40 bg-red-950/30 text-xs text-red-300">
                    {exportError}
                  </div>
                )}

                {exportProgress.active ? (
                  <div className="p-4 rounded-xl border border-[#2B251E] bg-[#0D0B09] space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#F5EFE6]">{exportProgress.phase}</span>
                      <span className="font-mono-tabular text-[#D4AF37]">{exportProgress.percent}%</span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-[#1E1A16] overflow-hidden">
                      <div
                        className="h-full bg-[#D4AF37] transition-all duration-150"
                        style={{ width: `${exportProgress.percent}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-[#787063]">
                      <span className="font-mono-tabular">
                        {formatTimecode(exportProgress.elapsed)} / {formatTimecode(exportProgress.total)}
                      </span>
                      <button
                        type="button"
                        onClick={() => exportAbortRef.current?.abort()}
                        className="text-red-400 hover:underline cursor-pointer"
                      >
                        إلغاء التصنيع
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={!audioBuffer}
                    onClick={handleExportVideo}
                    className="w-full py-3 px-5 rounded-xl bg-[#D4AF37] hover:bg-[#E5C158] disabled:opacity-40 text-[#0D0B09] text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                  >
                    <Film className="w-4 h-4" />
                    <span>إنشاء وتصدير الفيديو الجديد (تنقية الصوت + 16:9 HD)</span>
                  </button>
                )}

                {exportedVideo && (
                  <div className="p-5 rounded-xl border border-[#D4AF37] bg-[#1E1A16] space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-xs text-[#D4AF37]">اكتمل الإنتاج بنجاح</p>
                        <h3 className="text-base font-bold text-[#F5EFE6]">
                          الفيديو والبوستر جاهزان للتحميل والنشر
                        </h3>
                      </div>
                      <span className="font-mono-tabular text-xs text-[#A69D8E]">
                        {formatTimecode(exportedVideo.durationSeconds)} · 1280×720
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <a
                        href={exportedVideo.videoUrl}
                        download={`zekrayat_${series.id}_ep${episode.episodeNumber}.${exportedVideo.extension}`}
                        className="py-2.5 px-4 rounded-lg bg-[#D4AF37] hover:bg-[#E5C158] text-[#0D0B09] text-xs font-bold flex items-center justify-center gap-2"
                      >
                        <Download className="w-4 h-4" />
                        <span>تحميل الفيديو الجديد (.{exportedVideo.extension})</span>
                      </a>

                      <a
                        href={coverDataUrl || '#'}
                        download={`thumbnail_${series.id}_ep${episode.episodeNumber}.png`}
                        className="py-2.5 px-4 rounded-lg border border-[#D4AF37] text-[#D4AF37] hover:bg-[#D4AF37]/10 text-xs font-semibold flex items-center justify-center gap-2"
                      >
                        <ImageIcon className="w-4 h-4" />
                        <span>تحميل الصورة المصغرة (.png)</span>
                      </a>
                    </div>

                    {episode.episodeNumber < 30 && (
                      <button
                        type="button"
                        onClick={handleCompleteAndContinueNext}
                        className="w-full py-2.5 px-4 rounded-lg bg-[#0D0B09] border border-[#2B251E] hover:border-[#D4AF37] text-xs font-semibold text-[#F5EFE6] flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <span>حفظ ومواصلة العمل على الحلقة التالية (الحلقة {episode.episodeNumber + 1})</span>
                        <ArrowLeft className="w-3.5 h-3.5 text-[#D4AF37]" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="xl:col-span-5 p-5 rounded-xl border border-[#2B251E] bg-[#171411] space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs text-[#D4AF37]">بيانات النشر المدعومة بالـ SEO</p>
                <h2 className="text-base font-semibold text-[#F5EFE6]">
                  حزمة قناة «{production.seo.channelName}»
                </h2>
              </div>

              <button
                type="button"
                disabled={isGeneratingSeo}
                onClick={handleGenerateSeoAndPrompts}
                className="px-3 py-1.5 rounded-lg bg-[#1E1A16] border border-[#2B251E] hover:border-[#D4AF37] text-xs font-semibold text-[#D4AF37] flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{isGeneratingSeo ? 'جاري الصياغة...' : 'توليد SEO (Gemini مجاني)'}</span>
              </button>
            </div>

            {seoError && (
              <div className="p-3 rounded-lg border border-red-500/40 bg-red-950/30 text-xs text-red-300">
                {seoError}
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="block text-xs text-[#A69D8E] mb-1">اسم القناة</label>
                <input
                  type="text"
                  value={production.seo.channelName}
                  onChange={(e) => updateSeo({ channelName: e.target.value })}
                  className="w-full bg-[#0D0B09] border border-[#2B251E] rounded-lg px-3 py-2 text-sm text-[#D4AF37] font-semibold focus:outline-none focus:border-[#D4AF37]"
                />
              </div>

              <div>
                <label className="block text-xs text-[#A69D8E] mb-1">عنوان الفيديو (SEO Title)</label>
                <input
                  type="text"
                  value={production.seo.youtubeTitle}
                  onChange={(e) => updateSeo({ youtubeTitle: e.target.value })}
                  className="w-full bg-[#0D0B09] border border-[#2B251E] rounded-lg px-3 py-2 text-xs text-[#F5EFE6] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>

              <div>
                <label className="block text-xs text-[#A69D8E] mb-1">
                  الوصف التفصيلي والكلمات المفتاحية لزيادة التفاعل
                </label>
                <textarea
                  rows={7}
                  value={production.seo.description}
                  onChange={(e) => updateSeo({ description: e.target.value })}
                  className="w-full bg-[#0D0B09] border border-[#2B251E] rounded-lg px-3 py-2 text-xs text-[#F5EFE6] leading-relaxed focus:outline-none focus:border-[#D4AF37]"
                />
              </div>

              <div>
                <label className="block text-xs text-[#A69D8E] mb-1">الكلمات المفتاحية القوية</label>
                <input
                  type="text"
                  value={production.seo.keywords.join('، ')}
                  onChange={(e) =>
                    updateSeo({
                      keywords: e.target.value
                        .split(/[،,]/)
                        .map((k) => k.trim())
                        .filter(Boolean),
                    })
                  }
                  className="w-full bg-[#0D0B09] border border-[#2B251E] rounded-lg px-3 py-2 text-xs text-[#F5EFE6] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>

              <div>
                <label className="block text-xs text-[#A69D8E] mb-1">الهاشتاجات</label>
                <input
                  type="text"
                  value={production.seo.hashtags.join(' ')}
                  onChange={(e) =>
                    updateSeo({
                      hashtags: e.target.value
                        .split(/\s+/)
                        .map((h) => h.trim())
                        .filter(Boolean),
                    })
                  }
                  className="w-full bg-[#0D0B09] border border-[#2B251E] rounded-lg px-3 py-2 text-xs text-[#D4AF37] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[#2B251E]">
              <button
                type="button"
                onClick={handleCopyFullSeo}
                className="flex-1 py-2 px-3 rounded-lg border border-[#2B251E] hover:border-[#D4AF37] text-xs font-medium text-[#F5EFE6] flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {copiedSeo ? <Check className="w-3.5 h-3.5 text-[#D4AF37]" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedSeo ? 'تم النسخ!' : 'نسخ كامل بيانات النشر'}</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadSeoTxt}
                className="py-2 px-3 rounded-lg border border-[#2B251E] hover:border-[#D4AF37] text-xs font-medium text-[#F5EFE6] flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>ملف TXT</span>
              </button>
            </div>

            <div className="pt-2">
              <button
                type="button"
                onClick={() => setStage('schedule')}
                className="w-full py-2.5 px-4 rounded-lg bg-[#1E1A16] border border-[#D4AF37] text-[#D4AF37] hover:bg-[#D4AF37] hover:text-[#0D0B09] transition-colors text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
              >
                <CalendarPlus className="w-4 h-4" />
                <span>جدولة هذه الحلقة للنشر التلقائي</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STAGE 4: AUTO-SCHEDULING */}
      {stage === 'schedule' && (
        <div className="max-w-3xl mx-auto p-6 rounded-xl border border-[#2B251E] bg-[#171411] space-y-6">
          <div>
            <p className="text-xs text-[#D4AF37]">النشر الآلي عبر التقويم والويب هوك</p>
            <h2 className="font-display text-2xl font-bold text-[#F5EFE6] mt-1">
              جدولة نشر الحلقة {episode.episodeNumber} — {series.title}
            </h2>
            <p className="text-xs text-[#A69D8E] mt-1">
              سيتم حفظ الحلقة مع البوستر وبيانات السيو الكاملة لقناة «{production.seo.channelName}» وإرسالها تلقائياً عند حلول الموعد عبر Webhook.
            </p>
          </div>

          <form onSubmit={handleCreateSchedule} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-[#A69D8E] mb-1.5">المنصة المستهدفة</label>
                <select
                  value={platform}
                  onChange={(e) => setPlatform(e.target.value as SocialPlatform)}
                  className="w-full bg-[#0D0B09] border border-[#2B251E] rounded-lg px-3 py-2.5 text-sm text-[#F5EFE6] focus:outline-none focus:border-[#D4AF37]"
                >
                  <option value="youtube">يوتيوب (YouTube)</option>
                  <option value="facebook">فيسبوك (Facebook)</option>
                  <option value="tiktok">تيك توك (TikTok)</option>
                  <option value="x">منصة إكس (X)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs text-[#A69D8E] mb-1.5">تاريخ ووقت النشر التلقائي</label>
                <input
                  type="datetime-local"
                  required
                  value={scheduledAt}
                  onChange={(e) => setScheduledAt(e.target.value)}
                  dir="ltr"
                  className="w-full bg-[#0D0B09] border border-[#2B251E] rounded-lg px-3 py-2.5 text-sm text-[#F5EFE6] font-mono-tabular focus:outline-none focus:border-[#D4AF37]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs text-[#A69D8E] mb-1.5">
                رابط Webhook للنشر التلقائي (Make / Zapier / n8n) — اختياري
              </label>
              <input
                type="url"
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="https://hook.eu1.make.com/..."
                dir="ltr"
                className="w-full bg-[#0D0B09] border border-[#2B251E] rounded-lg px-3 py-2.5 text-sm text-[#F5EFE6] focus:outline-none focus:border-[#D4AF37]"
              />
            </div>

            {scheduleSuccess && (
              <div className="p-4 rounded-xl border border-[#D4AF37]/50 bg-[#D4AF37]/10 flex flex-wrap items-center justify-between gap-4">
                <span className="text-xs font-medium text-[#F5EFE6]">
                  تمت جدولة الحلقة بنجاح!
                </span>
                <div className="flex items-center gap-2">
                  {episode.episodeNumber < 30 && (
                    <button
                      type="button"
                      onClick={() => onChangeEpisode(episode.episodeNumber + 1)}
                      className="px-3 py-1.5 rounded-lg border border-[#D4AF37] text-[#D4AF37] text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      الانتقال للحلقة {episode.episodeNumber + 1}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onNavigateToScheduler}
                    className="px-3 py-1.5 rounded-lg bg-[#D4AF37] text-[#0D0B09] text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    عرض تقويم الجدولة
                  </button>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between pt-3 border-t border-[#2B251E]">
              <button
                type="button"
                onClick={() => setStage('video_seo')}
                className="px-4 py-2 rounded-lg border border-[#2B251E] text-xs text-[#A69D8E] hover:text-[#F5EFE6] cursor-pointer"
              >
                العودة للفيديو والسيو
              </button>

              <button
                type="submit"
                disabled={isScheduling}
                className="px-6 py-2.5 rounded-lg bg-[#D4AF37] hover:bg-[#E5C158] disabled:opacity-50 text-[#0D0B09] text-xs font-bold cursor-pointer"
              >
                {isScheduling ? 'جاري الحفظ في التقويم...' : 'تأكيد جدولة النشر'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
