# Nawrt Console Scripts

سكريبتات Tampermonkey لتسهيل الشغل على لوحة تحكم نورت (الكونسول والأدمن) — بتشتغل على الـ staging (kattoya) والبرودكشن (nawrt).

## التثبيت

1. ثبّت إضافة [Tampermonkey](https://www.tampermonkey.net/) على كروم.
2. افتح لينك «تثبيت» للسكريبت اللي عاوزه من الجدول تحت، ودوس **Install**.
3. افتح الكونسول — هتلاقي زرار أحمر عائم لكل سكريبت (تقدر تسحبه لأي مكان، وكليك يمين يرجّعه مكانه).

> التحديثات بتنزل لوحدها: Tampermonkey بيشيّك على الريبو ده وينزّل أي نسخة جديدة.

## السكريبتات

| السكريبت | النسخة | بيعمل إيه | تثبيت |
|---|---|---|---|
| **Nawrt – إضافة منتجات من أي موقع** | 1.0 | حط لينك أي موقع/منيو: بيسحب الأقسام والمنتجات (الاسم، الصورة، السعر، الوصف، السعرات، وقت التحضير) ويعمل لكل قسم مجموعة في المنيو ويضيف المنتجات جواها — مع مراجعة قبل الإضافة وتقرير Excel | [تثبيت](https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-add-products.user.js) |
| **Nawrt – زونات التوصيل في الفرع (مشغول / الرسوم / وقت التوصيل)** | 2.0 | اختار فرع وزونات، واعمل الزونات مشغولة أو عدّل الرسوم والمدة والحد الأدنى أو فعّل/عطّل، أو انقل/انسخ زونات بكل بياناتها لفرع تاني — من أي صفحة | [تثبيت](https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-branch-zones.user.js) |
| **Nawrt – تغيير حالة الطلبات بالجملة** | 3.0 | نفس شكل صفحة الطلبات (تابات + فلاتر + جدول) وتحدد طلبات أو كل النتايج وتغيّر حالتها مرة واحدة، مع تقرير Excel/CSV | [تثبيت](https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-cancel-orders.user.js) |
| **Nawrt – إدارة الأجهزة** | 2.1 | تعديل كل جهاز من مكانه (الاسم، الملاحظة، المجموعة، الفروع، استلام المدفوعات، إلغاء/قبول/رفض الوصول) + نفس التعديلات بالجملة للأجهزة المحددة، مع تقرير Excel | [تثبيت](https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-devices.user.js) |
| **Nawrt – الموظفين (إضافة جماعية + تعديل حسب الدور)** | 1.3 | إضافة موظفين واحد أو بالجملة من شيت، وعرض موظفين أي دور وتعديل بياناتهم من الجدول أو من شيت (تحديث بس، من غير إضافة) | [تثبيت](https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-employees.user.js) |
| **Nawrt – تحميل الطلبات (Excel)** | 1.0 | تحميل الطلبات Excel بفلاتر (الفرع، الحالة، النوع، المصدر، التاريخ، موبايل العميل)، ومعاها شيت بأصناف كل طلب لو عاوز | [تثبيت](https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-export-orders.user.js) |
| **Nawrt – إخفاء / Sold-out لمنتجات الفروع (من أي صفحة)** | 3.2 | أيقونة عايمة في كل صفحات لوحة نورت: اختار فرع أو أكتر، حدد المنتجات، وخفيها أو خليها Sold-out أو رجّعها | [تثبيت](https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-hide-products.user.js) |
| **Nawrt – ضغط صور المنتجات** | 1.4 | ينزّل صور المنتجات، يصغّرها ويضغطها، ويرفعها تاني على المنتج من تاب "الوسائط" — مع معاينة التوفير قبل التنفيذ | [تثبيت](https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-image-compress.user.js) |
| **Nawrt – إعداد المطبخ والطباعة (Kitchen Setup)** | 1.5 | إعداد محطات المطبخ وتوجيه المجموعات وربط الطابعات والاستثناءات لفرع كامل من شاشة واحدة، مع دليل تعبئة لكل خانة | [تثبيت](https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-kitchen-setup.user.js) |
| **Nawrt – أسعار حسب نوع الطلب (توصيل / استلام / محلي)** | 1.1 | يحدد سعر مختلف عن السعر الأساسي لمنتجات متعددة حسب نوع الطلب (توصيل/استلام/محلي/ع الطاير) والقناة والفرع، من تاب "التسعير" في إعدادات المنتج | [تثبيت](https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-order-type-prices.user.js) |
| **Nawrt – مناطق وطاولات (إضافة + تعديل + QR)** | 2.5 | إضافة مناطق وطاولات بالترقيم، تعديل/حذف طاولات المناطق الموجودة، إتاحة المنطقة/الطاولة للحجز أو لنقطة البيع، وتنزيل QR كل الطاولات في ZIP مقسّم بالمناطق | [تثبيت](https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-tables.user.js) |
| **Nawrt – زونات المدن (الأدمن)** | 4.3 | الأدمن بس: رسم زونات من GeoJSON/جدول، تعديل/نسخ/حذف زونات المدن، وإضافة زونات لتاجر (Allowed zones) من شيت — ستيج وبرودكشن | [تثبيت](https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-zones.user.js) |

## ملاحظات

- السكريبتات مش فيها أي باسورد أو توكن — بتستخدم جلسة الدخول بتاعتك في الكونسول.
- أي عملية بتعدّل بيانات بتطلب تأكيد، والعمليات الكبيرة بتطلب تكتب العدد.
- معظم السكريبتات بتطلّع تقرير Excel باللي اتعمل.
## إزاي التحديث التلقائي بيشتغل

- كل سكريبت فيه `@updateURL` و`@downloadURL` بيشاوروا على الملف هنا في الريبو.
- Tampermonkey بيشيّك كل يوم تقريبًا (تقدر تغيّرها من Settings ← Externals ← Update Interval)، أو فورًا من Dashboard ← «Check for userscript updates».
- **التحديث بينزل بس لو رقم `@version` زاد.** فلما تعدّل سكريبت: زوّد النسخة (مثلاً 2.5 ← 2.6) وارفعه.
- اللي كان مركّب نسخة قديمة من ملف اتبعت على الشات لازم يثبّت مرة واحدة من لينك «تثبيت» هنا — بعد كده التحديثات تنزل لوحدها.
