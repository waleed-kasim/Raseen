import { useState, useEffect } from 'react';
import './voice-recitation.css';

const ERROR_CLASS_SHORT = {
  wrong_word: 'تبديل كلمة',
  omitted_word: 'نسيان',
  added_word: 'زيادة',
  skipped_passage: 'تجاوز',
};

const ERROR_MESSAGES = {
  MIC_DENIED: 'تم رفض إذن الميكروفون. يمكنك التسميع اليدوي أو إعادة المحاولة.',
  MIC_UNAVAILABLE: 'لم يتم العثور على ميكروفون متصل.',
  INSECURE_CONTEXT: 'التقاط الصوت يتطلب بيئة آمنة (HTTPS أو localhost).',
  MODEL_OOM_HINT: 'الذاكرة غير كافية لتشغيل محرك التلاوة الصوتي على هذا الجهاز.',
  INVALID_RANGE: 'نطاق الآيات الحالي غير قابل للمطابقة الصوتية.',
  TOKEN_COUNT_MISMATCH: 'اختلاف في تقسيم كلمات الآية عن المرجع الصوتي.',
  ABORTED: 'تم إلغاء تشغيل التسميع الصوتي.',
  NOT_PREPARED: 'لم تكتمل تهيئة محرك التلاوة الصوتي بعد.',
  REFERENCE_UNAVAILABLE: 'المرجع الصوتي غير متوفر حالياً. يمكنك المتابعة بالمراجعة اليدوية.',
  SURAH_NOT_IN_REFERENCE: 'السورة الحالية غير متوفرة في المرجع الصوتي.',
  AYAH_NOT_IN_REFERENCE: 'الآية الحالية غير متوفرة في المرجع الصوتي.',
  MODEL_OR_SESSION_ERROR: 'تعذر تشغيل محرك التلاوة الصوتي.',
};

const GRADE_LABELS = {
  1: 'نسيت (1)',
  2: 'صعب (2)',
  3: 'جيد (3)',
  4: 'سهل (4)',
  5: 'ممتاز (5)',
};

/**
 * Compact inline Mic toggle button designed to sit directly inside the page header.
 */
export function VoiceRecitationButton({
  idPrefix,
  phase = 'idle',
  compact = false,
  onStart,
  onStop,
}) {
  const prefix = idPrefix || 'review';
  const isPreparing = phase === 'preparing' || phase === 'starting' || phase === 'stopping';
  const isListening = phase === 'listening';

  let actionLabel = compact ? '' : 'تسميع';
  let actionIcon = 'bi-mic-fill';
  if (phase === 'preparing' || phase === 'starting') {
    actionLabel = compact ? '' : 'جاري التحميل...';
    actionIcon = 'bi-arrow-repeat voice-recitation-bar__spin';
  } else if (phase === 'stopping') {
    actionLabel = '';
    actionIcon = 'bi-stop-circle';
  } else if (isListening) {
    actionLabel = compact ? '' : 'إيقاف';
    actionIcon = 'bi-stop-circle-fill';
  }

  return (
    <button
      id={`${prefix}-voice-action`}
      type="button"
      className={`voice-recitation-bar__action voice-recitation-bar__action--header ${isListening ? 'voice-recitation-bar__action--listening' : ''}`}
      disabled={isPreparing}
      onClick={() => (isListening ? onStop?.('user') : onStart?.())}
      aria-pressed={isListening}
      aria-label={isListening ? 'إيقاف التسميع الصوتي' : 'بدء التسميع الصوتي'}
      title={isListening ? 'إيقاف التسميع الصوتي' : 'بدء التسميع الصوتي'}
    >
      <i id={`${prefix}-voice-action-icon`} className={`bi ${actionIcon}`} aria-hidden="true"></i>
      {actionLabel && (
        <span id={`${prefix}-voice-action-label`} className="voice-recitation-bar__action-label">
          {actionLabel}
        </span>
      )}
    </button>
  );
}

function VoiceMicMeter({ prefix, subscribeMicLevel, initialLevel = 0, initialSpeaking = false }) {
  const [meter, setMeter] = useState({ micLevel: initialLevel, isSpeaking: initialSpeaking });

  useEffect(() => {
    if (typeof subscribeMicLevel !== 'function') return undefined;
    return subscribeMicLevel((next) => {
      setMeter((prev) => {
        if (
          Math.abs((next?.micLevel || 0) - prev.micLevel) < 0.04 &&
          Boolean(next?.isSpeaking) === prev.isSpeaking
        ) {
          return prev;
        }
        return { micLevel: next?.micLevel || 0, isSpeaking: Boolean(next?.isSpeaking) };
      });
    });
  }, [subscribeMicLevel]);

  return (
    <div
      id={`${prefix}-voice-meter`}
      className="voice-recitation-bar__meter"
      aria-label="مستوى التقاط الميكروفون"
    >
      <span id={`${prefix}-voice-pulse`} className="voice-recitation-bar__pulse" aria-hidden="true" />
      {[0.25, 0.55, 0.85, 1.0, 0.65].map((mult, idx) => {
        const barPct = Math.max(20, Math.min(100, Math.round((meter.micLevel * 100) * mult + (meter.isSpeaking ? 20 : 12))));
        return (
          <span
            key={idx}
            id={`${prefix}-voice-meter-bar-${idx}`}
            className="voice-recitation-bar__meter-bar"
            style={{ height: `${barPct}%` }}
            aria-hidden="true"
          />
        );
      })}
    </div>
  );
}

/**
 * Controlled, zero-friction T2 UI status tray for locked word-only Tilawa v6 Lite voice recitation.
 */
export default function VoiceRecitationBar({
  idPrefix,
  phase = 'idle',
  progress = 0,
  loadingStage = null,
  micLevel = 0,
  isSpeaking = false,
  pauseElapsedMs = 0,
  showFirstLetterHint = false,
  subscribeMicLevel = null,
  error = null,
  confirmedCount = 0,
  confirmedEvents = [],
  keyToWordText = null,
  countsByClass = null,
  lastReport = null,
  suggestion = null,
  onCancelPrepare = null,
  onDismissLatestMistake = null,
  onDismissMistakeById = null,
}) {
  const prefix = idPrefix || 'review';
  const isPreparing = phase === 'preparing' || phase === 'starting' || phase === 'stopping';
  const isListening = phase === 'listening';

  const errorText = phase === 'error' && error
    ? (ERROR_MESSAGES[error] || ERROR_MESSAGES.MODEL_OR_SESSION_ERROR)
    : null;

  const hasReport = Boolean(!isListening && lastReport && lastReport.status === 'completed' && !(suggestion && suggestion.suggestedGrade != null));
  const hasSuggestion = Boolean(suggestion && suggestion.suggestedGrade != null);

  if (!isListening && !isPreparing && !errorText && confirmedCount === 0 && !hasReport && !hasSuggestion) {
    return null;
  }

  const pausePct = Math.min(100, Math.round((Math.max(0, pauseElapsedMs) / 21000) * 100));

  return (
    <section
      id={`${prefix}-voice`}
      className="voice-recitation-bar"
      dir="rtl"
      aria-label="التسميع الصوتي"
    >
      <div id={`${prefix}-voice-controls`} className="voice-recitation-bar__controls">
        {isPreparing && (
          <div id={`${prefix}-voice-loading`} className="voice-recitation-bar__loading" role="status" aria-live="polite">
            <i id={`${prefix}-voice-loading-icon`} className="bi bi-arrow-repeat voice-recitation-bar__spin" aria-hidden="true"></i>
            <span id={`${prefix}-voice-loading-text`} className="voice-recitation-bar__loading-text">
              {phase === 'stopping'
                ? 'جاري إنهاء التسميع...'
                : loadingStage === 'warmup'
                  ? 'جاري تهيئة محرك الصوت...'
                  : phase === 'starting'
                    ? 'جاري تشغيل الميكروفون...'
                    : `جاري تجهيز التسميع الصوتي${progress > 0 ? ` (${Math.round(progress * 100)}%)` : '...'}`}
            </span>
            <div id={`${prefix}-voice-loading-track`} className="voice-recitation-bar__loading-track" aria-hidden="true">
              <div
                id={`${prefix}-voice-loading-fill`}
                className={`voice-recitation-bar__loading-fill ${loadingStage === 'warmup' || phase === 'starting' || progress <= 0 ? 'voice-recitation-bar__loading-fill--indeterminate' : ''}`}
                style={{ width: progress > 0 && loadingStage !== 'warmup' && phase === 'preparing' ? `${Math.round(progress * 100)}%` : '38%' }}
              />
            </div>
            {(phase === 'preparing' || phase === 'starting') && typeof onCancelPrepare === 'function' && (
              <button
                id={`${prefix}-voice-cancel-loading`}
                type="button"
                className="voice-recitation-bar__dismiss-btn"
                onClick={onCancelPrepare}
                title="إلغاء التحميل والعودة للمراجعة اليدوية"
              >
                إلغاء
              </button>
            )}
          </div>
        )}
        {isListening && (
          <>
            <VoiceMicMeter
              prefix={prefix}
              subscribeMicLevel={subscribeMicLevel}
              initialLevel={micLevel}
              initialSpeaking={isSpeaking}
            />
            {pauseElapsedMs >= 3000 && (
              <div
                id={`${prefix}-voice-pause-track`}
                className="voice-recitation-bar__loading-track"
                title={showFirstLetterHint ? 'تلميح أول حرف' : 'انتظار للتذكّر'}
                aria-label="تقدّم عدّاد الصمت"
              >
                <div
                  className="voice-recitation-bar__loading-fill"
                  style={{ width: `${pausePct}%` }}
                />
              </div>
            )}
          </>
        )}
      </div>

      <div id={`${prefix}-voice-meta`} className="voice-recitation-bar__meta">
        {errorText && (
          <span
            id={`${prefix}-voice-status`}
            className="voice-recitation-bar__status voice-recitation-bar__status--error"
            role="alert"
            aria-live="polite"
          >
            <i id={`${prefix}-voice-status-icon`} className="bi bi-exclamation-triangle-fill" aria-hidden="true"></i>
            <span id={`${prefix}-voice-status-text`} className="voice-recitation-bar__status-text">
              {errorText}
            </span>
          </span>
        )}

        {confirmedCount > 0 && (
          <span
            id={`${prefix}-voice-count`}
            className="voice-recitation-bar__count"
            title={countsByClass ? `تبديل: ${countsByClass.wrong_word || 0} | نسيان: ${countsByClass.omitted_word || 0} | زيادة: ${countsByClass.added_word || 0} | تجاوز: ${countsByClass.skipped_passage || 0}` : undefined}
          >
            <i id={`${prefix}-voice-count-icon`} className="bi bi-x-circle" aria-hidden="true"></i>
            <span id={`${prefix}-voice-count-value`} className="voice-recitation-bar__count-value">
              أخطاء: {confirmedCount}
              {countsByClass && (countsByClass.skipped_passage > 0 || countsByClass.omitted_word > 0 || countsByClass.wrong_word > 0 || countsByClass.added_word > 0) ? (
                <>
                  {' ('}
                  {[
                    countsByClass.wrong_word > 0 ? `تبديل ${countsByClass.wrong_word}` : '',
                    countsByClass.omitted_word > 0 ? `نسيان ${countsByClass.omitted_word}` : '',
                    countsByClass.added_word > 0 ? `زيادة ${countsByClass.added_word}` : '',
                    countsByClass.skipped_passage > 0 ? `تجاوز ${countsByClass.skipped_passage}` : '',
                  ].filter(Boolean).join(' • ')}
                  {')'}
                </>
              ) : null}
            </span>
          </span>
        )}

        {confirmedCount > 0 && typeof onDismissLatestMistake === 'function' && (
          <button
            id={`${prefix}-voice-dismiss-mistake`}
            type="button"
            className="voice-recitation-bar__dismiss-btn"
            onClick={onDismissLatestMistake}
            title="رفض وإزالة أحدث خطأ مسجل"
          >
            <i id={`${prefix}-voice-dismiss-mistake-icon`} className="bi bi-arrow-counterclockwise" aria-hidden="true"></i>
            <span id={`${prefix}-voice-dismiss-mistake-label`} className="voice-recitation-bar__dismiss-label">
              رفض أحدث خطأ
            </span>
          </button>
        )}

        {!isListening && lastReport && lastReport.status === 'completed' && !(suggestion && suggestion.suggestedGrade != null) && (() => {
          const reportCount = confirmedEvents.length > 0
            ? confirmedEvents.length
            : (lastReport.summary?.confirmedCount || 0);
          return (
            <span
              id={`${prefix}-voice-report`}
              className={`voice-recitation-bar__report ${
                reportCount === 0
                  ? 'voice-recitation-bar__report--clean'
                  : 'voice-recitation-bar__report--mistakes'
              }`}
              role="status"
            >
              <i
                id={`${prefix}-voice-report-icon`}
                className={`bi ${
                  reportCount === 0
                    ? 'bi-check-circle-fill'
                    : 'bi-exclamation-circle-fill'
                }`}
                aria-hidden="true"
              ></i>
              <span id={`${prefix}-voice-report-text`} className="voice-recitation-bar__report-text">
                {reportCount === 0
                  ? 'تلاوة متقنة بدون أخطاء حفظ'
                  : `انتهى التسميع: ${reportCount} أخطاء حفظ`}
              </span>
            </span>
          );
        })()}

        {suggestion && suggestion.suggestedGrade != null && (
          <span id={`${prefix}-voice-suggestion`} className="voice-recitation-bar__suggestion">
            <i id={`${prefix}-voice-suggestion-icon`} className="bi bi-lightbulb" aria-hidden="true"></i>
            <span id={`${prefix}-voice-suggestion-text`} className="voice-recitation-bar__suggestion-text">
              اقتراح التقييم: {GRADE_LABELS[suggestion.suggestedGrade] || suggestion.suggestedGrade}
            </span>
          </span>
        )}
      </div>

      {/* Keep mistake chips visible and one-tap dismissible BOTH during and after listening */}
      {!isPreparing && confirmedEvents.length > 0 && typeof onDismissMistakeById === 'function' && (
        <div id={`${prefix}-voice-mistake-list`} className="voice-recitation-bar__mistake-list" aria-label="الأخطاء المسجلة — اضغط على أي خطأ لرفضه">
          {confirmedEvents.map((ev, idx) => {
            const wordText =
              (ev.key && keyToWordText?.get(ev.key)) || '';
            const ayahPart = ev.key ? ev.key.split(':')[1] : '';
            const clsLabel = ev.rangeLabel || ERROR_CLASS_SHORT[ev.errorClass] || 'خطأ';
            const label = ev.rangeLabel
              ? ev.rangeLabel
              : (wordText
                ? `${wordText} (${clsLabel})`
                : `${ayahPart ? `آية ${ayahPart} • ` : ''}${clsLabel}`);
            return (
              <button
                key={ev.id || `${ev.key}-${idx}`}
                id={`${prefix}-voice-mistake-item-${idx}`}
                type="button"
                className={`voice-recitation-bar__mistake-chip voice-recitation-bar__mistake-chip--${ev.errorClass || 'wrong_word'}`}
                onClick={() => onDismissMistakeById(ev.id)}
                title={`اضغط لإزالة هذا الخطأ: ${label}`}
              >
                <span className="voice-recitation-bar__mistake-chip-text">{label}</span>
                <i className="bi bi-x-lg" aria-hidden="true"></i>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
