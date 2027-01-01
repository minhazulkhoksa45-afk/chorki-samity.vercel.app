import React, { useState } from 'react';
import { Megaphone, Pin, Plus, Pencil, Trash2, X, Check } from 'lucide-react';
import { NOTICE_CATEGORIES, NoticeCategory, NoticeRecord, SCHEMA_LIMITS } from '../domain/types';
import { NOTICE_CATEGORY_LABELS } from '../domain/cooperativeExtras';
import { formatIsoToBnDate, todayIso } from '../domain/samityMath';

/** Compact read-only notice board banner used on MemberPortalView and Dashboard */
export function NoticesReadPanel({
  notices,
  title = 'সমিতির নোটিশ বোর্ড',
  maxItems = 5,
}: {
  notices: NoticeRecord[];
  title?: string;
  maxItems?: number;
}) {
  if (!notices || notices.length === 0) return null;
  const shown = notices.slice(0, maxItems);

  return (
    <section className="bg-white border border-[#dde3ec] rounded-2xl overflow-hidden">
      <div className="px-5 py-3.5 bg-[#fef7e6] border-b border-[#f0d59a] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[#78350f]">
          <Megaphone className="w-4 h-4 text-[#b45309] shrink-0" />
          <h3 className="text-sm font-bold">{title}</h3>
        </div>
      </div>
      <ul className="divide-y divide-[#e8edf3]">
        {shown.map((n) => (
          <li key={n.id} className="px-5 py-3.5 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#607387]">
              {n.pinned && (
                <span className="inline-flex items-center gap-1 text-[#b45309] font-semibold">
                  <Pin className="w-3 h-3" />
                  গুরুত্বপূর্ণ
                </span>
              )}
              <span>{NOTICE_CATEGORY_LABELS[n.category]}</span>
              <span>· {formatIsoToBnDate(n.dateIso)}</span>
              {n.authorName && <span>· {n.authorName}</span>}
            </div>
            <p className="text-sm font-bold text-[#111e2e]">{n.title}</p>
            <p className="text-sm text-[#4e6075] whitespace-pre-wrap leading-relaxed">{n.body}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Full Notice Board Manager used inside SettingsView */
export function NoticeManagerSection({
  notices,
  authorName,
  onSaveNotice,
  onDeleteNotice,
}: {
  notices: NoticeRecord[];
  authorName: string;
  onSaveNotice: (notice: NoticeRecord, isUpdate: boolean) => Promise<void>;
  onDeleteNotice: (notice: NoticeRecord) => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [category, setCategory] = useState<NoticeCategory>('meeting');
  const [pinned, setPinned] = useState(true);
  const [dateIso, setDateIso] = useState(todayIso());
  const [saving, setSaving] = useState(false);

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setBody('');
    setCategory('meeting');
    setPinned(true);
    setDateIso(todayIso());
  };

  const handleEdit = (n: NoticeRecord) => {
    setEditingId(n.id);
    setTitle(n.title);
    setBody(n.body);
    setCategory(n.category);
    setPinned(n.pinned);
    setDateIso(n.dateIso);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (title.trim().length < 2 || !body.trim()) return;
    setSaving(true);
    try {
      const existing = editingId ? notices.find((n) => n.id === editingId) : null;
      await onSaveNotice(
        {
          id: existing?.id || `notice_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          title: title.trim().slice(0, SCHEMA_LIMITS.NOTICE_TITLE_MAX),
          body: body.trim().slice(0, SCHEMA_LIMITS.NOTICE_BODY_MAX),
          category,
          pinned,
          dateIso: dateIso || todayIso(),
          authorName: authorName || 'পরিচালক',
          createdAtMs: existing?.createdAtMs || Date.now(),
        },
        !!existing
      );
      resetForm();
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="bg-white border border-[#dde3ec] rounded-2xl p-5 space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-[#111e2e] flex items-center gap-2">
            <Megaphone className="w-4 h-4 text-[#0f766e]" />
            <span>সদস্যদের নোটিশ বোর্ড</span>
          </h3>
          <p className="text-xs text-[#607387] mt-0.5">
            এখানে প্রকাশিত নোটিশগুলো সকল সদস্য তাদের নিজস্ব পাসবই পোর্টালে দেখতে পাবেন।
          </p>
        </div>
      </div>

      {/* Add / Edit Notice Form */}
      <form onSubmit={handleSubmit} className="rounded-xl border border-[#dde3ec] bg-[#f8fafc] p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2">
            <label htmlFor="notice-title" className="block text-xs font-semibold text-[#334155] mb-1">
              নোটিশের শিরোনাম
            </label>
            <input
              id="notice-title"
              type="text"
              required
              minLength={2}
              maxLength={SCHEMA_LIMITS.NOTICE_TITLE_MAX}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="যেমন: আগামী শুক্রবারের জরুরি সাধারণ সভা"
              className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] bg-white text-sm text-[#111e2e]"
            />
          </div>
          <div>
            <label htmlFor="notice-category" className="block text-xs font-semibold text-[#334155] mb-1">
              ধরন
            </label>
            <select
              id="notice-category"
              value={category}
              onChange={(e) => setCategory(e.target.value as NoticeCategory)}
              className="w-full h-10 px-3 rounded-lg border border-[#cbd5e1] bg-white text-sm text-[#111e2e]"
            >
              {NOTICE_CATEGORIES.map((c) => (
                <option key={c} value={c}>{NOTICE_CATEGORY_LABELS[c]}</option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="notice-body" className="block text-xs font-semibold text-[#334155] mb-1">
            বিস্তারিত বার্তা
          </label>
          <textarea
            id="notice-body"
            rows={3}
            required
            maxLength={SCHEMA_LIMITS.NOTICE_BODY_MAX}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="সদস্যদের জন্য স্পষ্ট বার্তা লিখুন..."
            className="w-full px-3 py-2 rounded-lg border border-[#cbd5e1] bg-white text-sm text-[#111e2e]"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#334155] cursor-pointer">
              <input
                type="checkbox"
                checked={pinned}
                onChange={(e) => setPinned(e.target.checked)}
                className="rounded accent-[#0f766e]"
              />
              <span>ওপরে পিন করে রাখুন</span>
            </label>
            <input
              type="date"
              aria-label="নোটিশের তারিখ"
              value={dateIso}
              onChange={(e) => setDateIso(e.target.value)}
              className="h-8 px-2.5 rounded-lg border border-[#cbd5e1] bg-white text-xs text-[#111e2e]"
            />
          </div>

          <div className="flex items-center gap-2">
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="inline-flex items-center gap-1 h-9 px-3 rounded-lg border border-[#cbd5e1] bg-white text-xs font-semibold text-[#4e6075]"
              >
                <X className="w-3.5 h-3.5" />
                <span>বাতিল</span>
              </button>
            )}
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#0f766e] hover:bg-[#115e59] text-white text-xs font-semibold disabled:opacity-60"
            >
              {editingId ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
              <span>{saving ? 'প্রকাশ হচ্ছে...' : editingId ? 'নোটিশ আপডেট' : 'নোটিশ প্রকাশ করুন'}</span>
            </button>
          </div>
        </div>
      </form>

      {/* Notice List */}
      {notices.length === 0 ? (
        <p className="text-sm text-[#607387] text-center py-6">এখনো কোনো নোটিশ প্রকাশ করা হয়নি।</p>
      ) : (
        <ul className="divide-y divide-[#e8edf3]">
          {notices.map((n) => (
            <li key={n.id} className="py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#607387]">
                  {n.pinned && (
                    <span className="inline-flex items-center gap-1 text-[#b45309] font-semibold">
                      <Pin className="w-3 h-3" />
                      পিন করা
                    </span>
                  )}
                  <span>{NOTICE_CATEGORY_LABELS[n.category]}</span>
                  <span>· {formatIsoToBnDate(n.dateIso)}</span>
                </div>
                <p className="text-sm font-bold text-[#111e2e]">{n.title}</p>
                <p className="text-xs text-[#4e6075] whitespace-pre-wrap leading-relaxed">{n.body}</p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => handleEdit(n)}
                  aria-label="নোটিশ সম্পাদনা"
                  className="p-2 rounded-lg border border-[#dde3ec] bg-white hover:bg-[#edf1f6] text-[#0f2744]"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteNotice(n)}
                  aria-label="নোটিশ মুছুন"
                  className="p-2 rounded-lg border border-[#f5c4c4] bg-white hover:bg-[#fef2f2] text-[#b91c1c]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
