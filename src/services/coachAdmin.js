// 教师端「AI 分身」管理 —— 对应安卓 CoachAdminClient。
// 写操作（保存人设 / 上传头像 / 声音复刻）都要带管理口令 X-Admin-Token。
// 口令由教师在「教师登录」弹窗输入，校验通过后存本地，后续自动附带。
import {BASE_URL} from './config';
import {getItem, setItem} from './storage';
import {getJson, postJson, postForm} from './api';
import {getDeviceId} from './device';

const K_TOKEN = 'admin_token';
const K_ROLE = 'admin_role'; // 'admin' | 'teacher'
const K_COACH = 'admin_coach_id'; // teacher 绑定的分身 id
const K_VIA = 'admin_via'; // 'org' = 这个口令是单位发的，只能从「单位端」进
let cachedToken = null;
let cachedRole = null;
let cachedCoachId = null;

export async function getAdminToken() {
  if (cachedToken != null) return cachedToken;
  cachedToken = (await getItem(K_TOKEN)) || '';
  return cachedToken;
}

export async function setAdminToken(token) {
  cachedToken = token || '';
  await setItem(K_TOKEN, cachedToken);
}

export async function clearAdminToken() {
  cachedToken = '';
  cachedRole = '';
  cachedCoachId = '';
  await setItem(K_TOKEN, '');
  await setItem(K_ROLE, '');
  await setItem(K_COACH, '');
  await setItem(K_VIA, '');
}

/** 单位批准后发下来的口令：存成教师口令，教师端各页面照常能用。 */
export async function adoptOrgToken(token) {
  await setAdminToken(token);
  await applyAuth({role: 'teacher', coachId: ''});
  await setItem(K_VIA, 'org');
}

export async function isOrgTeacher() {
  return (await getItem(K_VIA)) === 'org' && !!(await getAdminToken());
}

// 记录 admin_check 返回的身份（方案A）：admin=全权；teacher=只能编辑 coachId。
async function applyAuth(r) {
  cachedRole = (r && r.role) || 'admin';
  cachedCoachId = (r && r.coachId) || '';
  await setItem(K_ROLE, cachedRole);
  await setItem(K_COACH, cachedCoachId);
}

/** 当前登录身份：{role:'admin'|'teacher', coachId, coachName}。 */
export async function getAuthInfo() {
  if (cachedRole == null) cachedRole = (await getItem(K_ROLE)) || 'admin';
  if (cachedCoachId == null) cachedCoachId = (await getItem(K_COACH)) || '';
  return {role: cachedRole || 'admin', coachId: cachedCoachId || ''};
}

async function authHeader() {
  const t = await getAdminToken();
  return t ? {'X-Admin-Token': t} : {};
}

// 上一次口令没通过的原因，给弹窗用（「你已加入单位，请从单位端进入」之类）。
let lastAuthMessage = '';
export const authMessage = () => lastAuthMessage;

/** 用候选口令调用 admin_check；成功则记住口令。带上自己的账号，服务器顺便查单位、停用。 */
export async function verifyAndSaveToken(token) {
  lastAuthMessage = '';
  try {
    const r = await getJson('/api/coach/admin_check', {teacher_id: getDeviceId()}, {
      'X-Admin-Token': token,
    });
    if (r && r.ok) {
      await setAdminToken(token);
      await applyAuth(r);
      await setItem(K_VIA, '');
      return true;
    }
    lastAuthMessage = (r && r.message) || '';
  } catch (e) {
    lastAuthMessage = '网络不太好，口令还没验证成功，请再试一次。';
  }
  return false;
}

/** 已存口令是否仍有效（进入教师端时校验），同时刷新身份。 */
export async function hasValidToken() {
  const t = await getAdminToken();
  if (!t) return false;
  try {
    const r = await getJson(
      '/api/coach/admin_check',
      {teacher_id: getDeviceId()},
      {'X-Admin-Token': t},
    );
    if (r && r.ok) {
      await applyAuth(r);
      return true;
    }
    return false;
  } catch (e) {
    return false;
  }
}

/** 当前口令是否为「管理员」（可编辑全部角色、免审核）。 */
export async function isAdminRole() {
  const {role} = await getAuthInfo();
  return role === 'admin';
}

/**
 * 拉取可编辑的角色列表。
 *  · 管理员：拉「全部」角色（含内置/他人/待审核），可编辑任意角色。
 *  · 老师：只拉「自己名下」角色（含待审核/被驳回）。
 */
export async function listAllCoaches() {
  try {
    if (await isAdminRole()) {
      return await getJson('/api/coach/list', {all: 1});
    }
    return await getJson('/api/coach/list', {owner: getDeviceId()});
  } catch (e) {
    return {ok: false};
  }
}

/**
 * 新建/更新一个 AI 分身（#1 归属+审核）。
 * coach: {id?, name, systemPrompt, greeting, visibility?, instrument?, ...}。
 * App 端一律带 ownerId=本设备id：新建/修改都会进入「待管理员审核」，审核通过后学生端才生效。
 */
export async function saveCoach(coach) {
  // 管理员：不带 ownerId → 走后台直改路径（可改任意角色、免审核）。
  // 老师：带 ownerId → 归属 + 待审核。
  const admin = await isAdminRole();
  const payload = admin ? {...coach} : {...coach, ownerId: getDeviceId()};
  // 显式带上 instrument（可为空=全乐器），避免被调用方漏传时服务端无法更新。
  if (!('instrument' in payload)) payload.instrument = '';
  return postJson('/api/coach/save', payload, await authHeader());
}

/** 删除自定义分身（内置不可删）。 */
export async function deleteCoach(id) {
  return postJson('/api/coach/delete', {id}, await authHeader());
}

/** 把相对头像地址补全为可显示的绝对 URL。 */
export function absAvatarUrl(rel) {
  if (!rel) return null;
  return rel.startsWith('http') ? rel : BASE_URL + rel;
}

/** 给某个分身上传头像（本地图片 uri）。 */
export async function uploadAvatar(coachId, uri, mime = 'image/jpeg') {
  const fd = new FormData();
  fd.append('id', coachId);
  fd.append('file', {uri, type: mime, name: 'avatar.jpg'});
  return postForm('/api/coach/upload_avatar', fd, await authHeader());
}

/** 上传一段本人录音。老师端 → 提交审核；管理员 → 立即生成。
 * 优先用 base64 走 JSON；没有 base64 时回退 multipart。 */
export async function cloneVoice(coachId, uri, mime = 'audio/mp4', base64 = '') {
  const {getDeviceId} = require('./device');
  const ownerId = getDeviceId();
  if (base64) {
    return postJson(
      '/api/coach/clone_voice',
      {id: coachId, audioBase64: base64, ownerId},
      await authHeader(),
      120000,
    );
  }
  const fd = new FormData();
  fd.append('id', coachId);
  fd.append('ownerId', ownerId || '');
  fd.append('file', {uri, type: mime, name: 'voice.m4a'});
  return postForm('/api/coach/clone_voice', fd, await authHeader());
}

export default {
  getAdminToken,
  setAdminToken,
  clearAdminToken,
  getAuthInfo,
  verifyAndSaveToken,
  hasValidToken,
  isAdminRole,
  listAllCoaches,
  saveCoach,
  deleteCoach,
  absAvatarUrl,
  uploadAvatar,
  cloneVoice,
};
