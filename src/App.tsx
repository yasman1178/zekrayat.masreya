import { useCallback, useEffect, useState } from 'react';
import { Calendar, Clapperboard, Library, Menu, Radio, X } from 'lucide-react';
import CatalogView from './components/CatalogView.tsx';
import SchedulerView from './components/SchedulerView.tsx';
import StudioWorkspaceView from './components/StudioWorkspaceView.tsx';
import type {
  Episode,
  ProductionRecord,
  RadioSeries,
  ScheduledPost,
  SeriesSummary,
  SocialPlatform,
} from './types.ts';

type ActiveTab = 'catalog' | 'studio' | 'scheduler';

async function readJsonSafe<T>(res: Response): Promise<T> {
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(
      res.ok
        ? 'استجابة الخادم ليست بصيغة JSON صالحة.'
        : `تعذر الاتصال بواجهة الخادم /api (رمز ${res.status}).`
    );
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('catalog');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [seriesList, setSeriesList] = useState<SeriesSummary[]>([]);
  const [selectedSeries, setSelectedSeries] = useState<RadioSeries | null>(null);
  const [episodeStatuses, setEpisodeStatuses] = useState<Record<number, 'draft' | 'ready' | 'scheduled'>>({});
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [loadingSeries, setLoadingSeries] = useState(false);

  const [activeEpisode, setActiveEpisode] = useState<Episode | null>(null);
  const [activeProduction, setActiveProduction] = useState<ProductionRecord | null>(null);
  const [loadingProduction, setLoadingProduction] = useState(false);

  const [schedules, setSchedules] = useState<ScheduledPost[]>([]);
  const [defaultWebhookUrl, setDefaultWebhookUrl] = useState('');
  const [globalError, setGlobalError] = useState<string | null>(null);

  const fetchSeriesList = useCallback(async () => {
    try {
      const res = await fetch('/api/series');
      const data = await readJsonSafe<{ series?: SeriesSummary[]; error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'تعذر تحميل مكتبة المسلسلات.');
      setSeriesList(data.series || []);
      return (data.series || []) as SeriesSummary[];
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'خطأ في الاتصال بالخادم.');
      return [];
    } finally {
      setLoadingCatalog(false);
    }
  }, []);

  const fetchSchedules = useCallback(async () => {
    try {
      const res = await fetch('/api/schedules');
      const data = await readJsonSafe<{ schedules?: ScheduledPost[]; defaultWebhookUrl?: string }>(res);
      if (res.ok) {
        setSchedules(data.schedules || []);
        setDefaultWebhookUrl(data.defaultWebhookUrl || '');
      }
    } catch {
      // ignore initial schedule error
    }
  }, []);

  const handleInspectSeriesEpisodes = useCallback(async (seriesId: string): Promise<RadioSeries | null> => {
    setLoadingSeries(true);
    setGlobalError(null);
    try {
      const res = await fetch(`/api/series/${seriesId}`);
      const data = await readJsonSafe<{
        series?: RadioSeries;
        episodeStatuses?: Record<number, 'draft' | 'ready' | 'scheduled'>;
        error?: string;
      }>(res);
      if (!res.ok || !data.series) throw new Error(data.error || 'تعذر تحميل حلقات المسلسل.');
      setSelectedSeries(data.series);
      setEpisodeStatuses(data.episodeStatuses || {});
      return data.series;
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'تعذر تحميل المسلسل.');
      return null;
    } finally {
      setLoadingSeries(false);
    }
  }, []);

  useEffect(() => {
    fetchSeriesList().then((list) => {
      if (list.length > 0) {
        handleInspectSeriesEpisodes(list[0].id);
      }
    });
    fetchSchedules();
  }, [fetchSeriesList, fetchSchedules, handleInspectSeriesEpisodes]);

  const handleOpenEpisodeInStudio = useCallback(async (series: RadioSeries, episodeNumber: number) => {
    setLoadingProduction(true);
    setGlobalError(null);
    try {
      const ep = series.episodes.find((e) => e.episodeNumber === episodeNumber);
      if (!ep) throw new Error('الحلقة غير موجودة.');

      const res = await fetch(`/api/productions/${series.id}/${episodeNumber}`);
      const data = await readJsonSafe<{ production?: ProductionRecord; error?: string }>(res);
      if (!res.ok || !data.production) throw new Error(data.error || 'تعذر فتح الحلقة في الاستوديو.');

      setSelectedSeries(series);
      setActiveEpisode(ep);
      setActiveProduction(data.production);
      setActiveTab('studio');
      setMobileMenuOpen(false);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'تعذر تحميل بيانات الحلقة.');
    } finally {
      setLoadingProduction(false);
    }
  }, []);

  const handleSelectSeriesAndOpenNext = useCallback(
    async (seriesId: string, nextEpisodeNumber: number) => {
      const loaded = await handleInspectSeriesEpisodes(seriesId);
      if (loaded) {
        await handleOpenEpisodeInStudio(loaded, nextEpisodeNumber);
      }
    },
    [handleInspectSeriesEpisodes, handleOpenEpisodeInStudio]
  );

  const handleSaveSeriesLinks = useCallback(
    async (seriesId: string, links: Array<{ episodeNumber: number; audioUrl: string }>) => {
      const res = await fetch(`/api/series/${seriesId}/links`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ links }),
      });
      const data = await readJsonSafe<{ error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'تعذر حفظ روابط الحلقات.');
      await fetchSeriesList();
    },
    [fetchSeriesList]
  );

  const handleSaveProduction = useCallback(
    async (record: ProductionRecord) => {
      const res = await fetch(`/api/productions/${record.seriesId}/${record.episodeNumber}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(record),
      });
      const data = await readJsonSafe<{ production?: ProductionRecord; error?: string }>(res);
      if (!res.ok || !data.production) throw new Error(data.error || 'تعذر حفظ حالة الحلقة.');
      setActiveProduction(data.production);
      setEpisodeStatuses((prev) => ({
        ...prev,
        [record.episodeNumber]: data.production!.status,
      }));
      fetchSeriesList();
    },
    [fetchSeriesList]
  );

  const handleAddSchedule = useCallback(
    async (payload: {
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
    }) => {
      const res = await fetch('/api/schedules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await readJsonSafe<{ error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'تعذر حفظ الجدولة.');
      await fetchSchedules();
      setEpisodeStatuses((prev) => ({
        ...prev,
        [payload.episodeNumber]: 'scheduled',
      }));
      fetchSeriesList();
    },
    [fetchSchedules, fetchSeriesList]
  );

  const handleDispatchNow = useCallback(
    async (id: string) => {
      const res = await fetch(`/api/schedules/${id}/dispatch`, { method: 'POST' });
      if (res.ok) {
        await fetchSchedules();
      }
    },
    [fetchSchedules]
  );

  const handleDeleteSchedule = useCallback(
    async (id: string) => {
      const res = await fetch(`/api/schedules/${id}`, { method: 'DELETE' });
      if (res.ok) {
        await fetchSchedules();
      }
    },
    [fetchSchedules]
  );

  const handleUpdateWebhook = useCallback(
    async (id: string, webhookUrl: string) => {
      const res = await fetch(`/api/schedules/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ webhookUrl }),
      });
      if (res.ok) {
        await fetchSchedules();
      }
    },
    [fetchSchedules]
  );

  const navItems: Array<{ id: ActiveTab; label: string; icon: typeof Library; count?: number }> = [
    { id: 'catalog', label: 'مكتبة المسلسلات', icon: Library, count: seriesList.length || 11 },
    { id: 'studio', label: 'استوديو الإنتاج', icon: Clapperboard },
    { id: 'scheduler', label: 'تقويم الجدولة', icon: Calendar, count: schedules.length },
  ];

  return (
    <div className="min-h-screen bg-[#0D0B09] text-[#F5EFE6] flex">
      {/* Desktop Sidebar (260px RTL Right) */}
      <aside className="hidden lg:flex w-[260px] shrink-0 flex-col border-l border-[#2B251E] bg-[#120F0C]">
        <div className="h-16 px-5 flex items-center gap-3 border-b border-[#2B251E]">
          <Radio className="w-5 h-5 text-[#D4AF37] shrink-0" />
          <span className="font-display text-xl font-bold text-[#F5EFE6] whitespace-nowrap">
            زكريات مصرية
          </span>
        </div>

        <nav className="p-4 space-y-1 flex-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#1E1A16] text-[#D4AF37] border border-[#2B251E]'
                    : 'text-[#A69D8E] hover:text-[#F5EFE6] hover:bg-[#171411]'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {typeof item.count === 'number' && (
                  <span className="font-mono-tabular text-xs text-[#787063]">{item.count}</span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[#2B251E] space-y-1">
          <p className="text-[11px] text-[#787063]">القناة المعتمدة</p>
          <p className="font-display text-base font-bold text-[#D4AF37]">زكريات مصرية</p>
          <p className="text-[11px] text-[#A69D8E]">خطة Gemini المجانية · 16:9 HD</p>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 bg-[#120F0C] border-l border-[#2B251E] p-4 flex flex-col">
            <div className="flex items-center justify-between pb-4 border-b border-[#2B251E]">
              <span className="font-display text-xl font-bold text-[#D4AF37]">زكريات مصرية</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-[#A69D8E]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="pt-4 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium ${
                      active ? 'bg-[#1E1A16] text-[#D4AF37]' : 'text-[#A69D8E]'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>
          <div className="flex-1 bg-black/60" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract: 3 clean zones */}
        <header className="h-16 px-4 lg:px-8 border-b border-[#2B251E] bg-[#0D0B09] flex items-center justify-between gap-8 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="القائمة"
              className="lg:hidden p-2 rounded-lg border border-[#2B251E] text-[#A69D8E]"
            >
              <Menu className="w-4 h-4" />
            </button>
            <span className="text-sm font-semibold text-[#F5EFE6] whitespace-nowrap truncate">
              {activeTab === 'catalog' && 'مكتبة المسلسلات الإذاعية'}
              {activeTab === 'studio' &&
                (activeEpisode && selectedSeries
                  ? `${selectedSeries.title} / الحلقة ${activeEpisode.episodeNumber}`
                  : 'استوديو الإنتاج')}
              {activeTab === 'scheduler' && 'تقويم الجدولة التلقائية'}
            </span>
          </div>

          <nav className="hidden md:flex items-center gap-6 text-xs font-medium text-[#A69D8E]">
            <button
              type="button"
              onClick={() => setActiveTab('catalog')}
              className={`hover:text-[#F5EFE6] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'catalog' ? 'text-[#D4AF37]' : ''
              }`}
            >
              المسلسلات ({seriesList.length || 11})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('studio')}
              className={`hover:text-[#F5EFE6] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'studio' ? 'text-[#D4AF37]' : ''
              }`}
            >
              خط الإنتاج
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('scheduler')}
              className={`hover:text-[#F5EFE6] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'scheduler' ? 'text-[#D4AF37]' : ''
              }`}
            >
              الجدولة ({schedules.length})
            </button>
          </nav>

          <div className="shrink-0">
            {activeTab !== 'studio' && selectedSeries ? (
              <button
                type="button"
                onClick={() => handleOpenEpisodeInStudio(selectedSeries, activeEpisode?.episodeNumber ?? 1)}
                className="px-4 py-2 rounded-lg bg-[#D4AF37] hover:bg-[#E5C158] text-[#0D0B09] text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {activeEpisode ? `متابعة الحلقة ${activeEpisode.episodeNumber}` : 'بدء إنتاج الحلقة 1'}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setActiveTab('scheduler')}
                className="px-4 py-2 rounded-lg border border-[#2B251E] hover:border-[#D4AF37] text-[#F5EFE6] text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                عرض الجدول
              </button>
            )}
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-4 lg:p-8 max-w-[1280px] w-full mx-auto">
          {globalError && (
            <div className="mb-6 p-3 rounded-lg border border-red-500/40 bg-red-950/30 text-xs text-red-300 flex items-center justify-between gap-3">
              <span>{globalError}</span>
              <button
                type="button"
                onClick={() => setGlobalError(null)}
                className="text-xs underline cursor-pointer"
              >
                إغلاق
              </button>
            </div>
          )}

          {activeTab === 'catalog' && (
            loadingCatalog ? (
              <div className="space-y-4">
                <div className="h-56 rounded-xl bg-[#171411] border border-[#2B251E] animate-pulse" />
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {[1, 2, 3, 4].map((i) => (
                    <div key={i} className="h-36 rounded-xl bg-[#171411] border border-[#2B251E] animate-pulse" />
                  ))}
                </div>
              </div>
            ) : (
              <CatalogView
                seriesList={seriesList}
                selectedSeries={selectedSeries}
                episodeStatuses={episodeStatuses}
                loadingSeries={loadingSeries}
                onSelectSeriesAndOpenNext={handleSelectSeriesAndOpenNext}
                onInspectSeriesEpisodes={handleInspectSeriesEpisodes}
                onOpenEpisodeInStudio={handleOpenEpisodeInStudio}
                onSaveSeriesLinks={handleSaveSeriesLinks}
              />
            )
          )}

          {activeTab === 'studio' && (
            loadingProduction ? (
              <div className="h-96 rounded-xl bg-[#171411] border border-[#2B251E] animate-pulse" />
            ) : selectedSeries && activeEpisode && activeProduction ? (
              <StudioWorkspaceView
                series={selectedSeries}
                episode={activeEpisode}
                initialProduction={activeProduction}
                defaultWebhookUrl={defaultWebhookUrl}
                onChangeEpisode={(epNum) => handleOpenEpisodeInStudio(selectedSeries, epNum)}
                onSaveProduction={handleSaveProduction}
                onAddSchedule={handleAddSchedule}
                onNavigateToScheduler={() => setActiveTab('scheduler')}
              />
            ) : (
              <div className="p-12 text-center rounded-xl border border-[#2B251E] bg-[#171411] space-y-4">
                <Clapperboard className="w-10 h-10 text-[#D4AF37] mx-auto" />
                <h2 className="font-display text-2xl font-bold text-[#F5EFE6]">
                  اختر مسلسلاً لبدء الإنتاج
                </h2>
                <p className="text-sm text-[#A69D8E]">
                  تصفح قائمة الـ 11 مسلسلاً إذاعياً مصرياً؛ وبمجرد الضغط على المسلسل سيتم توجيهك إلى الحلقة التالية للعمل عليها.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('catalog')}
                  className="px-5 py-2.5 rounded-lg bg-[#D4AF37] text-[#0D0B09] text-xs font-semibold cursor-pointer"
                >
                  فتح مكتبة المسلسلات
                </button>
              </div>
            )
          )}

          {activeTab === 'scheduler' && (
            <SchedulerView
              schedules={schedules}
              defaultWebhookUrl={defaultWebhookUrl}
              onDispatchNow={handleDispatchNow}
              onDeleteSchedule={handleDeleteSchedule}
              onUpdateWebhook={handleUpdateWebhook}
            />
          )}
        </main>
      </div>
    </div>
  );
}
