'use strict';

/**
 * بنك "الكلمات المعكوسة".
 * الكلمة بتتقلب حروفها وبتتخلط، والفريق يحاول يطلع الأصل.
 * فيه كلمات عادية وكمان جمل من كلمتين.
 */

const SCRAMBLE = [
  // ---------- بلاد ومدن ----------
  { text: 'مصر الجديدة', category: 'مكان' },
  { text: 'الولايات المتحدة الأمريكية', category: 'بلد' },
  { text: 'المملكة العربية السعودية', category: 'بلد' },
  { text: 'الإسكندرية', category: 'مكان' },
  { text: 'البحر الأحمر', category: 'مكان' },
  { text: 'عين شمس', category: 'مكان' },
  { text: 'دار الأوبرا', category: 'مكان' },
  { text: 'برج خليفة', category: 'مكان' },
  { text: 'أبو ظبي', category: 'مكان' },
  { text: 'كورنيش النيل', category: 'مكان' },
  { text: 'شارع المعز', category: 'مكان' },
  { text: 'ميدان التحرير', category: 'مكان' },
  { text: 'الكورنيش', category: 'مكان' },
  { text: 'بورسعيد', category: 'مكان' },

  // ---------- فن وسينما ----------
  { text: 'الفيل الأزرق', category: 'فيلم' },
  { text: 'الأيدي الناعمة', category: 'فيلم' },
  { text: 'إشاعة حب', category: 'فيلم' },
  { text: 'أم كلثوم', category: 'فنانة' },
  { text: 'عبد الحليم حافظ', category: 'فنان' },
  { text: 'عادل إمام', category: 'فنان' },
  { text: 'الاختيار', category: 'مسلسل' },
  { text: 'ليالي الحلمية', category: 'مسلسل' },
  { text: 'كوكب الشرق', category: 'لقب' },

  // ---------- رياضة ----------
  { text: 'كأس العالم', category: 'رياضة' },
  { text: 'ريال مدريد', category: 'فريق' },
  { text: 'مانشستر يونايتد', category: 'فريق' },
  { text: 'النادي الأهلي', category: 'فريق' },
  { text: 'نادي الزمالك', category: 'فريق' },
  { text: 'دوري أبطال أوروبا', category: 'رياضة' },
  { text: 'محمد صلاح', category: 'لاعب' },
  { text: 'ملعب القاهرة', category: 'مكان' },

  // ---------- أكل ----------
  { text: 'كوباية شاي', category: 'أكل' },
  { text: 'شاي بالنعناع', category: 'أكل' },
  { text: 'فطير مشلتت', category: 'أكل' },
  { text: 'ملوخية', category: 'أكل' },
  { text: 'كنافة', category: 'أكل' },
  { text: 'بامية', category: 'أكل' },
  { text: 'كشري', category: 'أكل' },
  { text: 'شاورما', category: 'أكل' },
  { text: 'بطاطس', category: 'أكل' },
  { text: 'ساندوتش', category: 'أكل' },
  { text: 'ميكروباص', category: 'مواصلات' },
  { text: 'بلايستيشن', category: 'لعبة' },

  // ---------- كلمات عادية ----------
  { text: 'مدرسة', category: 'كلمة' },
  { text: 'مستشفى', category: 'كلمة' },
  { text: 'تليفزيون', category: 'كلمة' },
  { text: 'أسانسير', category: 'كلمة' },
  { text: 'تلاجة', category: 'كلمة' },
  { text: 'ميكروويف', category: 'كلمة' },
  { text: 'نافورة', category: 'كلمة' },
  { text: 'سيارة إسعاف', category: 'كلمة' },
  { text: 'طائرة ورقية', category: 'كلمة' },
  { text: 'ساعة يد', category: 'كلمة' },
  { text: 'قلم رصاص', category: 'كلمة' },
  { text: 'شبكة صيد', category: 'كلمة' },
  { text: 'عصفور', category: 'كلمة' },
  { text: 'صحراء', category: 'كلمة' },
  { text: 'مصباح', category: 'كلمة' },
  { text: 'مفتاح', category: 'كلمة' },
  { text: 'غيتار', category: 'كلمة' },
  { text: 'شمس', category: 'كلمة' },
  { text: 'قمر', category: 'كلمة' },
  { text: 'نجمة', category: 'كلمة' }
];

module.exports = SCRAMBLE;
