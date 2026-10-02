'use strict';

/**
 * Staff roles.
 *
 *   owner      владелец      everything + grants/revokes «руководитель»
 *   lead       руководитель  everything (isAdmin) except the lead role
 *   admin      админ         moderator rights + grants/revokes «модератор»
 *   moderator  модератор     support inbox, reports, deleting posts/comments
 *
 * `user.isAdmin` keeps meaning "full access" across the codebase, so it is
 * true for owners and leads only; admins and moderators get the narrower
 * permissions below, checked with `can()`.
 */
const config = require('./config');
const db = require('./db');
const helpers = require('./helpers');
const log = require('./log');

const RANK = { moderator: 1, admin: 2, lead: 3, owner: 4 };
const ROLES = Object.keys(RANK);
const ROLE_NAMES = { moderator: 'Модератор', admin: 'Админ', lead: 'Руководитель', owner: 'Владелец' };

// Minimum rank for each permission.
const PERMS = {
  support: 1,
  reports: 1,
  posts: 1,
  'roles.moderator': 2,
  full: 3,
  topups: 3,
  'roles.admin': 3,
  'roles.lead': 4,
};

const rankOf = (u) => (u && RANK[u.role]) || 0;
const can = (u, perm) => rankOf(u) >= (PERMS[perm] || Infinity);
const isStaff = (u) => rankOf(u) > 0;

/** Roles `actor` may hand out (and take away). */
function assignable(actor) {
  const r = rankOf(actor);
  if (r >= RANK.owner) return ['lead', 'admin', 'moderator'];
  if (r >= RANK.lead) return ['admin', 'moderator'];
  if (r >= RANK.admin) return ['moderator'];
  return [];
}

/** Null when allowed, otherwise the reason. `role` '' removes the role. */
function checkSetRole(actor, target, role) {
  if (!actor || !target) return 'Пользователь не найден';
  if (role && !ROLES.includes(role)) return 'Неизвестная роль';
  if (role === 'owner') return 'Роль владельца не выдаётся';
  if (helpers.normHandle(actor.login) === helpers.normHandle(target.login)) return 'Свою роль менять нельзя';
  const list = assignable(actor);
  if (!list.length) return 'Недостаточно прав';
  if (rankOf(target) >= rankOf(actor)) return 'Нельзя менять роль сотрудника вашего уровня или выше';
  if (target.role && !list.includes(target.role)) return 'Эту роль может снять только старший сотрудник';
  if (role && !list.includes(role)) return 'Вы не можете выдать эту роль';
  return null;
}

function syncFlags(u) {
  if (!u) return;
  if (u.role && !RANK[u.role]) delete u.role;
  u.isAdmin = rankOf(u) >= RANK.lead;
}

function setRole(target, role) {
  if (role) target.role = role;
  else delete target.role;
  syncFlags(target);
}

/**
 * Start-up: the owners from OWNER_LOGINS, existing full admins become leads,
 * and isAdmin is brought in line with the role for everyone.
 */
function applyAtBoot() {
  const doc = db.get();
  const owners = new Set(config.staff.ownerLogins);
  let changed = false;
  for (const u of doc.users) {
    const before = `${u.role || ''}|${!!u.isAdmin}`;
    if (owners.has(helpers.normHandle(u.login))) u.role = 'owner';
    else if (u.role === 'owner') delete u.role; // only the configured owners
    else if (u.isAdmin && !u.role) u.role = 'lead';
    syncFlags(u);
    if (`${u.role || ''}|${!!u.isAdmin}` !== before) changed = true;
  }
  if (changed) {
    db.save();
    log.info(`roles: owners=${[...owners].join(',')}`);
  }
}

module.exports = {
  RANK, ROLES, ROLE_NAMES, PERMS,
  rankOf, can, isStaff, assignable, checkSetRole, setRole, syncFlags, applyAtBoot,
};
