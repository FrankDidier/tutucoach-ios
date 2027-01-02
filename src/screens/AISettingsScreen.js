import {SafeAreaView as EdgeSafeArea, useSafeAreaInsets} from 'react-native-safe-area-context';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  TouchableOpacity,
  ScrollView,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  StatusBar,
  Image,
  Alert,
  ActivityIndicator,
  ActionSheetIOS,
  Dimensions,
} from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import {Images} from '../assets/images';
import ScreenHeader from '../components/ScreenHeader';
import {useTheme} from '../theme/ThemeContext';
import {pickFromGallery} from '../services/imagePicker';
import {
  listAllCoaches,
  saveCoach,
  deleteCoach,
  uploadAvatar,
  cloneVoice,
  absAvatarUrl,
  isAdminRole,
  isOrgTeacher,
} from '../services/coachAdmin';
import {
  isRecorderAvailable,
  startRecording,
  stopRecording,
  cancelRecording,
} from '../services/recorder';
import {getDeviceId, getPreviousUserId} from '../services/device';
import {currentInstrument, instrumentName} from '../services/instrument';
import InstrumentPickerModal from '../components/InstrumentPickerModal';
import LanguagePickerModal from '../components/LanguagePickerModal';
import {personaLanguage, withLanguage} from '../services/languages';
import {KnowledgeCard, ReactionsCard} from '../components/CoachWords';

const {width: SCREEN_W} = Dimensions.get('window');
const px = n => Math.round((n * SCREEN_W) / 375);

// 人设「懒人框架」示例：一键填入，老师照着改即可。
const PERSONA_EXAMPLE =
  '身份：教龄15年的钢琴老师\n' +
  '性格：温柔耐心，但对手型要求严格\n' +
  '语言：中文\n' +
  '说话风格：轻声细语、爱用鼓励的话\n' +
  '口头禅：我们慢慢来\n' +
  '对学生的态度：先肯定再纠正，从不凶';

function emptyDraft() {
  return {
    id: '',
    name: '',
    systemPrompt: '',
    greeting: '',
    rentPrice: '80',
    hourPrice: '',
    knowledge: '',
    reactions: {},
    voiceId: 0,
    mmVoice: '',
    avatarUrl: '',
    // 新建默认 class：仅班级学生可见
    visibility: 'class',
    instrument: currentInstrument() || 'piano',
    status: '',
    reviewNote: '',
    ownerId: '',
  };
}

// 待审核的改动里，这两项有时是 JSON 字符串。
const parsed = (v, dft) => {
  if (typeof v !== 'string') return v || dft;
  try {
    return JSON.parse(v) || dft;
  } catch (e) {
    return dft;
  }
};
const asList = v => {
  const a = parsed(v, []);
  return Array.isArray(a) ? a : [];
};
const asDict = v => {
  const d = parsed(v, {});
  return d && typeof d === 'object' && !Array.isArray(d) ? d : {};
};

function coachToDraft(c) {
  const p = c.pending || null;
  const pick = (snake, camel, dft) =>
    p && p[snake] != null ? p[snake] : c[camel] != null ? c[camel] : dft;
  return {
    id: c.id || '',
    name: pick('name', 'name', ''),
    systemPrompt: pick('system_prompt', 'systemPrompt', ''),
    greeting: pick('greeting', 'greeting', ''),
    rentPrice: String(
      pick('rent_price', 'rentPrice', 80) == null ? 80 : pick('rent_price', 'rentPrice', 80),
    ),
    hourPrice: Number(pick('hour_price', 'hourPrice', 0)) > 0 ? String(pick('hour_price', 'hourPrice', 0)) : '',
    knowledge: asList(pick('knowledge', 'knowledge', [])).join('\n'),
    reactions: asDict(pick('reactions', 'reactions', {})),
    voiceId: pick('voice_id', 'voiceId', 0),
    mmVoice: pick('mm_voice', 'mmVoice', ''),
    avatarUrl: pick('avatar_url', 'avatarUrl', ''),
    visibility: pick('visibility', 'visibility', 'class') || 'class',
    instrument: pick('instrument', 'instrument', '') || '',
    status: c.status || 'approved',
    reviewNote: c.reviewNote || '',
    ownerId: c.ownerId || '',
  };
}

function visibilityLabel(v) {
  if (v === 'public') return '公开';
  if (v === 'class') return '仅班级学生可见';
  if (v === 'private') return '不公开（仅自己）';
  return '未设置';
}

/**
 * 蓝湖「AI分身设置」编辑/新建表单。
 * 字段顺序：头像 → 名称 → 陪练提示 → 音色 → 可见范围 → 问候 → 人设 → 删除/保存提交
 */
const AISettingsScreen = ({navigation, route}) => {
  const {colors, mode} = useTheme();
  const dark = mode === 'dark';
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => makeStyles(colors, dark), [colors, dark]);
  const coachId = route?.params?.coachId || '';
  const [draft, setDraft] = useState(emptyDraft());
  const [loading, setLoading] = useState(!!coachId);
  const [saving, setSaving] = useState(false);
  const [recording, setRecording] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [instPicker, setInstPicker] = useState(false);
  const [langOpen, setLangOpen] = useState(false);
  // 管理员可改任意角色；老师仅能改自己名下（含微信合并前的旧设备号）。
  const [canEditRent, setCanEditRent] = useState(!coachId);
  const [inOrg, setInOrg] = useState(false);
  const recStartRef = useRef(0);

  useEffect(() => {
    isOrgTeacher().then(setInOrg);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!draft.id) {
        setCanEditRent(true);
        return;
      }
      try {
        if (await isAdminRole()) {
          if (!cancelled) setCanEditRent(true);
          return;
        }
        const owner = String(draft.ownerId || '').trim();
        const me = String(getDeviceId() || '').trim();
        const prev = String((await getPreviousUserId()) || '').trim();
        const mine = !!owner && (owner === me || (!!prev && owner === prev));
        if (!cancelled) setCanEditRent(mine);
      } catch (e) {
        if (!cancelled) setCanEditRent(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [draft.id, draft.ownerId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!coachId) {
        setDraft(emptyDraft());
        setLoading(false);
        return;
      }
      const r = await listAllCoaches();
      if (cancelled) return;
      if (r && r.ok && Array.isArray(r.coaches)) {
        const pick = r.coaches.find(c => c.id === coachId);
        if (pick) setDraft(coachToDraft(pick));
        else {
          Alert.alert('提示', '找不到该分身', [
            {text: '返回', onPress: () => navigation.goBack()},
          ]);
        }
      }
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [coachId, navigation]);

  const set = (k, v) => setDraft(prev => ({...prev, [k]: v}));

  const onSave = async () => {
    const name = draft.name.trim();
    if (!name) {
      Alert.alert('提示', '请填写分身名称');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name,
        systemPrompt: draft.systemPrompt.trim(),
        greeting: draft.greeting.trim() || '你好，准备好练琴了吗？',
        rentPrice: parseInt(String(draft.rentPrice || '80').replace(/[^\d]/g, ''), 10) || 80,
        hourPrice: parseInt(String(draft.hourPrice || '0').replace(/[^\d]/g, ''), 10) || 0,
        knowledge: draft.knowledge.split('\n').map(s => s.trim()).filter(Boolean),
        reactions: draft.reactions || {},
        visibility: draft.visibility || 'class',
        instrument: draft.instrument || '',
        voiceId: draft.voiceId || 0,
      };
      if (draft.id) payload.id = draft.id;
      const r = await saveCoach(payload);
      if (r && r.ok && r.coach) {
        const pending = r.coach.status === 'pending';
        Alert.alert(
          pending ? '已提交审核' : '已保存',
          pending
            ? '分身已提交，管理员审核通过后学生端才会看到（1–3 个工作日）。审核期间学生使用上一版已通过的分身。'
            : '分身设置已保存。',
        );
        setDraft(coachToDraft(r.coach));
      } else if (r && r.error === 'unauthorized') {
        Alert.alert('未授权', '教师口令已失效，请返回重新登录。');
      } else if (r && r.error === 'not_owner') {
        Alert.alert('无法编辑', '该分身不属于你，只能编辑自己创建的分身。');
      } else if (r && r.error === 'cannot_edit_builtin') {
        Alert.alert('无法编辑', '内置/系统分身不可编辑，请返回列表新建。');
      } else {
        Alert.alert('保存失败', (r && r.error) || '请稍后重试');
      }
    } catch (e) {
      Alert.alert('保存失败', '网络异常，请重试');
    } finally {
      setSaving(false);
    }
  };

  const onDelete = () => {
    if (!draft.id) {
      navigation.goBack();
      return;
    }
    Alert.alert('删除分身', `确定删除「${draft.name}」吗？此操作不可恢复。`, [
      {text: '取消', style: 'cancel'},
      {
        text: '删除',
        style: 'destructive',
        onPress: async () => {
          setSaving(true);
          try {
            const r = await deleteCoach(draft.id);
            if (r && r.ok) {
              navigation.goBack();
            } else if (r && r.error === 'cannot_delete_builtin') {
              Alert.alert('无法删除', '内置/系统分身不可删除。');
            } else {
              Alert.alert('删除失败', (r && r.error) || '请稍后重试');
            }
          } catch (e) {
            Alert.alert('删除失败', '网络异常，请重试');
          } finally {
            setSaving(false);
          }
        },
      },
    ]);
  };

  const requireSaved = () => {
    if (!draft.id) {
      Alert.alert('请先保存', '请先点「保存提交」创建分身，再上传头像或复刻声音。');
      return false;
    }
    return true;
  };

  const onChangeAvatar = async () => {
    if (!requireSaved()) return;
    const r = await pickFromGallery({maxWidth: 2048, maxHeight: 2048, quality: 0.92});
    if (r.cancelled) return;
    if (r.error) {
      Alert.alert('选择失败', r.error === 'no_module' ? '图片组件未就绪' : String(r.error));
      return;
    }
    setSaving(true);
    try {
      const up = await uploadAvatar(draft.id, r.uri);
      if (up && up.ok) {
        set('avatarUrl', up.avatarUrl || draft.avatarUrl);
        Alert.alert(
          '头像已上传',
          up.pending
            ? '头像已进入待审核，角色审核通过后学生对端才会看到新头像。'
            : '头像已更新。',
        );
      } else {
        Alert.alert('上传失败', (up && up.error) || '请重试');
      }
    } catch (e) {
      Alert.alert('上传失败', '网络异常，请重试');
    } finally {
      setSaving(false);
    }
  };

  const pickVisibility = () => {
    const apply = key => set('visibility', key);
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          options: ['取消', '公开', '仅班级学生可见', '不公开（仅自己）'],
          cancelButtonIndex: 0,
          title: '这个分身的可见范围',
        },
        idx => {
          if (idx === 1) apply('public');
          if (idx === 2) apply('class');
          if (idx === 3) apply('private');
        },
      );
    } else {
      Alert.alert('这个分身的可见范围', undefined, [
        {text: '公开', onPress: () => apply('public')},
        {text: '仅班级学生可见', onPress: () => apply('class')},
        {text: '不公开（仅自己）', onPress: () => apply('private')},
        {text: '取消', style: 'cancel'},
      ]);
    }
  };

  const pickInstrument = () => setInstPicker(true);

  const onToggleRecord = async () => {
    if (!requireSaved()) return;
    if (!isRecorderAvailable()) {
      Alert.alert('录音功能', '当前版本暂未内置录音，将在下个版本提供。');
      return;
    }
    if (!recording) {
      const r = await startRecording();
      if (r.error) {
        Alert.alert(
          '无法录音',
          r.error === 'no_module' ? '录音模块未就绪' : '请在设置中允许使用麦克风',
        );
        return;
      }
      recStartRef.current = Date.now();
      setRecording(true);
      return;
    }
    setRecording(false);
    const dur = Date.now() - recStartRef.current;
    const r = await stopRecording();
    if (r.error || !r.path) {
      Alert.alert('录音失败', '请重试');
      return;
    }
    if (dur < 3000) {
      Alert.alert('录音太短', '请连续清晰朗读 10 秒以上再生成音色。');
      return;
    }
    if (r.base64 && r.bytes === 0) {
      Alert.alert('没录到声音', '请确认允许了麦克风权限、周围安静，再重录一次。');
      return;
    }
    setVoiceBusy(true);
    try {
      const path = r.path.startsWith('file://') ? r.path : 'file://' + r.path;
      const cv = await cloneVoice(draft.id, path, 'audio/mp4', r.base64);
      if (cv && cv.ok) {
        if (cv.pending) {
          Alert.alert(
            '已提交审核',
            '音色已进入审核队列，管理员通过后才会生成并生效（通常 1–3 个工作日）。',
          );
        } else {
          set('mmVoice', cv.mmVoice || cv.voiceId || draft.mmVoice);
          Alert.alert('音色已生成', '本人专属音色已应用，支持中/英/日/韩四语言 ✓');
        }
      } else if (cv && cv.error === 'voice_no_permission') {
        Alert.alert(
          '声音复刻未开通',
          '语音服务的「声音复刻」尚未开通或余额不足，请联系管理员处理后重试（与录音无关）。',
        );
      } else if (cv && cv.error === 'speech_not_configured') {
        Alert.alert('暂未配置', '服务器尚未配置语音密钥，请联系管理员。');
      } else if (cv && cv.error === 'quota_exceeded') {
        Alert.alert('次数已满', (cv && cv.detail) || '声音复刻次数已达上限，请联系管理员。');
      } else if (cv && cv.error === 'already_pending') {
        Alert.alert('审核中', (cv && cv.detail) || '该角色已有待审核申请，请等待处理。');
      } else {
        Alert.alert('提交失败', (cv && cv.detail) || (cv && cv.error) || '请重试');
      }
    } catch (e) {
      Alert.alert('生成失败', '网络异常，请重试');
    } finally {
      setVoiceBusy(false);
    }
  };

  useEffect(() => {
    return () => {
      if (recording) cancelRecording();
    };
  }, [recording]);

  const avatarSrc = draft.avatarUrl
    ? {uri: absAvatarUrl(draft.avatarUrl)}
    : dark
      ? Images.aieditAvatarDark
      : Images.aieditAvatarLight;
  const rowArrow = dark ? Images.icRowArrowDark : Images.icRowArrowLight;

  return (
    <EdgeSafeArea edges={['left', 'right']} style={styles.container}>
      <StatusBar barStyle={colors.statusBarStyle} backgroundColor={colors.aiPageBg || colors.bg} />
      <ScreenHeader title="AI分身设置" onBack={() => navigation?.goBack?.()} />

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : (
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView
            contentContainerStyle={styles.scroll}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}>
            {draft.id && draft.status === 'pending' ? (
              <View style={styles.statusCardPending}>
                <Text style={styles.statusText}>
                  审核中：管理员通过后学生端才会看到本次改动（1–3 个工作日）。
                </Text>
              </View>
            ) : null}
            {draft.id && draft.status === 'rejected' ? (
              <View style={styles.statusCardRejected}>
                <Text style={styles.statusTextRejected}>
                  已驳回{draft.reviewNote ? '：' + draft.reviewNote : ''}
                  {'\n'}请修改后重新保存提交。
                </Text>
              </View>
            ) : null}

            {/* 1. 头像 */}
            <View style={styles.avatarWrap}>
              <TouchableOpacity onPress={onChangeAvatar} activeOpacity={0.85} style={styles.avatarBox}>
                <Image source={avatarSrc} style={styles.avatarTop} resizeMode="cover" />
                <Image
                  source={dark ? Images.aieditCamDark : Images.aieditCamLight}
                  style={styles.avatarCam}
                />
              </TouchableOpacity>
            </View>

            {/* 2. 分身名称 */}
            <View style={[styles.card, styles.rowCard, styles.nameCard]}>
              <View style={styles.fieldRow}>
                <Text style={styles.fieldLabel}>分身名称</Text>
                <TextInput
                  style={styles.rowInput}
                  value={draft.name}
                  onChangeText={t => set('name', t)}
                  placeholder="请输入"
                  placeholderTextColor="#979797"
                  textAlign="right"
                />
              </View>
            </View>

            {/* 3. 陪练提示设置（行卡片，非紫色横幅） */}
            <TouchableOpacity
              style={[styles.card, styles.blockCard]}
              activeOpacity={0.85}
              onPress={() => navigation.navigate('StudentReminder')}>
              <Text style={styles.fieldLabel}>陪练提示设置</Text>
              <Text style={styles.hintMuted}>
                按学生·按曲目设置「AI陪练模式」重点播报内容
              </Text>
              <Image source={rowArrow} style={styles.blockArrow} />
            </TouchableOpacity>

            {/* 4. 专属音色 */}
            <View style={[styles.card, styles.blockCard, styles.voiceCard]}>
              <Text style={styles.fieldLabel}>专属音色（声音复刻）</Text>
              <Text style={styles.hintMuted}>
                {draft.mmVoice
                  ? '✓ 已绑定本人专属音色（支持中/英/日/韩）。如需更新可重新录制。'
                  : '点击下方按钮，朗读10-30秒清晰语音，自动生成本人专属音色。'}
              </Text>
              <TouchableOpacity
                style={[styles.voiceBtnOuter, recording && styles.voiceBtnRec]}
                onPress={onToggleRecord}
                activeOpacity={0.88}
                disabled={voiceBusy}>
                {!recording ? (
                  <LinearGradient
                    colors={dark ? ['#B595FF', '#7F47FE'] : ['#FF7A9A', '#FF355F']}
                    start={{x: 0.5, y: 0}}
                    end={{x: 0.5, y: 1}}
                    style={StyleSheet.absoluteFill}
                  />
                ) : null}
                {voiceBusy ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <>
                    {!recording ? <Image source={Images.aieditMic} style={styles.voiceIcon} /> : null}
                    <Text style={styles.voiceBtnText}>
                      {recording ? '停止并生成音色' : '开始录音'}
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            </View>

            {/* 5. 可见范围（行 + 未设置 ›） */}
            <TouchableOpacity
              style={[styles.card, styles.rowCard]}
              activeOpacity={0.85}
              onPress={pickVisibility}>
              <View style={styles.fieldRow}>
                <Text style={styles.fieldLabel}>可见范围</Text>
                <View style={styles.valueRow}>
                  <Text style={styles.valueMuted}>
                    {visibilityLabel(draft.visibility)}
                  </Text>
                  <Image source={rowArrow} style={styles.rowArrow} />
                </View>
              </View>
            </TouchableOpacity>

            {/* 5.5 适用乐器 */}
            <TouchableOpacity
              style={[styles.card, styles.rowCard]}
              activeOpacity={0.85}
              onPress={pickInstrument}>
              <View style={styles.fieldRow}>
                <Text style={styles.fieldLabel}>适用乐器</Text>
                <View style={styles.valueRow}>
                  <Text style={styles.valueMuted}>
                    {draft.instrument
                      ? instrumentName(draft.instrument)
                      : '未设置（全乐器）'}
                  </Text>
                  <Image source={rowArrow} style={styles.rowArrow} />
                </View>
              </View>
            </TouchableOpacity>

            {/* 6. 光币租用价格：管理员任意改；老师只改自己生成的（含合并前旧 ID） */}
            {canEditRent ? (
            <View style={[styles.card, styles.blockCard]}>
              <Text style={styles.fieldLabel}>光币租用价格</Text>
              <Text style={styles.hintMuted}>
                {inOrg
                  ? '学生用光币解锁后才能用；消费的光币按本单位的分法进你的账户。'
                  : '学生用光币解锁后才能用；消费的光币进你的账户，100光币=7元。'}
              </Text>
              <Text style={styles.priceLabel}>解锁一天</Text>
              <TextInput
                style={styles.input}
                value={String(draft.rentPrice ?? '')}
                onChangeText={t => set('rentPrice', t.replace(/[^\d]/g, ''))}
                placeholder="例如 80"
                placeholderTextColor="#A6A6A6"
                keyboardType="number-pad"
              />
              <Text style={styles.priceLabel}>解锁一小时</Text>
              <TextInput
                style={styles.input}
                value={String(draft.hourPrice ?? '')}
                onChangeText={t => set('hourPrice', t.replace(/[^\d]/g, ''))}
                placeholder="例如 15，不填就只能按天解锁"
                placeholderTextColor="#A6A6A6"
                keyboardType="number-pad"
              />
            </View>
            ) : (
            <View style={[styles.card, styles.blockCard]}>
              <Text style={styles.fieldLabel}>光币租用价格</Text>
              <Text style={styles.hintMuted}>这个角色不是你生成的，解锁价不能改。</Text>
            </View>
            )}

            {/* 6.5 陪伴语言 */}
            <View style={[styles.card, styles.blockCard]}>
              <Text style={styles.fieldLabel}>陪伴语言</Text>
              <Text style={styles.hintMuted}>
                AI 全程用所选语言说话（也会写入人设「语言：」一行）
              </Text>
              <TouchableOpacity
                style={styles.langPick}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel="选择陪伴语言"
                onPress={() => setLangOpen(true)}>
                <Text style={styles.langName}>{personaLanguage(draft.systemPrompt).name}</Text>
                <Text style={styles.langNative}>{personaLanguage(draft.systemPrompt).native}</Text>
                <Image
                  source={dark ? Images.icRowArrowDark : Images.icRowArrowLight}
                  style={styles.rowArrow}
                />
              </TouchableOpacity>
            </View>

            {/* 7. 分身人设 */}
            <View style={[styles.card, styles.blockCard]}>
              <View style={styles.personaHead}>
                <Text style={styles.fieldLabel}>分身人设</Text>
                <TouchableOpacity
                  onPress={() => set('systemPrompt', PERSONA_EXAMPLE)}
                  activeOpacity={0.7}>
                  <Text style={styles.fillExample}>填入示例</Text>
                </TouchableOpacity>
              </View>
              <Text style={styles.hintMuted}>
                决定AI的性格与说话方式，越具体越像真人。也可在文中写「语言：英语」
              </Text>
              <TextInput
                style={styles.multiline}
                value={draft.systemPrompt}
                onChangeText={t => set('systemPrompt', t)}
                placeholder="不知道怎么写，点击填入示例"
                placeholderTextColor="#A6A6A6"
                multiline
              />
            </View>

            {/* 8. 知识库、读谱反应 */}
            <KnowledgeCard value={draft.knowledge} onChange={t => set('knowledge', t)} />
            <ReactionsCard value={draft.reactions} onChange={v => set('reactions', v)} />

          </ScrollView>
        <View style={[styles.footerRow, {paddingBottom: Math.max(insets.bottom, px(8))}]}>
            <TouchableOpacity
              style={styles.deleteBtn}
              onPress={onDelete}
              activeOpacity={0.85}
              disabled={saving}>
              <Text style={styles.deleteBtnText}>删除</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.saveBtnOuter}
              onPress={onSave}
              activeOpacity={0.88}
              disabled={saving}>
              <LinearGradient
                colors={dark ? ['#B595FF', '#7F47FE'] : ['#FF7A9A', '#FF355F']}
                start={{x: 0.5, y: 0}}
                end={{x: 0.5, y: 1}}
                style={StyleSheet.absoluteFill}
              />
              <Text style={styles.saveBtnText}>
                {saving ? '保存中…' : dark ? '保存提交' : '保存'}
              </Text>
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      )}
      <LanguagePickerModal
        visible={langOpen}
        value={personaLanguage(draft.systemPrompt).code}
        onClose={() => setLangOpen(false)}
        onSelect={code => set('systemPrompt', withLanguage(draft.systemPrompt, code))}
      />
      <InstrumentPickerModal
        visible={instPicker}
        title="这个分身适用的乐器"
        anyLabel="全乐器（不限制）"
        onClose={() => setInstPicker(false)}
        onSelect={id => set('instrument', id)}
      />
    </EdgeSafeArea>
  );
};

// 蓝湖「ai分身设置」：卡片 345 宽 r10，间距 15；行卡 50 高；输入框 r10；底栏双钮 165×44。
const makeStyles = (colors, dark) =>
  StyleSheet.create({
    container: {flex: 1, backgroundColor: dark ? '#020014' : '#FAFAFA'},
    flex: {flex: 1},
    center: {flex: 1, justifyContent: 'center', alignItems: 'center'},
    scroll: {paddingHorizontal: px(15), paddingBottom: px(20)},
    statusCardPending: {
      backgroundColor: 'rgba(245,166,35,0.15)',
      borderRadius: px(10),
      padding: px(12),
      marginTop: px(10),
    },
    statusText: {fontSize: px(12), color: '#C9A227', lineHeight: px(18)},
    statusCardRejected: {
      backgroundColor: dark ? 'rgba(247,164,0,0.1)' : '#FFF4DD',
      borderRadius: px(10),
      padding: px(12),
      marginTop: px(10),
    },
    statusTextRejected: {fontSize: px(12), color: '#F7A400', lineHeight: px(18)},
    card: {
      backgroundColor: dark ? '#040428' : '#FFFFFF',
      borderRadius: px(10),
      paddingHorizontal: px(15),
      marginTop: px(15),
    },
    rowCard: {height: px(50), justifyContent: 'center'},
    nameCard: {marginTop: px(37)},
    blockCard: {paddingTop: px(14), paddingBottom: px(14)},
    voiceCard: {paddingBottom: px(17)},
    blockArrow: {
      position: 'absolute',
      right: px(15),
      top: '50%',
      marginTop: -px(8),
      width: px(16),
      height: px(16),
    },
    rowArrow: {width: px(16), height: px(16), marginLeft: px(5)},
    avatarWrap: {alignItems: 'center', marginTop: px(32)},
    avatarBox: {width: px(80), height: px(80)},
    avatarTop: {
      width: px(80),
      height: px(80),
      borderRadius: px(40),
      backgroundColor: dark ? '#F3E6FA' : '#FFE1E8',
    },
    avatarCam: {
      position: 'absolute',
      left: px(56),
      top: px(55),
      width: px(24),
      height: px(24),
    },
    fieldRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    rowInput: {
      flex: 1,
      marginLeft: px(12),
      height: px(40),
      paddingVertical: 0,
      fontSize: px(14),
      color: colors.textPrimary,
    },
    fieldLabel: {
      fontSize: px(14),
      lineHeight: px(20),
      fontWeight: '500',
      color: dark ? '#FFFFFF' : '#261216',
    },
    hintMuted: {
      fontSize: px(12),
      color: '#979797',
      marginTop: px(5),
      lineHeight: px(17),
      paddingRight: px(20),
    },
    valueRow: {flexDirection: 'row', alignItems: 'center'},
    valueMuted: {fontSize: px(14), lineHeight: px(20), color: '#A6A6A6'},
    voiceBtnOuter: {
      marginTop: px(10),
      height: px(40),
      borderRadius: px(20),
      overflow: 'hidden',
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
    },
    voiceBtnRec: {backgroundColor: '#E5484D'},
    voiceIcon: {width: px(20), height: px(20), marginRight: px(7)},
    voiceBtnText: {color: '#fff', fontSize: px(14), lineHeight: px(24), fontWeight: '600'},
    personaHead: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    langPick: {
      marginTop: px(10),
      height: px(44),
      borderRadius: px(10),
      paddingHorizontal: px(12),
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: dark ? '#131444' : '#FAFAFA',
    },
    langName: {fontSize: px(14), fontWeight: '600', color: dark ? '#B595FF' : '#FF355F'},
    langNative: {flex: 1, marginLeft: px(8), fontSize: px(12), color: '#979797'},
    fillExample: {
      fontSize: px(14),
      lineHeight: px(20),
      fontWeight: '500',
      color: dark ? '#B595FF' : '#FF355F',
    },
    input: {
      marginTop: px(10),
      height: px(44),
      borderRadius: px(10),
      backgroundColor: dark ? '#131444' : '#FAFAFA',
      paddingHorizontal: px(10),
      paddingVertical: 0,
      fontSize: px(14),
      color: colors.textPrimary,
    },
    priceLabel: {marginTop: px(12), fontSize: px(12), lineHeight: px(17), color: colors.textPrimary},
    multiline: {
      marginTop: px(10),
      height: px(160),
      borderRadius: px(10),
      backgroundColor: dark ? '#131444' : '#FAFAFA',
      paddingHorizontal: px(10),
      paddingTop: px(11),
      paddingBottom: px(8),
      fontSize: px(14),
      lineHeight: px(20),
      color: colors.textPrimary,
      textAlignVertical: 'top',
    },
    footerRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingHorizontal: px(15),
      paddingTop: px(8),
      backgroundColor: dark ? '#040428' : '#FFFFFF',
    },
    deleteBtn: {
      width: px(165),
      height: px(44),
      borderRadius: px(22),
      backgroundColor: dark ? '#131444' : '#FAFAFA',
      alignItems: 'center',
      justifyContent: 'center',
    },
    deleteBtnText: {
      color: dark ? '#FFFFFF' : '#212122',
      fontSize: px(14),
      lineHeight: px(24),
      fontWeight: '500',
    },
    saveBtnOuter: {
      width: px(165),
      height: px(44),
      borderRadius: px(22),
      overflow: 'hidden',
      alignItems: 'center',
      justifyContent: 'center',
    },
    saveBtnText: {color: '#fff', fontSize: px(14), lineHeight: px(24), fontWeight: '500'},
  });

export default AISettingsScreen;
