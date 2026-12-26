# Code Map — যাচাইকৃত প্রথম অংশ
২৩ ডিসেম্বর ২০২৬, main থেকে পড়া। লাইন নম্বর পরিবর্তন হতে পারে; function নাম দিয়ে খুঁজুন। এগুলো সম্পূর্ণ feature implementation নয়; caller, permissions ও tests যাচাই করুন।

## পেমেন্ট যাচাই / Payment verification SMS
- File: `lib/sms-activity.js`
- Function ও line: parsePaymentSms:75; findPaymentMatches:132; classifySms:142
- কাজ: SMS থেকে পেমেন্ট তথ্য বোঝা ও মিল খোঁজার শুরু।

## সাপোর্ট টিকিট / Order support ticket
- File: `lib/order-support.js`
- Function ও line: canViewTicket:12; addTicketMessage:16; setTicketStatus:37
- কাজ: টিকিট দেখার অনুমতি, মেসেজ ও স্ট্যাটাস।

## বিক্রির রিপোর্ট / Sales report daily monthly
- File: `lib/reports.js`
- Function ও line: dailyReport:38; monthlyReport:43; lifetimePurchases:50
- কাজ: দৈনিক ও মাসিক হিসাব।

## ইউটিউব রিকোয়েস্ট / YouTube request
- File: `lib/youtube-requests.js`
- Function ও line: createYoutubeItems:11; updateYoutubeItemStatus:50
- কাজ: রিকোয়েস্ট তৈরি ও অবস্থা পরিবর্তন।

## রিচ মেসেজ / Rich message navigation
- File: `lib/rich-message-navigation.js`
- Function ও line: editRichMessageOrSend:15
- কাজ: পুরোনো মেসেজ আপডেট অথবা নতুন মেসেজ পাঠানো।

## মেয়াদ শেষ / Customer expiry date
- File: `lib/customer-expiry-date.js`
- Function ও line: parseCustomerExpiryInput:7
- কাজ: মেয়াদের ইনপুট বোঝা।

## স্টক কেনা / Stock purchase cycle
- File: `lib/stock-purchase-cycles.js`
- Function ও line: currentCycleRecord:3; updatePurchaseField:17; cycleChain:35
- কাজ: স্টকের ক্রয় রেকর্ড।

## রিসেলার প্যানেল / Reseller panel rate due
- File: `reseller-system.js`
- Function ও line: tierPrice:78; resellerMenuHtml:139; dueReviewHtml:267; resellerDetailHtml:346
- কাজ: রিসেলার মূল্য ও প্যানেলের কিছু অংশ।
