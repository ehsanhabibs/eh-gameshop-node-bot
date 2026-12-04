'use strict';

const start = { command: 'start', description: 'মেনু খুলুন' };
const admin = [
  start,
  { command: 'crlink', description: 'Crunchyroll Worker key · ইমেইল দিন' },
  { command: 'repstatus', description: 'Crunchyroll কাজের অবস্থা · ইমেইল দিন' },
  { command: 'pradd', description: 'Crunchyroll প্রোফাইল যোগ · ইমেইল ও নাম দিন' },
  { command: 'ren', description: 'Crunchyroll নাম বদল · ইমেইল, স্লট, নতুন নাম' },
  { command: 'rep', description: 'Crunchyroll প্রোফাইল বদল · ইমেইল, স্লট, নতুন নাম' },
  { command: 'prrmv', description: 'Crunchyroll প্রোফাইল সরান · ইমেইল ও স্লট দিন' }
];
const reseller = [
  start,
  { command: 'payment', description: 'পেমেন্টের তথ্য দেখুন' },
  { command: 'due', description: 'Due Clearance জমা দিন' },
  { command: 'order', description: 'নতুন অর্ডার দিন' }
];

function setChatCommandMenu(telegram, chatId, role) {
  const chat_id = Number(chatId);
  const commands = role === 'admin' ? admin : role === 'reseller' ? reseller : [start];
  return Promise.all([
    telegram.callApi('setMyCommands', { scope: { type: 'chat', chat_id }, commands }),
    telegram.setChatMenuButton({ chat_id, menu_button: { type: role === 'customer' ? 'default' : 'commands' } })
  ]);
}

async function syncCommandMenus(telegram, adminIds, resellers, onError) {
  for (const type of ['default', 'all_private_chats']) {
    await telegram.callApi('setMyCommands', { scope: { type }, commands: [start] }).catch(onError);
  }
  for (const chatId of adminIds) {
    await setChatCommandMenu(telegram, chatId, 'admin').catch(onError);
  }
  for (const [chatId, account] of Object.entries(resellers || {})) {
    if (!adminIds.has(chatId)) {
      await setChatCommandMenu(telegram, chatId, account?.active ? 'reseller' : 'customer').catch(onError);
    }
  }
}

module.exports = { setChatCommandMenu, syncCommandMenus };
