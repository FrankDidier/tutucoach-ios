// 声乐、小提琴、二胡唱错/拉错时，角色说完「听我唱一遍」后把正确的音唱给他听。
// 声音由服务器生成（/api/companion/sing.wav?m=65），这里只负责等角色说完再放。
// 不改音频会话类型：陪练时麦在听，换成 Playback 会把麦关掉。
import {BASE_URL} from './config';
import {isSpeaking} from './voice';

let Sound = null;
let current = null;

function lib() {
  if (Sound) return Sound;
  try {
    Sound = require('react-native-sound');
  } catch (e) {
    Sound = null;
  }
  return Sound;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

export function singUrl(earWrong) {
  const u = earWrong && typeof earWrong.sing_url === 'string' ? earWrong.sing_url : '';
  if (!u) return '';
  return /^https?:/.test(u) ? u : BASE_URL + u;
}

// 等角色把话说完：先等声音开始（要从网上拉），再等它停。拿不到状态就按字数估。
async function waitSpeech(text, isStopped) {
  const t0 = Date.now();
  const guess = t0 + Math.min(12000, Math.max(1800, String(text || '').length * 200));
  let started = false;
  while (!isStopped() && Date.now() < t0 + 15000) {
    const busy = await isSpeaking();
    if (busy) {
      started = true;
    } else if (started) {
      break;
    } else if (Date.now() > t0 + 4000) {
      // 一直没听到在说（没有原生状态）：按字数估完就唱。
      while (!isStopped() && Date.now() < guess) await sleep(250);
      break;
    }
    await sleep(250);
  }
  await sleep(350);
}

export async function singAfter(text, earWrong, {isStopped = () => false, onStart} = {}) {
  const url = singUrl(earWrong);
  const S = lib();
  if (!url || !S) return false;
  await waitSpeech(text, isStopped);
  if (isStopped()) return false;
  return new Promise(resolve => {
    try {
      if (current) {
        try {
          current.stop();
          current.release();
        } catch (e) {}
        current = null;
      }
      const s = new S(url, null, err => {
        if (err || isStopped()) {
          try {
            s.release();
          } catch (e) {}
          resolve(false);
          return;
        }
        current = s;
        if (onStart) onStart(Math.round((s.getDuration() || 1.5) * 1000));
        s.setVolume(1.0);
        s.play(() => {
          try {
            s.release();
          } catch (e) {}
          if (current === s) current = null;
          resolve(true);
        });
      });
    } catch (e) {
      resolve(false);
    }
  });
}

export function stopSing() {
  if (!current) return;
  try {
    current.stop();
    current.release();
  } catch (e) {}
  current = null;
}
