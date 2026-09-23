import type { TranslationKey } from "./translations";

/** Matches the existing interface translation coverage, not transaction-language parsing. */
export const ADDITIONAL_TRANSLATIONS = {
  yo: {
    welcome: "Ẹ káàbọ̀ sí Coretta", askName: "Orúkọ wo ni kí n máa pè yín?", niceToMeet: "Inú mi dùn láti mọ̀ yín, {name}.",
    personalize: "Màá ṣe àtúnṣe Coretta láti bá ohun tí ẹ fẹ́ mu.", welcomeBack: "Ẹ káàbọ̀ padà, {name}", readyTransfer: "Ṣé ẹ ti ṣetán láti fi owó ránṣẹ́ lẹ́ẹ̀kan sí i lónìí?",
    askDamian: "Béèrè lọ́wọ́ Damian", settings: "Ètò", profile: "Àkọọ́lẹ̀ ara ẹni", preferredName: "Orúkọ tí ẹ fẹ́", language: "Èdè",
    linkEmail: "So àdírẹ́sì ímeèlì pọ̀", disconnectWallet: "Yọ àpamọ́wọ́ kúrò", disconnectEmail: "Yọ ímeèlì kúrò", connectedWallets: "Àwọn àpamọ́wọ́ tí a so pọ̀", identity: "Ìdánimọ̀",
  },
  ig: {
    welcome: "Nnọọ na Coretta", askName: "Kedu aha ị chọrọ ka m kpọọ gị?", niceToMeet: "Obi dị m ụtọ izute gị, {name}.",
    personalize: "M ga-ahazi Coretta ka ọ dabara gị.", welcomeBack: "Nnọọ ọzọ, {name}", readyTransfer: "Ị dị njikere iziga ego ọzọ taa?",
    askDamian: "Jụọ Damian", settings: "Ntọala", profile: "Profaịlụ", preferredName: "Aha masịrị gị", language: "Asụsụ",
    linkEmail: "Jikọọ adreesị ozi-e", disconnectWallet: "Kwụpụ obere akpa", disconnectEmail: "Kwụpụ ozi-e", connectedWallets: "Obere akpa ejikọrọ", identity: "Njirimara",
  },
  ha: {
    welcome: "Barka da zuwa Coretta", askName: "Wane suna kake so in kira ka?", niceToMeet: "Na ji daɗin haɗuwa da kai, {name}.",
    personalize: "Zan tsara Coretta yadda ya dace da kai.", welcomeBack: "Barka da dawowa, {name}", readyTransfer: "Ka shirya aika wani kuɗi yau?",
    askDamian: "Tambayi Damian", settings: "Saituna", profile: "Bayanan mutum", preferredName: "Sunan da aka fi so", language: "Harshe",
    linkEmail: "Haɗa adireshin imel", disconnectWallet: "Cire haɗin walat", disconnectEmail: "Cire haɗin imel", connectedWallets: "Walat da aka haɗa", identity: "Shaida",
  },
  pcm: {
    welcome: "Welcome to Coretta", askName: "Which name you want make I call you?", niceToMeet: "I happy to meet you, {name}.",
    personalize: "I go arrange your Coretta experience to suit you.", welcomeBack: "Welcome back, {name}", readyTransfer: "You ready to send another transfer today?",
    askDamian: "Ask Damian", settings: "Settings", profile: "Your profile", preferredName: "Name wey you prefer", language: "Language",
    linkEmail: "Link email address", disconnectWallet: "Disconnect wallet", disconnectEmail: "Unlink email", connectedWallets: "Wallets wey connect", identity: "Your identity",
  },
  sw: {
    welcome: "Karibu Coretta", askName: "Ungependa nikuite nani?", niceToMeet: "Nimefurahi kukutana nawe, {name}.",
    personalize: "Nitarekebisha matumizi ya Coretta yakufae.", welcomeBack: "Karibu tena, {name}", readyTransfer: "Uko tayari kutuma pesa tena leo?",
    askDamian: "Muulize Damian", settings: "Mipangilio", profile: "Wasifu", preferredName: "Jina unalopendelea", language: "Lugha",
    linkEmail: "Unganisha anwani ya barua pepe", disconnectWallet: "Tenganisha pochi", disconnectEmail: "Tenganisha barua pepe", connectedWallets: "Pochi zilizounganishwa", identity: "Utambulisho",
  },
  ar: {
    welcome: "مرحبًا بك في Coretta", askName: "بأي اسم تفضل أن أناديك؟", niceToMeet: "سعيد بلقائك، {name}.",
    personalize: "سأخصص تجربتك في Coretta لتناسبك.", welcomeBack: "مرحبًا بعودتك، {name}", readyTransfer: "هل أنت مستعد لإرسال تحويل آخر اليوم؟",
    askDamian: "اسأل Damian", settings: "الإعدادات", profile: "الملف الشخصي", preferredName: "الاسم المفضل", language: "اللغة",
    linkEmail: "ربط عنوان البريد الإلكتروني", disconnectWallet: "فصل المحفظة", disconnectEmail: "إلغاء ربط البريد الإلكتروني", connectedWallets: "المحافظ المتصلة", identity: "الهوية",
  },
  pt: {
    welcome: "Boas-vindas à Coretta", askName: "Como gostaria que eu chamasse você?", niceToMeet: "Prazer em conhecer você, {name}.",
    personalize: "Vou personalizar sua experiência na Coretta.", welcomeBack: "Que bom ter você de volta, {name}", readyTransfer: "Tudo pronto para enviar outra transferência hoje?",
    askDamian: "Pergunte ao Damian", settings: "Configurações", profile: "Perfil", preferredName: "Nome de preferência", language: "Idioma",
    linkEmail: "Vincular endereço de e-mail", disconnectWallet: "Desconectar carteira", disconnectEmail: "Desvincular e-mail", connectedWallets: "Carteiras conectadas", identity: "Identidade",
  },
  de: {
    welcome: "Willkommen bei Coretta", askName: "Wie soll ich dich nennen?", niceToMeet: "Schön, dich kennenzulernen, {name}.",
    personalize: "Ich passe Coretta an deine Wünsche an.", welcomeBack: "Willkommen zurück, {name}", readyTransfer: "Bereit für eine weitere Überweisung heute?",
    askDamian: "Frag Damian", settings: "Einstellungen", profile: "Profil", preferredName: "Gewünschter Name", language: "Sprache",
    linkEmail: "E-Mail-Adresse verknüpfen", disconnectWallet: "Wallet trennen", disconnectEmail: "E-Mail-Verknüpfung aufheben", connectedWallets: "Verbundene Wallets", identity: "Identität",
  },
  it: {
    welcome: "Ti diamo il benvenuto su Coretta", askName: "Come vorresti che ti chiamassi?", niceToMeet: "Piacere di conoscerti, {name}.",
    personalize: "Personalizzerò la tua esperienza su Coretta.", welcomeBack: "È bello rivederti, {name}", readyTransfer: "Vuoi inviare un altro trasferimento oggi?",
    askDamian: "Chiedi a Damian", settings: "Impostazioni", profile: "Profilo", preferredName: "Nome preferito", language: "Lingua",
    linkEmail: "Collega indirizzo email", disconnectWallet: "Disconnetti wallet", disconnectEmail: "Scollega email", connectedWallets: "Wallet connessi", identity: "Identità",
  },
  nl: {
    welcome: "Welkom bij Coretta", askName: "Hoe wil je dat ik je noem?", niceToMeet: "Aangenaam, {name}.",
    personalize: "Ik pas je Coretta-ervaring aan je wensen aan.", welcomeBack: "Welkom terug, {name}", readyTransfer: "Klaar om vandaag nog een overboeking te doen?",
    askDamian: "Vraag het Damian", settings: "Instellingen", profile: "Profiel", preferredName: "Voorkeursnaam", language: "Taal",
    linkEmail: "E-mailadres koppelen", disconnectWallet: "Wallet ontkoppelen", disconnectEmail: "E-mail ontkoppelen", connectedWallets: "Gekoppelde wallets", identity: "Identiteit",
  },
  tr: {
    welcome: "Coretta'ya hoş geldiniz", askName: "Size nasıl hitap etmemi istersiniz?", niceToMeet: "Tanıştığımıza memnun oldum, {name}.",
    personalize: "Coretta deneyiminizi size göre kişiselleştireceğim.", welcomeBack: "Tekrar hoş geldiniz, {name}", readyTransfer: "Bugün başka bir transfer göndermeye hazır mısınız?",
    askDamian: "Damian'a sorun", settings: "Ayarlar", profile: "Profil", preferredName: "Tercih edilen ad", language: "Dil",
    linkEmail: "E-posta adresini bağla", disconnectWallet: "Cüzdan bağlantısını kes", disconnectEmail: "E-posta bağlantısını kaldır", connectedWallets: "Bağlı cüzdanlar", identity: "Kimlik",
  },
  ko: {
    welcome: "Coretta에 오신 것을 환영합니다", askName: "어떤 이름으로 불러 드릴까요?", niceToMeet: "만나서 반갑습니다, {name}님.",
    personalize: "Coretta를 원하는 방식으로 맞춤 설정해 드리겠습니다.", welcomeBack: "다시 오신 것을 환영합니다, {name}님", readyTransfer: "오늘 또 송금할 준비가 되셨나요?",
    askDamian: "Damian에게 물어보세요", settings: "설정", profile: "프로필", preferredName: "선호하는 이름", language: "언어",
    linkEmail: "이메일 주소 연결", disconnectWallet: "지갑 연결 해제", disconnectEmail: "이메일 연결 해제", connectedWallets: "연결된 지갑", identity: "신원",
  },
  id: {
    welcome: "Selamat datang di Coretta", askName: "Anda ingin saya memanggil Anda apa?", niceToMeet: "Senang bertemu Anda, {name}.",
    personalize: "Saya akan menyesuaikan pengalaman Coretta untuk Anda.", welcomeBack: "Selamat datang kembali, {name}", readyTransfer: "Siap mengirim transfer lagi hari ini?",
    askDamian: "Tanya Damian", settings: "Pengaturan", profile: "Profil", preferredName: "Nama pilihan", language: "Bahasa",
    linkEmail: "Hubungkan alamat email", disconnectWallet: "Putuskan koneksi dompet", disconnectEmail: "Putuskan tautan email", connectedWallets: "Dompet terhubung", identity: "Identitas",
  },
  vi: {
    welcome: "Chào mừng đến với Coretta", askName: "Bạn muốn tôi gọi bạn là gì?", niceToMeet: "Rất vui được gặp bạn, {name}.",
    personalize: "Tôi sẽ cá nhân hóa trải nghiệm Coretta cho bạn.", welcomeBack: "Chào mừng trở lại, {name}", readyTransfer: "Bạn đã sẵn sàng chuyển tiền lần nữa hôm nay chưa?",
    askDamian: "Hỏi Damian", settings: "Cài đặt", profile: "Hồ sơ", preferredName: "Tên muốn dùng", language: "Ngôn ngữ",
    linkEmail: "Liên kết địa chỉ email", disconnectWallet: "Ngắt kết nối ví", disconnectEmail: "Hủy liên kết email", connectedWallets: "Ví đã kết nối", identity: "Danh tính",
  },
  th: {
    welcome: "ยินดีต้อนรับสู่ Coretta", askName: "คุณต้องการให้ฉันเรียกคุณว่าอะไร?", niceToMeet: "ยินดีที่ได้รู้จัก {name}",
    personalize: "ฉันจะปรับประสบการณ์ Coretta ให้เหมาะกับคุณ", welcomeBack: "ยินดีต้อนรับกลับมา {name}", readyTransfer: "พร้อมโอนเงินอีกครั้งวันนี้ไหม?",
    askDamian: "ถาม Damian", settings: "การตั้งค่า", profile: "โปรไฟล์", preferredName: "ชื่อที่ต้องการใช้", language: "ภาษา",
    linkEmail: "เชื่อมโยงที่อยู่อีเมล", disconnectWallet: "ตัดการเชื่อมต่อกระเป๋าเงิน", disconnectEmail: "ยกเลิกการเชื่อมโยงอีเมล", connectedWallets: "กระเป๋าเงินที่เชื่อมต่อ", identity: "ข้อมูลระบุตัวตน",
  },
  bn: {
    welcome: "Coretta-তে স্বাগতম", askName: "আপনাকে কী নামে ডাকব?", niceToMeet: "আপনার সঙ্গে পরিচিত হয়ে ভালো লাগল, {name}।",
    personalize: "আপনার পছন্দ অনুযায়ী Coretta সাজিয়ে দেব।", welcomeBack: "আবার স্বাগতম, {name}", readyTransfer: "আজ আবার টাকা পাঠাতে প্রস্তুত?",
    askDamian: "Damian-কে জিজ্ঞাসা করুন", settings: "সেটিংস", profile: "প্রোফাইল", preferredName: "পছন্দের নাম", language: "ভাষা",
    linkEmail: "ইমেল ঠিকানা যুক্ত করুন", disconnectWallet: "ওয়ালেটের সংযোগ বিচ্ছিন্ন করুন", disconnectEmail: "ইমেলের সংযোগ সরান", connectedWallets: "সংযুক্ত ওয়ালেট", identity: "পরিচয়",
  },
  ur: {
    welcome: "Coretta میں خوش آمدید", askName: "آپ کو کس نام سے پکاروں؟", niceToMeet: "آپ سے مل کر خوشی ہوئی، {name}۔",
    personalize: "میں Coretta کو آپ کی ترجیحات کے مطابق ترتیب دوں گا۔", welcomeBack: "واپسی پر خوش آمدید، {name}", readyTransfer: "کیا آپ آج دوبارہ رقم بھیجنے کے لیے تیار ہیں؟",
    askDamian: "Damian سے پوچھیں", settings: "ترتیبات", profile: "پروفائل", preferredName: "پسندیدہ نام", language: "زبان",
    linkEmail: "ای میل پتہ منسلک کریں", disconnectWallet: "والیٹ کا کنکشن ختم کریں", disconnectEmail: "ای میل کا ربط ختم کریں", connectedWallets: "منسلک والیٹس", identity: "شناخت",
  },
  ru: {
    welcome: "Добро пожаловать в Coretta", askName: "Как к вам обращаться?", niceToMeet: "Приятно познакомиться, {name}.",
    personalize: "Я настрою Coretta под ваши предпочтения.", welcomeBack: "С возвращением, {name}", readyTransfer: "Готовы отправить ещё один перевод сегодня?",
    askDamian: "Спросите Damian", settings: "Настройки", profile: "Профиль", preferredName: "Предпочитаемое имя", language: "Язык",
    linkEmail: "Привязать адрес почты", disconnectWallet: "Отключить кошелёк", disconnectEmail: "Отвязать почту", connectedWallets: "Подключённые кошельки", identity: "Личные данные",
  },
  uk: {
    welcome: "Ласкаво просимо до Coretta", askName: "Як до вас звертатися?", niceToMeet: "Приємно познайомитися, {name}.",
    personalize: "Я налаштую Coretta відповідно до ваших уподобань.", welcomeBack: "З поверненням, {name}", readyTransfer: "Готові надіслати ще один переказ сьогодні?",
    askDamian: "Запитайте Damian", settings: "Налаштування", profile: "Профіль", preferredName: "Бажане ім'я", language: "Мова",
    linkEmail: "Прив'язати адресу пошти", disconnectWallet: "Від'єднати гаманець", disconnectEmail: "Відв'язати пошту", connectedWallets: "Підключені гаманці", identity: "Особисті дані",
  },
  am: {
    welcome: "ወደ Coretta እንኳን በደህና መጡ", askName: "በምን ስም ልጥራዎት?", niceToMeet: "ስለተዋወቅን ደስ ብሎኛል፣ {name}።",
    personalize: "የCoretta ተሞክሮዎን ከምርጫዎ ጋር እንዲስማማ አደርጋለሁ።", welcomeBack: "እንኳን ተመለሱ፣ {name}", readyTransfer: "ዛሬ ሌላ ገንዘብ ለመላክ ዝግጁ ነዎት?",
    askDamian: "Damianን ይጠይቁ", settings: "ቅንብሮች", profile: "መገለጫ", preferredName: "የሚመርጡት ስም", language: "ቋንቋ",
    linkEmail: "የኢሜይል አድራሻ ያገናኙ", disconnectWallet: "የዋሌት ግንኙነትን ያቋርጡ", disconnectEmail: "የኢሜይል ግንኙነትን ያቋርጡ", connectedWallets: "የተገናኙ ዋሌቶች", identity: "ማንነት",
  },
} as const satisfies Record<string, Record<TranslationKey, string>>;
