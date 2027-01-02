// 单位端：管理者 / 教师 / 学生。规则都在服务端，这里只负责带口令、记住身份。
import {getJson, postJson} from './api';
import {getDeviceId} from './device';
import {getItem, setItem} from './storage';
import {adoptOrgToken, clearAdminToken, isOrgTeacher} from './coachAdmin';

const K_MANAGER = 'org_manager_token';
const K_CLAIM = 'org_claim';

async function managerHeader() {
  const t = await getItem(K_MANAGER);
  return t ? {'X-Admin-Token': t} : {};
}

// 这台手机的凭据：老师口令只发给当初提交申请的这台，别人知道 ID 也领不走。
async function claimOf() {
  let c = await getItem(K_CLAIM);
  if (!c || c.length < 16) {
    c = '';
    while (c.length < 32) c += Math.random().toString(36).slice(2);
    c = c.slice(0, 32);
    await setItem(K_CLAIM, c);
  }
  return c;
}

const offline = () => ({ok: false, error: 'network', message: '网络不太好，请再试一次。'});

async function safe(run) {
  try {
    return (await run()) || offline();
  } catch (e) {
    return offline();
  }
}

// 收到老师口令就存好；被移出、停用、等批准时，把单位发的口令清掉。
async function settle(r) {
  if (!r || !r.ok) return r;
  if (r.role === 'teacher' && r.status === 'active' && r.token) await adoptOrgToken(r.token);
  else if (!(r.role === 'teacher' && r.status === 'active') && (await isOrgTeacher())) await clearAdminToken();
  return r;
}

/** 我在哪个单位、什么身份、批准了没有。 */
export async function fetchOrgMe() {
  const claim = await claimOf();
  const head = await managerHeader();
  return safe(async () => {
    const r = await getJson('/api/org/me', {user_id: getDeviceId(), claim}, head);
    // 管理者口令换掉了：清掉旧的，回到选身份那一页。
    if (r && r.ok && head['X-Admin-Token'] && r.role !== 'manager') await setItem(K_MANAGER, '');
    // 管理者不一定也是老师，别动他的教师口令。
    return r && r.role === 'manager' ? r : settle(r);
  });
}

export async function loginManager(token) {
  const t = String(token || '').trim().toUpperCase();
  return safe(async () => {
    const r = await postJson('/api/org/login', {token: t});
    if (r && r.ok) await setItem(K_MANAGER, t);
    return r;
  });
}

export const logoutManager = () => setItem(K_MANAGER, '');

export const lookupOrg = code =>
  safe(() => getJson('/api/org/lookup', {code: String(code || '').trim().toUpperCase()}));

export async function joinOrg({code, role, name, teacher}) {
  const claim = await claimOf();
  return safe(async () =>
    settle(
      await postJson('/api/org/join', {
        code: String(code || '').trim().toUpperCase(),
        role,
        name: String(name || '').trim(),
        teacher,
        claim,
        user_id: getDeviceId(),
      }),
    ),
  );
}

const manage = (path, body) => safe(async () => postJson(path, body, await managerHeader()));

export const fetchOrgTeachers = () =>
  safe(async () => getJson('/api/org/teachers', null, await managerHeader()));
export const fetchOrgWallet = () =>
  safe(async () => getJson('/api/org/wallet', null, await managerHeader()));
export const addOrgTeacher = (userId, name) => manage('/api/org/teacher_add', {user_id: userId, name});
export const confirmOrgTeacher = (id, ok) => manage('/api/org/teacher_confirm', {id, ok});
export const removeOrgTeacher = id => manage('/api/org/teacher_remove', {id});
/** share 0~70；带 id 只改这一位；share=null 恢复成全单位的分法。 */
export const setOrgSplit = (share, id) => manage('/api/org/split', id ? {id, share} : {share});
export const orgCashout = amount => manage('/api/org/cashout', {amount});
