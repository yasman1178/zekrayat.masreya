import { useMemo, useState } from 'react';
import { Calendar, CheckCircle2, Download, Send, Trash2, Webhook, AlertCircle, Clock } from 'lucide-react';
import type { ScheduleStatus, ScheduledPost, SocialPlatform } from '../types.ts';

interface SchedulerViewProps {
  schedules: ScheduledPost[];
  defaultWebhookUrl: string;
  onDispatchNow: (id: string) => Promise<void>;
  onDeleteSchedule: (id: string) => Promise<void>;
  onUpdateWebhook: (id: string, webhookUrl: string) => Promise<void>;
}

const PLATFORM_LABELS: Record<SocialPlatform, string> = {
  youtube: 'يوتيوب (YouTube)',
  facebook: 'فيسبوك (Facebook)',
  tiktok: 'تيك توك (TikTok)',
  x: 'منصة إكس (X)',
};

const STATUS_LABELS: Record<ScheduleStatus, string> = {
  scheduled: 'مجدول تلقائياً',
  dispatched: 'تم الإرسال',
  failed: 'تعذر الإرسال',
};

export default function SchedulerView({
  schedules,
  onDispatchNow,
  onDeleteSchedule,
  onUpdateWebhook,
}: SchedulerViewProps) {
  const [platformFilter, setPlatformFilter] = useState<'all' | SocialPlatform>('all');
  const [dispatchingId, setDispatchingId] = useState<string | null>(null);
  const [editingWebhookId, setEditingWebhookId] = useState<string | null>(null);
  const [webhookInput, setWebhookInput] = useState('');

  const filtered = useMemo(() => {
    if (platformFilter === 'all') return schedules;
    return schedules.filter((s) => s.platform === platformFilter);
  }, [schedules, platformFilter]);

  const counts = useMemo(() => {
    return {
      total: schedules.length,
      scheduled: schedules.filter((s) => s.status === 'scheduled').length,
      dispatched: schedules.filter((s) => s.status === 'dispatched').length,
    };
  }, [schedules]);

  const handleDownloadBundle = (post: ScheduledPost) => {
    const bundle = {
      channel: post.channelName || 'زكريات مصرية',
      platform: post.platform,
      scheduledAt: post.scheduledAt,
      seriesTitle: post.seriesTitle,
      episodeNumber: post.episodeNumber,
      episodeTitle: post.episodeTitle,
      seoTitle: post.seoTitle,
      seoDescription: post.seoDescription,
      keywords: post.keywords,
      hashtags: post.hashtags,
    };

    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `publish_bundle_${post.seriesId}_ep${post.episodeNumber}_${post.platform}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportAllCalendar = () => {
    const cleanList = schedules.map(({ thumbnailDataUrl: _t, ...rest }) => rest);
    const blob = new Blob([JSON.stringify(cleanList, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `zekrayat_masreya_schedule_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const formatDateAr = (iso: string) => {
    try {
      return new Intl.DateTimeFormat('ar-EG', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(iso));
    } catch {
      return iso;
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Summary */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-[#2B251E]">
        <div>
          <p className="text-xs text-[#D4AF37]">قناة زكريات مصرية · الجدولة التلقائية والربط الخارجي</p>
          <h1 className="font-display text-3xl font-bold text-[#F5EFE6] mt-1">
            تقويم جدولة النشر على المنصات
          </h1>
          <p className="text-sm text-[#A69D8E] mt-1">
            إدارة مواعيد النشر التلقائي عبر Webhook (مثل Make أو Zapier أو n8n) مع إمكانية تصدير حزمة النشر لكل حلقة.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={handleExportAllCalendar}
            disabled={schedules.length === 0}
            className="px-4 py-2 rounded-lg border border-[#2B251E] hover:border-[#D4AF37] disabled:opacity-40 text-xs font-medium text-[#F5EFE6] transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-2"
          >
            <Download className="w-3.5 h-3.5" />
            <span>تصدير كامل الجدول (JSON)</span>
          </button>
        </div>
      </div>

      {/* Metrics Strip */}
      <div className="grid grid-cols-3 gap-4 p-4 rounded-xl border border-[#2B251E] bg-[#171411]">
        <div>
          <p className="text-xs text-[#787063]">إجمالي المواعيد</p>
          <p className="font-mono-tabular text-2xl font-semibold text-[#F5EFE6] mt-1">{counts.total}</p>
        </div>
        <div>
          <p className="text-xs text-[#787063]">في انتظار الإرسال التلقائي</p>
          <p className="font-mono-tabular text-2xl font-semibold text-[#D4AF37] mt-1">{counts.scheduled}</p>
        </div>
        <div>
          <p className="text-xs text-[#787063]">تم الإرسال بنجاح</p>
          <p className="font-mono-tabular text-2xl font-semibold text-[#F5EFE6] mt-1">{counts.dispatched}</p>
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-[#171411] border border-[#2B251E] rounded-lg w-fit">
        {(['all', 'youtube', 'facebook', 'tiktok', 'x'] as const).map((plat) => (
          <button
            key={plat}
            type="button"
            onClick={() => setPlatformFilter(plat)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              platformFilter === plat
                ? 'bg-[#D4AF37] text-[#0D0B09]'
                : 'text-[#A69D8E] hover:text-[#F5EFE6]'
            }`}
          >
            {plat === 'all' ? 'جميع المنصات' : PLATFORM_LABELS[plat]}
          </button>
        ))}
      </div>

      {/* Schedule List */}
      {filtered.length === 0 ? (
        <div className="py-14 px-6 text-center rounded-xl border border-[#2B251E] bg-[#171411] space-y-2">
          <Calendar className="w-8 h-8 text-[#787063] mx-auto" />
          <p className="text-sm font-medium text-[#F5EFE6]">لا توجد حلقات مجدولة حالياً</p>
          <p className="text-xs text-[#A69D8E]">
            قم باختيار حلقة من مكتبة المسلسلات وتجهيزها في الاستوديو ثم إضافتها إلى جدول النشر.
          </p>
        </div>
      ) : (
        <div className="border border-[#2B251E] rounded-xl bg-[#171411] divide-y divide-[#2B251E]">
          {filtered.map((post) => (
            <div key={post.id} className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
              <div className="flex items-start gap-4 min-w-0 flex-1">
                {post.thumbnailDataUrl ? (
                  <img
                    src={post.thumbnailDataUrl}
                    alt={post.seoTitle}
                    referrerPolicy="no-referrer"
                    className="w-36 aspect-video rounded-lg object-cover border border-[#2B251E] shrink-0"
                  />
                ) : (
                  <div className="w-36 aspect-video rounded-lg bg-[#0D0B09] border border-[#2B251E] flex items-center justify-center text-xs text-[#787063] shrink-0">
                    16:9
                  </div>
                )}

                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#A69D8E]">
                    <span className="text-[#D4AF37] font-semibold">{PLATFORM_LABELS[post.platform]}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">{formatDateAr(post.scheduledAt)}</span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={`inline-flex items-center gap-1 ${
                        post.status === 'dispatched'
                          ? 'text-emerald-400'
                          : post.status === 'failed'
                            ? 'text-red-400'
                            : 'text-[#E5C158]'
                      }`}
                    >
                      {post.status === 'dispatched' ? (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      ) : post.status === 'failed' ? (
                        <AlertCircle className="w-3.5 h-3.5" />
                      ) : (
                        <Clock className="w-3.5 h-3.5" />
                      )}
                      {STATUS_LABELS[post.status]}
                    </span>
                  </div>

                  <h3 className="text-base font-semibold text-[#F5EFE6] truncate">
                    {post.seoTitle || `${post.seriesTitle} — الحلقة ${post.episodeNumber}`}
                  </h3>

                  <p className="text-xs text-[#787063] truncate">
                    {post.seriesTitle} · الحلقة {post.episodeNumber} · قناة {post.channelName}
                  </p>

                  {post.errorMessage && (
                    <p className="text-xs text-red-400 pt-1">{post.errorMessage}</p>
                  )}

                  {editingWebhookId === post.id ? (
                    <div className="flex items-center gap-2 pt-2">
                      <input
                        type="url"
                        value={webhookInput}
                        onChange={(e) => setWebhookInput(e.target.value)}
                        placeholder="https://hook.eu1.make.com/..."
                        dir="ltr"
                        className="flex-1 bg-[#0D0B09] border border-[#2B251E] rounded-md px-3 py-1.5 text-xs text-[#F5EFE6] focus:outline-none focus:border-[#D4AF37]"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          await onUpdateWebhook(post.id, webhookInput);
                          setEditingWebhookId(null);
                        }}
                        className="px-3 py-1.5 rounded-md bg-[#D4AF37] text-[#0D0B09] text-xs font-semibold cursor-pointer"
                      >
                        حفظ
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingWebhookId(null)}
                        className="px-2 py-1.5 text-xs text-[#A69D8E] cursor-pointer"
                      >
                        إلغاء
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 pt-1 text-xs text-[#787063]">
                      <Webhook className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate max-w-md" dir="ltr">
                        {post.webhookUrl || 'بدون رابط Webhook (تصدير يدوي)'}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingWebhookId(post.id);
                          setWebhookInput(post.webhookUrl || '');
                        }}
                        className="text-[#D4AF37] hover:underline cursor-pointer shrink-0"
                      >
                        تعديل الرابط
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleDownloadBundle(post)}
                  className="px-3 py-2 rounded-lg border border-[#2B251E] hover:border-[#D4AF37] text-xs font-medium text-[#F5EFE6] transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>حزمة النشر</span>
                </button>

                <button
                  type="button"
                  disabled={!post.webhookUrl || dispatchingId === post.id}
                  onClick={async () => {
                    setDispatchingId(post.id);
                    try {
                      await onDispatchNow(post.id);
                    } finally {
                      setDispatchingId(null);
                    }
                  }}
                  className="px-3 py-2 rounded-lg bg-[#D4AF37] hover:bg-[#E5C158] disabled:opacity-40 text-[#0D0B09] text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{dispatchingId === post.id ? 'جاري الإرسال...' : 'إرسال Webhook الآن'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => onDeleteSchedule(post.id)}
                  aria-label="حذف الموعد"
                  className="p-2 rounded-lg border border-[#2B251E] hover:border-red-500/60 text-[#A69D8E] hover:text-red-400 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
