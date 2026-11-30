import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';
import { RADIO_SERIES_CATALOG } from './server/catalogData.ts';
import { resolveSeriesArchiveLinks } from './server/archiveResolver.ts';
import {
  createSchedule,
  deleteSchedule,
  getAllProductions,
  getDefaultWebhookUrl,
  getEpisodeLink,
  getEpisodeLinksMap,
  getProduction,
  getProductionKey,
  getSchedules,
  setSeriesEpisodeLinks,
  updateSchedule,
  upsertProduction,
} from './server/store.ts';
import type { ProductionRecord, ScheduledPost, SeriesSummary } from './src/types.ts';

dotenv.config();

const PORT = 3000;

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('لم يتم العثور على مفتاح GEMINI_API_KEY في إعدادات Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function buildDefaultImagePrompts(
  seriesTitle: string,
  genre: string,
  episodeNumber: number,
  episodeTitle: string,
  synopsis: string
) {
  const coverImagePrompt = `Cinematic high-contrast 16:9 YouTube drama poster artwork for classic Egyptian radio series "${seriesTitle}" (Episode ${episodeNumber}: ${episodeTitle}). Scene inspired by: ${synopsis}. Vintage 1960s Cairo golden-age cinema aesthetics, dramatic warm amber rim lighting against deep obsidian shadows on the right side for crisp Arabic title placement, classic Maspero broadcast atmosphere, rich 35mm film grain, ultra-detailed editorial illustration, no text, no letters, no watermarks.`;
  const videoImagePrompt = `Atmospheric serene 16:9 widescreen background scene for Egyptian radio drama "${seriesTitle}" (${genre}, Episode ${episodeNumber}). Warm nostalgic 1960s Cairo evening ambiance, soft golden tungsten glow, deep clean lower third space reserved for an audio waveform player, classic film grain, no text, no logos.`;
  return { coverImagePrompt, videoImagePrompt };
}

function buildDefaultSeo(
  seriesTitle: string,
  genre: string,
  episodeNumber: number,
  episodeTitle: string,
  cast: string[],
  synopsis: string
) {
  const castText = cast.join('، ');
  const hookTitle = `${episodeTitle} — صدمة الحلقة ${episodeNumber}`;
  const youtubeTitle = `مسلسل ${seriesTitle} | الحلقة ${episodeNumber}: ${episodeTitle} | إذاعة زمان - قناة زكريات مصرية`;
  const description = [
    `🎙️ استمع الآن إلى الحلقة ${episodeNumber} (${episodeTitle}) من المسلسل الإذاعي المصري الخالد «${seriesTitle}» بتقنية صوتية نقية محسّنة ومزودة بمشغل تفاعلي على قناة «زكريات مصرية».`,
    '',
    `📖 عن الحلقة: ${synopsis}`,
    '',
    `🌟 بطولة نخبة من عمالقة الفن المصري: ${castText}`,
    '',
    `🔔 لا تنسَ الاشتراك في قناة «زكريات مصرية» وتفعيل جرس التنبيهات ليصلك كل جديد من كنوز الإذاعة المصرية ومسلسلات الزمن الجميل يومياً.`,
    '',
    `⏱️ فواصل الحلقة:`,
    `00:00 مقدمة الحلقة وشعار زكريات مصرية`,
    `00:15 بداية الأحداث الدرامية`,
    '',
    `#زكريات_مصرية #مسلسلات_اذاعية_مصرية #${seriesTitle.replace(/[^\p{L}\p{N}_]+/gu, '_')} #دراما_الزمن_الجميل #الاذاعة_المصرية`,
  ].join('\n');

  const keywords = [
    'زكريات مصرية',
    seriesTitle,
    `${seriesTitle} الحلقة ${episodeNumber}`,
    'مسلسلات اذاعية مصرية',
    'الإذاعة المصرية',
    'دراما إذاعية قديمة',
    'مسلسلات رمضان الاذاعية',
    'الزمن الجميل',
    ...cast.slice(0, 3),
    'قصص اذاعية مصرية كاملة',
  ];

  const hashtags = [
    '#زكريات_مصرية',
    '#مسلسلات_اذاعية_مصرية',
    '#الإذاعة_المصرية',
    '#الزمن_الجميل',
    `#${seriesTitle.replace(/[^\p{L}\p{N}_]+/gu, '_')}`,
  ];

  const { coverImagePrompt, videoImagePrompt } = buildDefaultImagePrompts(
    seriesTitle,
    genre,
    episodeNumber,
    episodeTitle,
    synopsis
  );

  return {
    channelName: 'زكريات مصرية',
    hookTitle,
    youtubeTitle,
    description,
    keywords,
    hashtags,
    artDirectionNote: `بوستر درامي عالي التباين مستوحى من أجواء ${genre} في القاهرة الكلاسيكية للحلقة ${episodeNumber}.`,
    coverImagePrompt,
    videoImagePrompt,
  };
}

function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function dispatchScheduleWebhook(schedule: ScheduledPost): Promise<ScheduledPost> {
  if (!schedule.webhookUrl) {
    return (
      updateSchedule(schedule.id, {
        status: 'failed',
        lastDispatchAt: new Date().toISOString(),
        errorMessage: 'لم يتم إدخال رابط Webhook للإرسال التلقائي.',
      }) ?? schedule
    );
  }

  try {
    const payload = {
      event: 'egyptian_radio_episode_publish',
      channelName: schedule.channelName || 'زكريات مصرية',
      platform: schedule.platform,
      scheduledAt: schedule.scheduledAt,
      seriesId: schedule.seriesId,
      seriesTitle: schedule.seriesTitle,
      episodeNumber: schedule.episodeNumber,
      episodeTitle: schedule.episodeTitle,
      seo: {
        title: schedule.seoTitle,
        description: schedule.seoDescription,
        keywords: schedule.keywords,
        hashtags: schedule.hashtags,
      },
      hasThumbnail: Boolean(schedule.thumbnailDataUrl),
      thumbnailDataUrl: schedule.thumbnailDataUrl,
    };

    const response = await fetch(schedule.webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      return (
        updateSchedule(schedule.id, {
          status: 'failed',
          lastDispatchAt: new Date().toISOString(),
          lastResponseStatus: response.status,
          errorMessage: `استجاب الخادم برمز ${response.status}${text ? `: ${text.slice(0, 120)}` : ''}`,
        }) ?? schedule
      );
    }

    return (
      updateSchedule(schedule.id, {
        status: 'dispatched',
        lastDispatchAt: new Date().toISOString(),
        lastResponseStatus: response.status,
        errorMessage: undefined,
      }) ?? schedule
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'فشل الاتصال برابط Webhook';
    return (
      updateSchedule(schedule.id, {
        status: 'failed',
        lastDispatchAt: new Date().toISOString(),
        errorMessage: msg,
      }) ?? schedule
    );
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  // 1. Catalog endpoints (11 series + computed nextEpisodeNumber & linkedAudioCount)
  app.get('/api/series', (_req, res) => {
    const productions = getAllProductions();
    const schedules = getSchedules();
    const linksMap = getEpisodeLinksMap();

    const summaries: SeriesSummary[] = RADIO_SERIES_CATALOG.map(({ episodes, ...series }) => {
      let producedCount = 0;
      let nextEpisodeNumber = 1;
      let foundNext = false;
      let linkedAudioCount = 0;

      for (const ep of episodes) {
        const key = getProductionKey(series.id, ep.episodeNumber);
        const prod = productions[key];
        const isDone = prod && (prod.status === 'ready' || prod.status === 'scheduled');
        if (isDone) {
          producedCount += 1;
        } else if (!foundNext) {
          nextEpisodeNumber = ep.episodeNumber;
          foundNext = true;
        }
        if (linksMap[key] || ep.audioUrl) {
          linkedAudioCount += 1;
        }
      }

      if (!foundNext && episodes.length > 0) {
        nextEpisodeNumber = episodes.length;
      }

      const scheduledCount = schedules.filter((s) => s.seriesId === series.id).length;
      return {
        ...series,
        producedCount,
        scheduledCount,
        nextEpisodeNumber,
        linkedAudioCount,
      };
    });

    res.json({ series: summaries });
  });

  app.get('/api/series/:seriesId', async (req, res) => {
    const found = RADIO_SERIES_CATALOG.find((s) => s.id === req.params.seriesId);
    if (!found) {
      res.status(404).json({ error: 'المسلسل غير موجود في قاعدة البيانات.' });
      return;
    }

    await resolveSeriesArchiveLinks(found.id, false);
    const productions = getAllProductions();
    const linksMap = getEpisodeLinksMap();
    const episodeStatuses: Record<number, 'draft' | 'ready' | 'scheduled'> = {};

    const hydratedEpisodes = found.episodes.map((ep) => {
      const key = getProductionKey(found.id, ep.episodeNumber);
      const p = productions[key];
      if (p) {
        episodeStatuses[ep.episodeNumber] = p.status;
      }
      return {
        ...ep,
        audioUrl: linksMap[key] ?? ep.audioUrl ?? '',
      };
    });

    res.json({
      series: {
        ...found,
        episodes: hydratedEpisodes,
      },
      episodeStatuses,
    });
  });

  // Trigger fresh Archive.org resolution on demand
  app.post('/api/series/:seriesId/resolve-archive', async (req, res) => {
    const found = RADIO_SERIES_CATALOG.find((s) => s.id === req.params.seriesId);
    if (!found) {
      res.status(404).json({ error: 'المسلسل غير موجود.' });
      return;
    }
    const result = await resolveSeriesArchiveLinks(found.id, true);
    res.json({ success: true, totalResolved: result.totalResolved });
  });

  // Save / bulk-import episode audio links for a series
  app.put('/api/series/:seriesId/links', (req, res) => {
    const seriesId = req.params.seriesId;
    const found = RADIO_SERIES_CATALOG.find((s) => s.id === seriesId);
    if (!found) {
      res.status(404).json({ error: 'المسلسل غير موجود.' });
      return;
    }

    const { links } = req.body as { links: Array<{ episodeNumber: number; audioUrl: string }> };
    if (!Array.isArray(links)) {
      res.status(400).json({ error: 'صيغة الروابط غير صالحة.' });
      return;
    }

    setSeriesEpisodeLinks(seriesId, links);
    res.json({ success: true, updatedCount: links.length });
  });

  // 2. Server Audio Fetch Proxy (solves CORS when fetching direct MP3/WAV archive URLs)
  app.get('/api/audio/fetch', async (req, res) => {
    const rawUrl = String(req.query.url || '').trim();
    if (!rawUrl || !isSafeExternalUrl(rawUrl)) {
      res.status(400).json({ error: 'يرجى إدخال رابط صوتي خارجي صالح (http/https).' });
      return;
    }

    try {
      const upstream = await fetch(rawUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; ZekrayatMasreyaStudio/1.0)',
        },
        redirect: 'follow',
      });

      if (!upstream.ok) {
        res.status(upstream.status).json({
          error: `تعذر جلب الملف الصوتي من الرابط (رمز الاستجابة ${upstream.status}).`,
        });
        return;
      }

      const contentType = upstream.headers.get('content-type') || 'audio/mpeg';
      if (contentType.includes('text/html')) {
        res.status(422).json({
          error: 'الرابط المُدخل يشير إلى صفحة ويب HTML وليس إلى ملف صوتي مباشر (MP3 / WAV).',
        });
        return;
      }

      const arrayBuf = await upstream.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);
      if (buffer.byteLength < 1024) {
        res.status(422).json({ error: 'الملف المجلوب فارغ أو غير صالح للتشغيل.' });
        return;
      }

      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Length', String(buffer.byteLength));
      res.send(buffer);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'فشل الاتصال بخادم الملف الصوتي.';
      res.status(502).json({ error: `تعذر جلب الملف الصوتي: ${message}` });
    }
  });

  // 3. Production state endpoints
  app.get('/api/productions/:seriesId/:episodeNumber', async (req, res) => {
    const seriesId = req.params.seriesId;
    const episodeNumber = Number(req.params.episodeNumber);
    const series = RADIO_SERIES_CATALOG.find((s) => s.id === seriesId);
    const episode = series?.episodes.find((e) => e.episodeNumber === episodeNumber);

    if (!series || !episode) {
      res.status(404).json({ error: 'لم يتم العثور على الحلقة المطلوبة.' });
      return;
    }

    await resolveSeriesArchiveLinks(seriesId, false);
    const storedLink = getEpisodeLink(seriesId, episodeNumber) || episode.audioUrl || '';
    const existing = getProduction(seriesId, episodeNumber);

    if (existing) {
      const defaults = buildDefaultSeo(
        series.title,
        series.genre,
        episode.episodeNumber,
        episode.title,
        series.cast,
        episode.synopsis
      );
      res.json({
        production: {
          ...existing,
          audioSourceUrl: storedLink || existing.audioSourceUrl || null,
          seo: {
            ...defaults,
            ...existing.seo,
            coverImagePrompt: existing.seo?.coverImagePrompt || defaults.coverImagePrompt,
            videoImagePrompt: existing.seo?.videoImagePrompt || defaults.videoImagePrompt,
          },
        },
      });
      return;
    }

    const fresh: ProductionRecord = {
      key: getProductionKey(seriesId, episodeNumber),
      seriesId,
      episodeNumber,
      status: 'draft',
      audioSourceType: null,
      audioFileName: null,
      audioSourceUrl: storedLink || null,
      demoTranscript: null,
      enhancement: {
        noiseReduction: 75,
        voiceClarity: 70,
        dynamicsCompression: 65,
        warmthTone: 55,
        normalizeLoudness: true,
      },
      coverBackdropUrl: series.backdropImage,
      videoBackdropUrl: series.backdropImage,
      seo: buildDefaultSeo(
        series.title,
        series.genre,
        episode.episodeNumber,
        episode.title,
        series.cast,
        episode.synopsis
      ),
      updatedAt: new Date().toISOString(),
    };

    res.json({ production: fresh });
  });

  app.put('/api/productions/:seriesId/:episodeNumber', (req, res) => {
    const seriesId = req.params.seriesId;
    const episodeNumber = Number(req.params.episodeNumber);
    const body = req.body as Partial<ProductionRecord>;
    const existing = getProduction(seriesId, episodeNumber);

    if (typeof body.audioSourceUrl === 'string') {
      setSeriesEpisodeLinks(seriesId, [{ episodeNumber, audioUrl: body.audioSourceUrl }]);
    }

    const updated: ProductionRecord = {
      ...(existing ?? ({} as ProductionRecord)),
      ...body,
      key: getProductionKey(seriesId, episodeNumber),
      seriesId,
      episodeNumber,
      updatedAt: new Date().toISOString(),
    };

    upsertProduction(updated);
    res.json({ production: updated });
  });

  // 4. Gemini Free-Tier AI: Generate SEO + Cover/Video Image Prompts using gemini-3.1-flash-lite
  app.post('/api/gemini/seo', async (req, res) => {
    try {
      const { seriesId, episodeNumber } = req.body as { seriesId: string; episodeNumber: number };
      const series = RADIO_SERIES_CATALOG.find((s) => s.id === seriesId);
      const episode = series?.episodes.find((e) => e.episodeNumber === Number(episodeNumber));

      if (!series || !episode) {
        res.status(404).json({ error: 'بيانات المسلسل أو الحلقة غير صالحة.' });
        return;
      }

      const ai = getGeminiClient();
      const prompt = [
        `أنت خبير سيو (SEO) ومخرج فني لقناة يوتيوب شهيرة متخصصة في التراث الإذاعي المصري اسمها «زكريات مصرية».`,
        `المسلسل: ${series.title} (${series.year}) - التصنيف: ${series.genre}`,
        `الأبطال: ${series.cast.join('، ')} | المؤلف: ${series.author} | المخرج: ${series.director}`,
        `الحلقة رقم: ${episode.episodeNumber} — العنوان: ${episode.title}`,
        `ملخص الحلقة: ${episode.synopsis}`,
        ``,
        `أعد JSON مهيكلاً يحتوي على:`,
        `1. hookTitle: عنوان تشويقي قصير جداً (4 إلى 7 كلمات) للطباعة بخط ضخم على بوستر الغلاف.`,
        `2. youtubeTitle: عنوان فيديو يوتيوب احترافي يتضمن اسم المسلسل ورقم الحلقة وعبارة جذابة واسم قناة زكريات مصرية.`,
        `3. description: وصف تفصيلي غني ومشوق يتضمن نبذة القصة، أسماء الأبطال، دعوة للاشتراك في قناة «زكريات مصرية»، وفواصل زمنية مقترحة.`,
        `4. keywords: مصفوفة من 12 كلمة مفتاحية قوية لمحركات البحث.`,
        `5. hashtags: مصفوفة من 6 هاشتاجات تبدأ بـ #زكريات_مصرية.`,
        `6. artDirectionNote: ملاحظة مختصرة بالعربية لأجواء التصميم.`,
        `7. coverImagePrompt: برمبت إنجليزي احترافي مفصل (50-75 كلمة) لتوليد الصورة الأولى (16:9 YouTube dramatic poster scene, 1960s Egyptian golden age cinema lighting, clean dark right space for Arabic title, NO TEXT, NO LETTERS) مناسب لأدوات توليد الصور.`,
        `8. videoImagePrompt: برمبت إنجليزي احترافي مفصل (40-60 كلمة) لتوليد الصورة الثانية (16:9 serene atmospheric full-video background with clean lower-third space for an audio waveform player, NO TEXT).`,
      ].join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: prompt,
        config: {
          systemInstruction:
            'أنت خبير تسويق رقمي ومخرج فني للتراث الإذاعي المصري. التزم باسم القناة «زكريات مصرية» واكتب برمبتات صور دقيقة خالية من النصوص (NO TEXT).',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              hookTitle: { type: Type.STRING },
              youtubeTitle: { type: Type.STRING },
              description: { type: Type.STRING },
              keywords: { type: Type.ARRAY, items: { type: Type.STRING } },
              hashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
              artDirectionNote: { type: Type.STRING },
              coverImagePrompt: { type: Type.STRING },
              videoImagePrompt: { type: Type.STRING },
            },
            required: [
              'hookTitle',
              'youtubeTitle',
              'description',
              'keywords',
              'hashtags',
              'artDirectionNote',
              'coverImagePrompt',
              'videoImagePrompt',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim()) as Partial<{
        hookTitle: string;
        youtubeTitle: string;
        description: string;
        keywords: string[];
        hashtags: string[];
        artDirectionNote: string;
        coverImagePrompt: string;
        videoImagePrompt: string;
      }>;

      const defaults = buildDefaultSeo(
        series.title,
        series.genre,
        episode.episodeNumber,
        episode.title,
        series.cast,
        episode.synopsis
      );

      res.json({
        seo: {
          channelName: 'زكريات مصرية',
          hookTitle: parsed.hookTitle || defaults.hookTitle,
          youtubeTitle: parsed.youtubeTitle || defaults.youtubeTitle,
          description: parsed.description || defaults.description,
          keywords: Array.isArray(parsed.keywords) && parsed.keywords.length > 0 ? parsed.keywords : defaults.keywords,
          hashtags: Array.isArray(parsed.hashtags) && parsed.hashtags.length > 0 ? parsed.hashtags : defaults.hashtags,
          artDirectionNote: parsed.artDirectionNote || defaults.artDirectionNote,
          coverImagePrompt: parsed.coverImagePrompt || defaults.coverImagePrompt,
          videoImagePrompt: parsed.videoImagePrompt || defaults.videoImagePrompt,
        },
      });
    } catch (err) {
      console.error('Gemini SEO error:', err);
      const message = err instanceof Error ? err.message : 'تعذر توليد بيانات السيو والبرمبتات من Gemini.';
      res.status(500).json({ error: message });
    }
  });

  // 5. Gemini Free-Tier AI: Fast Egyptian radio sample audio using gemini-3.1-flash-lite + gemini-3.8-flash-lite-tts
  app.post('/api/gemini/demo-audio', async (req, res) => {
    try {
      const { seriesId, episodeNumber } = req.body as { seriesId: string; episodeNumber: number };
      const series = RADIO_SERIES_CATALOG.find((s) => s.id === seriesId);
      const episode = series?.episodes.find((e) => e.episodeNumber === Number(episodeNumber));

      if (!series || !episode) {
        res.status(404).json({ error: 'بيانات المسلسل أو الحلقة غير صالحة.' });
        return;
      }

      const ai = getGeminiClient();

      const scriptRes = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: `اكتب مقدمة ومقطعاً إذاعياً درامياً مصرياً قصيراً ومشوقاً (45 إلى 65 كلمة فقط) للحلقة ${episode.episodeNumber} بعنوان «${episode.title}» من مسلسل «${series.title}» لصالح قناة «زكريات مصرية». اكتب النص باللغة العربية الواضحة المناسبة للإلقاء الإذاعي الكلاسيكي فقط بدون أقواس أو أسماء شخصيات.`,
      });

      const spokenText =
        scriptRes.text?.trim() ||
        `مستمعينا الكرام في قناة زكريات مصرية، أهلاً بكم في الحلقة ${episode.episodeNumber} من المسلسل الإذاعي الخالد ${series.title}، بعنوان ${episode.title}. في هذه الليلة تتكشف الأسرار وتبدأ المواجهة الحاسمة.`;

      const ttsResponse = await ai.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: spokenText,
                speechMetadata: {
                  style: 'Warm classic Egyptian radio drama broadcaster, dramatic nostalgic voice',
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Charon' },
            },
          },
        },
      });

      const base64Audio = ttsResponse.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        throw new Error('لم يُرجع نموذج الصوت بيانات صوتية صالحة.');
      }

      res.json({
        audioBase64: base64Audio,
        mimeType: 'audio/wav',
        transcript: spokenText,
      });
    } catch (err) {
      console.error('Gemini Demo Audio error:', err);
      const message = err instanceof Error ? err.message : 'حدث خطأ أثناء توليد العينة الصوتية.';
      res.status(500).json({ error: message });
    }
  });

  // 6. Scheduler & Webhook endpoints
  app.get('/api/schedules', (_req, res) => {
    res.json({
      schedules: getSchedules(),
      defaultWebhookUrl: getDefaultWebhookUrl(),
    });
  });

  app.post('/api/schedules', (req, res) => {
    const body = req.body as Omit<ScheduledPost, 'id' | 'status' | 'createdAt'>;
    if (!body.seriesId || !body.episodeNumber || !body.platform || !body.scheduledAt) {
      res.status(400).json({ error: 'يرجى استكمال حقول الجدولة المطلوبة.' });
      return;
    }

    const post: ScheduledPost = {
      ...body,
      id: `sch_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      channelName: body.channelName || 'زكريات مصرية',
      status: 'scheduled',
      createdAt: new Date().toISOString(),
    };

    createSchedule(post);

    const existingProd = getProduction(body.seriesId, body.episodeNumber);
    if (existingProd) {
      upsertProduction({ ...existingProd, status: 'scheduled', updatedAt: new Date().toISOString() });
    }

    res.status(201).json({ schedule: post });
  });

  app.patch('/api/schedules/:id', (req, res) => {
    const updated = updateSchedule(req.params.id, req.body as Partial<ScheduledPost>);
    if (!updated) {
      res.status(404).json({ error: 'الموعد المجدول غير موجود.' });
      return;
    }
    res.json({ schedule: updated });
  });

  app.delete('/api/schedules/:id', (req, res) => {
    const ok = deleteSchedule(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'الموعد المجدول غير موجود.' });
      return;
    }
    res.json({ success: true });
  });

  app.post('/api/schedules/:id/dispatch', async (req, res) => {
    const schedules = getSchedules();
    const target = schedules.find((s) => s.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'الموعد المجدول غير موجود.' });
      return;
    }

    const result = await dispatchScheduleWebhook(target);
    res.json({ schedule: result });
  });

  setInterval(async () => {
    const now = Date.now();
    const all = getSchedules();
    for (const item of all) {
      if (item.status === 'scheduled' && item.webhookUrl && new Date(item.scheduledAt).getTime() <= now) {
        await dispatchScheduleWebhook(item);
      }
    }
  }, 30000);

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Radio Drama Studio server running on http://localhost:${PORT}`);
    // Pre-populate Archive.org MP3 links across all 11 series in background
    Promise.all(RADIO_SERIES_CATALOG.map((s) => resolveSeriesArchiveLinks(s.id, false))).catch(
      () => {}
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
