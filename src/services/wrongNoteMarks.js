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

// 乱弹一通时一遍能听出几十个错音，都要留在谱上。
const KEEP = 80;

// 读-改-写要排队：同一拍里 ear_marks 和 ear_wrong 一起到，不能互相覆盖；清空也排在里面，
// 不然认真听开始时的清空会和紧跟着的标红抢先后。
let queue = Promise.resolve();

export function marksSettled() {
  return queue;
}

// 速度、节奏不对的地方：一行一块橙色框，和红色错音分开存。
const TEMPO_KEY = (studentId, piece) => `tempo_spots:${studentId || ''}|${piece || ''}`;

const validSpot = s =>
  s &&
  num(s.page) >= 0 &&
  num(s.x) >= 0 &&
  num(s.y) >= 0 &&
  num(s.x1) > num(s.x) &&
  num(s.y1) > num(s.y) &&
  num(s.x1) <= 1 &&
  num(s.y1) <= 1;

export async function loadTempoSpots(studentId, piece) {
  try {
    const arr = JSON.parse((await AsyncStorage.getItem(TEMPO_KEY(studentId, piece))) || '[]');
    return Array.isArray(arr) ? arr.filter(validSpot) : [];
  } catch (e) {
    return [];
  }
}

export function saveTempoSpots(studentId, piece, spots) {
  const list = (Array.isArray(spots) ? spots : []).filter(validSpot).slice(0, 24);
  queue = queue
    .then(() => AsyncStorage.setItem(TEMPO_KEY(studentId, piece), JSON.stringify(list)))
    .catch(() => {});
  return queue;
}

export function clearWrongMarks(studentId, piece) {
  queue = queue
    .then(() => AsyncStorage.multiRemove([KEY(studentId, piece), TEMPO_KEY(studentId, piece)]))
    .catch(() => {});
  return queue;
}

function toMark(earWrong) {
  if (!earWrong || typeof earWrong !== 'object') return null;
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
  return valid(mark) ? mark : null;
}

export function addWrongMarks(studentId, piece, list) {
  const marks = (Array.isArray(list) ? list : []).map(toMark).filter(Boolean);
  if (!marks.length) return queue;
  queue = queue.then(async () => {
    let next = await loadWrongMarks(studentId, piece);
    for (const mark of marks) {
      const near = m =>
        m.page === mark.page &&
        Math.abs(m.x - mark.x) < mark.rw &&
        Math.abs(m.y - mark.y) < mark.rh;
      next = next.filter(m => !near(m));
      next.push(mark);
    }
    while (next.length > KEEP) next.shift();
    try {
      await AsyncStorage.setItem(KEY(studentId, piece), JSON.stringify(next));
    } catch (e) {}
  }).catch(() => {});
  return queue;
}

export function addWrongMark(studentId, piece, earWrong) {
  return addWrongMarks(studentId, piece, [earWrong]);
}
