# تقرير التحديث 0.0.4.1 — Raseen v0.0.4.1

**تاريخ الإصدار:** 2026-12-04  
**الإصدار:** `0.0.4` → **`0.0.4.1`**  
**الموقع:** https://quranraseen.online

---

## ملخص التحديث

تحديث فرعي يركز على تحسين الأداء على الهواتف الذكية، وتسريع استجابة التسميع الصوتي واستمراريته، وتقليل إعادة رسم الصفحة أثناء القراءة، مع إصلاح مشكلة فتح نافذة المتشابهات عند كشف كلمة مخفية.

---

## ما تم إنجازه

### تحسين الأداء على الهواتف والويب
- **تعدد الأنوية على استضافة الويب:** تفعيل العزل الأمني المطلوب في المتصفح ليتمكن محرك الصوت من استخدام أكثر من نواة معالجة على الأجهزة المدعومة بدل العمل بنواة واحدة.
- **النسخة المخففة للهواتف:** اعتماد النموذج الخفيف تلقائياً على الهواتف والأجهزة اللوحية، وحذف النسخة الكاملة المخزّنة مسبقاً في المتصفح تلقائياً لتحرير المساحة وتسريع المعالجة.
- **تحميل في الخلفية وشريط تقدم واضح:** يبدأ تجهيز خدمة الصوت في الخلفية بعد فتح الموقع دون إبطاء الواجهة، مع عرض نسبة التحميل للمستخدم عند بدء التسميع.
- **منع إعادة رسم الصفحة:** فصل مؤشر صوت الميكروفون عن صفحة المصحف، وتخزين بيانات الكلمات والأوزان والمتشابهات مسبقاً، وتخفيف تأثيرات التمويه البصرية على الشاشات الصغيرة.

### التسميع الصوتي والمراجعة
- **الميكروفون على متصفحات الهاتف:** فتح الميكروفون لحظة ضغط الزر مباشرة حتى لا تمنع متصفحات الهاتف التقاط الصوت.
- **استمرارية القارئ:** تسريع كشف الكلمات المتتالية أثناء التلاوة وسد الفجوات القصيرة بين الكلمات المقروءة دون تجميد الكشف عند التردد البسيط.
- **إصلاح الكشف اليدوي:** الضغط على كلمة مخفية يكشف الكلمة وحدها فقط، وتُفتح المتشابهات فقط عند الضغط على كلمة مكشوفة مسبقاً.

---

## Release Notes (English)

- **Multi-Core Web Support & Mobile Lite Mode:** Enabled browser cross-origin isolation for multi-threaded WASM audio inference on GitHub Pages, enforced the lighter voice model on phones/tablets, and automatically cleared previously cached full models on mobile devices.
- **Background Preloading & Progress Bar:** Voice assets now preload quietly in the background after app startup, with a clear progress indicator if started before preloading finishes.
- **Reduced Page Re-renders:** Isolated the mic level meter from the Mushaf page, cached word weights/layout lookups, and disabled heavy blur effects on mobile screens.
- **Mobile Mic & Recitation Continuity:** Captured microphone permissions synchronously on tap for iOS/Android compatibility, improved sequential word reveal responsiveness, and fixed masked words opening the Mutashabihat modal on first tap.
