// 教师端口令登录弹窗 —— 对应安卓 TeacherGate。
// 进入教师端前调用：已存口令有效则直接放行；否则弹出输入框校验。
import {Alert, Platform} from 'react-native';
import {authMessage, hasValidToken, isOrgTeacher, verifyAndSaveToken} from './coachAdmin';

let androidPromptImpl = null;

/** RN root can register a modal-based prompt for Android. */
export function registerAndroidTeacherPrompt(fn) {
  androidPromptImpl = typeof fn === 'function' ? fn : null;
}

function promptOnce() {
  return new Promise(resolve => {
    // iOS + Android share TeacherPassModal for 1:1 (Alert.prompt differs visually).
    if (androidPromptImpl) {
      androidPromptImpl({
        onCancel: () => resolve(null),
        onSubmit: async token => {
          const t = (token || '').trim();
          if (!t) {
            resolve(false);
            return;
          }
          const ok = await verifyAndSaveToken(t);
          resolve(ok);
        },
      });
      return;
    }
    if (Platform.OS === 'ios' && Alert.prompt) {
      Alert.prompt(
        '教师登录',
        '请输入教师管理口令',
        [
          {text: '取消', style: 'cancel', onPress: () => resolve(null)},
          {
            text: '登录',
            onPress: async value => {
              const token = (value || '').trim();
              if (!token) {
                resolve(false);
                return;
              }
              const ok = await verifyAndSaveToken(token);
              resolve(ok);
            },
          },
        ],
        'secure-text',
      );
      return;
    }
    Alert.alert('教师登录', '请输入教师管理口令后重试。');
    resolve(null);
  });
}

/**
 * 确保教师身份已解锁。返回 true=可进入；false/null=未通过（调用方应返回上一页）。
 */
export async function ensureTeacherUnlocked({org = false, entry = false} = {}) {
  // 「教师端」入口：加入了单位的老师只能从单位端进来。
  // 已经进来以后的页面只核对口令，单位老师照常使用。
  if (entry && !org && (await isOrgTeacher())) {
    Alert.alert('你已加入单位', '请从「我的 › 单位端」进入。');
    return false;
  }
  if (await hasValidToken()) return true;
  if (org) {
    Alert.alert('暂时进不去', '请检查网络后重试，或联系单位管理者。');
    return false;
  }
  for (let i = 0; i < 3; i++) {
    const r = await promptOnce();
    if (r === null) return false;
    if (r === true) return true;
    const why = authMessage();
    Alert.alert(why ? '还不能进入' : '口令不正确', why || '请重新输入教师管理口令。');
  }
  return false;
}

export default {ensureTeacherUnlocked, registerAndroidTeacherPrompt};
