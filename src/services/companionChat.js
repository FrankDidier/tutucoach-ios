// 陪练模式网络客户端 —— 对应安卓 CompanionChatClient。
// - chat(): 学生与 AI 分身多轮对话 / AI 主动陪聊（POST /api/coach/chat）
// - fetchReminders(): 拉取老师为该学生设置的重点（含按曲目分组）（GET /api/coach/reminders）
import {postJson, getJson} from './api';

/**
 * 多轮对话 / 主动陪聊。
 * @param {string} coachId 角色 id
 * @param {string} studentName 学生昵称
 * @param {Array<{role:string,content:string}>} history 已发生的对话
 * @param {'chat'|'proactive'} mode chat=学生对话（回复可含括号旁白，不朗读）；proactive=AI 主动说一句（会朗读，服务端已去括号）
 * @param {string} [topic] proactive 时可围绕的重点（某条重要提示语 / 曲目重点）
 * @returns {Promise<{ok:boolean,text:string}>}
 */
export async function chat(
  coachId,
  studentName,
  history,
  mode = 'chat',
  topic = '',
  situation = '',
  studentId = '',
  points = [],
  practice = null,
  extra = null,
) {
  try {
    const body = {
      coach_id: coachId || '',
      student_name: studentName || '',
      messages: Array.isArray(history) ? history : [],
      ...(extra || {}),
    };
    if (studentId) body.student_id = studentId;
    if (Array.isArray(points) && points.length) body.points = points;
    if (practice) body.practice = practice;
    if (mode) body.mode = mode;
    if (topic) body.topic = topic;
    if (situation) body.situation = situation;
    const resp = await postJson('/api/coach/chat', body);
    const text = (resp && resp.text) || '';
    return {ok: !!text, text};
  } catch (e) {
    return {ok: false, text: ''};
  }
}

/**
 * 拉取重点提示（含按曲目分组）。teacherId 可为空（取该生最新的一组）。
 * @returns {Promise<{ok:boolean, reminders:string[], pieces:Array<{name:string,lines:string[]}>, freqSec:number}>}
 */
export async function fetchReminders(studentId, teacherId) {
  // ok=false 是没加载出来，不是「没有曲目」：页面不能拿这份空的去保存。
  const out = {ok: false, reminders: [], pieces: [], freqSec: 45};
  try {
    const params = {student_id: studentId || ''};
    if (teacherId) params.teacher_id = teacherId;
    const resp = await getJson('/api/coach/reminders', params);
    if (resp && resp.ok !== false) {
      out.ok = true;
      if (typeof resp.freqSec === 'number') out.freqSec = Math.max(10, resp.freqSec);
      if (Array.isArray(resp.reminders)) {
        out.reminders = resp.reminders
          .map(s => String(s || '').trim())
          .filter(Boolean);
      }
      if (Array.isArray(resp.pieces)) {
        out.pieces = resp.pieces
          .filter(p => p && p.name)
          .map(p => ({
            name: String(p.name).trim(),
            lines: (Array.isArray(p.lines) ? p.lines : [])
              .map(s => String(s || '').trim())
              .filter(Boolean),
          }))
          .filter(p => p.name);
      }
    }
  } catch (e) {}
  return out;
}

/**
 * #4 曲目解读 + 教案：输入曲目名 + 作曲家，AI 生成解读与教案（约需 1 分钟）。
 * @param {string} piece 曲目名
 * @param {string} composer 作曲家（可空）
 * @param {string} [existingFocus] 该曲目已设置的陪练重点（可空；带上则教案会据此调整呼应）
 * @returns {Promise<{ok:boolean,text:string}>}
 */
export async function generateLessonPlan(
  piece,
  composer,
  existingFocus = '',
  category = 'general',
  instrument = '',
  requirement = '',
) {
  // 服务端生成 8 板块教案可能需 120~180s（含续写）；客户端给足 180s，失败自动重试一次。
  const body = {piece: piece || '', composer: composer || ''};
  if (requirement) body.requirement = requirement;
  if (existingFocus) body.existing_focus = existingFocus;
  if (category) body.category = category;
  if (instrument) body.instrument = instrument;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const resp = await postJson('/api/coach/lesson_plan', body, null, 180000);
      if (resp && resp.ok && resp.text) {
        return {ok: true, text: resp.text};
      }
    } catch (e) {
      if (attempt === 1) return {ok: false, text: ''};
    }
  }
  return {ok: false, text: ''};
}

/**
 * 教案页点某个板块 → AI 展开更详细讲解。
 * @param {string} piece 曲目名
 * @param {string} composer 作曲家（可空）
 * @param {string} section 板块标题（如「4、主要技术难点」）
 * @param {string} [sectionContent] 该板块已生成的原文（带上让展开更贴题）
 * @param {string} [category] 教学场景
 * @returns {Promise<{ok:boolean,text:string}>}
 */
export async function generateLessonSection(
  piece,
  composer,
  section,
  sectionContent = '',
  category = 'general',
  instrument = '',
  requirement = '',
) {
  try {
    const body = {piece: piece || '', composer: composer || '', section: section || ''};
    if (sectionContent) body.section_content = sectionContent;
    if (requirement) body.requirement = requirement;
    if (category) body.category = category;
    if (instrument) body.instrument = instrument;
    const resp = await postJson('/api/coach/lesson_plan/section', body, null, 90000);
    return {ok: !!(resp && resp.ok && resp.text), text: (resp && resp.text) || ''};
  } catch (e) {
    return {ok: false, text: ''};
  }
}

/**
 * 教案模式·曲目推荐：按学生程度 / 生理年龄 / 学琴时长 + 场景，推荐曲目。
 * 分三个方向：偏重技术 / 偏重乐感 / 冷门。
 * @returns {Promise<{ok:boolean, technique:Array, musicality:Array, niche:Array, raw?:string}>}
 */
export async function recommendPieces(
  level,
  age,
  years,
  category = 'general',
  avoid = [],
  instrument = '',
  requirement = '',
) {
  try {
    const body = {
      level: level || '',
      age: age || '',
      years: years || '',
      category: category || 'general',
      avoid: Array.isArray(avoid) ? avoid.filter(Boolean).slice(0, 40) : [],
    };
    if (instrument) body.instrument = instrument;
    if (requirement) body.requirement = requirement;
    const resp = await postJson('/api/coach/recommend_pieces', body, null, 100000);
    if (!resp || !resp.ok) return {ok: false};
    const norm = a =>
      (Array.isArray(a) ? a : [])
        .filter(x => x && x.name)
        .map(x => ({
          name: String(x.name || '').trim(),
          composer: String(x.composer || '').trim(),
          reason: String(x.reason || '').trim(),
        }));
    return {
      ok: true,
      technique: norm(resp.technique),
      musicality: norm(resp.musicality),
      niche: norm(resp.niche),
      raw: resp.raw || '',
    };
  } catch (e) {
    return {ok: false};
  }
}

const cleanPieces = pieces =>
  (Array.isArray(pieces) ? pieces : [])
    .filter(p => p && p.name && p.name.trim())
    .map(p => ({
      name: p.name.trim(),
      lines: (Array.isArray(p.lines) ? p.lines : []).map(s => String(s || '').trim()).filter(Boolean),
    }));

/**
 * 老师端保存某学生的「按曲目分组」重点 + 播报频率。
 * base 是打开页面时看到的那份：另一台手机同时改过的，服务端据此两边都留下。
 * @returns {Promise<{ok:boolean, pieces:Array, freqSec:number}>} pieces 是合并后的清单
 */
export async function savePieces(teacherId, studentId, studentName, pieces, freqSec, base) {
  try {
    const resp = await postJson('/api/coach/reminders/save', {
      teacher_id: teacherId || '',
      student_id: studentId || '',
      student_name: studentName || '',
      pieces: cleanPieces(pieces),
      freq_sec: Math.max(10, Math.min(600, freqSec || 45)),
      ...(base ? {base_pieces: cleanPieces(base.pieces), base_freq: base.freq} : {}),
    });
    if (!resp || !resp.ok) return {ok: false};
    return {
      ok: true,
      pieces: Array.isArray(resp.pieces) ? cleanPieces(resp.pieces) : cleanPieces(pieces),
      freqSec: Number(resp.freqSec) || freqSec,
    };
  } catch (e) {
    return {ok: false};
  }
}

/** 只改备注名，不碰曲目和频率。 */
export async function saveStudentName(teacherId, studentId, name) {
  try {
    const resp = await postJson('/api/coach/reminders/save', {
      teacher_id: teacherId || '',
      student_id: studentId || '',
      student_name: name || '',
    });
    return !!(resp && resp.ok);
  } catch (e) {
    return false;
  }
}

/** 勾选清单：打开 / 勾一条 / 重新勾。返回 {current, groups, plan}。 */
export async function fetchChecklist(body) {
  try {
    const resp = await postJson('/api/companion/checklist', body || {}, null, 12000);
    return resp && resp.ok && Array.isArray(resp.groups) ? resp : null;
  } catch (e) {
    return null;
  }
}

/** 第二轮：问服务端这一轮该说什么。失败时返回空，调用方不要自己改规则。 */
export async function planCompanion(body) {
  try {
    const resp = await postJson('/api/companion/plan', body || {}, null, 8000);
    if (!resp || !resp.ok) return null;
    return resp;
  } catch (e) {
    return null;
  }
}

/** 塔罗那一句交给最强调版。失败就用牌面自带的那句。 */
export async function refineTarot(label) {
  try {
    const resp = await postJson('/api/companion/tarot', {label: label || ''}, null, 20000);
    if (!resp || !resp.ok || !resp.tarot) return null;
    return resp.tarot;
  } catch (e) {
    return null;
  }
}

/** 清除记忆：只忘掉名字、性别、年龄、爱好。返回接下来要说的那一轮（重新问名字）。 */
export async function forgetCompanionProfile(studentId, coachId = '') {
  try {
    const resp = await postJson('/api/companion/forget', {
      student_id: studentId || '',
      coach_id: coachId || '',
      roll: Math.random(),
    });
    return resp && resp.ok ? resp : null;
  } catch (e) {
    return null;
  }
}

export async function saveCompanionProfile(studentId, fields) {
  try {
    const resp = await postJson('/api/companion/profile', {
      student_id: studentId || '',
      ...(fields || {}),
    });
    return !!(resp && resp.ok);
  } catch (e) {
    return false;
  }
}

/**
 * 开始上课。studentIdOrList 可为单个 id，或 [{id,name},...] 多人课。
 * 多人时 body.students=列表，同时保留 student_id/student_name=首位（兼容旧服务端）。
 */
export async function startLesson(teacherId, studentIdOrList, studentName = '') {
  try {
    const body = {teacher_id: teacherId || ''};
    if (Array.isArray(studentIdOrList)) {
      const list = studentIdOrList
        .map(s => {
          if (!s) return null;
          if (typeof s === 'string') return {id: s, name: ''};
          const id = String(s.id || s.student_id || '').trim();
          if (!id) return null;
          return {id, name: String(s.name || s.student_name || '').trim()};
        })
        .filter(Boolean);
      body.students = list;
      body.student_id = (list[0] && list[0].id) || '';
      body.student_name = (list[0] && list[0].name) || studentName || '';
    } else {
      body.student_id = studentIdOrList || '';
      body.student_name = studentName || '';
    }
    const resp = await postJson('/api/lesson/start', body);
    if (resp && resp.ok) return resp;
    return resp && resp.message ? {ok: false, message: resp.message} : null;
  } catch (e) {
    return null;
  }
}

/** seq 每段递增，网络重试同一段时服务端不会记两遍。next=true 表示这段之后开始下一首。 */
export async function pushLessonChunk(sessionId, text, seq = null, next = false) {
  try {
    const body = {session_id: sessionId || '', text: text || ''};
    if (seq != null) body.seq = seq;
    if (next) body.next = true;
    const resp = await postJson('/api/lesson/chunk', body, null, 15000);
    return resp && resp.ok ? resp : null;
  } catch (e) {
    return null;
  }
}

/** 老师给哪些学生设过重点、班里有谁，连同各自已有的曲目。 */
export async function fetchLessonStudents(teacherId) {
  try {
    const resp = await getJson('/api/lesson/students', {teacher_id: teacherId || ''});
    return resp && resp.ok && Array.isArray(resp.students) ? resp.students : null;
  } catch (e) {
    return null;
  }
}

export async function fetchLessonSession(sessionId) {
  try {
    const resp = await getJson('/api/lesson/session', {session_id: sessionId || ''});
    return resp && resp.ok ? resp : null;
  } catch (e) {
    return null;
  }
}

/** 整理成重点。上课中 final=false 只整理新说的；下课 final=true 全部整理完，一小时的课要几十秒。 */
export async function summarizeLesson(sessionId, final = true) {
  try {
    const resp = await postJson(
      '/api/lesson/summarize',
      {session_id: sessionId || '', final: !!final},
      null,
      240000,
    );
    return resp && resp.ok ? resp : null;
  } catch (e) {
    return null;
  }
}

export async function fetchLessonRecap(studentId) {
  try {
    const resp = await getJson('/api/lesson/recap', {student_id: studentId || ''});
    if (!resp || !resp.ok) return '';
    return (resp.text || resp.recap || '').trim();
  } catch (e) {
    return '';
  }
}

export async function markLessonRecap(id) {
  try {
    await postJson('/api/lesson/recap/seen', {id});
  } catch (e) {}
}

/** 学生/家长：历次课堂重点。 */
export async function fetchLessonHistory(studentId, limit = 30) {
  try {
    const resp = await getJson('/api/lesson/history', {
      student_id: studentId || '',
      limit: String(limit || 30),
    });
    return resp && resp.ok && Array.isArray(resp.lessons) ? resp.lessons : [];
  } catch (e) {
    return [];
  }
}

/** 谱面分段编辑：本课整理过的句子，展示在快捷语下面。 */
export async function fetchPieceLessonTips(teacherId, studentId, pieceName) {
  try {
    const resp = await getJson('/api/lesson/piece_tips', {
      teacher_id: teacherId || '',
      student_id: studentId || '',
      piece_name: pieceName || '',
    });
    return resp && resp.ok && Array.isArray(resp.tips) ? resp.tips : [];
  } catch (e) {
    return [];
  }
}

/**
 * 确认挂重点。students 可选：[{id,name},...] 多人课对每位学生各写一遍。
 * 同时保留 student_id/student_name=首位（或入参）兼容旧调用。
 */
export async function confirmLesson(
  sessionId,
  teacherId,
  studentId,
  segments,
  studentName = '',
  students = null,
) {
  try {
    const body = {
      session_id: sessionId || '',
      teacher_id: teacherId || '',
      student_id: studentId || '',
      student_name: studentName || '',
      segments: segments || [],
      reviewed: true,
    };
    if (Array.isArray(students) && students.length) {
      const list = students
        .map(s => {
          if (!s) return null;
          if (typeof s === 'string') return {id: s, name: ''};
          const id = String(s.id || s.student_id || '').trim();
          if (!id) return null;
          return {id, name: String(s.name || s.student_name || '').trim()};
        })
        .filter(Boolean);
      if (list.length) {
        body.students = list;
        if (!body.student_id) body.student_id = list[0].id;
        if (!body.student_name) body.student_name = list[0].name;
      }
    }
    const resp = await postJson('/api/lesson/confirm', body);
    return resp && resp.ok ? resp : null;
  } catch (e) {
    return null;
  }
}

export default {
  chat,
  fetchReminders,
  savePieces,
  planCompanion,
  saveCompanionProfile,
  startLesson,
  pushLessonChunk,
  confirmLesson,
};
