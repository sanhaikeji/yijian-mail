/**
 * Regression: sidebar counts and visible list use the same account scope.
 * Run: node scripts/verify-mail-list-filter.mjs
 */
const failures = [];
function assert(cond, msg) {
  if (!cond) failures.push(msg);
}

function mailInViewAccount(mail, viewAccountId) {
  const id = viewAccountId;
  if (!id || id === 'all') return true;
  if ((mail.accountId || '') === id) return true;
  return String(mail.id || '').indexOf(id + '|') === 0;
}

function countForFolder(mails, viewAccountId, folderId) {
  const src = mails.filter(m => mailInViewAccount(m, viewAccountId));
  if (folderId === 'starred') {
    return src.filter(m => m.starred && m.folder !== 'trash' && m.folder !== 'spam').length;
  }
  return src.filter(m => m.folder === folderId).length;
}

function visibleInbox(mails, viewAccountId) {
  let list = mails.filter(m => m.folder === 'inbox');
  if (viewAccountId && viewAccountId !== 'all') {
    list = list.filter(m => mailInViewAccount(m, viewAccountId));
  }
  return list;
}

const acct = 'acc-qq-1';
const mails = [
  { id: 'inbox:1', folder: 'inbox', accountId: '', subject: 'legacy no accountId' },
  { id: `${acct}|inbox:2`, folder: 'inbox', accountId: acct, subject: 'prefixed id' },
  { id: `${acct}|sent:1`, folder: 'sent', accountId: acct, subject: 'sent' },
];

const legacyOnly = [
  { id: 'inbox:1', folder: 'inbox', accountId: '', subject: 'sync without accountId field' },
];
assert(
  visibleInbox(legacyOnly, acct).length === 0,
  'strict account filter hides mails without accountId (rc.7 bug trigger)',
);
assert(
  visibleInbox(legacyOnly, 'all').length === 1,
  'single-account UI must use view=all so legacy mails appear',
);
assert(
  visibleInbox(mails, 'all').length === 2,
  'all view shows every inbox mail',
);
assert(
  visibleInbox(mails, acct).length === 1,
  'multi-account filter keeps only matching ids',
);
assert(
  countForFolder(mails, 'all', 'inbox') === visibleInbox(mails, 'all').length,
  'sidebar inbox count matches list under all view',
);
assert(
  countForFolder(mails, acct, 'inbox') === visibleInbox(mails, acct).length,
  'sidebar inbox count matches list under account view',
);

if (failures.length) {
  console.error('FAIL');
  failures.forEach(f => console.error(' -', f));
  process.exit(1);
}
console.log('OK: mail list filter regression (' + failures.length + ' failures)');