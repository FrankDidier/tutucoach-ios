import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = (studentId, piece) =>
  `wrong_note_marks:${studentId || ''}|${piece || ''}`;

const NAMES = ['C', '升C', 'D', '升D', 'E', 'F', '升F', 'G', '升G', 'A', '升A', 'B'];

function noteName(midi) {
  // null/undefined 在 JS 里 Number(null)===0，会误显示成「C」。
  if (midi == null || midi === '') return '';
  const m = Number(midi);
  if (!Number.isFinite(m) || m < 12) return '';
  return NAMES[((m % 12) + 12) % 12];
}

export async function loadWrongMarks(studentId, piece) {
  try {
    const raw = await AsyncStorage.getItem(KEY(studentId, piece));
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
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
  const kind = String(earWrong.kind || '');
  if (kind !== 'note' && kind !== 'octave') return;
  const scoreIndex = Number(earWrong.score_index);
  if (!Number.isFinite(scoreIndex) || scoreIndex < 0) return;
  const mark = {
    section_index: Number(earWrong.section_index) || 0,
    score_index: scoreIndex,
    section_len: Math.max(0, Number(earWrong.section_len) || 0),
    expected: noteName(earWrong.expected),
    played: noteName(earWrong.played),
  };
  const all = await loadWrongMarks(studentId, piece);
  const next = all.filter(
    m =>
      !(
        Number(m.section_index) === mark.section_index &&
        Number(m.score_index) === mark.score_index
      ),
  );
  next.push(mark);
  while (next.length > 24) next.shift();
  try {
    await AsyncStorage.setItem(KEY(studentId, piece), JSON.stringify(next));
  } catch (e) {}
}
