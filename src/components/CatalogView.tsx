import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Download,
  Link2,
  ListVideo,
  Radio,
  Search,
  Upload,
  X,
} from 'lucide-react';
import type { RadioSeries, SeriesGenre, SeriesSummary } from '../types.ts';

interface CatalogViewProps {
  seriesList: SeriesSummary[];
  selectedSeries: RadioSeries | null;
  episodeStatuses: Record<number, 'draft' | 'ready' | 'scheduled'>;
  loadingSeries: boolean;
  onSelectSeriesAndOpenNext: (seriesId: string, nextEpisodeNumber: number) => void;
  onInspectSeriesEpisodes: (seriesId: string) => Promise<RadioSeries | null>;
  onOpenEpisodeInStudio: (series: RadioSeries, episodeNumber: number) => void;
  onSaveSeriesLinks: (
    seriesId: string,
    links: Array<{ episodeNumber: number; audioUrl: string }>
  ) => Promise<void>;
}

const GENRES: Array<'الكل' | SeriesGenre> = [
  'الكل',
  'دراما اجتماعية',
  'تراث وأساطير',
  'بوليسي وتشويق',
  'كوميديا كلاسيكية',
];

const HERO_IMAGE = '/src/assets/images/maspero_studio_hero_1796056039868.jpg';

export default function CatalogView({
  seriesList,
  selectedSeries,
  episodeStatuses,
  loadingSeries,
  onSelectSeriesAndOpenNext,
  onInspectSeriesEpisodes,
  onOpenEpisodeInStudio,
  onSaveSeriesLinks,
}: CatalogViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [genreFilter, setGenreFilter] = useState<'الكل' | SeriesGenre>('الكل');
  const [episodeSearch, setEpisodeSearch] = useState('');
  const [showLinksModalFor, setShowLinksModalFor] = useState<RadioSeries | null>(null);
  const [bulkLinksText, setBulkLinksText] = useState('');
  const [editableLinks, setEditableLinks] = useState<Record<number, string>>({});
  const [savingLinks, setSavingLinks] = useState(false);
  const [linksSavedBanner, setLinksSavedBanner] = useState(false);

  const filteredSeries = useMemo(() => {
    return seriesList.filter((s) => {
      const matchesGenre = genreFilter === 'الكل' || s.genre === genreFilter;
      const q = searchQuery.trim().toLowerCase();
      const matchesQuery =
        !q ||
        s.title.toLowerCase().includes(q) ||
        s.cast.some((c) => c.toLowerCase().includes(q)) ||
        s.author.toLowerCase().includes(q);
      return matchesGenre && matchesQuery;
    });
  }, [seriesList, searchQuery, genreFilter]);

  const filteredEpisodes = useMemo(() => {
    if (!selectedSeries) return [];
    const q = episodeSearch.trim().toLowerCase();
    if (!q) return selectedSeries.episodes;
    return selectedSeries.episodes.filter(
      (ep) =>
        ep.title.toLowerCase().includes(q) ||
        String(ep.episodeNumber).includes(q) ||
        ep.synopsis.toLowerCase().includes(q)
    );
  }, [selectedSeries, episodeSearch]);

  const statusLabel = (st?: 'draft' | 'ready' | 'scheduled') => {
    if (st === 'scheduled') return 'مجدولة للنشر';
    if (st === 'ready') return 'مكتملة وجاهزة';
    return 'قيد الانتظار';
  };

  const openLinksManager = async (seriesId: string) => {
    const loaded = await onInspectSeriesEpisodes(seriesId);
    if (!loaded) return;
    const map: Record<number, string> = {};
    for (const ep of loaded.episodes) {
      map[ep.episodeNumber] = ep.audioUrl || '';
    }
    setEditableLinks(map);
    setBulkLinksText('');
    setLinksSavedBanner(false);
    setShowLinksModalFor(loaded);
  };

  const handleApplyBulkImport = () => {
    const raw = bulkLinksText.trim();
    if (!raw) return;
    const nextMap = { ...editableLinks };

    if (raw.startsWith('[') || raw.startsWith('{')) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          parsed.forEach((item, idx) => {
            if (typeof item === 'string') {
              nextMap[idx + 1] = item.trim();
            } else if (item && typeof item === 'object') {
              const epNum = Number(item.episodeNumber ?? item.episode ?? idx + 1);
              const url = String(item.audioUrl ?? item.url ?? '').trim();
              if (epNum >= 1 && epNum <= 30 && url) nextMap[epNum] = url;
            }
          });
        } else if (parsed && typeof parsed === 'object') {
          Object.entries(parsed).forEach(([k, v]) => {
            const epNum = Number(k);
            if (epNum >= 1 && epNum <= 30 && typeof v === 'string') {
              nextMap[epNum] = v.trim();
            }
          });
        }
        setEditableLinks(nextMap);
        return;
      } catch {
        // fallback to line parsing
      }
    }

    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    lines.forEach((line, idx) => {
      if (line.includes(',') && /^\d+\s*,/.test(line)) {
        const [numStr, ...rest] = line.split(',');
        const epNum = Number(numStr.trim());
        const url = rest.join(',').trim();
        if (epNum >= 1 && epNum <= 30) nextMap[epNum] = url;
      } else if (idx < 30) {
        nextMap[idx + 1] = line;
      }
    });
    setEditableLinks(nextMap);
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    setBulkLinksText(text);
  };

  const handleSaveAllLinks = async () => {
    if (!showLinksModalFor) return;
    setSavingLinks(true);
    try {
      const payload = Array.from({ length: 30 }, (_, idx) => ({
        episodeNumber: idx + 1,
        audioUrl: editableLinks[idx + 1] || '',
      }));
      await onSaveSeriesLinks(showLinksModalFor.id, payload);
      setLinksSavedBanner(true);
      await onInspectSeriesEpisodes(showLinksModalFor.id);
    } finally {
      setSavingLinks(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Studio Hero Banner */}
      <section className="relative overflow-hidden rounded-xl border border-[#2B251E] bg-[#171411]">
        <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
          <div className="lg:col-span-7 p-6 lg:p-8 flex flex-col justify-between gap-6">
            <div className="space-y-3">
              <p className="text-xs font-medium text-[#D4AF37]">
                أرشيف الإذاعة المصرية · قناة زكريات مصرية
              </p>
              <h1 className="font-display text-3xl lg:text-4xl font-bold text-[#F5EFE6] leading-snug text-balance">
                أشهر ١١ مسلسلاً إذاعياً مصرياً بمكتبة روابط الحلقات
              </h1>
              <p className="text-sm lg:text-base text-[#A69D8E] leading-relaxed max-w-2xl">
                بمجرد اختيار أي مسلسل يتم توجيهك فوراً إلى رقم الحلقة التالية المطلوب العمل عليها، مع جلب الملف الصوتي تلقائياً من مكتبة الروابط لتنقية الصوت وتصميم البوستر وتصدير الفيديو بمقاس 16:9.
              </p>
            </div>

            <div className="grid grid-cols-3 gap-4 pt-4 border-t border-[#2B251E]">
              <div>
                <p className="text-xs text-[#787063]">المسلسلات المتاحة</p>
                <p className="font-mono-tabular text-2xl font-semibold text-[#F5EFE6] mt-1">
                  {seriesList.length || 11}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#787063]">إجمالي الحلقات</p>
                <p className="font-mono-tabular text-2xl font-semibold text-[#D4AF37] mt-1">
                  {(seriesList.length || 11) * 30}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#787063]">توجيه تلقائي</p>
                <p className="text-sm font-semibold text-[#F5EFE6] mt-2">للحلقة المستحقة</p>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 relative min-h-[220px] lg:min-h-full bg-[#120F0C]">
            <img
              src={HERO_IMAGE}
              alt="استوديو إذاعة القاهرة الكلاسيكي"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover opacity-90"
            />
            <div
              className="absolute inset-0 bg-gradient-to-l from-transparent via-[#171411]/35 to-[#171411]"
              aria-hidden="true"
            />
          </div>
        </div>
      </section>

      {/* Filter & Search Toolbar */}
      <section className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4 pb-4 border-b border-[#2B251E]">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#171411] border border-[#2B251E] rounded-lg">
          {GENRES.map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => setGenreFilter(g)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                genreFilter === g
                  ? 'bg-[#D4AF37] text-[#0D0B09]'
                  : 'text-[#A69D8E] hover:text-[#F5EFE6]'
              }`}
            >
              {g}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-80">
          <Search className="w-4 h-4 text-[#787063] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ابحث باسم المسلسل أو البطل (مثل أغرب القضايا)..."
            className="w-full bg-[#171411] border border-[#2B251E] rounded-lg pr-9 pl-4 py-2 text-sm text-[#F5EFE6] placeholder:text-[#787063] focus:outline-none focus:border-[#D4AF37]"
          />
        </div>
      </section>

      {/* Series Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {filteredSeries.length === 0 ? (
          <div className="col-span-full py-12 text-center border border-[#2B251E] rounded-xl bg-[#171411]">
            <p className="text-sm text-[#A69D8E]">لا توجد مسلسلات مطابقة لبحثك الحالي.</p>
          </div>
        ) : (
          filteredSeries.map((series) => {
            const isSelected = selectedSeries?.id === series.id;
            return (
              <div
                key={series.id}
                onClick={() => onSelectSeriesAndOpenNext(series.id, series.nextEpisodeNumber)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectSeriesAndOpenNext(series.id, series.nextEpisodeNumber);
                  }
                }}
                className={`rounded-xl border transition-colors overflow-hidden cursor-pointer flex flex-col sm:flex-row items-stretch ${
                  isSelected
                    ? 'bg-[#1E1A16] border-[#D4AF37]'
                    : 'bg-[#171411] border-[#2B251E] hover:border-[#D4AF37]/70'
                }`}
              >
                <div className="sm:w-40 h-36 sm:h-auto shrink-0 relative bg-[#120F0C]">
                  <img
                    src={series.backdropImage}
                    alt={series.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#0D0B09]/85 via-transparent to-transparent" />
                  <span className="font-mono-tabular absolute bottom-2 right-2 text-xs font-semibold text-[#D4AF37]">
                    #{String(series.rank).padStart(2, '0')}
                  </span>
                </div>

                <div className="p-4 flex-1 flex flex-col justify-between gap-3 min-w-0">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#A69D8E]">
                      <span>{series.genre}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">{series.year}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular text-[#D4AF37] font-semibold">
                        الحلقة التالية: {String(series.nextEpisodeNumber).padStart(2, '0')}
                      </span>
                    </div>
                    <h3 className="font-display text-xl font-bold text-[#F5EFE6] mt-1 truncate">
                      {series.title}
                    </h3>
                    <p className="text-xs text-[#A69D8E] mt-1 line-clamp-2 leading-relaxed">
                      {series.description}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#2B251E]/80 text-xs">
                    <span className="font-mono-tabular text-[#787063]">
                      روابط: {series.linkedAudioCount}/30 · منجز: {series.producedCount}/30
                    </span>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openLinksManager(series.id);
                        }}
                        className="px-2.5 py-1 rounded-md border border-[#2B251E] hover:border-[#D4AF37] text-[11px] text-[#F5EFE6] flex items-center gap-1 cursor-pointer"
                      >
                        <Link2 className="w-3 h-3 text-[#D4AF37]" />
                        <span>الروابط</span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onInspectSeriesEpisodes(series.id);
                        }}
                        className="px-2.5 py-1 rounded-md border border-[#2B251E] hover:border-[#D4AF37] text-[11px] text-[#F5EFE6] flex items-center gap-1 cursor-pointer"
                      >
                        <ListVideo className="w-3 h-3" />
                        <span>الحلقات</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Selected Series 30-Episode Library Panel */}
      {selectedSeries && (
        <section className="border border-[#2B251E] rounded-xl bg-[#171411] overflow-hidden">
          <div className="p-5 border-b border-[#2B251E] flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <p className="text-xs text-[#D4AF37]">
                مكتبة الحلقات الكاملة ({selectedSeries.totalEpisodes} حلقة) · اضغط على أي حلقة لجلب ملفها الصوتي وفتح الاستوديو
              </p>
              <h2 className="font-display text-2xl font-bold text-[#F5EFE6] mt-1">
                {selectedSeries.title}
              </h2>
              <p className="text-xs text-[#A69D8E] mt-1">
                تأليف: {selectedSeries.author} · إخراج: {selectedSeries.director}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-64">
                <Search className="w-4 h-4 text-[#787063] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={episodeSearch}
                  onChange={(e) => setEpisodeSearch(e.target.value)}
                  placeholder="بحث برقم أو عنوان الحلقة..."
                  className="w-full bg-[#0D0B09] border border-[#2B251E] rounded-lg pr-9 pl-3 py-1.5 text-xs text-[#F5EFE6] placeholder:text-[#787063] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>

              <button
                type="button"
                onClick={async () => {
                  await fetch(`/api/series/${selectedSeries.id}/resolve-archive`, { method: 'POST' });
                  await onInspectSeriesEpisodes(selectedSeries.id);
                }}
                className="px-3 py-2 rounded-lg bg-[#D4AF37] hover:bg-[#E5C158] text-[#0D0B09] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تحديث روابط الأرشيف تلقائياً</span>
              </button>

              <button
                type="button"
                onClick={() => openLinksManager(selectedSeries.id)}
                className="px-3 py-2 rounded-lg border border-[#2B251E] hover:border-[#D4AF37] text-xs font-medium text-[#F5EFE6] flex items-center gap-1.5 cursor-pointer"
              >
                <Link2 className="w-3.5 h-3.5 text-[#D4AF37]" />
                <span>تعديل الروابط</span>
              </button>
            </div>
          </div>

          {loadingSeries ? (
            <div className="p-6 space-y-3">
              {[1, 2, 3, 4].map((n) => (
                <div key={n} className="h-12 rounded-lg bg-[#1E1A16] animate-pulse" />
              ))}
            </div>
          ) : (
            <div className="max-h-[480px] overflow-y-auto divide-y divide-[#2B251E]">
              {filteredEpisodes.map((ep) => {
                const st = episodeStatuses[ep.episodeNumber];
                const hasLink = Boolean(ep.audioUrl);
                return (
                  <div
                    key={ep.episodeNumber}
                    className="p-4 hover:bg-[#1E1A16] transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#A69D8E]">
                        <span className="font-mono-tabular font-semibold text-[#D4AF37]">
                          الحلقة {String(ep.episodeNumber).padStart(2, '0')}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-tabular flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {ep.durationEstimate}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className={st === 'ready' || st === 'scheduled' ? 'text-[#D4AF37]' : 'text-[#787063]'}>
                          {statusLabel(st)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className={hasLink ? 'text-emerald-400 font-medium' : 'text-amber-300'}>
                          {hasLink ? 'رابط MP3 جاهز من الأرشيف' : 'غير متوفر بالأرشيف (رفع يدوي)'}
                        </span>
                      </div>
                      <h4 className="text-sm font-semibold text-[#F5EFE6] truncate">{ep.title}</h4>
                      <p className="text-xs text-[#787063] line-clamp-1">{ep.synopsis}</p>
                    </div>

                    <button
                      type="button"
                      onClick={() => onOpenEpisodeInStudio(selectedSeries, ep.episodeNumber)}
                      className="px-4 py-2 rounded-lg bg-[#1E1A16] border border-[#2B251E] hover:border-[#D4AF37] text-xs font-semibold text-[#F5EFE6] hover:text-[#D4AF37] transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5"
                    >
                      {hasLink ? (
                        <Download className="w-3.5 h-3.5 text-[#D4AF37]" />
                      ) : st === 'ready' || st === 'scheduled' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#D4AF37]" />
                      ) : (
                        <Radio className="w-3.5 h-3.5" />
                      )}
                      <span>{hasLink ? 'جلب الصوت تلقائياً وبدء العمل' : 'فتح للرفع اليدوي'}</span>
                      <ArrowLeft className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Episode Audio Download Links Manager & Bulk Importer Modal */}
      {showLinksModalFor && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-4xl max-h-[90vh] bg-[#171411] border border-[#2B251E] rounded-xl flex flex-col overflow-hidden">
            <div className="p-5 border-b border-[#2B251E] flex items-center justify-between gap-4">
              <div>
                <p className="text-xs text-[#D4AF37]">مكتبة عناوين تحميل الحلقات (MP3 / WAV)</p>
                <h3 className="font-display text-2xl font-bold text-[#F5EFE6]">
                  {showLinksModalFor.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowLinksModalFor(null)}
                className="p-2 rounded-lg border border-[#2B251E] text-[#A69D8E] hover:text-[#F5EFE6] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5 flex-1">
              {/* Bulk Import Box */}
              <div className="p-4 rounded-xl border border-[#2B251E] bg-[#0D0B09] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-[#F5EFE6]">
                    استيراد روابط الحلقات دفعة واحدة (JSON / CSV / قائمة روابط كل حلقة في سطر)
                  </label>
                  <label className="px-3 py-1.5 rounded-lg border border-[#2B251E] hover:border-[#D4AF37] text-xs text-[#D4AF37] cursor-pointer flex items-center gap-1.5">
                    <Upload className="w-3.5 h-3.5" />
                    <span>رفع ملف JSON أو CSV</span>
                    <input
                      type="file"
                      accept=".json,.csv,.txt"
                      className="hidden"
                      onChange={(e) => handleImportFile(e.target.files?.[0])}
                    />
                  </label>
                </div>

                <textarea
                  rows={4}
                  dir="ltr"
                  value={bulkLinksText}
                  onChange={(e) => setBulkLinksText(e.target.value)}
                  placeholder={'https://archive.org/download/.../ep01.mp3\nhttps://archive.org/download/.../ep02.mp3\nأو بصيغة CSV: 1,https://...'}
                  className="w-full bg-[#171411] border border-[#2B251E] rounded-lg p-3 text-xs font-mono text-[#F5EFE6] placeholder:text-[#787063] focus:outline-none focus:border-[#D4AF37]"
                />

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleApplyBulkImport}
                    className="px-4 py-1.5 rounded-lg bg-[#1E1A16] border border-[#D4AF37] text-[#D4AF37] text-xs font-semibold cursor-pointer"
                  >
                    توزيع الروابط على الحلقات
                  </button>
                </div>
              </div>

              {/* Per-Episode Editable Inputs (1..30) */}
              <div className="space-y-2">
                {showLinksModalFor.episodes.map((ep) => (
                  <div key={ep.episodeNumber} className="flex items-center gap-3">
                    <span className="font-mono-tabular text-xs font-semibold text-[#D4AF37] w-20 shrink-0">
                      حلقة {String(ep.episodeNumber).padStart(2, '0')}
                    </span>
                    <input
                      type="url"
                      dir="ltr"
                      value={editableLinks[ep.episodeNumber] ?? ''}
                      onChange={(e) =>
                        setEditableLinks((prev) => ({
                          ...prev,
                          [ep.episodeNumber]: e.target.value,
                        }))
                      }
                      placeholder={`رابط تحميل صوت الحلقة ${ep.episodeNumber} (MP3 / WAV)`}
                      className="flex-1 bg-[#0D0B09] border border-[#2B251E] rounded-lg px-3 py-1.5 text-xs text-[#F5EFE6] placeholder:text-[#787063] focus:outline-none focus:border-[#D4AF37]"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="p-4 border-t border-[#2B251E] flex items-center justify-between gap-4">
              <div>
                {linksSavedBanner && (
                  <span className="text-xs text-emerald-400">تم حفظ روابط الحلقات بنجاح!</span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowLinksModalFor(null)}
                  className="px-4 py-2 rounded-lg border border-[#2B251E] text-xs text-[#A69D8E] cursor-pointer"
                >
                  إغلاق
                </button>
                <button
                  type="button"
                  disabled={savingLinks}
                  onClick={handleSaveAllLinks}
                  className="px-5 py-2 rounded-lg bg-[#D4AF37] hover:bg-[#E5C158] text-[#0D0B09] text-xs font-bold cursor-pointer"
                >
                  {savingLinks ? 'جاري الحفظ...' : 'حفظ مكتبة الروابط'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
