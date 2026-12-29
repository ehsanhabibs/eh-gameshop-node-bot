'use strict';
const {enabled}=require('./reseller-access');

const start = { command: 'start', description: 'মেনু খুলুন' };
const customer = [start,{command:'ff',description:'Free Fire Top-up'}];
const admin = [
  start,
  { command: 'recovery', description: 'আটকে থাকা verified অর্ডার যাচাই' },
  { command: 'ai', description: 'EH AI Assistant · স্টকের তথ্য জিজ্ঞেস করুন' },
  { command: 'aiexit', description: 'AI Assistant বন্ধ করুন' },
  { command: 'topup', description: 'Free Fire packages পরিচালনা' },
  { command: 'topuporders', description: 'Free Fire verified delivery queue' },
  { command: 'addproduct', description: 'Add catalogue product' },
  { command: 'editproduct', description: 'Edit catalogue product' },
  { command: 'serviceorders', description: 'Invitation / activation deliveries' },
  { command: 'sidebar', description: 'Admin topics চালু / খুলুন' },
  { command: 'todayorders', description: 'আজকের সব অর্ডার' },
  { command: 'inline', description: 'Product search ও share' },
  { command: 'crlink', description: 'Crunchyroll ডেস্কটপ খুলুন' },
  { command: 'crhelp', description: 'Crunchyroll কমান্ডের উদাহরণ' },
  { command: 'crcheck', description: 'Crunchyroll Membership যাচাই' },
  { command: 'primelink', description: 'Amazon Prime Profile Management' },
  { command: 'primelive', description: 'Prime Video Stock প্রোফাইল ও PIN' },
  { command: 'primestatus', description: 'Prime Video Stock কাজের অবস্থা' },
  { command: 'ytlink', description: 'YouTube Family Manager Login' },
  { command: 'invreplace', description: 'YouTube পুরোনো আমন্ত্রণ রিপ্লেস' },
  { command: 'ythelp', description: 'YouTube Family কমান্ড ও Live Test' },
  { command: 'invitestatus', description: 'Family Invite ও slot status' },
  { command: 'invite', description: 'YouTube Family আমন্ত্রণ পাঠান' },
  { command: 'invitecancel', description: 'Pending Family Invite বাতিল' },
  { command: 'inviteauto', description: 'Reseller auto invite permission' },
  { command: 'invitetest', description: 'Sandbox live test চালু / বন্ধ' },
  { command: 'repstatus', description: 'রানার ও সব Crunchyroll কাজের অবস্থা' },
  { command: 'pradd', description: 'Crunchyroll ও Stock-এ যোগ' },
  { command: 'ren', description: 'Crunchyroll ও Stock-এ নাম বদল' },
  { command: 'rep', description: 'Crunchyroll ও Stock-এ রিপ্লেস' },
  { command: 'prrmv', description: 'Crunchyroll ও Stock থেকে সরান' },
  { command: 'crlive', description: 'শুধু Crunchyroll-এ প্রোফাইল বদল' }
];
const reseller = [
  start,
  { command: 'payment', description: 'পেমেন্টের তথ্য দেখুন' },
  { command: 'due', description: 'Due Clearance জমা দিন' },
  { command: 'order', description: 'নতুন অর্ডার দিন' }
];

function setChatCommandMenu(telegram, chatId, role) {
  const chat_id = Number(chatId);
  const commands = role === 'admin' ? admin : role === 'reseller' ? reseller : customer;
  return Promise.all([
    telegram.callApi('setMyCommands', { scope: { type: 'chat', chat_id }, commands }),
    telegram.setChatMenuButton({ chat_id, menu_button: { type: role === 'customer' ? 'default' : 'commands' } })
  ]);
}

async function syncCommandMenus(telegram, adminIds, resellers, onError) {
  for (const type of ['default', 'all_private_chats']) {
    await telegram.callApi('setMyCommands', { scope: { type }, commands: customer }).catch(onError);
  }
  for (const chatId of adminIds) {
    await setChatCommandMenu(telegram, chatId, 'admin').catch(onError);
  }
  for (const [chatId, account] of Object.entries(resellers || {})) {
    if (!adminIds.has(chatId)) {
      await setChatCommandMenu(telegram, chatId, enabled(account) ? 'reseller' : 'customer').catch(onError);
    }
  }
}

module.exports = { setChatCommandMenu, syncCommandMenus };
