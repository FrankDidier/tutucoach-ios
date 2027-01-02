// 陪练开口循环。规则在服务端：先问一句、按段落说一句、错了马上说、离开时带情绪。
import {NativeModules} from 'react-native';
import {chat, fetchChecklist, forgetCompanionProfile, planCompanion, refineTarot} from './companionChat';
import {fetchScore} from './score';
import {setCompanionTarot} from './companionTarot';
import {isSpeaking} from './voice';
import {currentInstrument, instrumentWords} from './instrument';
import {cnNum, readingSections} from '../utils/sections';
import {EAR_LISTEN} from './config';
import {addWrongMark, addWrongMarks, clearWrongMarks, marksSettled, saveTempoSpots} from './wrongNoteMarks';
import {currentBeat, setMetronomeQuiet} from './metronome';
import {singAfter} from './singDemo';

const Ear = NativeModules.TutuRecorder || null;

export function fixPianoAsr(text) {
  let t = String(text || '');
  if (!t) return t;
  t = t
    .replace(/谈琴/g, '弹琴')
    .replace(/谈钢琴/g, '弹钢琴')
    .replace(/再谈一遍/g, '再弹一遍')
    .replace(/先谈/g, '先弹');
  return t.replace(/谈(?=琴|钢琴|一段|一遍|完|给|吧|呀|啊|嘛|一曲|这首|那首|第|慢|快)/g, '弹');
}

const PROFILE_FIELDS = {
  name: /名|叫|称呼/,
  gender: /男[\s\S]*女|女[\s\S]*男/,
  age: /岁|多大|年纪|年龄/,
  likes: /喜欢|爱|玩|兴趣|干|做/,
  mode: /分段[\s\S]*整首|整首[\s\S]*分段/,
  section_pick: /段/,
};

// 这些是角色自己发挥的话（打招呼、哄回来、开场、道别），可以多说一点。
const FREE_INTENTS = /^(?:leave|nudge|start|review|bye|ack|stay)$/;

function bigrams(text) {
  const t = String(text || '').replace(/[\s，。！？、!?,.…~～：:；;「」"'（）()]/g, '');
  const out = [];
  for (let i = 0; i < t.length - 1; i += 1) out.push(t.slice(i, i + 2));
  return out;
}

// 麦里听回来的自己的话常错一两个字（按→爱）。按两字片段重合来认。
function soundsLike(heard, said) {
  const h = bigrams(heard);
  const s = new Set(bigrams(said));
  if (h.length < 3 || !s.size) return false;
  const hit = h.filter(g => s.has(g)).length;
  return hit >= 3 && hit >= 0.6 * h.length;
}

// 人设改写的那句要能直接念：去掉括号旁白，最多两句。问身份时必须还是在问这件事，否则用原意。
function fitLine(plan, text) {
  let t = String(text || '')
    .replace(/（[^）]*）/g, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/[「」“”"]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!t) return '';
  const free = FREE_INTENTS.test(plan.intent || '') || plan.intent === 'ask';
  const whole = t;
  const m = t.match(/^(?:[^。！？!?]*[。！？!?]){1,2}/);
  if (m) t = m[0].trim();
  // 角色先接了两三句话再问，截短时问句不能丢。
  if (plan.intent === 'ask' && !/[？?]/.test(t)) {
    const q = whole.match(/[^。！？!?]*[？?]/g);
    const first = whole.match(/^[^。！？!?]*[。！？!?]/);
    if (q && q.length) t = ((first && !/[？?]$/.test(first[0]) ? first[0] : '') + q[q.length - 1]).trim();
  }
  // 故事/复习可以更长；着急哄人时一口气两三个短句；普通问句保持短。
  let cap = 42;
  if (plan.intent === 'review') cap = 320;
  else if ((plan.pace || 1) > 1) cap = 72;
  else if (free || plan.intent === 'ask') cap = 56;
  // 故事允许多句
  if (plan.intent === 'review') {
    const long = whole.match(/^(?:[^。！？!?]*[。！？!?]){1,8}/);
    if (long) t = long[0].trim();
  }
  if (t.length > cap) return '';
  if (/按你的年纪|好好记住你|我记下了/.test(t)) return '';
  // 时间还没到，改写时不能顺嘴说了再见。
  if (plan.intent === 'stay' && /明天见|下次再|再见|拜拜|今天就到这|明天再/.test(t)) return '';
  // 改写把参考句原样说了两遍（「A：A」），不能念出来。
  if (/([\u4e00-\u9fff，]{6,}).*\1/.test(t)) return '';
  const rule = PROFILE_FIELDS[plan.field];
  if (plan.intent === 'ask' && rule) {
    if (!/[？?]|吗|呢/.test(t) || !rule.test(t)) return '';
  }
  // 「」里是老师写的段落名，改写时丢了就不知道今天从哪弹了。
  const named = String(plan.say || '').match(/「[^」]+」/g) || [];
  if (named.some(q => !t.includes(q.slice(1, -1)))) return '';
  return t;
}

// 兑现「弹完讲个小故事」的那一句。
export function isStory(plan) {
  return plan.intent === 'review' && /小故事/.test(plan.instruction || '');
}

// 故事要整段讲完，不按普通短句截。语音接口的网址太长会被拒（约 450 字），超了就停在上一个整句。
export function fitStory(text) {
  const t = String(text || '')
    .replace(/（[^）]*）/g, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/[「」“”"]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (t.length <= 400) return t;
  const m = t.slice(0, 400).match(/^[\s\S]*[。！？!?]/);
  return m ? m[0] : '';
}

// 断网时最多替他存这么多行（大约一分半钟）
const FINE_KEEP = 700;

export function createCompanionSession(host) {
  let timer = null;
  let stopped = false;
  let levels = [];
  // 听音辨谱：弹琴时攒下的音名格子，跟下一次 tick 一起送上去认弹到哪一段。
  let chroma = [];
  let pitches = [];
  // 听音辨谱（细）：每行是八分之一秒里每个半音的响度。fineSeq 是这一行从开麦起的序号，
  // 没送到的下次再送，服务器按序号接上，不丢也不重。
  let fine = [];
  let fineSeq = 0;
  let taking = false;
  // 专注听拍子：开着时一段时间里速度总不对就提醒（和手型检测一样，不是一错就说）。
  let beatFocus = false;
  const beatNow = () => {
    const b = currentBeat();
    return beatFocus || b.running || b.touched ? Number(b.bpm) || 0 : 0;
  };
  let dropFine = false;
  // 最近一次听到乐器时的泛音锁紧度，跟 tick 一起上报做置信度门。
  let lastEarTone = 0;
  // 角色刚说过话：原生那边攒的格子里有它自己的声音，下一次取到的扔掉。
  let dropChroma = false;
  let silentSec = 0;
  let quietAt = 0;
  let lastPianoAt = Date.now();
  let hadPlaying = false;
  let sections = [];
  let globals = [];
  let piece = '';
  let speakingUntil = 0;
  // 正在讲故事：念完之前不接下一句，不然会把故事截断。
  let storyUntil = 0;
  let busyCount = 0;
  let tarotOn = false;
  let inBackground = false;
  let lastSpokenText = '';
  let voiceUntil = 0;
  let talkingUntil = 0;
  let awaitingField = '';
  let listening = false;
  let listenAgainPlan = null;
  let boxed = false;
  let ended = false;
  const timerLeft = () => Math.max(0, Math.round((host.timerLeftSec && host.timerLeftSec()) || 0));
  // 每个角色各自认识学生：问到哪、记住了什么，都按角色分开。
  const planCompanionTick = body => planCompanion({coach_id: host.coachId ? host.coachId() || '' : '', checklist: 1, ...(body || {})});
  // 按住说话、键盘弹起时把麦让出来：系统听写和我们同时开麦会让 App 闪退。
  const earHolds = new Set();
  const earHeld = () => earHolds.size > 0;

  // 最近念出去的几句。聊天回复、提醒也由屏幕念，都要算进来，不然麦里听回来会当成学生在说话。
  let recentSpoken = [];
  // 开场那一拍被别的事挡住（正在说话、在打字）时，下一拍补上。
  let needOpen = false;
  // 角色一开口就把正在听的那一轮关掉。聊天回复常在麦已经打开之后才到，会被录成学生的话。
  const closeEar = () => {
    if (Ear && Ear.cancelListen) Ear.cancelListen().catch(() => {});
  };
  const noteSpoken = text => {
    const t = String(text || '').trim();
    if (!t) return;
    closeEar();
    recentSpoken = recentSpoken.concat(t).slice(-4);
    const ms = Math.min(22000, Math.max(2500, t.length * 220) + 1600);
    speakingUntil = Math.max(speakingUntil, Date.now() + ms);
  };
  const heardOwn = heard => {
    // 「老师说先分段练」和问句「先分段练还是整首弹」字面很像，只挑了一边就是学生在回答。
    if (awaitingField === 'mode' && /分段|整首|一段|整个|从头/.test(heard)
        && !PROFILE_FIELDS.mode.test(heard)) return false;
    // 回答常照着问句的词说（「我最喜欢弹琴」对「你最喜欢干啥」），等回答时只把问句里原样的一截当回声。
    const strict = !!awaitingField;
    if (echoes(lastSpokenText, heard, strict) || recentSpoken.some(s => echoes(s, heard, strict))) return true;
    // 在等回答时，「女生」「九岁」这种短回答常和问句里的词一样，仍算学生的回答。
    if (awaitingField) return false;
    // 刚说完话时麦里漏进来的两三个字（「听到的」「那我」），是自己那句的碎片。
    const b = String(heard || '').replace(/[\s，。！？、!?,.…~～]/g, '');
    if (b.length < 2 || b.length >= 4 || Date.now() > speakingUntil + 8000) return false;
    return recentSpoken
      .concat(lastSpokenText)
      .some(s => String(s || '').replace(/[\s，。！？、!?,.…~～]/g, '').includes(b));
  };

  const echoes = (said, heard, strict) => {
    const a = String(said || '').replace(/\s/g, '');
    const b = String(heard || '').replace(/\s/g, '');
    if (a.length < 2 || b.length < 2) return false;
    if (b.includes(a)) return true;
    // 问句里带了「女孩」这类短词。学生真的回答这两个字时，不要当成自己的回声。
    if (b.length < 4) return false;
    return a.includes(b) || (!strict && soundsLike(b, a));
  };

  // 等角色把这句真正念完。声音要先从网上拉，按字数估的时间常常不够，麦就把自己录进去了。
  const waitVoiceDone = async () => {
    const until = Date.now() + 20000;
    while (!stopped && Date.now() < until) {
      if (Date.now() < speakingUntil) {
        await new Promise(r => setTimeout(r, Math.min(600, speakingUntil - Date.now() + 50)));
        continue;
      }
      if (await isSpeaking()) {
        speakingUntil = Date.now() + 700;
        continue;
      }
      break;
    }
    await new Promise(r => setTimeout(r, 700));
  };

  const rememberSpeak = text => {
    closeEar();
    // 自己的声音还会在麦里留一会儿。这段时间记成安静，避免把刚说的话当成琴声。
    speakingUntil = Date.now() + Math.min(22000, Math.max(2500, String(text || '').length * 220) + 1600);
    const t = String(text || '').trim();
    if (t) recentSpoken = recentSpoken.concat(t).slice(-4);
  };

  // 问「先练哪一段」「分段还是整首」时，在输入框上面给几个能直接点的答案。
  let choicesFor = '';
  const showChoices = plan => {
    if (!host.onChoices) return;
    const list = plan && plan.wait && plan.field && Array.isArray(plan.choices) ? plan.choices.filter(Boolean) : [];
    if (list.length) {
      choicesFor = plan.field;
      host.onChoices(list.slice(0, 12));
    } else if (choicesFor && awaitingField !== choicesFor) {
      choicesFor = '';
      host.onChoices(null);
    }
  };
  const hideChoices = () => {
    if (!choicesFor || !host.onChoices) return;
    choicesFor = '';
    host.onChoices(null);
  };

  const say = async plan => {
    if (stopped || !plan || !plan.intent || plan.intent === 'none' || !plan.say) return;
    if (plan.ear_wrong) {
      try {
        const sid = host.studentId ? host.studentId() : '';
        addWrongMark(sid, piece, plan.ear_wrong);
      } catch (e) {}
    }
    if (plan.tarot && tarotOn) {
      const box = sections[plan.section] || null;
      setCompanionTarot({
        piece,
        page: box ? box.page : 0,
        y: box ? box.y : 0,
        name: plan.tarot.name,
        line: plan.tarot.line,
        image: plan.tarot.image || '',
      });
      if (host.onTarot) host.onTarot(plan.tarot);
      const label = box && !boxed ? box.line : '';
      if (label) {
        refineTarot(label).then(card => {
          if (stopped || !card) return;
          setCompanionTarot({
            piece,
            page: box ? box.page : 0,
            y: box ? box.y : 0,
            name: card.name || plan.tarot.name,
            line: card.line || plan.tarot.line,
            image: card.image || plan.tarot.image || '',
          });
        });
      }
    }
    // 念重点这类不等回答的话，不能把还没答的「这段练得怎么样」清掉。
    if (plan.wait && plan.field) awaitingField = plan.field;
    else if (plan.profile && typeof plan.profile.pending_field === 'string') {
      awaitingField = plan.profile.pending_field;
    }
    showChoices(plan);
    if (host.onPlan) host.onPlan(plan);
    const pace = Number(plan.pace) || 1;
    if (plan.verbatim || !plan.instruction) {
      lastSpokenText = plan.say;
      rememberSpeak(plan.say);
      host.speak(plan.say, true, pace);
      // 照原话说的也要进聊天记录，不然下一句模型不知道刚说过什么，会接得前言不搭后语。
      if (host.pushAssistant) host.pushAssistant(plan.say);
      demo(plan, plan.say);
      return;
    }
    let spoken = '';
    const personal = plan.intent === 'ask' || plan.intent === 'fix' || FREE_INTENTS.test(plan.intent);
    // 问身份、接住回答时让角色用自己的口吻说，多等一会儿；练琴中的短接话不能拖。
    // 故事长，写得慢一点；等不到就只剩一句「给你讲个小故事」，后面没有故事。
    const story = isStory(plan);
    speakingUntil = Date.now() + (story ? 10500 : personal ? 5000 : 2400);
    closeEar();
    try {
      spoken = await Promise.race([
        chat(
          host.coachId(),
          host.studentName(),
          host.history(),
          'line',
          '',
          plan.instruction,
          host.studentId ? host.studentId() : '',
        ).then(r => (r && r.text) || ''),
        new Promise(resolve => setTimeout(() => resolve(''), story ? 10000 : personal ? 4500 : 2200)),
      ]);
    } catch (e) {
      spoken = '';
    }
    if (stopped || (host.isPaused && host.isPaused())) return;
    // 连着勾了好几条：只说最后那一条的。
    if (plan.stale && plan.stale()) return;
    const line = instrumentWords(
      (story ? fitStory(spoken) : fitLine(plan, spoken)) || plan.say,
      currentInstrument(),
    );
    lastSpokenText = line;
    rememberSpeak(line);
    if (story) storyUntil = Date.now() + 120000;
    host.speak(line, true, pace);
    if (host.pushAssistant) host.pushAssistant(line);
    demo(plan, line);
  };

  // 唱/拉的乐器：说完「听我唱一遍」把正确的音唱出来。唱的时候麦里是自己的声音，不算他在唱。
  const demo = (plan, line) => {
    if (!plan || !plan.ear_wrong || !plan.ear_wrong.sing_url) return;
    singAfter(line, plan.ear_wrong, {
      isStopped: () => stopped || !!(host.isPaused && host.isPaused()),
      onStart: ms => {
        closeEar();
        speakingUntil = Math.max(speakingUntil, Date.now() + ms + 1200);
      },
    }).catch(() => {});
  };

  let scriptedScoreNotes = null;

  const loadPiece = async name => {
    const next = name || '';
    globals = host.globalLines ? host.globalLines() : [];
    // 同一首重新拉：拿到新的才换，拉的途中、没拉到时都接着用手上这份分段。
    if (next !== piece || !boxed) {
      piece = next;
      sections = [];
      boxed = false;
      scriptedScoreNotes = null;
    }
    // Teacher-matching / simulator: tutu_piece.txt + tutu_score.json in tmp.
    try {
      if (Ear && Ear.readScriptFile) {
        const pieceOverride = await Ear.readScriptFile('tutu_piece.txt');
        if (pieceOverride && String(pieceOverride).trim()) {
          piece = String(pieceOverride).trim();
        }
        const raw = await Ear.readScriptFile('tutu_score.json');
        if (raw && String(raw).trim()) {
          const doc = JSON.parse(String(raw));
          const secs = Array.isArray(doc.sections) ? doc.sections : [];
          sections = secs.map((s, i) => {
            if (s && typeof s === 'object') {
              return {
                line: s.line || `第${i + 1}段`,
                note: s.note || '',
                page: 0,
                y: 0,
                n: i + 1,
                rects: s.rects || [],
                head: s.head || null,
              };
            }
            return {line: String(s || `第${i + 1}段`), note: '', page: 0, y: 0, n: i + 1};
          });
          // 脚本可强制 boxed；默认至少两段才算分段练。
          boxed = doc.boxed === true ? sections.length > 0 : sections.length >= 2;
          if (Array.isArray(doc.score_notes)) scriptedScoreNotes = doc.score_notes;
          return;
        }
      }
    } catch (e) {}
    if (!piece || !host.studentId) return;
    try {
      const want = piece;
      const score = await fetchScore(host.studentId(), piece);
      // 换曲很快时，旧曲晚到的段落不能盖住新曲。
      if (want !== piece || !score || score.ok === false) return;
      const manifest = (score && (score.manifest || score)) || {};
      // line 只交给服务器认出并进重点里的旧框字；陪练只说「第几段」，不念框上的字
      const rawSecs = readingSections(
        manifest.confirmed_annotations || manifest.annotations || [],
      );
      sections = rawSecs.map(s => ({
        line: s.line || `第${s.n}段`,
        note: s.note || '',
        page: s.head.page || 0,
        y: s.head.y || 0,
        n: s.n,
        rects: s.rects || [],
        head: s.head || null,
      }));
      // 只有自动谱行框、老师没划段尾线也没写重点时：整首练，别冒出「第一段/第二段」。
      const dividers = Array.isArray(manifest.dividers) ? manifest.dividers : [];
      const hasTeacherSeg =
        dividers.length > 0 || sections.some(s => String(s.note || '').trim());
      boxed = sections.length >= 2 && hasTeacherSeg;
    } catch (e) {}
    if (!sections.length) {
      sections = (globals || []).map(line => ({line, page: 0, y: 0}));
    }
  };

  // 切换场景后陪练耳立刻跟当前乐器（钢琴 / 小提琴 / 古筝）走。
  if (Ear && Ear.setInstrument) {
    try {
      Ear.setInstrument(currentInstrument());
    } catch (e) {}
  }

  const sample = async (keepBuf = false) => {
    if (!Ear || !Ear.readLevel || earHeld()) return;
    // 角色自己正在说话，麦里是它的声音，不是琴。
    // 有人在说话就说明人还在，这段时间不算「没动静」，不然会说「一声不吭就走了」。
    if (Date.now() < speakingUntil || (await isSpeaking())) {
      levels = levels.concat(0).slice(-6);
      chroma = [];
      pitches = [];
      dropChroma = true;
      dropFine = true;
      return;
    }
    try {
      const lv = await Ear.readLevel();
      const raw = Number(lv && lv.rms) || 0;
      // 原生层按当前乐器分辨是不是在练：说话、电视、角色自己的声音再响也不算。
      const piano = lv && lv.tone !== undefined ? Number(lv.tone) > 0 : raw >= 0.08;
      const toneConf = Number(lv && lv.piano) || 0;
      const cells = EAR_LISTEN && Array.isArray(lv && lv.chroma) ? lv.chroma : [];
      const heardPitches = EAR_LISTEN && Array.isArray(lv && lv.pitches) ? lv.pitches : [];
      const fineRows = EAR_LISTEN && Array.isArray(lv && lv.fine) ? lv.fine : [];
      // 认真听这一遍时，声音全交给服务器听：手机上「像不像琴声」的粗判断对唱歌常常判错。
      if (fineRows.length && !dropFine && (taking || piano || fine.length)) {
        fine = fine.concat(fineRows);
      }
      fineSeq += fineRows.length;
      if (fine.length > FINE_KEEP) fine = fine.slice(-FINE_KEEP);
      dropFine = false;
      if (
        EAR_LISTEN &&
        !dropChroma &&
        (piano || (keepBuf && (cells.length || heardPitches.length)))
      ) {
        lastEarTone = toneConf;
        chroma = chroma.concat(cells).slice(-80);
        pitches = pitches.concat(heardPitches).slice(-80);
      } else if (!keepBuf) {
        chroma = [];
        pitches = [];
        if (!piano) lastEarTone = 0;
      }
      dropChroma = false;
      // 刚说完「我再弹一遍」就弹起来了：马上算在弹，不再当成还在说话。
      if (piano) {
        voiceUntil = 0;
        talkingUntil = 0;
      } else if (Date.now() < voiceUntil) {
        levels = levels.concat(0).slice(-6);
        return;
      }
      const rms = piano ? Math.max(raw, 0.08) : 0;
      if (!piano && raw >= 0.08) talkingUntil = Date.now() + 10000;
      levels = levels.concat(rms).slice(-6);
      // 按真实过去的秒数算没动静多久；角色自己说话那几秒最多算一个间隔。
      const at = Date.now();
      const gap = quietAt ? Math.min(5, Math.max(0, (at - quietAt) / 1000)) : 4;
      quietAt = at;
      if (rms >= 0.08) {
        hadPlaying = true;
        silentSec = 0;
        lastPianoAt = Date.now();
      } else {
        silentSec += gap;
      }
    } catch (e) {}
  };

  const tick = async event => {
    if (stopped) return;
    if (event === 'tick' && needOpen) event = 'open';
    const urgent =
      event === 'background' ||
      event === 'done' ||
      event === 'timeup' ||
      event === 'take_start' ||
      event === 'take_end';
    // 上一句还没说完，不要再要下一句，也不要开麦。
    // 估的说话时间偶发卡住：超过 20 秒还没琴声就继续走，避免「开始弹」之后一直哑巴。
    if (!urgent && Date.now() < speakingUntil && Date.now() - lastPianoAt < 20000) return;
    if (event === 'tick' && Date.now() < storyUntil
        && (Date.now() < speakingUntil || (await isSpeaking()))) return;
    if (!urgent && busyCount > 0) return;
    if (host.isTyping && host.isTyping() && !urgent) return;
    if (!urgent && earHeld()) return;
    if (inBackground && event === 'tick') return;
    if (!urgent && host.isPaused && host.isPaused()) return;
    busyCount += 1;
    if (event === 'open') needOpen = false;
    try {
      const carryAudio = event === 'tick' || event === 'take_end';
      if (carryAudio) await sample(event === 'take_end');
      const cellsOut = EAR_LISTEN && carryAudio ? chroma : [];
      const pitchesOut = EAR_LISTEN && carryAudio ? pitches : [];
      const fineOut = EAR_LISTEN && carryAudio ? fine : [];
      const fineFrom = fineSeq - fineOut.length;
      if (carryAudio) {
        chroma = [];
        pitches = [];
        fine = [];
      }
      const bpm = EAR_LISTEN && carryAudio ? beatNow() : 0;
      const plan = await planCompanionTick({
        student_id: host.studentId(),
        piece: piece || host.pieceName(),
        event,
        instrument: currentInstrument(),
        ...(bpm ? {bpm} : {}),
        ...(bpm && beatFocus ? {focus: 'beat'} : {}),
        levels,
        ...(cellsOut.length ? {chroma: cellsOut} : {}),
        ...(pitchesOut.length ? {pitches: pitchesOut} : {}),
        ...(fineOut.length ? {fine: fineOut, fine_from: fineFrom} : {}),
        ...(event === 'tick' && lastEarTone > 0 ? {ear_tone: lastEarTone} : {}),
        ...(scriptedScoreNotes && scriptedScoreNotes.length
          ? {score_notes: scriptedScoreNotes}
          : {}),
        sections: sections.map(s => s.line),
        section_notes: sections.map(s => s.note || ''),
        recent_lines: recentSpoken.slice(-3),
        globals,
        boxed,
        freq_sec: host.freqSec ? host.freqSec() : 45,
        had_playing: hadPlaying,
        silent_sec: Math.round(silentSec),
        idle_sec: Math.max(0, Math.round((Date.now() - lastPianoAt) / 1000)),
        timer_left_sec: timerLeft(),
        talking: Date.now() < talkingUntil || Date.now() < voiceUntil,
        background: event === 'background',
        roll: Math.random(),
      });
      if (stopped) return;
      if (!plan && fineOut.length && taking) fine = fineOut.concat(fine).slice(-FINE_KEEP);
      const sid = host.studentId ? host.studentId() : '';
      if (plan && plan.clear_marks) {
        // 认真听开始：上一遍的红点清掉，这一遍标出来的才是这一遍的错。
        clearWrongMarks(sid, piece);
      }
      if (plan && Array.isArray(plan.ear_marks) && plan.ear_marks.length) {
        // 听出来的错音全部标到谱上，这一拍开不开口都标。
        try {
          addWrongMarks(sid, piece, plan.ear_marks);
        } catch (e) {}
      }
      if (plan && plan.tempo) saveTempoSpots(sid, piece, plan.tempo.spots);
      if (plan && plan.beat && host.onBeat) host.onBeat(plan.beat);
      if (plan && plan.show_marks && host.onShowMarks) {
        const page = Number(plan.show_marks.page) || 0;
        const y = Number(plan.show_marks.y) || 0;
        // 等标红写完再翻谱，打开就能看到。
        marksSettled().then(() => {
          if (!stopped) host.onShowMarks(page, y);
        });
      }
      if (plan && plan.profile) tarotOn = !!plan.profile.tarot_on;
      // 服务端把没回答的问题放下了（他开始弹琴或一直没出声），这边也别再等回答。
      if (event === 'tick' && plan && plan.profile && plan.profile.pending_field === ''
          && !plan.wait && awaitingField) {
        awaitingField = '';
        hideChoices();
      }
      await say(plan || null);
      const follow = plan;
      // 正在弹琴就先别开说话识别，麦让给听琴；安静几秒再听回答。
      const pianoLately = levels.some(x => Number(x) >= 0.08);
      if (follow && follow.wait && !pianoLately && silentSec >= 6) {
        listenLoop(follow);
      } else if (event === 'tick' && awaitingField && !listening
          && !pianoLately && silentSec >= 6) {
        listenLoop({wait: true});
      }
    } finally {
      busyCount = Math.max(0, busyCount - 1);
    }
  };

  const resumeListen = () => {
    const next = listenAgainPlan;
    listenAgainPlan = null;
    if (stopped) return;
    if (next) listenLoop(next);
  };

  // 只在角色刚问了一句、等回答时自己开麦。没问的时候不听，房间里的杂音不会变成聊天。
  const listenLoop = async plan => {
    if (stopped || !plan || !plan.wait || !Ear || !Ear.listenOnce) return;
    if (listening) {
      listenAgainPlan = plan;
      return;
    }
    listening = true;
    try {
      for (let tries = 0; tries < 3 && !stopped; tries += 1) {
        await waitVoiceDone();
        if (stopped || earHeld() || !awaitingField) return;
        let text = '';
        try {
          const heard = await Ear.listenOnce();
          text = ((heard && heard.text) || '').trim();
        } catch (e) {
          text = '';
        }
        if (text) {
          await takeHeard(text);
          return;
        }
      }
    } finally {
      listening = false;
      resumeListen();
    }
  };

  const markVoice = () => {
    // 几秒就够：太长会把马上接着弹的琴声当成还在说话。
    voiceUntil = Date.now() + 5000;
    levels = [];
    chroma = [];
    pitches = [];
    silentSec = 0;
  };

  const takeHeard = async text => {
    text = fixPianoAsr(text);
    const ownLine = heardOwn(text);
    const profile = !!awaitingField;
    const keepListening = () => {
      if (listening) listenAgainPlan = {wait: true};
      else listenLoop({wait: true});
    };
    // 自己的回声不能当成学生说话，不然会把角色刚说的话又接一遍。
    if (ownLine) {
      if (profile) keepListening();
      return;
    }
    markVoice();
    // 正听着的时候问题被放下了（等太久、他开始弹了）：麦是因为问他才开的，这句话是冲着角色说的，照样接话。
    if (!profile) {
      if (host.onHeard && text.replace(/[\s，。！？、,.!?]/g, '').length >= 2) {
        host.onHeard(text, {free: true});
      }
      return;
    }
    const asked = awaitingField;
    const plan = await noteAnswer(text, {auto: true});
    if (!plan) {
      awaitingField = asked;
      return;
    }
    if (plan.hold) {
      awaitingField = plan.field || asked || 'section_ok';
      // 问「这段练得怎么样」时他说的是别的事（问重点、说不想练、聊天）：照样接话，不能吞掉。
      if ((asked === 'section_ok' || asked === 'section_next') && host.onHeard && text.replace(/[\s，。！？、,.!?]/g, '').length >= 2) {
        host.onHeard(text, {free: true});
        return;
      }
      keepListening();
      return;
    }
    if (host.onHeard) host.onHeard(text, {profile: true});
    if (plan && plan.intent === 'bye') {
      await speakPlan(plan);
      return;
    }
    await say(plan || null);
    if (plan && plan.wait) {
      if (listening) listenAgainPlan = plan;
      else listenLoop(plan);
    }
  };

  // 回答发出去到回来之前不让 tick 插进来，不然服务端可能刚好把问题放下，先说一句「没听清」。
  const noteAnswer = async (text, extra) => {
    const field = awaitingField;
    awaitingField = '';
    hideChoices();
    busyCount += 1;
    try {
      return await planAnswer(text, field, extra);
    } finally {
      busyCount = Math.max(0, busyCount - 1);
    }
  };

  const planAnswer = (text, field, extra) =>
    planCompanionTick({
      student_id: host.studentId(),
      piece: piece || host.pieceName(),
      event: 'answer',
      answer: text,
      field,
      ...(extra || {}),
      last_said: lastSpokenText,
      timer_left_sec: timerLeft(),
      sections: sections.map(s => s.line),
      section_notes: sections.map(s => s.note || ''),
      globals,
      boxed,
      freq_sec: host.freqSec ? host.freqSec() : 45,
      had_playing: hadPlaying,
      silent_sec: 0,
      roll: Math.random(),
    });

  // 老师的重点，编好号，聊天时交给角色照着说。老师在谱上给某一段写的重点排在前面。
  const numberedPoints = () => {
    const echoes = new Set(boxed ? sections.map(s => s.line) : []);
    const own = sections
      .map((s, i) => (s.note ? `第${cnNum(i + 1)}段：${s.note}` : ''))
      .filter(Boolean);
    return own
      .concat(
        (globals || [])
          .filter(g => !String(g).split(/[：:]/).some(p => echoes.has(p.trim())))
          .map((g, i) => `第${cnNum(i + 1)}，${g}`),
      )
      .slice(0, 8);
  };

  // 他问「要注意什么」「重点是什么」：照老师的原话按编号说。
  const askPoints = async () => {
    if (!host.studentId) return null;
    const plan = await planCompanionTick({
      student_id: host.studentId(),
      piece: piece || host.pieceName(),
      event: 'points',
      sections: sections.map(s => s.line),
      section_notes: sections.map(s => s.note || ''),
      globals,
      boxed,
      freq_sec: host.freqSec ? host.freqSec() : 45,
      roll: Math.random(),
    });
    if (!plan || !plan.intent || plan.intent === 'none') return null;
    return speakPlan(plan);
  };

  // 道别以后不再听琴、不再开口，重点也不再念。
  const endNow = () => {
    ended = true;
    stopped = true;
    awaitingField = '';
    hideChoices();
    if (timer) clearInterval(timer);
    timer = null;
    try {
      if (Ear && Ear.stopMeter) Ear.stopMeter();
    } catch (e) {}
  };

  // 计时到了：道别，然后停下。
  const timeUp = async () => {
    if (stopped || ended) return;
    closeEar();
    await tick('timeup');
    endNow();
  };

  // 按住说话、键盘弹起：先把麦让出来。放开后如果还在等回答，接着听。
  const pauseEar = (reason, on) => {
    if (on) {
      earHolds.add(reason);
      closeEar();
      try {
        if (Ear && Ear.stopMeter) Ear.stopMeter();
      } catch (e) {}
      return;
    }
    earHolds.delete(reason);
    if (!earHeld() && awaitingField && !listening && !stopped) {
      setTimeout(() => listenLoop({wait: true}), 600);
    }
  };

  const speakPlan = async plan => {
    if (!plan || !plan.intent || plan.intent === 'none') return null;
    await say(plan);
    // 没定时间时他说不练了，角色道别以后就真的停下，不再念重点、不再哄。
    if (plan.intent === 'bye') {
      endNow();
      if (host.onEnded) host.onEnded();
      return plan;
    }
    if (plan.wait) listenLoop(plan);
    return plan;
  };

  // 他说「不练了」「明天再练」：定了时间就哄他坚持到点，没定时间就道别并停下。
  const wantsEnd = async text => {
    if (!host.studentId || ended) return null;
    const plan = await planCompanionTick({
      student_id: host.studentId(),
      event: 'said',
      text,
      typed: true,
      last_said: lastSpokenText,
      timer_left_sec: timerLeft(),
      roll: Math.random(),
    });
    if (!plan || !plan.intent || plan.intent === 'none') return null;
    return speakPlan(plan);
  };

  // 聊天里顺口纠正：我不叫杨同 / 叫我小桐 / 忘了我吧。服务端认出来就由这一轮接话，不再走闲聊。
  const said = async text => {
    if (!host.studentId) return null;
    text = fixPianoAsr(text);
    const plan = await planCompanionTick({
      student_id: host.studentId(),
      piece: piece || host.pieceName(),
      event: 'said',
      text,
      sections: boxed ? sections.map(s => s.line) : [],
      section_notes: boxed ? sections.map(s => s.note || '') : [],
      globals,
      instrument: currentInstrument(),
      boxed,
      typed: true,
      last_said: lastSpokenText,
      timer_left_sec: timerLeft(),
      roll: Math.random(),
    });
    if (!plan || !plan.intent || plan.intent === 'none') return null;
    return speakPlan(plan);
  };

  // 勾选清单。带 toggle 就是勾一条，TA 接一句、说下一步。
  let checkSeq = 0;
  const checklist = async extra => {
    if (!host.studentId) return null;
    const mine = extra && extra.toggle ? (checkSeq += 1) : checkSeq;
    const doc = await fetchChecklist({
      coach_id: host.coachId ? host.coachId() || '' : '',
      student_id: host.studentId(),
      piece: piece || host.pieceName(),
      sections: boxed ? sections.map(s => s.line) : [],
      section_notes: boxed ? sections.map(s => s.note || '') : [],
      globals,
      boxed,
      instrument: currentInstrument(),
      roll: Math.random(),
      ...(extra || {}),
    });
    if (doc && doc.plan && !stopped && mine === checkSeq) {
      awaitingField = '';
      hideChoices();
      const plan = {...doc.plan, stale: () => mine !== checkSeq};
      // 清单先更新，话随后到。
      speakPlan(plan).catch(() => {});
    }
    return doc;
  };

  // 打字或按住说的回答：和听到的回答走同一条路。
  // 「这段怎么样」没答成好了/再练，多半是在跟角色说别的事，返回 {chat:true} 交给聊天接，问题留着。
  const answerTyped = async text => {
    text = fixPianoAsr(text);
    const field = awaitingField;
    const plan = await noteAnswer(text, {typed: true});
    if (!plan) {
      awaitingField = field;
      return null;
    }
    if (plan.hold) {
      awaitingField = plan.field || field || 'section_ok';
      return {chat: true};
    }
    return speakPlan(plan);
  };

  // 没被问，自己说「这段差不多了」「还没练好」。服务端认不出就返回空，交给闲聊。
  const volunteerSection = async text => {
    text = fixPianoAsr(text);
    if (!host.studentId || awaitingField) return null;
    awaitingField = 'section_ok';
    const plan = await noteAnswer(text, {volunteer: true});
    if (!plan || plan.hold || !plan.intent || plan.intent === 'none') {
      awaitingField = '';
      return null;
    }
    return speakPlan(plan);
  };

  const forget = async () => {
    if (!host.studentId) return null;
    awaitingField = '';
    const plan = await forgetCompanionProfile(host.studentId(), host.coachId ? host.coachId() : '');
    return speakPlan(plan);
  };

  const start = () => {
    stopped = false;
    needOpen = true;
    loadPiece(host.pieceName()).then(() => tick('open'));
    if (timer) clearInterval(timer);
    timer = setInterval(() => tick('tick'), 4000);
  };

  return {
    start,
    // 时间到以后又选了一段时间：重新打招呼，接着练。
    restart() {
      if (!ended) return;
      ended = false;
      levels = [];
      chroma = [];
      pitches = [];
      silentSec = 0;
      hadPlaying = false;
      awaitingField = '';
      start();
    },
    // 老师改了重点或分段：换上新的，不打断现在说到哪。
    reloadPiece: name => loadPiece(name),
    async setPiece(name, onLoaded) {
      awaitingField = '';
      hideChoices();
      await loadPiece(name);
      if (onLoaded) onLoaded();
      // 换曲后让服务端按新曲重出段落选项（分段练时）。
      return tick('piece_change');
    },
    // 换了角色：新角色有自己的记忆，重新开场（认识他、问练法），不接着上一个角色的话说。
    reopen() {
      awaitingField = '';
      hideChoices();
      recentSpoken = [];
      lastSpokenText = '';
      needOpen = true;
      tick('open');
    },
    onBackground() {
      inBackground = true;
      tick('background');
    },
    onForeground() {
      inBackground = false;
    },
    finish() {
      // 提前退出不再向服务端要道别句：tick('done') 会在 stopSpeak 之后才回来，
      // 用户就会听到一句莫名其妙的话。真正练完的道别走 wantsEnd / timeUp。
      stopped = true;
      setMetronomeQuiet(false);
      if (timer) clearInterval(timer);
      timer = null;
      closeEar();
      try {
        if (Ear && Ear.stopMeter) Ear.stopMeter();
      } catch (e) {}
    },
    noteAnswer,
    markVoice,
    noteSpoken,
    checklist,
    said,
    answerTyped,
    volunteerSection,
    forget,
    askPoints,
    wantsEnd,
    timeUp,
    pauseEar,
    // 用户主动控制「开始唱/开始弹」与「结束并点评」：马上静音开麦倾听、结束即出实况反馈。
    async startTake() {
      if (stopped || ended) return;
      closeEar();
      speakingUntil = 0;
      awaitingField = '';
      hideChoices();
      levels = [];
      chroma = [];
      pitches = [];
      silentSec = 0;
      hadPlaying = false;
      fine = [];
      try {
        if (Ear && Ear.readLevel) await Ear.readLevel();
      } catch (e) {}
      taking = true;
      setMetronomeQuiet(true);
      return tick('take_start');
    },
    async endTake() {
      if (stopped || ended) return;
      speakingUntil = 0;
      try {
        return await tick('take_end');
      } finally {
        taking = false;
        setMetronomeQuiet(beatFocus);
      }
    },
    // 专注听拍子：节拍器放轻，别把琴声盖住。
    setBeatFocus(on) {
      beatFocus = !!on;
      setMetronomeQuiet(beatFocus || taking);
    },
    numberedPoints,
    ended: () => ended,
    recentVoice: () => Date.now() < voiceUntil,
    lastSpoken: () => lastSpokenText,
    awaiting: () => awaitingField,
    stop() {
      stopped = true;
      setMetronomeQuiet(false);
      if (timer) clearInterval(timer);
      timer = null;
      try {
        if (Ear && Ear.stopMeter) Ear.stopMeter();
      } catch (e) {}
    },
  };
}
