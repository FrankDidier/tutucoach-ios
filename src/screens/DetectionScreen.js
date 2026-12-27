import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  View,
  Text,
  Image,
  StyleSheet,
  Dimensions,
  TouchableOpacity,
  StatusBar,
  Alert,
  Modal,
  Switch,
  ScrollView,
  Linking,
} from 'react-native';
import {Images} from '../assets/images';
import {useTheme} from '../theme/ThemeContext';
import ScreenHeader from '../components/ScreenHeader';
import {getDeviceId} from '../services/device';
import {syncPractice, getMembership} from '../services/account';
import {requestSummary, fetchCoaches} from '../services/coach';
import {
  speak,
  stop as stopSpeak,
  prewarm as prewarmTts,
  setKeepAwake,
} from '../services/voice';
import {
  getSelectedCoachId,
  profileById,
  isVoiceEnabled,
  setVoiceEnabled,
} from '../services/coachPrefs';
import {onPracticeError, onPracticeEnd, resetSession} from '../services/companion';
import {
  chat as companionChatApi,
  fetchReminders,
} from '../services/companionChat';
import {ALARM_SOUNDS, alarmNameById} from '../utils/alarmSounds';
import {playAlarmId, stopAlarm} from '../services/alarmPlayer';
import {getItem, setItem} from '../services/storage';
import {pick} from '../utils/rabbitMessages';
import {createActiveTimer} from '../utils/activeTimer';
import {pickFromGallery, captureFromCamera} from '../services/imagePicker';
import MetronomeCard from '../components/MetronomeCard';
import LanhuCTA from '../components/LanhuCTA';

const {width: SCREEN_W} = Dimensions.get('window');
const px = n => Math.round((n * SCREEN_W) / 375);
import TutuDetector, {TutuDetectorView} from 'tutu-detector';
import {currentInstrument} from '../services/instrument';

const SPEAK_COOLDOWN_MS = 3000; // 对应 AICoach.speakCooldownMs 默认 3000
const ENCOURAGE_INTERVAL_MS = 25000; // 对应 aiTimer 鼓励间隔 ~25s
// #3 智能 AI 陪聊（检测模式）：主动语句按「陪练频率」触发；固定错误提示优先，
// 因此主动语句会避开刚播过错误的窗口，避免抢话。
const PROACTIVE_DEFAULT_MS = 45000; // 陪练默认频率，进入时按老师设置的 freqSec 校正
const PROACTIVE_ERROR_GUARD_MS = 6000; // 刚播过固定错误 6s 内不插入主动语句
const AI_SUBTITLE_MS = 6000; // AI 主动语句字幕停留时长
const ALARM_PERIOD_SEC = 3; // 对应免费版 monitorPeriod 默认 3 秒
const ALARM_MATCH_TARGET = 70; // 周期匹配率门槛（%），低于则报警

// 检测设置项（对应安卓 MainActivity 设置弹窗）。
const SETTINGS_KEY = 'det_settings';
const SPEAK_FREQ_MS = {fast: 2000, normal: 3000, slow: 5000}; // AI 播报频率 → 冷却
// 灵敏度＝角度阈值（度）。越小越严格、越容易判错。可在预设之外用步进微调。
const ANGLE_MIN = 15;
const ANGLE_MAX = 35;
const ANGLE_PRESETS = [
  {key: 'strict', label: '严格', angle: 22},
  {key: 'normal', label: '标准', angle: 25},
  {key: 'lenient', label: '宽松', angle: 28},
];
const DEFAULT_SETTINGS = {
  angle: 25,
  period: 3,
  matchTarget: 70,
  speakFreq: 'normal',
};
const PERIOD_OPTIONS = [2, 3, 5];
const MATCH_OPTIONS = [60, 70, 80];
const FREQ_OPTIONS = [
  {key: 'fast', label: '快(2s)'},
  {key: 'normal', label: '标准(3s)'},
  {key: 'slow', label: '慢(5s)'},
];

// 把后台教练记录映射成检测页用的语音 profile（在内置兜底之上覆盖自定义字段）。
function serverCoachToProfile(c, base) {
  if (!c) return base;
  const nonEmpty = a => (Array.isArray(a) && a.length ? a : null);
  return {
    ...base,
    // 关键：自定义分身的 id 必须用后台真实 id，否则 base(内置兜底) 的 id 会覆盖它，
    // 导致 TTS 用 coach_pro 的「预设音色」而不是老师本人的克隆音色。
    id: c.id || base.id,
    displayName: c.name || base.displayName,
    greeting: c.greeting || base.greeting,
    speechRate: c.speechRate || base.speechRate || 1.0,
    pitch: c.pitch || base.pitch || 1.0,
    encouragements: nonEmpty(c.encouragements) || base.encouragements,
    errorTemplates: nonEmpty(c.errorTemplates) || base.errorTemplates,
    noHandReminders: nonEmpty(c.noHandReminders) || base.noHandReminders,
    celebrations:
      nonEmpty(c.celebrations) || base.celebrations || base.celebrationPhrases,
    voiceId: c.voiceId || 0,
  };
}

const DEFAULT_NO_HAND = ['手呢？快放回琴键上来～', '看不到你的手啦，对准镜头哦。'];
const NO_HAND_AFTER_MS = 10000; // 连续无手 10 秒后提醒
const NO_HAND_COOLDOWN_MS = 15000; // 无手提醒间隔

const DetectionScreen = ({navigation, route}) => {
  const {colors, mode} = useTheme();
  const styles = useMemo(() => makeStyles(colors, mode), [colors, mode]);
  const premium = !!route?.params?.premium;
  const [detecting, setDetecting] = useState(false);
  const [matchRate, setMatchRate] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [errorText, setErrorText] = useState('');
  const [hasTemplate, setHasTemplate] = useState(false);
  const [coachId, setCoachId] = useState(route?.params?.coachId || 'coach_pro');
  const [coachName, setCoachName] = useState('点击选择');
  const [showRingtone, setShowRingtone] = useState(false);
  const [voiceOn, setVoiceOn] = useState(true);
  const [alarmId, setAlarmId] = useState(0);
  const [vip, setVip] = useState(true); // 免费公测期默认全员会员；按 /api/membership 校正
  const [showSettings, setShowSettings] = useState(false);
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  // 练习结束总结弹窗（对应安卓 dialog_ai_summary）。
  const [showSummary, setShowSummary] = useState(false);
  const [summary, setSummary] = useState(null);
  // 相机权限被拒：显示明确的「去设置」引导，而不是一片灰屏（这正是部分用户
  // 「拍完模版后相机画面出不来」的常见原因——某次拒绝过相机权限，iOS 会一直拦着）。
  const [cameraDenied, setCameraDenied] = useState(false);
  // 相机预览是否已就绪：与安卓一致，进入页面相机即开（不必先点「启动」）。
  // 就绪前显示「相机预览」占位，就绪后隐藏，避免占位文字盖住实时画面。
  const [cameraReady, setCameraReady] = useState(false);
  // #2 前/后置摄像头切换：默认后置；前置时画面镜像（像照镜子），左右手已在原生侧校正。
  const [useFrontCamera, setUseFrontCamera] = useState(false);
  // #3 智能 AI 主动语句字幕（只在 AI 陪练版显示；只语音+字幕，无聊天框）。
  const [aiSubtitle, setAiSubtitle] = useState('');

  const sessionStart = useRef(0);
  const activeTimerRef = useRef(null); // 只累计前台时间（切到别的软件不计）
  const sessionMatchRate = useRef(0);
  const tickTimer = useRef(null);
  const profileRef = useRef(profileById('coach_pro'));
  const lastSpeakRef = useRef(0);
  const lastEncourageRef = useRef(0);
  const periodMatchRef = useRef(0);
  const periodTotalRef = useRef(0);
  const periodSecRef = useRef(0);
  // 各错误类型累计帧数（塌掌/扁指/勾指），用于结束总结里的「错误类型分布」
  // （对应安卓 AICoach.issuesText：逐类型列出次数与占比）。
  const errorCountsRef = useRef({塌掌: 0, 扁指: 0, 勾指: 0});
  // AI 播报周期累计（对应安卓 AICoach.processFrameResult）：在「播报频率」时长内累计
  // 匹配/不匹配与各错误名，周期末只在「匹配率低于达标线」时播报主导错误——
  // 而不是一错就报。
  const aiPeriodStartRef = useRef(0);
  const aiPeriodMatchRef = useRef(0);
  const aiPeriodMismatchRef = useRef(0);
  const aiPeriodErrRef = useRef({});
  const alarmIdRef = useRef(0);
  const speakCooldownRef = useRef(SPEAK_COOLDOWN_MS);
  const periodTargetRef = useRef(ALARM_PERIOD_SEC);
  const matchTargetRef = useRef(ALARM_MATCH_TARGET);
  const lastHandSeenRef = useRef(0); // 最近一次检测到手的时刻
  const lastNoHandSpeakRef = useRef(0); // 最近一次「无手提醒」播报时刻
  // #3 智能 AI 主动语句：定时器 + 频率 + 忙碌/错误优先 守卫。
  const proactiveTimer = useRef(null);
  const proactiveIntervalMsRef = useRef(PROACTIVE_DEFAULT_MS);
  const proactiveBusyRef = useRef(false);
  const lastErrorSpeakRef = useRef(0); // 最近一次「固定错误提示」播报时刻（用于错误优先）
  const aiSubtitleTimer = useRef(null);
  // 组件是否仍挂载：用于阻止卸载/返回后到达的原生回调再 setState（配合原生侧守卫，杜绝闪退）。
  const aliveRef = useRef(true);
  const detectingRef = useRef(false); // 供异步回调（智能语句）判断是否仍在检测中

  // 应用检测设置：写入运行期 refs + 原生角度阈值，可选持久化。
  const applySettings = async (next, persist) => {
    // 兼容旧存档（曾用 sensitivity 字段），并把角度夹在合法范围内。
    const angle = Math.max(
      ANGLE_MIN,
      Math.min(ANGLE_MAX, Math.round(next.angle || DEFAULT_SETTINGS.angle)),
    );
    const normalized = {...next, angle};
    setSettings(normalized);
    periodTargetRef.current = normalized.period;
    matchTargetRef.current = normalized.matchTarget;
    speakCooldownRef.current =
      SPEAK_FREQ_MS[normalized.speakFreq] || SPEAK_COOLDOWN_MS;
    try {
      await TutuDetector.setAngleThreshold(angle);
    } catch (e) {}
    if (persist) {
      try {
        await setItem(SETTINGS_KEY, JSON.stringify(normalized));
      } catch (e) {}
    }
  };

  // 载入已选教练 / 语音开关 / 铃声选择 / 检测设置 / 会员状态。
  useEffect(() => {
    let alive = true;
    (async () => {
      const id = route?.params?.coachId || (await getSelectedCoachId());
      // 先用内置角色兜底，再用后台自定义资料（自定义文案/语速/音色）覆盖。
      const base = profileById(id);
      const von = await isVoiceEnabled();
      const savedAlarm = Number((await getItem('alarm_sound_id')) || '0');
      let saved = DEFAULT_SETTINGS;
      try {
        const raw = await getItem(SETTINGS_KEY);
        if (raw) saved = {...DEFAULT_SETTINGS, ...JSON.parse(raw)};
      } catch (e) {}
      if (!alive) return;
      setCoachId(id);
      profileRef.current = base;
      setCoachName(base.displayName);
      setVoiceOn(von);
      const aId = Number.isNaN(savedAlarm) ? 0 : savedAlarm;
      setAlarmId(aId);
      alarmIdRef.current = aId;
      await applySettings(saved, false);

      // 拉取后台教练，命中所选 id 则覆盖为老师自定义资料（与安卓一致）。
      try {
        const res = await fetchCoaches();
        const list = (res && (res.coaches || res.data)) || [];
        const sc = list.find(c => c.id === id);
        if (alive && sc) {
          const merged = serverCoachToProfile(sc, base);
          profileRef.current = merged;
          setCoachName(merged.displayName);
        }
      } catch (e) {}

      // 会员状态（用于免费版会员铃声解锁）；公测期通常 is_vip=true。
      try {
        const m = await getMembership(getDeviceId());
        if (alive && m && m.ok) setVip(!!m.is_vip);
      } catch (e) {}

      // #3 智能 AI 主动语句频率：与「AI 陪练模式」一致——取老师给本学生设置的 freqSec。
      try {
        const rem = await fetchReminders(getDeviceId());
        if (alive && rem && typeof rem.freqSec === 'number') {
          proactiveIntervalMsRef.current = Math.max(15000, rem.freqSec * 1000);
        }
      } catch (e) {}
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route?.params?.coachId]);

  useEffect(() => {
    aliveRef.current = true;
    // 预热原生合成器：消除「第一句没声音、后面才有声」的冷启动。
    try {
      prewarmTts();
    } catch (e) {}
    // 检测期间不自动锁屏（返回时还原）。
    try {
      setKeepAwake(true);
    } catch (e) {}
    // 进入检测页时查询相机授权状态：被拒/受限则提前显示「去设置」引导。
    (async () => {
      try {
        if (TutuDetector && TutuDetector.cameraAuthStatus) {
          const st = await TutuDetector.cameraAuthStatus();
          if (aliveRef.current && (st === 'denied' || st === 'restricted')) {
            setCameraDenied(true);
          }
        }
      } catch (e) {}
    })();
    return () => {
      aliveRef.current = false;
      detectingRef.current = false;
      if (tickTimer.current) clearInterval(tickTimer.current);
      if (proactiveTimer.current) clearInterval(proactiveTimer.current);
      if (aiSubtitleTimer.current) clearTimeout(aiSubtitleTimer.current);
      if (activeTimerRef.current) {
        activeTimerRef.current.dispose();
        activeTimerRef.current = null;
      }
      stopSpeak();
      stopAlarm();
      try {
        setKeepAwake(false);
      } catch (e) {}
    };
  }, []);

  // 返回前先停止检测（把 active 置 false），让原生相机/MediaPipe 有序停下，
  // 再配合原生 willMoveToWindow 的彻底清理，避免“进入检测后返回”闪退。
  const handleBack = () => {
    setDetecting(false);
    detectingRef.current = false;
    if (tickTimer.current) {
      clearInterval(tickTimer.current);
      tickTimer.current = null;
    }
    if (proactiveTimer.current) {
      clearInterval(proactiveTimer.current);
      proactiveTimer.current = null;
    }
    stopSpeak();
    stopAlarm();
    navigation?.goBack?.();
  };

  // 教练说话（带语速/音高/冷却），仅 AI 陪练版 + 已开启语音。
  const coachSpeak = (text, {force = false} = {}) => {
    if (!premium || !voiceOn || !text) return;
    const now = Date.now();
    if (!force && now - lastSpeakRef.current < speakCooldownRef.current) return;
    lastSpeakRef.current = now;
    const p = profileRef.current || {};
    speak(text, {
      rate: p.speechRate || 1.0,
      pitch: p.pitch || 1.0,
      coachId: coachId || p.id,
      voiceId: p.voiceId || 0,
    });
  };

  // #3 智能 AI 主动语句（检测模式）：按陪练频率触发；固定错误优先，因此会避开
  // 刚播过错误的窗口，也不与其它播报抢话。内容为「结合当前正确率/主要问题」的通用
  // 鼓励或点评（不涉及曲目重点），只语音 + 字幕，无聊天框。
  const runProactive = async () => {
    if (!premium || !voiceOn || !aliveRef.current || !detectingRef.current) return;
    if (proactiveBusyRef.current) return;
    const now = Date.now();
    if (now - lastErrorSpeakRef.current < PROACTIVE_ERROR_GUARD_MS) return; // 错误优先
    if (now - lastSpeakRef.current < 2500) return; // 避免与其它播报抢话
    proactiveBusyRef.current = true;
    try {
      const rate = Math.round(sessionMatchRate.current || 0);
      const ec = errorCountsRef.current;
      const entries = Object.entries(ec)
        .filter(([, v]) => v > 0)
        .sort((a, b) => b[1] - a[1]);
      const mainErr = entries.length ? entries[0][0] : '';
      const situation = mainErr
        ? `手型检测练琴中，当前整体正确率约${rate}%，最近较多出现「${mainErr}」`
        : `手型检测练琴中，当前整体正确率约${rate}%，手型基本正确`;
      const r = await companionChatApi(
        coachId,
        '同学',
        [],
        'proactive',
        '',
        situation,
      );
      if (!aliveRef.current || !detectingRef.current) return;
      const text = ((r && r.text) || '').trim();
      // 再次错误优先：等 AI 回来的这几秒里若刚播过错误，就放弃这条，避免抢话
      if (text && Date.now() - lastErrorSpeakRef.current >= PROACTIVE_ERROR_GUARD_MS) {
        const p = profileRef.current || {};
        lastSpeakRef.current = Date.now();
        speak(text, {
          rate: p.speechRate || 1.0,
          pitch: p.pitch || 1.0,
          coachId: coachId || p.id,
          voiceId: p.voiceId || 0,
        });
        setAiSubtitle(text);
        if (aiSubtitleTimer.current) clearTimeout(aiSubtitleTimer.current);
        aiSubtitleTimer.current = setTimeout(() => {
          if (aliveRef.current) setAiSubtitle('');
        }, AI_SUBTITLE_MS);
      }
    } catch (e) {
    } finally {
      proactiveBusyRef.current = false;
    }
  };

  // 每次回到这页都按当前乐器设一遍（在别的页换了乐器）。
  useEffect(() => {
    const apply = () => {
      try {
        if (TutuDetector && TutuDetector.setIgnoreHooked) {
          TutuDetector.setIgnoreHooked(currentInstrument() === 'guzheng');
        }
      } catch (e) {}
    };
    apply();
    return navigation?.addListener?.('focus', apply);
  }, [navigation]);

  const onDetectorResult = e => {
    if (!aliveRef.current) return;
    const r = {...(e?.nativeEvent || {})};
    // 古筝本来就要勾着手指弹，不报勾指。
    if (currentInstrument() === 'guzheng' && Array.isArray(r.errors)) {
      r.errors = r.errors.filter(x => String(x).indexOf('勾指') < 0);
    }
    // 原生预览就绪信号：隐藏占位、清除可能的权限灰屏标记。
    if (r.previewReady) {
      setCameraReady(true);
      setCameraDenied(false);
      return;
    }
    if (typeof r.matchRate === 'number') {
      setMatchRate(r.matchRate);
      sessionMatchRate.current = r.matchRate;
    }
    const hasError = Array.isArray(r.errors) && r.errors.length > 0;
    if (hasError) {
      setErrorText(r.errors[0]);
      // 原生侧权限被拒会回传「未获得摄像头权限」，升级为明确的去设置引导。
      if (typeof r.errors[0] === 'string' && r.errors[0].indexOf('权限') >= 0) {
        setCameraDenied(true);
      }
    } else if (r.hasMatch && r.pass) {
      setErrorText('');
    }
    if (!detecting) return;
    onPracticeError(hasError);
    // 周期匹配统计（免费版周期报警用）。
    if (r.hasMatch || hasError) {
      periodTotalRef.current += 1;
      if (!hasError && r.pass) periodMatchRef.current += 1;
    }
    // 累计各错误类型帧数：从原生回传的错误名（如「左手塌掌」「右手扁指」）里识别类型，
    // 用于结束总结的「错误类型分布」。
    if (hasError) {
      for (const es of r.errors) {
        if (typeof es !== 'string') continue;
        if (es.indexOf('塌掌') >= 0) errorCountsRef.current.塌掌 += 1;
        if (es.indexOf('扁指') >= 0) errorCountsRef.current.扁指 += 1;
        if (es.indexOf('勾指') >= 0) errorCountsRef.current.勾指 += 1;
      }
    }
    // 无手提醒（AI 陪练版）：连续 10 秒检测不到手 → 播报一句，按冷却节流。
    const now0 = Date.now();
    if (r.handDetected) {
      lastHandSeenRef.current = now0;
    } else if (premium && voiceOn) {
      const noHandFor = now0 - (lastHandSeenRef.current || sessionStart.current);
      if (
        noHandFor > NO_HAND_AFTER_MS &&
        now0 - lastNoHandSpeakRef.current > NO_HAND_COOLDOWN_MS
      ) {
        lastNoHandSpeakRef.current = now0;
        const p = profileRef.current || {};
        const list =
          p.noHandReminders && p.noHandReminders.length
            ? p.noHandReminders
            : DEFAULT_NO_HAND;
        coachSpeak(pick(list), {force: true});
      }
    }
    // AI 实时语音反馈（对应安卓 AICoach.processFrameResult）：
    // 在一个「播报周期」（= 播报频率时长）内累计匹配/错误，到周期末再判断——
    // 只有「周期匹配率 < 达标匹配率」且确有错误时，才播报这一周期里最主要的错误；
    // 表现达标则不报错（仅按间隔偶尔鼓励）。避免「一帧错就立刻播报」。
    if (premium && voiceOn) {
      const p = profileRef.current || {};
      if (r.hasMatch || hasError) {
        if (hasError) {
          aiPeriodMismatchRef.current += 1;
          for (const es of r.errors) {
            if (typeof es === 'string') {
              aiPeriodErrRef.current[es] = (aiPeriodErrRef.current[es] || 0) + 1;
            }
          }
        } else if (r.pass) {
          aiPeriodMatchRef.current += 1;
        }
      }
      const nowAi = Date.now();
      if (nowAi - aiPeriodStartRef.current >= speakCooldownRef.current) {
        const total = aiPeriodMatchRef.current + aiPeriodMismatchRef.current;
        const periodRate =
          total > 0 ? (aiPeriodMatchRef.current / total) * 100 : 100;
        const belowTarget = periodRate < matchTargetRef.current;
        const errEntries = Object.entries(aiPeriodErrRef.current);
        if (belowTarget && errEntries.length) {
          // #3 固定错误提示：直接播报「左手塌掌 / 右手扁指」等 APP 内置 4 字提示
          //（不再用老师可编辑的纠错模板）。并记录时刻，用于「错误优先于智能陪聊」。
          errEntries.sort((a, b) => b[1] - a[1]);
          const dominant = errEntries[0][0];
          coachSpeak(dominant);
          lastErrorSpeakRef.current = nowAi;
        }
        // 通用鼓励/点评改由「智能 AI 主动语句」承担（见 proactive 定时器），此处不再本地播报，
        // 避免和智能语句重复/抢话。
        aiPeriodStartRef.current = nowAi;
        aiPeriodMatchRef.current = 0;
        aiPeriodMismatchRef.current = 0;
        aiPeriodErrRef.current = {};
      }
    }
  };

  // 把检测结果落地为“已设置/未检测到手”的统一提示。
  const reportTemplateResult = res => {
    if (res && (res.hasLeft || res.hasRight)) {
      setHasTemplate(true);
      Alert.alert(
        '模版已设置',
        `已记录${res.hasLeft ? '左手' : ''}${
          res.hasLeft && res.hasRight ? '、' : ''
        }${res.hasRight ? '右手' : ''}目标手型，开始对照练习吧！`,
      );
    } else {
      Alert.alert('未检测到手', '请选择一张手部清晰、完整对准镜头的照片再试一次。');
    }
  };

  // 从一张本地图片设置模版（拍照 / 相册）。native 需要文件系统路径，去掉 file:// 前缀。
  const applyTemplateFromUri = async uri => {
    if (!uri) return;
    const path = uri.replace(/^file:\/\//, '');
    try {
      const res = await TutuDetector.setTemplateFromImage(path);
      reportTemplateResult(res);
    } catch (err) {
      Alert.alert('设置失败', String(err?.message || err));
    }
  };

  const pickTemplateFrom = async source => {
    const r =
      source === 'camera'
        ? await captureFromCamera()
        : await pickFromGallery({maxWidth: 1280, maxHeight: 1280, quality: 0.92});
    if (!r || r.cancelled) return;
    if (r.error) {
      if (r.error === 'no_module') {
        Alert.alert('暂不可用', '图片选择组件未就绪，请稍后重试。');
      } else if (r.error === 'permission') {
        Alert.alert(
          '需要授权',
          source === 'camera'
            ? '请在「设置」中允许兔兔教练使用相机。'
            : '请在「设置」中允许兔兔教练访问相册。',
        );
      } else {
        Alert.alert('选择失败', String(r.error));
      }
      return;
    }
    await applyTemplateFromUri(r.uri);
  };

  // 定格当前实时画面为模版（需正在检测）。
  const captureLiveTemplate = async () => {
    try {
      const res = await TutuDetector.captureTemplateFromLive();
      reportTemplateResult(res);
    } catch (err) {
      Alert.alert('设置失败', String(err?.message || err));
    }
  };

  // 选择模版来源：拍照 / 相册（+ 检测中可定格当前画面），对应安卓 showTemplateSourceDialog。
  const onSetTemplate = () => {
    const buttons = [
      {text: '拍照', onPress: () => pickTemplateFrom('camera')},
      {text: '从相册选择', onPress: () => pickTemplateFrom('gallery')},
    ];
    if (detecting) {
      buttons.push({text: '定格当前画面', onPress: captureLiveTemplate});
    }
    buttons.push({text: '取消', style: 'cancel'});
    Alert.alert('设置目标手型', '选择手型模版来源', buttons, {cancelable: true});
  };

  const onToggleDetect = async () => {
    if (!detecting) {
      sessionStart.current = Date.now();
      if (activeTimerRef.current) activeTimerRef.current.dispose();
      activeTimerRef.current = createActiveTimer();
      setMatchRate(0);
      setElapsedSec(0);
      setErrorText('');
      resetSession();
      lastSpeakRef.current = 0;
      lastEncourageRef.current = Date.now();
      periodMatchRef.current = 0;
      periodTotalRef.current = 0;
      periodSecRef.current = 0;
      errorCountsRef.current = {塌掌: 0, 扁指: 0, 勾指: 0};
      aiPeriodStartRef.current = Date.now();
      aiPeriodMatchRef.current = 0;
      aiPeriodMismatchRef.current = 0;
      aiPeriodErrRef.current = {};
      lastHandSeenRef.current = Date.now();
      lastNoHandSpeakRef.current = 0;
      lastErrorSpeakRef.current = 0;
      setDetecting(true);
      detectingRef.current = true;
      // #3 启动智能 AI 主动语句定时器（仅 AI 陪练版）。
      if (premium) {
        if (proactiveTimer.current) clearInterval(proactiveTimer.current);
        proactiveTimer.current = setInterval(
          runProactive,
          proactiveIntervalMsRef.current,
        );
      }
      tickTimer.current = setInterval(() => {
        setElapsedSec(Math.floor((Date.now() - sessionStart.current) / 1000));
        // 免费版周期报警：每 ALARM_PERIOD_SEC 秒评估周期匹配率，过低则播放铃声。
        periodSecRef.current += 1;
        if (periodSecRef.current >= periodTargetRef.current) {
          periodSecRef.current = 0;
          const total = periodTotalRef.current;
          const rate = total > 0 ? (periodMatchRef.current / total) * 100 : 100;
          if (!premium && total > 0 && rate < matchTargetRef.current) {
            playAlarmId(alarmIdRef.current);
          }
          periodMatchRef.current = 0;
          periodTotalRef.current = 0;
        }
      }, 1000);
      // 开场问候（AI 陪练版）：优先用分身「问候语」，没有则用默认开场白。
      if (premium && voiceOn) {
        const p = profileRef.current || {};
        coachSpeak(p.greeting || '开始监测，注意保持正确手型', {force: true});
      }
      return;
    }
    setDetecting(false);
    detectingRef.current = false;
    if (tickTimer.current) {
      clearInterval(tickTimer.current);
      tickTimer.current = null;
    }
    if (proactiveTimer.current) {
      clearInterval(proactiveTimer.current);
      proactiveTimer.current = null;
    }
    setAiSubtitle('');
    stopSpeak();
    stopAlarm();
    // 只算前台活跃时间：检测时切到别的 App、兔兔教练在后台的那段不计入。
    const activeTimer = activeTimerRef.current;
    const minutes = activeTimer
      ? Math.max(0, activeTimer.elapsedMinutes())
      : Math.max(0, (Date.now() - sessionStart.current) / 60000);
    if (activeTimer) {
      activeTimer.dispose();
      activeTimerRef.current = null;
    }
    if (minutes < 0.05) return; // 太短不计
    const rate = sessionMatchRate.current || 0;
    // 更新打卡/连续天数/积分/成就（对应 RabbitCompanion.onPracticeEnd）。
    try {
      await onPracticeEnd(rate, Math.max(1, Math.round(minutes)));
    } catch (e) {}
    try {
      await syncPractice(getDeviceId(), Number(minutes.toFixed(2)), rate);
      // AI 陪练版：请求个性化点评并语音播报（对应 speakLong）。
      if (premium) {
        const s = await requestSummary({
          coachId,
          minutes: Number(minutes.toFixed(1)),
          matchRate: rate,
        });
        if (s && s.ok && s.text) {
          const p = profileRef.current || {};
          // 表现优秀（匹配率≥85%）时，用分身「庆祝语」作为点评开头。
          const celebs = p.celebrations || p.celebrationPhrases;
          const cheer =
            rate >= 85 && celebs && celebs.length ? pick(celebs) + ' ' : '';
          const fullText = cheer + s.text;
          if (voiceOn) {
            speak(fullText, {
              rate: p.speechRate || 1.0,
              pitch: p.pitch || 1.0,
              coachId: coachId || p.id,
              voiceId: s.voice_id || p.voiceId || 0,
            });
          }
          // 安卓风格总结弹窗：时长 / 正确率 / 正确·不正确用时 / 错误类型分布 / AI 点评。
          const durSec = Math.round(minutes * 60);
          const okSec = Math.round((durSec * rate) / 100);
          const ec = errorCountsRef.current;
          const totalErr = ec.塌掌 + ec.扁指 + ec.勾指;
          const breakdown = ['塌掌', '扁指', '勾指']
            .filter(t => ec[t] > 0)
            .map(t => ({
              name: t,
              count: ec[t],
              percent: totalErr > 0 ? Math.round((ec[t] / totalErr) * 100) : 0,
            }));
          setSummary({
            minutes: Math.max(1, Math.round(minutes)),
            durSec,
            rate: Math.round(rate),
            correctSec: okSec,
            incorrectSec: Math.max(0, durSec - okSec),
            errorBreakdown: breakdown,
            comment: fullText,
          });
          setShowSummary(true);
        }
      }
    } catch (e) {
      // 离线时静默：练习数据下次再补传（可接入本地缓存重试）
    }
  };

  const onSelectAlarm = async sound => {
    if (!sound.free && !vip) {
      Alert.alert('会员铃声', '该铃声为会员专属，开通会员后可使用。');
      return;
    }
    setAlarmId(sound.id);
    alarmIdRef.current = sound.id;
    await setItem('alarm_sound_id', sound.id);
    playAlarmId(sound.id); // 选择即预览（对应安卓 selectAlarm + playPreview）
    setShowRingtone(false);
  };

  const onToggleVoice = async on => {
    setVoiceOn(on);
    await setVoiceEnabled(on);
    if (!on) stopSpeak();
  };

  // 第二张卡：免费版=铃声选择；AI 陪练版=选择教练。
  const onSecondCard = () => {
    if (premium) {
      // 传入 premium，确保选完教练返回检测页时仍是 AI 陪练版（保留语音）。
      navigation.navigate('AISelect', {returnTo: 'Detection', premium: true});
    } else {
      setShowRingtone(true);
    }
  };

  return (
    <View style={styles.container}>
      <StatusBar
        barStyle={colors.statusBarStyle}
        backgroundColor="transparent"
        translucent
      />

      <Image
        source={
          mode === 'dark' ? Images.detectHeaderDark : Images.detectHeaderLight
        }
        style={styles.pageHeaderWash}
        resizeMode="cover"
        pointerEvents="none"
      />
      <View style={styles.safe}>
      <ScreenHeader
        title={premium ? 'AI手型陪练' : '手型检测'}
        onBack={handleBack}
        onTitleLongPress={() => setShowSettings(true)}
        variant="detect"
        right={
          <TouchableOpacity
            onPress={() => setShowSettings(true)}
            hitSlop={{top: 12, bottom: 12, left: 12, right: 12}}
            accessibilityLabel="检测设置">
            <Text style={styles.gearText}>⚙</Text>
          </TouchableOpacity>
        }
      />

      <ScrollView
        style={styles.bodyScroll}
        contentContainerStyle={styles.body}
        showsVerticalScrollIndicator={false}>
        <View style={styles.actionRow}>
          <TouchableOpacity
            style={styles.actionCard}
            activeOpacity={0.9}
            onPress={onSetTemplate}>
            <Image
              source={
                mode === 'dark'
                  ? Images.detectCameraDark
                  : Images.detectCameraLight
              }
              style={styles.actionIcon}
              resizeMode="contain"
            />
            <View style={styles.actionTextCol}>
              <Text style={styles.actionTitle}>拍照/选模版</Text>
              <Text style={styles.actionHint}>
                {hasTemplate ? '已设置' : '点击拍照'}
              </Text>
            </View>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.actionCard}
            activeOpacity={0.9}
            onPress={onSecondCard}>
            <Image
              source={
                premium
                  ? mode === 'dark'
                    ? Images.detectCoachHeadDark
                    : Images.detectCoachHeadLight
                  : mode === 'dark'
                    ? Images.detectRingtoneDark
                    : Images.detectRingtoneLight
              }
              style={styles.actionIcon}
              resizeMode="contain"
            />
            <View style={styles.actionTextCol}>
              <Text style={styles.actionTitle}>
                {premium ? '兔兔教练' : '铃声选择'}
              </Text>
              <Text style={styles.actionHint}>点击选择</Text>
            </View>
          </TouchableOpacity>
        </View>

        <View style={styles.cameraWrap}>
          <View style={styles.cameraBox}>
            {TutuDetectorView ? (
              <TutuDetectorView
                style={StyleSheet.absoluteFill}
                active={detecting}
                useFrontCamera={useFrontCamera}
                onResult={onDetectorResult}
              />
            ) : null}
            {!cameraReady && !cameraDenied ? (
              <Text style={styles.cameraPlaceholder}>相机预览</Text>
            ) : null}
            {!cameraDenied ? (
              <TouchableOpacity
                style={styles.camFlipBtn}
                activeOpacity={0.85}
                onPress={() => setUseFrontCamera(v => !v)}>
                <Image
                  source={
                    mode === 'dark'
                      ? Images.detectFlipDark
                      : Images.detectFlipLight
                  }
                  style={styles.camFlipIcon}
                  resizeMode="contain"
                />
              </TouchableOpacity>
            ) : null}
            {cameraDenied ? (
              <View style={styles.permOverlay}>
                <Text style={styles.permTitle}>无法显示相机画面</Text>
                <Text style={styles.permDesc}>
                  请在「设置 → 兔兔教练 → 相机」中允许使用相机，然后返回本页重试。
                </Text>
                <TouchableOpacity
                  style={styles.permBtn}
                  activeOpacity={0.85}
                  onPress={() => {
                    Linking.openSettings().catch(() => {});
                  }}>
                  <Text style={styles.permBtnText}>去设置开启相机</Text>
                </TouchableOpacity>
              </View>
            ) : null}
            {detecting && errorText && !cameraDenied ? (
              <View style={styles.errorBanner}>
                <Text style={styles.errorBannerText}>{errorText}</Text>
              </View>
            ) : null}
            {premium && aiSubtitle && !cameraDenied ? (
              <View style={styles.aiSubtitleBanner}>
                <Text style={styles.aiSubtitleText}>{aiSubtitle}</Text>
              </View>
            ) : null}
          </View>
          <View style={styles.rabbitOverlay} pointerEvents="none">
            {/* 蓝湖切片已含圆形头像 + 「兔兔老师」标，勿再叠一层标签 */}
            <Image
              source={
                mode === 'dark'
                  ? Images.detectRabbitMascotDark
                  : Images.detectRabbitMascotLight
              }
              style={styles.rabbitAvatar}
              resizeMode="contain"
            />
          </View>
        </View>

        <View style={styles.statsCard}>
          <View style={styles.templateRow}>
            <Text style={styles.templateText}>目标手型模版</Text>
            <Text style={hasTemplate ? styles.templateSet : styles.templateMuted}>
              {hasTemplate ? '已设置' : '未设置'}
            </Text>
          </View>
          {/* 蓝湖「目标手型模版」为静态模版参数展示（与安卓 activity_main 硬编码一致）：
              正确 30s｜不正确 10s｜占比 20%。实时统计走结束后的总结弹窗，不占此行。 */}
          <Text style={styles.statsPink}>正确：30s｜不正确：10s｜占比：20%</Text>
        </View>
        <MetronomeCard variant="detect" />
      </ScrollView>

      <LanhuCTA
        title={detecting ? '停止' : '启动'}
        fontSize={mode === 'dark' ? 15 : 16}
        onPress={onToggleDetect}
      />

      <Modal
        visible={showSummary}
        transparent
        animationType="fade"
        onRequestClose={() => {
          stopSpeak();
          setShowSummary(false);
        }}>
        <View style={styles.modalBackdrop}>
          <View style={styles.summaryCard}>
            <Text style={styles.summaryTitle}>本次练习点评</Text>
            <View style={styles.summaryStatsRow}>
              <View style={styles.summaryStat}>
                <Text style={styles.summaryStatNum}>{summary?.minutes ?? 0}</Text>
                <Text style={styles.summaryStatLabel}>练习分钟</Text>
              </View>
              <View style={styles.summaryStat}>
                <Text style={styles.summaryStatNum}>{summary?.rate ?? 0}%</Text>
                <Text style={styles.summaryStatLabel}>手型正确率</Text>
              </View>
            </View>
            <Text style={styles.summaryDetail}>
              正确用时 {summary?.correctSec ?? 0}s ｜ 待改进 {summary?.incorrectSec ?? 0}s
            </Text>
            {summary?.errorBreakdown && summary.errorBreakdown.length ? (
              <View style={styles.breakdownBox}>
                <Text style={styles.breakdownTitle}>错误类型分布</Text>
                {summary.errorBreakdown.map(b => (
                  <View key={b.name} style={styles.breakdownRow}>
                    <Text style={styles.breakdownName}>{b.name}</Text>
                    <View style={styles.breakdownBarTrack}>
                      <View
                        style={[styles.breakdownBarFill, {width: `${b.percent}%`}]}
                      />
                    </View>
                    <Text style={styles.breakdownVal}>
                      {b.count}次 · {b.percent}%
                    </Text>
                  </View>
                ))}
              </View>
            ) : (
              <Text style={styles.breakdownEmpty}>本次未检测到明显手型问题 👍</Text>
            )}
            <ScrollView style={styles.summaryCommentBox}>
              <Text style={styles.summaryComment}>{summary?.comment || ''}</Text>
            </ScrollView>
            <TouchableOpacity
              style={styles.summaryBtn}
              activeOpacity={0.85}
              onPress={() => {
                stopSpeak();
                setShowSummary(false);
              }}>
              <Text style={styles.summaryBtnText}>好的</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal
        visible={showRingtone}
        transparent
        animationType="fade"
        onRequestClose={() => setShowRingtone(false)}>
        <TouchableOpacity
          style={styles.modalBackdrop}
          activeOpacity={1}
          onPress={() => setShowRingtone(false)}>
          <TouchableOpacity activeOpacity={1} style={styles.modalCard}>
            <Text style={styles.modalTitle}>铃声选择</Text>
            <View style={styles.voiceRow}>
              <Text style={styles.voiceLabel}>AI语音播报</Text>
              <Switch
                value={voiceOn}
                onValueChange={onToggleVoice}
                trackColor={{true: colors.primary, false: '#ccc'}}
              />
            </View>
            <ScrollView style={styles.alarmList}>
              {ALARM_SOUNDS.map(s => {
                const active = s.id === alarmId;
                const locked = !s.free && !vip;
                return (
                  <TouchableOpacity
                    key={s.id}
                    style={styles.alarmItem}
                    activeOpacity={0.7}
                    onPress={() => onSelectAlarm(s)}>
                    <Text
                      style={[styles.alarmName, locked && styles.alarmLocked]}>
                      {s.name}
                      {locked ? ' 🔒' : ''}
                    </Text>
                    {active ? <Text style={styles.alarmCheck}>✓</Text> : null}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <TouchableOpacity
              style={styles.modalClose}
              onPress={() => setShowRingtone(false)}>
              <Text style={styles.modalCloseText}>关闭</Text>
            </TouchableOpacity>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      <Modal
        visible={showSettings}
        transparent
        animationType="fade"
        onRequestClose={() => setShowSettings(false)}>
        <TouchableOpacity
          style={styles.modalBackdrop}
          activeOpacity={1}
          onPress={() => setShowSettings(false)}>
          <TouchableOpacity activeOpacity={1} style={styles.modalCard}>
            <Text style={styles.modalTitle}>检测设置</Text>
            <ScrollView style={styles.alarmList}>
              <Text style={styles.settingLabel}>
                灵敏度（角度阈值，越小越严格）
              </Text>
              <View style={styles.stepperRow}>
                <TouchableOpacity
                  style={styles.stepBtn}
                  activeOpacity={0.7}
                  onPress={() =>
                    applySettings(
                      {...settings, angle: (settings.angle || 25) - 1},
                      true,
                    )
                  }>
                  <Text style={styles.stepBtnText}>－</Text>
                </TouchableOpacity>
                <View style={styles.stepValueWrap}>
                  <Text style={styles.stepValue}>{settings.angle || 25}°</Text>
                </View>
                <TouchableOpacity
                  style={styles.stepBtn}
                  activeOpacity={0.7}
                  onPress={() =>
                    applySettings(
                      {...settings, angle: (settings.angle || 25) + 1},
                      true,
                    )
                  }>
                  <Text style={styles.stepBtnText}>＋</Text>
                </TouchableOpacity>
              </View>
              <View style={styles.segRow}>
                {ANGLE_PRESETS.map(o => (
                  <TouchableOpacity
                    key={o.key}
                    style={[
                      styles.segItem,
                      settings.angle === o.angle && styles.segItemActive,
                    ]}
                    onPress={() =>
                      applySettings({...settings, angle: o.angle}, true)
                    }>
                    <Text
                      style={[
                        styles.segText,
                        settings.angle === o.angle && styles.segTextActive,
                      ]}>
                      {o.label} {o.angle}°
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.settingLabel}>监测周期（秒）</Text>
              <View style={styles.segRow}>
                {PERIOD_OPTIONS.map(v => (
                  <TouchableOpacity
                    key={v}
                    style={[
                      styles.segItem,
                      settings.period === v && styles.segItemActive,
                    ]}
                    onPress={() =>
                      applySettings({...settings, period: v}, true)
                    }>
                    <Text
                      style={[
                        styles.segText,
                        settings.period === v && styles.segTextActive,
                      ]}>
                      {v}s
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.settingLabel}>达标匹配率（%）</Text>
              <View style={styles.segRow}>
                {MATCH_OPTIONS.map(v => (
                  <TouchableOpacity
                    key={v}
                    style={[
                      styles.segItem,
                      settings.matchTarget === v && styles.segItemActive,
                    ]}
                    onPress={() =>
                      applySettings({...settings, matchTarget: v}, true)
                    }>
                    <Text
                      style={[
                        styles.segText,
                        settings.matchTarget === v && styles.segTextActive,
                      ]}>
                      {v}%
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.settingLabel}>AI 播报频率</Text>
              <View style={styles.segRow}>
                {FREQ_OPTIONS.map(o => (
                  <TouchableOpacity
                    key={o.key}
                    style={[
                      styles.segItem,
                      settings.speakFreq === o.key && styles.segItemActive,
                    ]}
                    onPress={() =>
                      applySettings({...settings, speakFreq: o.key}, true)
                    }>
                    <Text
                      style={[
                        styles.segText,
                        settings.speakFreq === o.key && styles.segTextActive,
                      ]}>
                      {o.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>
            <TouchableOpacity
              style={styles.modalClose}
              onPress={() => setShowSettings(false)}>
              <Text style={styles.modalCloseText}>完成</Text>
            </TouchableOpacity>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>
      </View>
    </View>
  );
};

const makeStyles = (colors, mode) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.bg,
    },
    safe: {
      flex: 1,
      backgroundColor: 'transparent',
    },
    pageHeaderWash: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      height: 220,
    },
    headerWrap: {
    height: 52,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  headerGradient: {
    ...StyleSheet.absoluteFillObject,
    flexDirection: 'row',
  },
  headerStripe: {
    flex: 1,
    height: '100%',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
  },
  backHit: {
    width: 40,
    justifyContent: 'center',
  },
  backText: {
    fontSize: 22,
    color: '#FFFFFF',
    fontWeight: '300',
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  headerSpacer: {
    width: 40,
  },
  bodyScroll: {flex: 1},
  // 蓝湖 手型检测：内容 y98 起，左右 15；卡 165×70 r10 → 相机 345×345 r10 → 模版 345×70 → 节拍器 345×100，间距 10
  body: {
    paddingHorizontal: px(15),
    paddingTop: px(10),
    paddingBottom: px(5),
  },
  actionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: px(10),
  },
  actionCard: {
    width: px(165),
    height: px(70),
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: mode === 'dark' ? '#131444' : '#FFFFFF',
    borderRadius: px(10),
    paddingLeft: px(10),
    paddingTop: px(13),
  },
  actionIcon: {
    width: px(44),
    height: px(44),
    marginRight: px(10),
  },
  actionTextCol: {
    flex: 1,
  },
  actionTitle: {
    fontSize: px(15),
    lineHeight: px(21),
    fontWeight: '600',
    color: mode === 'dark' ? '#FFFFFF' : '#261216',
    marginTop: px(1),
  },
  actionHint: {
    fontSize: px(12),
    lineHeight: px(17),
    color: '#979797',
    marginTop: px(3),
  },
  cameraWrap: {
    width: px(345),
    height: px(345),
    marginBottom: px(10),
  },
  cameraBox: {
    flex: 1,
    backgroundColor: mode === 'dark' ? '#0A0818' : '#D8D8D8',
    borderRadius: px(10),
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  cameraPlaceholder: {
    fontSize: 14,
    color: colors.textSecondary,
  },
  camFlipBtn: {
    position: 'absolute',
    top: px(15),
    right: px(15),
    width: px(40),
    height: px(40),
    borderRadius: px(20),
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.2)',
  },
  camFlipText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#fff',
  },
  permOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    backgroundColor: 'rgba(0,0,0,0.04)',
  },
  permTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.textPrimary,
    marginBottom: 8,
  },
  permDesc: {
    fontSize: 13,
    lineHeight: 20,
    color: colors.textSecondary,
    textAlign: 'center',
    marginBottom: 16,
  },
  permBtn: {
    backgroundColor: colors.primary,
    paddingVertical: 10,
    paddingHorizontal: 22,
    borderRadius: 22,
  },
  permBtnText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '700',
  },
  rabbitOverlay: {
    position: 'absolute',
    right: px(2),
    bottom: px(8),
    zIndex: 5,
  },
  rabbitAvatar: {
    width: px(66),
    height: px(105),
  },
  camFlipIcon: {width: px(24), height: px(24)},
  statsCard: {
    backgroundColor: mode === 'dark' ? '#131444' : '#FFFFFF',
    borderRadius: px(10),
    height: px(70),
    paddingHorizontal: px(15),
    paddingTop: px(12),
    marginBottom: px(10),
  },
  templateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: px(7),
  },
  templateText: {
    fontSize: px(14),
    lineHeight: px(20),
    fontWeight: '600',
    color: mode === 'dark' ? '#FFFFFF' : '#261216',
  },
  templateMuted: {
    fontSize: px(14),
    lineHeight: px(20),
    color: '#979797',
  },
  templateSet: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.accent,
  },
  errorBanner: {
    position: 'absolute',
    left: 10,
    top: 10,
    right: 10,
    backgroundColor: 'rgba(244,67,54,0.92)',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  errorBannerText: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'center',
  },
  aiSubtitleBanner: {
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: 10,
    backgroundColor: 'rgba(255,90,127,0.92)',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  aiSubtitleText: {
    color: '#fff',
    fontSize: 13.5,
    fontWeight: '600',
    lineHeight: 20,
  },
  statsPink: {
    fontSize: px(14),
    lineHeight: px(20),
    fontWeight: '600',
    color: mode === 'dark' ? '#B595FF' : '#FF355F',
  },
  metroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  metroDetect: {
    marginTop: 2,
  },
  footer: {
    paddingHorizontal: 20,
    paddingBottom: 28,
    paddingTop: 8,
  },
  ctaOuter: {
    height: 44,
    borderRadius: 22,
    overflow: 'hidden',
    justifyContent: 'center',
  },
  ctaGradientRow: {
    ...StyleSheet.absoluteFillObject,
    flexDirection: 'row',
  },
  btnStripe: {
    flex: 1,
    height: '100%',
  },
  ctaLabelWrap: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
  },
  ctaLabel: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalCard: {
    width: '82%',
    maxHeight: '70%',
    backgroundColor: colors.card,
    borderRadius: 16,
    padding: 18,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 12,
    textAlign: 'center',
  },
  summaryCard: {
    width: '85%',
    maxHeight: '76%',
    backgroundColor: colors.card,
    borderRadius: 18,
    padding: 20,
  },
  summaryTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.textPrimary,
    textAlign: 'center',
    marginBottom: 16,
  },
  summaryStatsRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    marginBottom: 12,
  },
  summaryStat: {
    alignItems: 'center',
  },
  summaryStatNum: {
    fontSize: 26,
    fontWeight: '800',
    color: colors.accent,
  },
  summaryStatLabel: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 4,
  },
  summaryDetail: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    marginBottom: 14,
  },
  breakdownBox: {
    backgroundColor: colors.cardAlt,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 14,
  },
  breakdownTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 8,
  },
  breakdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  breakdownName: {
    width: 40,
    fontSize: 13,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  breakdownBarTrack: {
    flex: 1,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.inputBg,
    marginHorizontal: 8,
    overflow: 'hidden',
  },
  breakdownBarFill: {
    height: '100%',
    borderRadius: 4,
    backgroundColor: colors.primary,
  },
  breakdownVal: {
    width: 78,
    fontSize: 12,
    color: colors.textSecondary,
    textAlign: 'right',
  },
  breakdownEmpty: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    marginBottom: 14,
  },
  summaryCommentBox: {
    maxHeight: 200,
    backgroundColor: colors.cardAlt,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 16,
  },
  summaryComment: {
    fontSize: 15,
    lineHeight: 24,
    color: colors.textPrimary,
  },
  summaryBtn: {
    backgroundColor: colors.primary,
    borderRadius: 24,
    paddingVertical: 12,
    alignItems: 'center',
  },
  summaryBtnText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
  voiceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    paddingHorizontal: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.divider,
    marginBottom: 4,
  },
  voiceLabel: {fontSize: 15, fontWeight: '600', color: colors.textPrimary},
  alarmList: {flexGrow: 0},
  alarmItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 13,
    paddingHorizontal: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.divider,
  },
  alarmName: {fontSize: 15, color: colors.textPrimary},
  alarmLocked: {color: colors.textSecondary},
  alarmCheck: {fontSize: 16, color: colors.accent, fontWeight: '700'},
  modalClose: {
    marginTop: 14,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCloseText: {color: '#fff', fontSize: 15, fontWeight: '700'},
  gearText: {fontSize: 20, color: '#333333'},
  settingLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textPrimary,
    marginTop: 14,
    marginBottom: 8,
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    marginBottom: 10,
  },
  stepBtn: {
    width: 46,
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
  },
  stepBtnText: {
    fontSize: 22,
    lineHeight: 26,
    color: colors.accent,
    fontWeight: '700',
  },
  stepValueWrap: {
    minWidth: 72,
    alignItems: 'center',
  },
  stepValue: {
    fontSize: 22,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  segRow: {flexDirection: 'row', gap: 8},
  segItem: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.divider,
    alignItems: 'center',
    backgroundColor: colors.card,
  },
  segItemActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  segText: {fontSize: 13, color: colors.textPrimary, fontWeight: '600'},
  segTextActive: {color: '#fff'},
  });

export default DetectionScreen;
