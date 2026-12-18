# EH Gameshop SMS Bridge

## কেন আলাদা ব্রিজ

[MacroDroid SMS Received](https://wiki.macrodroid.com/wiki/index.php?title=Trigger:_SMS_Received) অনুযায়ী Monitor Inbox চালু করলে সব SMS ট্রিগার ইনবক্স পর্যবেক্ষণ করে। এজন্য READ_SMS লাগে। [Actions](https://wiki.macrodroid.com/wiki/index.php?title=Actions) আর [Magic text](https://wiki.macrodroid.com/wiki/index.php?title=Magic_text) দেখে অ্যাপ বন্ধ থাকার সময়ের সব SMS খুঁজে নির্ভরযোগ্যভাবে আবার কিউতে তোলার কোনো নথিভুক্ত নিশ্চয়তা পাওয়া যায়নি। এই তথ্য বর্তমান উইকির। নির্দিষ্ট ৬.৩.৬ সংস্করণ ফোনে পরীক্ষা করা হয়নি।

ঘটনার বিবরণে ১৭ ডিসেম্বর ৫টা ১০ মিনিটের ২,১৫০ টাকার Rocket রসিদ ফোনে ছিল। কিউতে ঢোকেনি বলে ৬০ সেকেন্ডের রিট্রাই তা পাঠাতে পারেনি। মূল SMS হাতে কিউতে দিলে যাচাই হয়েছে। ঠিক কোন ত্রুটিতে ট্রিগার বাদ গেছে তা নিশ্চিত নয়। এই পরীক্ষায় ব্যবহৃত বার্তা কৃত্রিম।

## ফোনে প্রথম পরীক্ষা

**EH SMS Check 2** (shop.eh.checkphone.v2) ফোনেই রসিদ পরীক্ষা করে। এই আলাদা অ্যাপে INTERNET permission, webhook, লগইন বা পেমেন্টের কাজ নেই। সাইন করা পরীক্ষার APK-তে শুধু READ_SMS অনুমতি আছে কি না প্যাকেজ ম্যানেজারে দেখুন। অনুমতি পেলে গত সাত দিনের তিনটি সংখ্যা নিজের ইনবক্সের সঙ্গে মিলিয়ে দেখুন। Rocket-এর জন্য ৩০ দিনের মধ্যে ২,১৫০ টাকার সবচেয়ে সাম্প্রতিক সম্ভাব্য রসিদ যাচাই করে। এটি নির্দিষ্ট লেনদেনের প্রমাণ নয়। অমিল হলে নির্দিষ্ট কিছু ফিল্ডের নাম ও বিরামচিহ্ন দেখায়। সংখ্যা ও অন্য শব্দ বাদ দেয়। এই পরীক্ষায় অতিরিক্ত লেবেল দেখলেও ব্রিজ শুধু 16216-কেই Rocket হিসেবে গ্রহণ করে। অনুমতি না পেলে ইনস্টলারের restriction বা সুরক্ষা ব্যবস্থা বন্ধ করবেন না। কাজ শেষে অনুমতি তুলে নিতে বা পরীক্ষার অ্যাপ মুছে ফেলতে পারেন।

ব্রিজ এবং পরীক্ষার অ্যাপ একই Inbox ও Receipt ক্লাস ব্যবহার করে। live bridge-এর জন্য অ্যাপ আইডি shop.eh.bridge। পরীক্ষার চাবি দিয়ে পেমেন্ট ব্রিজের release সাইন করবেন না।

২.১ সংস্করণে Rocket-এর সম্পূর্ণ তারিখ ও সময়ের পর নির্দিষ্ট ইংরেজি লেবেল ও ছোট লিংকের ধরন পরীক্ষা করা হয়। এটি আড়াল করা নমুনা থেকে অনুমান করা ফরম্যাট। লিংক খোলা হয় না। লিংকের ভেতর সংখ্যা, query, একাধিক path বা অতিরিক্ত লেখা থাকলে রসিদটি পাঠানো হয় না। গৃহীত বার্তার মূল লেখা অপরিবর্তিত থাকে। ফলাফলে সম্ভাব্য এবং শনাক্ত রসিদের সংখ্যা পৃথক। এগুলো পেমেন্ট নিষ্পত্তির সংখ্যা নয়।

## EH SMS Bridge 1.1

অফলাইন পরীক্ষায় রসিদ শনাক্ত হওয়া এবং সার্ভারে পেমেন্ট নিষ্পত্তি দুটি পৃথক ধাপ।

**সংযোগ পরীক্ষা** চালু করার আগে নিশ্চিত করুন অ্যাপের package ID `shop.eh.bridge`। এটি `eh-gameshop-node-bot-production.up.railway.app` হোস্টে শুধু HTTPS ব্যবহার করে এবং redirect অনুসরণ করে না। অন্য সার্ভারে পরীক্ষার প্রয়োজনে বিল্ডের আগে `BridgeApi.HOST` বদলাতে হবে। কোনো APK-তে গোপন মান দেবেন না।

1. ফোনে আলাদাভাবে ব্রিজ ইনস্টল করুন। ১.০ থেকে আপডেট করলেও চলবে। **সার্ভার পরীক্ষা** কেবল HTTPS GET /health ব্যবহার করে। এতে গোপন মান, ফোনের SMS বা পরীক্ষার ডেটা যায় না। SERVER-OK এলে নিজে শুধু SMS_WEBHOOK_SECRET-এর মান লিখুন। MacroDroid-এর Authorization হেডারের শুরুতে থাকা Bearer এবং তার পরের স্পেস বাদ দিন। চ্যাটে পাঠাবেন না।
2. **সংযোগ পরীক্ষা** চাপলে শুধু /webhook/sms-activity/test-এ তিনটি নির্দিষ্ট [SANDBOX] নমুনা যায়। ইনবক্স পড়া, টাকার হিসাব বদলানো বা heartbeat চালু করার প্রয়োজন হয় না। অ্যাপ বন্ধ করলে পরীক্ষার মান আর থাকে না।
3. ৩/৩ পাস করলেও সার্ভার যদি eh-inbox-v1 সমর্থন না করে, রসিদ পাঠানোর বোতাম আসবে না। সার্ভার আপডেটের পর আবার সংযোগ পরীক্ষা করুন।
4. চালুর অনুমোদন পাওয়ার পরই **রসিদ পাঠানো চালু করুন** চাপুন। সম্মতি ও READ_SMS অনুমতির পর গত ৭ দিনের রসিদও পাঠানো হবে। গোপন মান Android Keystore-এর AES-GCM key দিয়ে এনক্রিপ্ট করে রাখা হয়। চালু অবস্থায় অ্যাপে শেষ সফল সংযোগ ও কিউয়ের সংখ্যা দেখা যায়।
5. বন্ধ করলে নতুন কাজ থামে ও সংরক্ষিত গোপন মান সরানো হয়। ইতিমধ্যে পাঠানো অনুরোধ সার্ভারে শেষ হতে পারে। কিউতে থাকা রসিদ SQLite-এ অক্ষত থাকে। সচেতনভাবে বন্ধ রাখলে সার্ভার heartbeat হারানোর সতর্কতা দিতে পারে।
6. অ্যাপ আপডেটের জন্য একই signing key সংরক্ষণ করুন। key, তার password বা কোনো গোপন মান GitHub-এ রাখা যাবে না।

### স্ক্রিনশট ছাড়াই ত্রুটি জানানো

স্ক্রিনশট সুরক্ষা চালু রাখুন। সহায়তার জন্য শুধু প্রথম লাইনের কোড জানালেই চলবে। SERVER ধাপ গোপন মান ব্যবহার করে না। BKASH, NAGAD ও ROCKET ধাপে কৃত্রিম রসিদ যাচাই হয়। DNS মানে ঠিকানা খুঁজে পাওয়া যায়নি, TIME মানে সাড়া পাওয়ার সময় পেরিয়েছে, TLS মানে নিরাপদ সংযোগ হয়নি। HTTP401 হলে ফোনে গোপন মান যাচাই করুন। TEST-UPDATE এলে তিনটি নমুনা সফল হলেও সার্ভার এখনো ব্রিজের জন্য প্রস্তুত নয়। TEST-OK হলেও ফোনে আলাদা সম্মতি না দেওয়া পর্যন্ত আসল SMS যায় না।

## প্রথমে বিচ্ছিন্ন পরীক্ষার পরিবেশ

1. আলাদা ডেটাবেস, SMS_WEBHOOK_SECRET, টেস্ট বট ও টেস্ট অ্যাডমিন ব্যবহার করুন। লাইভ ডেটা বা ফোনের কপি ব্যবহার করবেন না। ব্রিজের /receipt রুট পেমেন্ট হ্যান্ডলার চালায়। /test রুট কেবল কৃত্রিম রসিদের সংযোগ পরীক্ষার জন্য।
2. একটি সার্ভার প্রসেস চালান। এই অ্যাপ পুরো ব্যবসায়িক অবস্থা একটি MongoDB ডকুমেন্টে রাখে। একাধিক writer সমর্থিত নয়। app_state ও sms_history উভয়ের read/write, majority write এবং সুরক্ষিত ব্যাকআপ নিশ্চিত করুন। TLS দিয়ে কেবল নিজের বিশ্বস্ত সার্ভারের origin ব্যবহার করুন। Proxy-তে Authorization, SMS body বা response লগ করবেন না। একই বাইরের ঠিকানা দিয়ে redirect ছাড়া তিনটি রুট চালু রাখুন।
3. SMS_WEBHOOK_SECRET-এ অন্তত ৩২টি random byte দিয়ে তৈরি hex মান দিন। BKASH_SMS_SENDER=bKash রাখুন। SMS_BRIDGE_MONITOR=true করলে প্রথম heartbeat আসার আগেও সতর্কতা চালু হয়। প্রথম বৈধ heartbeat এলে পর্যবেক্ষণ স্বয়ংক্রিয়ভাবে চালু থাকে। প্রতি সার্ভারে একটি নির্দিষ্ট পেমেন্ট ফোন সমর্থিত।
4. JDK 21 (Android 16 simulation), Gradle 8.10.2 এবং Android SDK 35 দিয়ে এই ডিরেক্টরিতে চালান।

       gradle testDebugUnitTest lintDebug assembleDebug assembleRelease

   সার্ভার রুটে চালান।

       npm install --ignore-scripts --no-package-lock
       npm run check
       npm test

   ইন্টিগ্রেশন টেস্টের জন্য localhost-এর আলাদা টেস্ট mongod চালু থাকলে শুধু তার port দিয়ে চালান। উদাহরণে 28741 ব্যবহার করা হয়েছে। স্ক্রিপ্ট নতুন অস্থায়ী ডেটাবেস তৈরি করে, শেষে শুধু সেটিই সরায়।

       node scripts/test-sms-mongo.js 28741

5. Android 8+ ফোনে মালিকের অনুমতি ও অনুমোদিত ইনস্টলারের [READ_SMS](https://developer.android.com/reference/android/Manifest.permission#READ_SMS) অ্যাক্সেস লাগবে। এটি restricted permission। বিতরণের আগে [Google Play policy](https://support.google.com/googleplay/android-developer/answer/10208820) যাচাই করুন। অনুমতি না পেলে থামুন। ডিবাগ APK কেবল বিচ্ছিন্ন পরীক্ষায় ব্যবহার করুন। রিলিজ APK নিজের সুরক্ষিত key দিয়ে সাইন করতে হবে। ফোনে লক, ডিভাইস এনক্রিপশন ও সঠিক স্বয়ংক্রিয় সময় চালু রাখুন। গোপন মান অ্যাপের private preferences-এ থাকে। APK-তে secret বসাবেন না।
6. টেস্ট বিল্ডে উপরের ধাপগুলো অনুসরণ করুন। সার্ভারের ডোমেইন বিল্ডে নির্ধারিত। অ্যাপের ডেটা মুছলে স্থানীয় কিউ হারাবে।

## কীভাবে রিকভারি চলে

- bKash, Nagad ও 16216 (Rocket) থেকে আসা অনুমোদিত পূর্ণ receipt format স্থানীয়ভাবে মিললে তবেই SQLite-এ ঢোকে। অন্য প্রেরক, PIN, OTP, ব্যক্তিগত বার্তা বা অচেনা ফরম্যাট পাঠানো হয় না। নতুন ফরম্যাট এলে ব্যক্তিগত তথ্য বাদ দিয়ে fixture তৈরি করে আগে পরীক্ষা করুন। সঠিক SMS sender একা ব্যাংকের চূড়ান্ত প্রমাণ নয়। ফোন এবং webhook secret দুটোই বিশ্বাসযোগ্য রাখতে হবে।
- প্রথমবার ৭ দিন, এরপর শেষ সফল স্ক্যানের ৭ দিন আগে থেকে পুনরায় পড়ে। স্ক্যান দীর্ঘদিন বন্ধ থাকলেও সেই বিরতিটি অন্তর্ভুক্ত হয়। ইনবক্স থেকে আগেই মুছে যাওয়া SMS পুনরুদ্ধার সম্ভব নয়। অ্যাপ খোলা, রিবুটের পর আনলক, SMS provider পরিবর্তন ও নেটওয়ার্ক ফেরার সময় কাজ চলে। প্রতি ১৫ মিনিটে WorkManager আবার পরীক্ষা করে। Android Doze ও OEM নিয়ন্ত্রণে সময় পিছোতে পারে। Force Stop করলে নিজে অ্যাপ আবার খুলতে হবে।
- পুরোনো MacroDroid-এর রুট POST /webhook/sms-activity। নতুন ব্রিজ আগে heartbeat-এ eh-inbox-v1 protocol যাচাই করে। এরপর শুধু POST /webhook/sms-activity/receipt-এ মূল বার্তা পাঠায়। সব রুটে Bearer authentication লাগে। JSON-এ from, text, receivedStamp ও sentStamp (Android date ও date_sent, epoch milliseconds), receiptId থাকে। receiptId হলো UTF-8 sender, অপরিবর্তিত body ও decimal date-এর মাঝে U+001F দিয়ে জোড়া মানের SHA-256 hex। এটি পরিচিতি, authentication token নয়। সার্ভার আবার hash যাচাই করে। 2xx, ok=true, stored=true এবং একই X-Receipt-Id পেলেই ফোন body মুছে পরিচিতি রাখে। Manual Review-ও সংরক্ষিত হতে পারে। stored মানেই পেমেন্ট অনুমোদন নয়।
- দীর্ঘ offline সময়ের পরে মূল SMS আর দাবি জমার সময় মিলিয়ে সিদ্ধান্ত হয়। SMS-এর ২৪ ঘণ্টার বেশি পরে দাবি হলে manual review। আগে থেকেই pending থাকা বৈধ দাবিতে শুধু upload দেরির জন্য বাধা নেই। পুরোনো MacroDroid event-এ নির্ভরযোগ্য inbox timestamp না থাকলে পুরোনো deferred নিয়ম থাকে। একই রসিদের দুই কপি, আলাদা দাবিদার, অস্পষ্ট অঙ্ক বা আগে ব্যবহৃত transaction দিয়ে দ্বিতীয় settlement করা যাবে না।
- ৫০০ সাম্প্রতিক event ছাড়াও সব অমীমাংসিত review রাখা হয়। চূড়ান্ত পুরোনো রেকর্ড আগে sms_history-তে লিখে তারপর app_state থেকে সরানো হয়। পুনরায় চালুর সময় replay index লোড হয়। আগেই হারানো event নিজে থেকে ফিরবে না। MongoDB-র ১৬ MiB ডকুমেন্ট সীমার আগেই app_state-এর আকার পর্যবেক্ষণ করুন ও জমে থাকা review নিষ্পত্তি করুন। আর্থিক ইতিহাসের অনুমোদিত retention policy ছাড়া archive মুছবেন না।
- POST /webhook/sms-activity/heartbeat-এ state, pending ও formatMask যায়। সম্ভাব্য রসিদে লেনদেনের আইডি থাকলেও পুরো ফরম্যাট না মিললে formatMask শুধু সেবাটি চিহ্নিত করে (bKash ১, Nagad ২, Rocket ৪)। এই সতর্কতায় SMS, অঙ্ক বা আইডি পাঠানো হয় না। একই ফরম্যাট সমস্যা থাকলে দিনপ্রতি একটি সতর্কতা যায়। প্রতি ৫ মিনিটে সার্ভার পরীক্ষা করে। ৪৫ মিনিট heartbeat না পেলে, স্ক্যান ব্যর্থ হলে, কিউ আটকে গেলে বা অনুমতি না থাকলে payments অ্যাডমিনদের Telegram alert যায়। একই সমস্যা চললে ঘণ্টায় একবার। পাঠানো ব্যর্থ হলে পরের চক্রে আবার চেষ্টা করে। সার্ভার নিজেই বন্ধ থাকলে আলাদা uptime পর্যবেক্ষণ প্রয়োজন।

## ফোনে গ্রহণযোগ্যতা পরীক্ষা

প্রতিটি পদ্ধতির জন্য টেস্ট অ্যাকাউন্টে আলাদা Transaction ID ব্যবহার করুন। airplane mode-এ ওয়াইফাই বন্ধ রেখে ইনবক্সে কৃত্রিম SMS যোগ করুন, প্রক্রিয়া বন্ধ করে আবার খুলুন, রিবুট দিয়ে আনলক করুন ও নেটওয়ার্ক ফেরান। ট্রিগার বাদ দেওয়ার জন্য অ্যাপ বন্ধ থাকাকালীন বার্তা যোগ করুন। একই SMS আবার স্ক্যান করে একটি event ও একটি settlement নিশ্চিত করুন। ২৪ ঘণ্টা পেরোনো নতুন দাবি, ভুল অঙ্ক, বাতিল অর্ডার ও OTP দিয়ে নেতিবাচক পরীক্ষা করুন। ডেটাবেস write বন্ধ করলে ফোনের কিউ অক্ষত থাকা চাই। Telegram বন্ধ থাকলে পেমেন্ট আবার জমা হওয়া চলবে না। ৪৫ মিনিট heartbeat বন্ধ রেখে সতর্কতা ও Telegram ফেরার পর পুনঃচেষ্টা দেখুন।

ফোনে এই পরীক্ষাগুলো ও প্রকৃত provider format যাচাই না করে লাইভে যাবেন না। পুরোনো MacroDroid কিউ পরিষ্কার হওয়া পর্যন্ত সেটি মুছবেন না। একই ফোনে দুইটি স্বয়ংক্রিয় forwarder স্থায়ীভাবে চালাবেন না। সমস্যা হলে ব্রিজ থামিয়ে স্থানীয় কিউ ও দুই MongoDB collection অক্ষত রেখে একই Transaction ID দিয়ে audit করুন। লাইভ ledger ফেরত দেওয়ার জন্য পুরোনো snapshot দিয়ে overwrite করবেন না।

## EH SMS Bridge 1.2

Install the signed 1.2 APK over 1.1. Android keeps the existing app data for
`shop.eh.bridge` when the signing certificate is the same. The queue migration
adds a local table for receipt amounts and status. Pending SMS remain in the queue
until the server acknowledges durable storage.

The dashboard shows inbox amounts and server-verified amounts separately for the
Dhaka calendar day. Provider icons come from the official bKash, Nagad and
Rocket Google Play listings. The app follows the phone's light or dark theme.

The bot command `/smsbridge` works in admin private chats. Sync Inbox queues an
expiring request for the reporting Bridge 1.2 installation. Refresh Status shows
whether the phone completed its inbox scan or reported an error. Receipt upload
has its own queue and can continue after a scan completes.

Heartbeats and SMS uploads use separate WorkManager jobs. Android can defer
both under battery or background restrictions. The app shows the last server
acknowledgement and the Android battery settings entry. Confirm restart and
background behavior on the actual payment phone.

For future releases, publish the signed APK and update
`lib/sms-bridge-release.json` with its SHA-256 digest and version. The in-app
update check verifies HTTPS, the APK hash and the original signing certificate
before handing installation to Android.
