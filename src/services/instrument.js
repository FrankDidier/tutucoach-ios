import AsyncStorage from '@react-native-async-storage/async-storage';
import {NativeModules} from 'react-native';

const KEY = 'tutu_instrument';
const Ear = NativeModules.TutuRecorder || null;

export const INSTRUMENTS = [
  {id: 'piano', name: '钢琴'},
  {id: 'violin', name: '小提琴'},
  {id: 'guzheng', name: '古筝'},
  {id: 'erhu', name: '二胡'},
  {id: 'vocal', name: '声乐'},
];

let cached = 'piano';

export function currentInstrument() {
  return cached || 'piano';
}

export function instrumentName(id) {
  const hit = INSTRUMENTS.find(x => x.id === (id || cached));
  return hit ? hit.name : '钢琴';
}

// 钢琴、古筝「弹」；声乐「唱」；小提琴、二胡「拉」。模型写出来的话也跟着乐器改。
const PLAY = /弹(?![性簧幕跳力片珠窗道药头])/g;
const swapPlay = (t, verb) =>
  t.replace(PLAY, (m, at, all) => (at > 0 && '子炮导反回'.includes(all[at - 1]) ? m : verb));

export function instrumentWords(text, id) {
  const inst = id || cached;
  let t = String(text || '');
  if (!t) return t;
  if (inst === 'vocal') {
    t = t
      .replace(/弹钢琴/g, '唱歌')
      .replace(/弹琴/g, '唱歌')
      .replace(/练琴/g, '练歌')
      .replace(/琴键/g, '嗓子')
      .replace(/琴凳/g, '谱架');
    return swapPlay(t, '唱');
  }
  if (inst === 'violin' || inst === 'erhu') {
    const name = inst === 'erhu' ? '二胡' : '小提琴';
    t = t
      .replace(/弹钢琴/g, '拉' + name)
      .replace(/弹琴/g, '拉琴')
      .replace(/琴键/g, '琴弦');
    return swapPlay(t, '拉');
  }
  return t;
}

function pushNativeInstrument(id) {
  if (Ear && typeof Ear.setInstrument === 'function') {
    try {
      Ear.setInstrument(id);
    } catch (e) {}
  }
}

export async function loadInstrument() {
  try {
    const v = await AsyncStorage.getItem(KEY);
    if (v && INSTRUMENTS.some(x => x.id === v)) cached = v;
  } catch (e) {}
  pushNativeInstrument(cached);
  return cached;
}

export async function setInstrument(id) {
  const hit = INSTRUMENTS.find(x => x.id === id);
  cached = hit ? hit.id : 'piano';
  try {
    await AsyncStorage.setItem(KEY, cached);
  } catch (e) {}
  pushNativeInstrument(cached);
  return cached;
}
