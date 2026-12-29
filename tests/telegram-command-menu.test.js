'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { syncCommandMenus } = require('../lib/telegram-command-menu');

test('Telegram command scopes separate administrators, active resellers, and other chats', async () => {
  const commands = new Map();
  const buttons = new Map();
  const telegram = {
    async callApi(method, { scope, commands: entries }) {
      assert.equal(method, 'setMyCommands');
      commands.set(scope.chat_id ?? scope.type, entries.map(entry => entry.command));
    },
    async setChatMenuButton({ chat_id, menu_button }) { buttons.set(chat_id, menu_button.type); }
  };
  await syncCommandMenus(telegram, new Set(['10']), {
    10: { active: true }, 20: { active: true, creditAuthorized: true }, 30: { active: false, creditAuthorized: true }, 40: {active:true,creditAuthorized:false}
  }, error => { throw error; });

  assert.deepEqual(commands.get('default'), ['start', 'ff']);
  assert.deepEqual(commands.get('all_private_chats'), ['start', 'ff']);
  assert.deepEqual(commands.get(10), ['start', 'recovery', 'ai', 'aiexit', 'topup', 'topuporders', 'addproduct', 'editproduct', 'serviceorders', 'sidebar', 'todayorders', 'inline', 'crlink', 'crhelp', 'crcheck', 'primelink', 'primelive', 'primestatus', 'ytlink', 'invreplace', 'ythelp', 'invitestatus', 'invite', 'invitecancel', 'inviteauto', 'invitetest', 'repstatus', 'pradd', 'ren', 'rep', 'prrmv', 'crlive']);
  assert.deepEqual(commands.get(20), ['start', 'payment', 'due', 'order']);
  assert.deepEqual(commands.get(30), ['start', 'ff']);
  assert.deepEqual(commands.get(40), ['start', 'ff']);
  assert.deepEqual([...buttons], [[10, 'commands'], [20, 'commands'], [30, 'default'], [40,'default']]);
});
