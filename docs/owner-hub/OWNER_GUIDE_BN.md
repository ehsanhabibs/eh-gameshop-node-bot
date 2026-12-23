# EH Gameshop — মালিকের সহজ বাংলা গাইড
প্রথম সংস্করণ | ২৩ ডিসেম্বর ২০২৬

## সূচিপত্র / Search keywords
- [Railway খরচ, বিল, Usage](#railway-usage)
- [Bot বন্ধ, Restart](#bot-restart)
- [Error Logs, সমস্যা](#error-logs)
- [GitHub Code, File, Edit](#github-code)
- [Deploy, Update, Rollback](#deploy)
- [Gemini, Codex, AI](#ai-handover)

## Railway Usage
Railway হলো যেখানে Bot চালু থাকে। Dashboard: https://railway.com/dashboard
১. নিজের Workspace খুলুন। ২. Usage/Billing পেজ খুলুন। ৩. Current bill, usage, projected bill ও billing period দেখুন।
Included usage হলো প্ল্যানের মধ্যে থাকা খরচ; hard limit হলো খরচের সর্বোচ্চ সীমা। দুটি এক নয়। Limit দিলে সেবা বন্ধ হতে পারে; আগে বুঝে সিদ্ধান্ত নিন।
২৩ ডিসেম্বর যাচাই: Hobby, usage $4.91, included $5, current bill $5, projected $9.81, resource $4.84, agent $0.07, hard usage limit নেই। এই সংখ্যা পুরোনো হয়ে যাবে; প্রতিবার লাইভ পেজ দেখুন।

## Bot Restart
Restart মানে একই কোড আবার চালু করা। নতুন কোড ইনস্টল নয়। Railway dashboard থেকে সঠিক project, production environment ও Bot service নির্বাচন করুন। Service/deployment menu-তে Restart থাকলে চাপুন। আগে চলমান order/job আছে কি না দেখুন; restart করলে কাজ বিঘ্নিত হতে পারে। পরে deployment status ও Telegram bot response যাচাই করুন। UI বদলালে বর্তমান screenshot দেখে সাহায্য নিন।

## Error Logs
Logs হলো সার্ভারের কাজের রেকর্ড। Railway-তে সঠিক service ও deployment খুলে logs দেখুন। Error-এর সময়, message ও সংশ্লিষ্ট feature লিখে রাখুন। Token, customer data, password বাদ দিয়ে AI-কে দিন। Error দেখলেই restart করবেন না; আগে কারণ বুঝুন।

## GitHub Code
GitHub-এ মূল কোড থাকে: https://github.com/ehsanhabibs/eh-gameshop-node-bot
Branch মানে আলাদা কাজের কপি। Commit মানে পরিবর্তনের রেকর্ড। Pull request (PR) মানে পরিবর্তন মূল কোডে যোগ করার প্রস্তাব।
১. Repository খুলুন। ২. Code tab থেকে file search ব্যবহার করুন। ৩. AI_HANDOVER.md-এর feature locator দেখুন। ৪. নির্দিষ্ট function ও বর্তমান code পড়ুন। ৫. নতুন branch-এ edit করুন; main-এ সরাসরি নয়। ৬. PR তৈরি করে checks দেখুন। 
বর্তমান package.json অনুযায়ী npm run check এবং npm test আছে। এগুলো Node.js environment-এ চালাতে হয়, Telegram chat-এ নয়। Code Map-এর path কেবল শুরু করার স্থান; পুরো implementation যাচাই করতে হবে।

## Deploy
Deploy মানে নতুন code live করা। PR merge করার আগে test pass দেখুন। Railway-তে connected branch ও auto-deploy setting যাচাই করুন; অনুমান করবেন না। নতুন deployment-এর commit ও status মিলিয়ে Telegram-এ test করুন। Rollback মানে আগের কার্যকর version ফেরানো; database পরিবর্তন থাকলে শুধু code rollback যথেষ্ট নাও হতে পারে। আগে backup ও compatibility যাচাই করুন।

## AI Handover
AI_HANDOVER.md অন্য AI-কে দিন। তারপর বলুন: "এই নোট পড়ে বর্তমান repository যাচাই করো। আমার কাজ: [কাজ লিখুন]। সহজ বাংলায় exact file/function, before/after, test এবং rollback বোঝাও। অনুমতি ছাড়া production বা security পরিবর্তন করো না।"
AI-কে token/password/customer data দেবেন না। AI-এর tool access না থাকলে সে শুধু নির্দেশনা দিতে পারবে।
