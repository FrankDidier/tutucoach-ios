import AsyncStorage from '@react-native-async-storage/async-storage';

// 听出来的错音：谱上那一个符头的位置（页、x、y，按整页图片的比例）。只存有确切位置的，
// 老版本按段落估出来的落点（会圈到调号、空白处）一律不要。
const KEY = (studentId, piece) =>
  `wrong_note_marks:${studentId || ''}|${piece || ''}`;

const num = v => {
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
};

function valid(m) {
  return (
    m &&
    m.v === 2 &&
    num(m.page) >= 0 &&
    num(m.x) > 0 &&
    num(m.x) < 1 &&
    num(m.y) > 0 &&
    num(m.y) < 1
  );
}

export async function loadWrongMarks(studentId, piece) {
  try {
    const raw = await AsyncStorage.getItem(KEY(studentId, piece));
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter(valid) : [];
  } catch (e) {
    return [];
  }
}

export async function clearWrongMarks(studentId, piece) {
  try {
    await AsyncStorage.removeItem(KEY(studentId, piece));
  } catch (e) {}
}

export async function addWrongMark(studentId, piece, earWrong) {
  if (!earWrong || typeof earWrong !== 'object') return;
  const mark = {
    v: 2,
    page: num(earWrong.page),
    x: num(earWrong.x),
    y: num(earWrong.y),
    rw: Math.min(0.05, Math.max(0.004, num(earWrong.rw) || 0.012)),
    rh: Math.min(0.04, Math.max(0.003, num(earWrong.rh) || 0.009)),
    name: String(earWrong.name || ''),
    at: Date.now(),
  };
  if (!valid(mark)) return;
  const all = await loadWrongMarks(studentId, piece);
  const near = m =>
    m.page === mark.page &&
    Math.abs(m.x - mark.x) < mark.rw &&
    Math.abs(m.y - mark.y) < mark.rh;
  const next = all.filter(m => !near(m));
  next.push(mark);
  while (next.length > 24) next.shift();
  try {
    await AsyncStorage.setItem(KEY(studentId, piece), JSON.stringify(next));
  } catch (e) {}
}
