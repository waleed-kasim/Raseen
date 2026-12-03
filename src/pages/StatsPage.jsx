import { useEffect, useState } from 'react';
import BackButton from '../components/ui/BackButton';
import TutorialOverlay from '../components/ui/TutorialOverlay';
import { StorageService } from '../services/storage';
import { SRSService } from '../services/srs';
import { computeWeeklyDashboard } from '../services/statsService';
import { toArabicIndic } from '../core/arabicUtils';
import './stats-page.css';

const ERROR_CLASS_LABELS = {
  wrong_word: 'تبديل كلمة',
  omitted_word: 'نسيان كلمة',
  added_word: 'كلمة زائدة',
  skipped_passage: 'تخطي آية أو مقطع',
};

const WEEKDAY_FORMATTER = new Intl.DateTimeFormat('ar-SA', { weekday: 'short' });

export default function StatsPage({ onBack }) {
  const [dashboard, setDashboard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [showTutorial, setShowTutorial] = useState(() => !StorageService.hasSeenTutorial('stats_page_intro'));
  const [tutorialSteps] = useState([
    {
      title: 'مواضع الضعف والأخطاء المتكررة',
      description: 'يجمع لك هذا التقرير الكلمات التي تكررت فيها أخطاؤك أثناء التسميع الصوتي وأضعف الصفحات حفظاً لتمنحها الأولوية قبل أن تتفلت.',
      icon: 'bi-exclamation-diamond',
    },
    {
      title: 'قراءة الخريطة الحرارية',
      description: 'كل خانة تمثل صفحة من حفظك؛ تدرّج اللون يعكس درجة ثباتها الحالية حتى تعرف أين تركز جهدك بنظرة واحدة.',
      icon: 'bi-grid-3x3-gap',
    },
  ]);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      const [memorizedPages, normalizedRatings] = await Promise.all([
        Promise.resolve(StorageService.getCompositeMemorizedPages()),
        SRSService.getAllNormalizedRatings(),
      ]);
      if (!active) return;
      setDashboard(computeWeeklyDashboard({ memorizedPages, normalizedRatings }));
      setLoading(false);
    }
    load();
    return () => { active = false; };
  }, []);

  if (loading || !dashboard) {
    return (
      <div id="stats-page-loading" className="stats-page d-flex justify-content-center align-items-center py-5">
        <div id="stats-page-spinner" className="spinner-border text-warning" role="status" aria-label="جاري تحميل الإحصائيات" />
      </div>
    );
  }

  const { kpis, heatmap, weakestPages, weeklyMistakes, dayActivity } = dashboard;
  const DAILY_EFFORT_CAP = 15;

  return (
    <div id="stats-page" className="stats-page fade-in p-3" dir="rtl">
      <div id="stats-page-header" className="page-header mb-4">
        <BackButton onClick={onBack} />
        <h2 id="stats-page-title" className="page-title">إحصائيات الحفظ والتلاوة</h2>
        <div id="stats-page-header-spacer" style={{ width: '40px' }} />
      </div>

      {/* KPIs */}
      <section id="stats-kpi-grid" className="stats-page__kpi-grid" aria-label="ملخص الأسبوع">
        <div id="stats-kpi-avg-rating" className="stats-page__kpi-card">
          <span id="stats-kpi-avg-label" className="stats-page__kpi-label">متوسط التقييم هذا الأسبوع</span>
          <span id="stats-kpi-avg-value" className="stats-page__kpi-value">
            {kpis.weeklyAvgRating != null ? `${kpis.weeklyAvgRating} / 5` : '—'}
          </span>
        </div>
        <div id="stats-kpi-pages" className="stats-page__kpi-card">
          <span id="stats-kpi-pages-label" className="stats-page__kpi-label">الصفحات المحفوظة</span>
          <span id="stats-kpi-pages-value" className="stats-page__kpi-value">
            {toArabicIndic(kpis.totalMemorizedPages)}
          </span>
        </div>
        <div id="stats-kpi-voice" className="stats-page__kpi-card">
          <span id="stats-kpi-voice-label" className="stats-page__kpi-label">جلسات التسميع الصوتي</span>
          <span id="stats-kpi-voice-value" className="stats-page__kpi-value">
            {toArabicIndic(kpis.weeklyVoiceSessions)}
          </span>
        </div>
        <div id="stats-kpi-reviews" className="stats-page__kpi-card">
          <span id="stats-kpi-reviews-label" className="stats-page__kpi-label">مراجعات هذا الأسبوع</span>
          <span id="stats-kpi-reviews-value" className="stats-page__kpi-value">
            {toArabicIndic(kpis.weeklyReviewCount)}
          </span>
        </div>
      </section>

      {/* Pages Heatmap */}
      <section id="stats-heatmap" className="stats-page__section" aria-labelledby="stats-heatmap-title">
        <div id="stats-heatmap-header" className="stats-page__section-title">
          <span id="stats-heatmap-title">
            <i id="stats-heatmap-icon" className="bi bi-grid-3x3-gap-fill me-2" aria-hidden="true"></i>
            مستوى حفظ الصفحات
          </span>
          <div id="stats-heatmap-legend" className="stats-page__legend">
            <span id="stats-legend-weak" className="stats-page__legend-item">
              <span className="stats-page__legend-dot stats-page__heat-cell--weak" /> ضعيف
            </span>
            <span id="stats-legend-medium" className="stats-page__legend-item">
              <span className="stats-page__legend-dot stats-page__heat-cell--medium" /> متوسط
            </span>
            <span id="stats-legend-good" className="stats-page__legend-item">
              <span className="stats-page__legend-dot stats-page__heat-cell--good" /> جيد
            </span>
            <span id="stats-legend-mastered" className="stats-page__legend-item">
              <span className="stats-page__legend-dot stats-page__heat-cell--mastered" /> متقن
            </span>
          </div>
        </div>

        {heatmap.length === 0 ? (
          <p id="stats-heatmap-empty" className="text-muted small mb-0">لا توجد صفحات محفوظة لعرضها بعد.</p>
        ) : (
          <div id="stats-heatmap-grid" className="stats-page__heatmap-grid">
            {heatmap.map((cell) => {
              const clampedScore = Math.max(0, Math.min(100, cell.score));
              const hue = Math.round((clampedScore / 100) * 145);
              return (
                <div
                  key={cell.id}
                  id={`stats-heat-cell-${cell.pageNumber}`}
                  className="stats-page__heat-cell"
                  style={{ borderColor: `hsla(${hue}, 78%, 52%, 0.45)` }}
                  title={`صفحة ${cell.pageNumber} — ${cell.surahName} (${clampedScore}%)`}
                >
                  <div
                    id={`stats-heat-fill-${cell.pageNumber}`}
                    className="stats-page__heat-fill"
                    style={{
                      height: `${Math.max(4, clampedScore)}%`,
                      background: `linear-gradient(180deg, hsla(${hue}, 82%, 52%, 0.68) 0%, hsla(${hue}, 82%, 36%, 0.88) 100%)`,
                    }}
                    aria-hidden="true"
                  />
                  <span className="stats-page__heat-page">{toArabicIndic(cell.pageNumber)}</span>
                  <span className="stats-page__heat-score">{clampedScore}%</span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Weekly Stacked Mistakes */}
      <section id="stats-mistakes" className="stats-page__section" aria-labelledby="stats-mistakes-title">
        <div id="stats-mistakes-header" className="stats-page__section-title">
          <span id="stats-mistakes-title">
            <i id="stats-mistakes-icon" className="bi bi-exclamation-diamond-fill me-2" aria-hidden="true"></i>
            أكثر الأخطاء تكراراً هذا الأسبوع
          </span>
        </div>

        <div id="stats-mistakes-breakdown" className="d-flex flex-wrap gap-2 mb-3">
          {Object.entries(ERROR_CLASS_LABELS).map(([clsKey, clsLabel]) => (
            <span
              key={clsKey}
              id={`stats-mistakes-class-${clsKey}`}
              className="stats-page__mistake-pill"
            >
              <span className={`stats-page__mistake-dot stats-page__mistake-dot--${clsKey}`} aria-hidden="true" />
              <span>{clsLabel}: {toArabicIndic(kpis.weeklyMistakesByClass?.[clsKey] || 0)}</span>
            </span>
          ))}
        </div>

        {weeklyMistakes.length === 0 ? (
          <p id="stats-mistakes-empty" className="text-muted small mb-0">
            لا توجد أخطاء مسجلة خلال آخر 7 أيام. استمر على هذا الإتقان!
          </p>
        ) : (
          <div id="stats-mistakes-grid" className="stats-page__mistakes-grid">
            {weeklyMistakes.slice(0, 16).map((item) => {
              const cls = item.errorClass || 'wrong_word';
              return (
                <div
                  key={item.groupKey}
                  id={`stats-mistake-${item.groupKey}`}
                  className={`stats-page__mistake-card stats-page__mistake-card--${cls}`}
                  title={ERROR_CLASS_LABELS[cls] || cls}
                >
                  <div id={`stats-mistake-top-${item.groupKey}`} className="stats-page__mistake-top">
                    <span className="stats-page__mistake-word">
                      {item.wordText ? `"${item.wordText}"` : (cls === 'skipped_passage' ? 'مقطع / آية' : `كلمة ${item.word || ''}`)}
                    </span>
                    <span id={`stats-mistake-count-${item.groupKey}`} className="stats-page__mistake-count">
                      ×{toArabicIndic(item.count)}
                    </span>
                  </div>
                  <div id={`stats-mistake-loc-${item.groupKey}`} className="stats-page__mistake-loc">
                    {item.surahName}{item.ayah ? ` • آية ${toArabicIndic(item.ayah)}` : ''}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 7-Day Activity & Focus Pages */}
      <section id="stats-insights" className="stats-page__section" aria-labelledby="stats-insights-title">
        <div id="stats-insights-header" className="stats-page__section-title">
          <span id="stats-insights-title">
            <i id="stats-insights-icon" className="bi bi-graph-up-arrow me-2" aria-hidden="true"></i>
            النشاط اليومي وأولويات التثبيت
          </span>
        </div>

        <div id="stats-activity-strip" className="stats-page__activity-strip" aria-label="نشاط آخر 7 أيام">
          {dayActivity.map((day, idx) => {
            const pct = day.count > 0 ? Math.min(100, Math.max(10, Math.round((day.count / DAILY_EFFORT_CAP) * 100))) : 0;
            const barHue = day.count >= 12 ? 145 : day.count >= 6 ? 45 : 30;
            return (
              <div key={day.dayStart} id={`stats-activity-day-${idx}`} className="stats-page__activity-day">
                <span id={`stats-activity-count-${idx}`} className="stats-page__activity-count">
                  {day.count > 0 ? toArabicIndic(day.count) : ''}
                </span>
                <div className="stats-page__activity-bar-wrap" title={`${day.count} جلسة / تقييم`}>
                  {pct > 0 && (
                    <div
                      className="stats-page__activity-bar"
                      style={{
                        height: `${pct}%`,
                        background: `linear-gradient(180deg, hsl(${barHue}, 82%, 60%) 0%, hsl(${barHue}, 82%, 42%) 100%)`,
                      }}
                    />
                  )}
                </div>
                <span className="stats-page__activity-label">{WEEKDAY_FORMATTER.format(new Date(day.dayStart))}</span>
              </div>
            );
          })}
        </div>

        {weakestPages.length > 0 && (
          <div id="stats-focus-pages" className="mt-3 pt-3 border-top border-secondary border-opacity-25">
            <div id="stats-focus-title" className="small text-muted mb-2">أكثر صفحات تحتاج مراجعة مركزة:</div>
            <div id="stats-focus-list" className="d-flex flex-wrap gap-2">
              {weakestPages.map((p) => (
                <span key={p.id} id={`stats-focus-${p.pageNumber}`} className="badge bg-dark border border-warning text-warning p-2">
                  صفحة {toArabicIndic(p.pageNumber)} ({p.surahName}) — {p.score}%
                </span>
              ))}
            </div>
          </div>
        )}
      </section>

      <TutorialOverlay
        steps={tutorialSteps}
        isOpen={showTutorial}
        onClose={() => {
          setShowTutorial(false);
          StorageService.markTutorialAsSeen('stats_page_intro');
        }}
      />
    </div>
  );
}
