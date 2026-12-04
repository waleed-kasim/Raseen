import { useState, useEffect } from 'react';
import { getTilawaRecitationMode, setTilawaRecitationMode } from '../../services/tilawaService';
import './voice-recitation.css';

const ERROR_CLASS_SHORT = {
  wrong_word: 'تبديل',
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
  const isPreparing = phase === 'preparing' || phase === 'starting' || phase === 'stopping' || phase === 'analyzing';
  const isListening = phase === 'listening';

  let actionLabel = compact ? '' : 'تسميع';
  let actionIcon = 'bi-mic-fill';
  if (phase === 'preparing' || phase === 'starting') {
    actionLabel = compact ? '' : 'جاري التحميل...';
    actionIcon = 'bi-arrow-repeat voice-recitation-bar__spin';
  } else if (phase === 'analyzing') {
    actionLabel = compact ? '' : 'جاري التحليل...';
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

/**
 * Compact T2 selector for Tilawa recitation mode inside review settings panels.
 */
export function VoiceRecitationModeSelector({ idPrefix = 'review' }) {
  const [mode, setMode] = useState(() => getTilawaRecitationMode());

  const handleSelect = (nextMode) => {
    if (setTilawaRecitationMode(nextMode)) {
      setMode(nextMode);
    }
  };

  return (
    <div id={`${idPrefix}-voice-mode-group`} className="col-12">
      <label className="form-label text-muted small mb-1">وضع التسميع الصوتي</label>
      <div className="d-flex gap-2">
        <button
          id={`${idPrefix}-voice-mode-live`}
          type="button"
          className={`btn btn-sm flex-grow-1 ${mode === 'live' ? 'btn-warning' : 'btn-outline-secondary'}`}
          onClick={() => handleSelect('live')}
          title="يكشف الكلمات ويرصد الأخطاء لحظياً أثناء التلاوة"
        >
          <i className="bi bi-lightning-charge-fill me-1" aria-hidden="true"></i>
          مباشر (كلمة بكلمة)
        </button>
        <button
          id={`${idPrefix}-voice-mode-accuracy`}
          type="button"
          className={`btn btn-sm flex-grow-1 ${mode === 'accuracy' ? 'btn-warning' : 'btn-outline-secondary'}`}
          onClick={() => handleSelect('accuracy')}
          title="يسجّل التلاوة كاملة بهدوء ثم يقيّمها بدقة أعلى عند الإيقاف"
        >
          <i className="bi bi-bullseye me-1" aria-hidden="true"></i>
          وضع الدقة (بعد الانتهاء)
        </button>
      </div>
    </div>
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
 * Controlled T2 UI status tray for offline Tilawa voice recitation.
 * Renders only while actively listening, reporting results, showing errors, or selecting targets.
 */
export default function VoiceRecitationBar({
  idPrefix,
  phase = 'idle',
  progress = 0,
  loadingStage = null,
  micLevel = 0,
  isSpeaking = false,
  subscribeMicLevel = null,
  error = null,
  confirmedCount = 0,
  confirmedEvents = [],
  keyToWordText = null,
  countsByClass = null,
  lastReport = null,
  suggestion = null,
  onDismissLatestMistake = null,
  onDismissMistakeById = null,
}) {
  const prefix = idPrefix || 'review';
  const isPreparing = phase === 'preparing' || phase === 'starting' || phase === 'stopping' || phase === 'analyzing';
  const isListening = phase === 'listening';

  const errorText = phase === 'error' && error
    ? (ERROR_MESSAGES[error] || ERROR_MESSAGES.MODEL_OR_SESSION_ERROR)
    : null;

  const hasReport = Boolean(!isListening && lastReport && lastReport.status === 'completed' && !(suggestion && suggestion.suggestedGrade != null));
  const hasSuggestion = Boolean(suggestion && suggestion.suggestedGrade != null);

  if (!isListening && !isPreparing && !errorText && confirmedCount === 0 && !hasReport && !hasSuggestion) {
    return null;
  }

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
              {phase === 'analyzing'
                ? `جاري تحليل التلاوة بدقة${progress > 0 ? ` (${Math.round(progress * 100)}%)` : '...'}`
                : phase === 'stopping'
                  ? 'جاري إنهاء التسميع...'
                  : loadingStage === 'warmup'
                    ? 'جاري تهيئة محرك الصوت...'
                    : phase === 'starting'
                      ? 'جاري تشغيل الميكروفون...'
                      : `جاري تحميل خدمة التسميع${progress > 0 ? ` (${Math.round(progress * 100)}%)` : '...'}`}
            </span>
            <div id={`${prefix}-voice-loading-track`} className="voice-recitation-bar__loading-track" aria-hidden="true">
              <div
                id={`${prefix}-voice-loading-fill`}
                className={`voice-recitation-bar__loading-fill ${loadingStage === 'warmup' || phase === 'starting' || progress <= 0 ? 'voice-recitation-bar__loading-fill--indeterminate' : ''}`}
                style={{ width: progress > 0 && loadingStage !== 'warmup' && (phase === 'preparing' || phase === 'analyzing') ? `${Math.round(progress * 100)}%` : '38%' }}
              />
            </div>
          </div>
        )}
        {isListening && (
          <VoiceMicMeter
            prefix={prefix}
            subscribeMicLevel={subscribeMicLevel}
            initialLevel={micLevel}
            initialSpeaking={isSpeaking}
          />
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
            title={countsByClass ? `تبديل: ${countsByClass.wrong_word || 0} | نسيان: ${countsByClass.omitted_word || 0} | تجاوز آية: ${countsByClass.skipped_passage || 0}` : undefined}
          >
            <i id={`${prefix}-voice-count-icon`} className="bi bi-x-circle" aria-hidden="true"></i>
            <span id={`${prefix}-voice-count-value`} className="voice-recitation-bar__count-value">
              أخطاء: {confirmedCount}
              {countsByClass && (countsByClass.skipped_passage > 0 || countsByClass.omitted_word > 0 || countsByClass.wrong_word > 0) ? (
                <>
                  {' ('}
                  {[
                    countsByClass.wrong_word > 0 ? `تبديل ${countsByClass.wrong_word}` : '',
                    countsByClass.omitted_word > 0 ? `نسيان ${countsByClass.omitted_word}` : '',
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

        {!isListening && lastReport && lastReport.status === 'completed' && !(suggestion && suggestion.suggestedGrade != null) && (
          <span
            id={`${prefix}-voice-report`}
            className={`voice-recitation-bar__report ${
              (lastReport.summary?.confirmedCount || 0) === 0
                ? 'voice-recitation-bar__report--clean'
                : 'voice-recitation-bar__report--mistakes'
            }`}
            role="status"
          >
            <i
              id={`${prefix}-voice-report-icon`}
              className={`bi ${
                (lastReport.summary?.confirmedCount || 0) === 0
                  ? 'bi-check-circle-fill'
                  : 'bi-exclamation-circle-fill'
              }`}
              aria-hidden="true"
            ></i>
            <span id={`${prefix}-voice-report-text`} className="voice-recitation-bar__report-text">
              {(lastReport.summary?.confirmedCount || 0) === 0
                ? 'تلاوة متقنة بدون أخطاء — المقترح: ممتاز (5)'
                : `انتهى التسميع: ${lastReport.summary.confirmedCount} أخطاء`}
            </span>
          </span>
        )}

        {suggestion && suggestion.suggestedGrade != null && (
          <span id={`${prefix}-voice-suggestion`} className="voice-recitation-bar__suggestion">
            <i id={`${prefix}-voice-suggestion-icon`} className="bi bi-lightbulb" aria-hidden="true"></i>
            <span id={`${prefix}-voice-suggestion-text`} className="voice-recitation-bar__suggestion-text">
              اقتراح التقييم: {GRADE_LABELS[suggestion.suggestedGrade] || suggestion.suggestedGrade}
            </span>
          </span>
        )}
      </div>

      {!isListening && !isPreparing && confirmedEvents.length > 0 && typeof onDismissMistakeById === 'function' && (
        <div id={`${prefix}-voice-mistake-list`} className="voice-recitation-bar__mistake-list" aria-label="الأخطاء المسجلة — اضغط على أي خطأ لرفضه">
          {confirmedEvents.map((ev, idx) => {
            const wordText =
              (ev.key && keyToWordText?.get(ev.key)) ||
              (ev.expected ? String(ev.expected).trim().split(/\s+/)[0] : '') ||
              '';
            const ayahPart = ev.key ? ev.key.split(':')[1] : '';
            const clsLabel = ERROR_CLASS_SHORT[ev.errorClass] || 'خطأ';
            const label = wordText
              ? `${wordText} (${clsLabel})`
              : `${ayahPart ? `آية ${ayahPart} • ` : ''}${clsLabel}`;
            return (
              <button
                key={ev.id || `${ev.key}-${idx}`}
                id={`${prefix}-voice-mistake-item-${idx}`}
                type="button"
                className={`voice-recitation-bar__mistake-chip voice-recitation-bar__mistake-chip--${ev.errorClass || 'wrong_word'}`}
                onClick={() => onDismissMistakeById(ev.id)}
                title={`رفض هذا الخطأ: ${label}`}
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
