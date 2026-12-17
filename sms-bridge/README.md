# EH Gameshop SMS Bridge

## কেন আলাদা ব্রিজ

[MacroDroid SMS Received](https://wiki.macrodroid.com/wiki/index.php?title=Trigger:_SMS_Received) অনুযায়ী Monitor Inbox চালু করলে সব SMS ট্রিগার ইনবক্স পর্যবেক্ষণ করে। এজন্য READ_SMS লাগে। [Actions](https://wiki.macrodroid.com/wiki/index.php?title=Actions) আর [Magic text](https://wiki.macrodroid.com/wiki/index.php?title=Magic_text) দেখে অ্যাপ বন্ধ থাকার সময়ের সব SMS খুঁজে নির্ভরযোগ্যভাবে আবার কিউতে তোলার কোনো নথিভুক্ত নিশ্চয়তা পাওয়া যায়নি। এই তথ্য বর্তমান উইকির। নির্দিষ্ট ৬.৩.৬ সংস্করণ ফোনে পরীক্ষা করা হয়নি।

ঘটনার বিবরণে ১৭ ডিসেম্বর ৫টা ১০ মিনিটের ২,১৫০ টাকার Rocket রসিদ ফোনে ছিল। কিউতে ঢোকেনি বলে ৬০ সেকেন্ডের রিট্রাই তা পাঠাতে পারেনি। মূল SMS হাতে কিউতে দিলে যাচাই হয়েছে। ঠিক কোন ত্রুটিতে ট্রিগার বাদ গেছে তা নিশ্চিত নয়। এই পরীক্ষায় ব্যবহৃত বার্তা কৃত্রিম।

## প্রথমে বিচ্ছিন্ন পরীক্ষার পরিবেশ

1. আলাদা ডেটাবেস, SMS_WEBHOOK_SECRET, টেস্ট বট ও টেস্ট অ্যাডমিন ব্যবহার করুন। লাইভ ডেটা বা ফোনের কপি ব্যবহার করবেন না। ব্রিজের POST বাস্তব পেমেন্ট হ্যান্ডলার চালায়। /test রুট ব্রিজের গন্তব্য নয়।
2. একটি সার্ভার প্রসেস চালান। এই অ্যাপ পুরো ব্যবসায়িক অবস্থা একটি MongoDB ডকুমেন্টে রাখে। একাধিক writer সমর্থিত নয়। app_state ও sms_history উভয়ের read/write, majority write এবং সুরক্ষিত ব্যাকআপ নিশ্চিত করুন। TLS দিয়ে কেবল নিজের বিশ্বস্ত সার্ভারের origin ব্যবহার করুন। Proxy-তে Authorization, SMS body বা response লগ করবেন না। একই বাইরের ঠিকানা দিয়ে redirect ছাড়া দুই রুট চালু রাখুন।
3. SMS_WEBHOOK_SECRET-এ অন্তত ৩২টি random byte দিয়ে তৈরি hex মান দিন। BKASH_SMS_SENDER=bKash রাখুন। SMS_BRIDGE_MONITOR=true করলে প্রথম heartbeat আসার আগেও সতর্কতা চালু হয়। প্রথম বৈধ heartbeat এলে পর্যবেক্ষণ স্বয়ংক্রিয়ভাবে চালু থাকে। প্রতি সার্ভারে একটি নির্দিষ্ট পেমেন্ট ফোন সমর্থিত।
4. JDK 17, Gradle 8.10.2 এবং Android SDK 35 দিয়ে এই ডিরেক্টরিতে চালান।

       gradle testDebugUnitTest lintDebug assembleDebug assembleRelease

   সার্ভার রুটে চালান।

       npm install --ignore-scripts --no-package-lock
       npm run check
       npm test

5. Android 8+ ফোনে মালিকের অনুমতি ও অনুমোদিত ইনস্টলারের [READ_SMS](https://developer.android.com/reference/android/Manifest.permission#READ_SMS) অ্যাক্সেস লাগবে। এটি restricted permission। বিতরণের আগে [Google Play policy](https://support.google.com/googleplay/android-developer/answer/10208820) যাচাই করুন। অনুমতি না পেলে থামুন। ডিবাগ APK কেবল বিচ্ছিন্ন পরীক্ষায় ব্যবহার করুন। রিলিজ APK নিজের সুরক্ষিত key দিয়ে সাইন করতে হবে। ফোনে লক, ডিভাইস এনক্রিপশন ও সঠিক স্বয়ংক্রিয় সময় চালু রাখুন। গোপন মান অ্যাপের private preferences-এ থাকে। APK-তে secret বসাবেন না।
6. সেটআপে সার্ভারের HTTPS origin এবং secret দিন। সঠিক origin নিশ্চিত করে SMS access দিন। পরে একই বোতাম দিয়ে পুনরায় স্ক্যান বা secret পরিবর্তন করা যায়। ভুল সার্ভারে কিউ পাঠানো ঠেকাতে origin লক থাকে। ডেটা মুছলে স্থানীয় কিউ হারাবে।

## কীভাবে রিকভারি চলে

- bKash, Nagad ও 16216 (Rocket) থেকে আসা অনুমোদিত পূর্ণ receipt format স্থানীয়ভাবে মিললে তবেই SQLite-এ ঢোকে। অন্য প্রেরক, PIN, OTP, ব্যক্তিগত বার্তা বা অচেনা ফরম্যাট পাঠানো হয় না। নতুন ফরম্যাট এলে ব্যক্তিগত তথ্য বাদ দিয়ে fixture তৈরি করে আগে পরীক্ষা করুন। সঠিক SMS sender একা ব্যাংকের চূড়ান্ত প্রমাণ নয়। ফোন এবং webhook secret দুটোই বিশ্বাসযোগ্য রাখতে হবে।
- প্রথমবার ৭ দিন, এরপর শেষ সফল স্ক্যানের ৭ দিন আগে থেকে পুনরায় পড়ে। স্ক্যান দীর্ঘদিন বন্ধ থাকলেও সেই বিরতিটি অন্তর্ভুক্ত হয়। ইনবক্স থেকে আগেই মুছে যাওয়া SMS পুনরুদ্ধার সম্ভব নয়। অ্যাপ খোলা, রিবুটের পর আনলক, SMS provider পরিবর্তন ও নেটওয়ার্ক ফেরার সময় কাজ চলে। প্রতি ১৫ মিনিটে WorkManager আবার পরীক্ষা করে। Android Doze ও OEM নিয়ন্ত্রণে সময় পিছোতে পারে। Force Stop করলে নিজে অ্যাপ আবার খুলতে হবে।
- POST /webhook/sms-activity-তে Bearer authentication লাগে। JSON-এ from, text, receivedStamp ও sentStamp (Android date ও date_sent, epoch milliseconds), receiptId থাকে। receiptId হলো UTF-8 sender, অপরিবর্তিত body ও decimal date-এর মাঝে U+001F দিয়ে জোড়া মানের SHA-256 hex। এটি পরিচিতি, authentication token নয়। সার্ভার আবার hash যাচাই করে। 2xx, ok=true, stored=true এবং একই X-Receipt-Id পেলেই ফোন body মুছে পরিচিতি রাখে। Manual Review-ও সংরক্ষিত হতে পারে। stored মানেই পেমেন্ট অনুমোদন নয়।
- দীর্ঘ offline সময়ের পরে মূল SMS আর দাবি জমার সময় মিলিয়ে সিদ্ধান্ত হয়। SMS-এর ২৪ ঘণ্টার বেশি পরে দাবি হলে manual review। আগে থেকেই pending থাকা বৈধ দাবিতে শুধু upload দেরির জন্য বাধা নেই। পুরোনো MacroDroid event-এ নির্ভরযোগ্য inbox timestamp না থাকলে পুরোনো deferred নিয়ম থাকে। একই রসিদের দুই কপি, আলাদা দাবিদার, অস্পষ্ট অঙ্ক বা আগে ব্যবহৃত transaction দিয়ে দ্বিতীয় settlement করা যাবে না।
- ৫০০ সাম্প্রতিক event ছাড়াও সব অমীমাংসিত review রাখা হয়। চূড়ান্ত পুরোনো রেকর্ড আগে sms_history-তে লিখে তারপর app_state থেকে সরানো হয়। পুনরায় চালুর সময় replay index লোড হয়। আগেই হারানো event নিজে থেকে ফিরবে না। MongoDB-র ১৬ MiB ডকুমেন্ট সীমার আগেই app_state-এর আকার পর্যবেক্ষণ করুন ও জমে থাকা review নিষ্পত্তি করুন। আর্থিক ইতিহাসের অনুমোদিত retention policy ছাড়া archive মুছবেন না।
- POST /webhook/sms-activity/heartbeat শুধু state ও pending পাঠায়। প্রতি ৫ মিনিটে সার্ভার পরীক্ষা করে। ৪৫ মিনিট heartbeat না পেলে, স্ক্যান ব্যর্থ হলে, কিউ আটকে গেলে বা অনুমতি না থাকলে payments অ্যাডমিনদের Telegram alert যায়। একই সমস্যা চললে ঘণ্টায় একবার। পাঠানো ব্যর্থ হলে পরের চক্রে আবার চেষ্টা করে। সার্ভার নিজেই বন্ধ থাকলে আলাদা uptime পর্যবেক্ষণ প্রয়োজন।

## ফোনে গ্রহণযোগ্যতা পরীক্ষা

প্রতিটি পদ্ধতির জন্য টেস্ট অ্যাকাউন্টে আলাদা Transaction ID ব্যবহার করুন। airplane mode-এ ওয়াইফাই বন্ধ রেখে ইনবক্সে কৃত্রিম SMS যোগ করুন, প্রক্রিয়া বন্ধ করে আবার খুলুন, রিবুট দিয়ে আনলক করুন ও নেটওয়ার্ক ফেরান। ট্রিগার বাদ দেওয়ার জন্য অ্যাপ বন্ধ থাকাকালীন বার্তা যোগ করুন। একই SMS আবার স্ক্যান করে একটি event ও একটি settlement নিশ্চিত করুন। ২৪ ঘণ্টা পেরোনো নতুন দাবি, ভুল অঙ্ক, বাতিল অর্ডার ও OTP দিয়ে নেতিবাচক পরীক্ষা করুন। ডেটাবেস write বন্ধ করলে ফোনের কিউ অক্ষত থাকা চাই। Telegram বন্ধ থাকলে পেমেন্ট আবার জমা হওয়া চলবে না। ৪৫ মিনিট heartbeat বন্ধ রেখে সতর্কতা ও Telegram ফেরার পর পুনঃচেষ্টা দেখুন।

ফোনে এই পরীক্ষাগুলো ও প্রকৃত provider format যাচাই না করে লাইভে যাবেন না। পুরোনো MacroDroid কিউ পরিষ্কার হওয়া পর্যন্ত সেটি মুছবেন না। একই ফোনে দুইটি স্বয়ংক্রিয় forwarder স্থায়ীভাবে চালাবেন না। সমস্যা হলে ব্রিজ থামিয়ে স্থানীয় কিউ ও দুই MongoDB collection অক্ষত রেখে একই Transaction ID দিয়ে audit করুন। লাইভ ledger ফেরত দেওয়ার জন্য পুরোনো snapshot দিয়ে overwrite করবেন না।
