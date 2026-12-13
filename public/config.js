/**
 * إعدادات اختيارية — تعدّلها لو حبيت.
 *
 * TURN: سيرفر ترحيل بيخلي الصوت والصورة يشتغلوا حتى لو الاتصال المباشر
 * بين الأجهزة فشل (شبكات الشركات/بعض شبكات الموبايل). القيم اللي تحت مجانية
 * من openrelay وممكن تستخدم حسابك من metered.ca أو Twilio بدلًا منها.
 *
 * لو مسحت القايمة، اللعبة هتشتغل بـ STUN بس (بتنجح في أغلب البيوت).
 */
window.OMDA_CONFIG = {
  turn: [
    { urls: 'stun:stun.relay.metered.ca:80' },
    {
      urls: 'turn:openrelay.metered.ca:80',
      username: 'openrelayproject',
      credential: 'openrelayproject'
    },
    {
      urls: 'turn:openrelay.metered.ca:443',
      username: 'openrelayproject',
      credential: 'openrelayproject'
    },
    {
      urls: 'turn:openrelay.metered.ca:443?transport=tcp',
      username: 'openrelayproject',
      credential: 'openrelayproject'
    }
  ]
};
