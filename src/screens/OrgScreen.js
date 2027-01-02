// 单位端：管理者 / 教师 / 学生 三种身份。老师批准后直接进原来的教师端页面，只是分法按单位的来。
import {SafeAreaView as EdgeSafeArea, useSafeAreaInsets} from 'react-native-safe-area-context';
import React, {useCallback, useMemo, useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {useFocusEffect} from '@react-navigation/native';
import ScreenHeader from '../components/ScreenHeader';
import LanhuCTA from '../components/LanhuCTA';
import TextPromptModal from '../components/TextPromptModal';
import {useTheme} from '../theme/ThemeContext';
import {
  addOrgTeacher,
  confirmOrgTeacher,
  fetchOrgMe,
  fetchOrgTeachers,
  fetchOrgWallet,
  joinOrg,
  loginManager,
  logoutManager,
  lookupOrg,
  orgCashout,
  removeOrgTeacher,
  setOrgSplit,
} from '../services/org';

const {width: SCREEN_W} = Dimensions.get('window');
const px = n => Math.round((n * SCREEN_W) / 375);
const POOL = 70; // 单位和老师一起分的部分，平台固定 30

const ROLES = [
  {id: 'manager', name: '管理者', hint: '加老师、定分法、看每位老师的学生练琴情况'},
  {id: 'teacher', name: '教师', hint: '用单位码加入，之后都从这里进教师端'},
  {id: 'student', name: '学生', hint: '用单位码找到自己的老师'},
];

// 练琴时长：不到一小时写分钟，超过写小时。
export function practiceText(min) {
  const m = Math.round(Number(min) || 0);
  if (m < 60) return `${m} 分钟`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} 小时 ${m % 60} 分` : `${h} 小时`;
}

const fail = (title, r) => Alert.alert(title, (r && r.message) || '请稍后再试。');

export default function OrgScreen({navigation}) {
  const {colors, mode} = useTheme();
  const dark = mode === 'dark';
  const styles = useMemo(() => makeStyles(colors, dark), [colors, dark]);
  const [me, setMe] = useState(null); // null = 还在查
  const [role, setRole] = useState('');

  const load = useCallback(async () => {
    const r = await fetchOrgMe();
    setMe(r);
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const title = me && me.ok && me.org ? me.org.name || '单位端' : '单位端';
  const back = () => {
    if (role && !(me && me.role)) setRole('');
    else navigation.goBack();
  };

  let body;
  if (!me) {
    body = (
      <View style={styles.center}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  } else if (!me.ok) {
    body = (
      <View style={styles.center}>
        <Text style={styles.muted}>{me.message || '网络不太好，请再试一次。'}</Text>
        <TouchableOpacity
          style={styles.smallBtn}
          onPress={() => {
            setMe(null);
            load();
          }}>
          <Text style={styles.smallBtnText}>重试</Text>
        </TouchableOpacity>
      </View>
    );
  } else if (me.role === 'manager') {
    body = (
      <Manager
        styles={styles}
        colors={colors}
        org={me.org}
        onLogout={async () => {
          await logoutManager();
          setRole('');
          setMe(null);
          load();
        }}
      />
    );
  } else if (me.role && role !== 'manager') {
    body = (
      <Member
        styles={styles}
        me={me}
        reload={load}
        navigation={navigation}
        onManager={() => setRole('manager')}
        onRejoin={() => setRole(me.role)}
        joining={role === me.role}
        onDone={r => {
          setRole('');
          setMe(r);
          load();
        }}
      />
    );
  } else if (role) {
    body = (
      <Join
        key={role}
        styles={styles}
        role={role}
        onDone={r => {
          setRole('');
          setMe(r);
          load();
        }}
      />
    );
  } else {
    body = (
      <ScrollView contentContainerStyle={styles.scroll}>
        <Text style={styles.lead}>请选择你在单位里的身份</Text>
        {ROLES.map(r => (
          <TouchableOpacity
            key={r.id}
            activeOpacity={0.85}
            style={styles.card}
            accessibilityRole="button"
            onPress={() => setRole(r.id)}>
            <Text style={styles.cardTitle}>{r.name}</Text>
            <Text style={styles.muted}>{r.hint}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
    );
  }

  return (
    <EdgeSafeArea edges={['left', 'right']} style={styles.root}>
      <ScreenHeader title={title} onBack={back} />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {body}
      </KeyboardAvoidingView>
    </EdgeSafeArea>
  );
}

/** 填口令 / 单位码。学生多一步选老师。 */
function Join({styles, role, onDone}) {
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [found, setFound] = useState(null);
  const [teacher, setTeacher] = useState(0);
  const [busy, setBusy] = useState(false);
  const manager = role === 'manager';

  const submit = async () => {
    if (busy) return;
    if (!code.trim()) {
      Alert.alert('请填写', manager ? '请输入单位口令。' : '请输入单位码。');
      return;
    }
    if (role === 'teacher' && !name.trim()) {
      Alert.alert('请填写', '请填写你的姓名，方便管理者认出你。');
      return;
    }
    setBusy(true);
    try {
      if (manager) {
        const r = await loginManager(code);
        if (r.ok) onDone(r);
        else fail('登录失败', r);
        return;
      }
      if (role === 'student' && !found) {
        const r = await lookupOrg(code);
        if (!r.ok) fail('没有找到', r);
        else if (!(r.teachers || []).length) Alert.alert('还没有老师', '这个单位还没有老师加入，请过几天再来。');
        else setFound(r);
        return;
      }
      if (role === 'student' && !teacher) {
        Alert.alert('请选择', '请选择你的老师。');
        return;
      }
      const r = await joinOrg({code, role, name, teacher});
      if (r.ok) onDone(r);
      else fail('加入失败', r);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.flex}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{manager ? '单位口令' : '单位码'}</Text>
          <Text style={styles.muted}>
            {manager ? '由平台发给单位管理者，请不要转给别人。' : '向单位管理者要 6 位单位码。'}
          </Text>
          <TextInput
            style={styles.input}
            value={code}
            onChangeText={t => {
              setCode(t);
              setFound(null);
              setTeacher(0);
            }}
            autoCapitalize="characters"
            autoCorrect={false}
            placeholder={manager ? '请输入单位口令' : '请输入单位码'}
            placeholderTextColor="#979797"
          />
        </View>
        {manager ? null : (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{role === 'teacher' ? '老师姓名' : '学生姓名'}</Text>
            <TextInput
              style={styles.input}
              value={name}
              onChangeText={setName}
              maxLength={20}
              placeholder="请输入姓名"
              placeholderTextColor="#979797"
            />
          </View>
        )}
        {found ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{found.org.name}：选择你的老师</Text>
            <View style={styles.chips}>
              {found.teachers.map(t => (
                <TouchableOpacity
                  key={t.id}
                  style={[styles.chip, teacher === t.id && styles.chipOn]}
                  onPress={() => setTeacher(t.id)}>
                  <Text style={[styles.chipText, teacher === t.id && styles.chipTextOn]}>{t.name}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        ) : null}
        {role === 'teacher' ? (
          <Text style={styles.note}>加入单位后，只能从单位端进教师端，独立教师端不能再用。</Text>
        ) : null}
      </ScrollView>
      <LanhuCTA
        title={manager ? '进入' : role === 'student' && !found ? '查找单位' : '加入单位'}
        loading={busy}
        onPress={submit}
      />
    </View>
  );
}

/** 已经是老师或学生。 */
function Member({styles, me, reload, navigation, onManager, onRejoin, joining, onDone}) {
  if (joining) return <Join styles={styles} role={me.role} onDone={onDone} />;
  const teacher = me.role === 'teacher';
  const pending = me.status === 'pending';
  const off = me.status === 'off';
  // 批准了但这台手机没有口令：换了手机，或管理者先加的人还没填过单位码。
  const needCode = teacher && me.status === 'active' && !me.token;
  return (
    <View style={styles.flex}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{me.org && me.org.name}</Text>
          <Text style={styles.muted}>
            {teacher ? '教师' : '学生'}
            {me.name ? ` · ${me.name}` : ''}
          </Text>
          {off ? <Text style={styles.warn}>单位端已停用，请联系单位管理者。</Text> : null}
          {pending ? <Text style={styles.warn}>已提交，等管理者批准后就能进入教师端。</Text> : null}
          {needCode ? <Text style={styles.warn}>请在这台手机上填一次单位码，再进入教师端。</Text> : null}
          {teacher && me.rule ? <Text style={styles.rule}>{me.rule.text}</Text> : null}
          {!teacher && !off ? (
            <Text style={styles.muted}>已加入，老师能看到你的练琴时长，去练琴吧。</Text>
          ) : null}
        </View>
        {teacher ? null : (
          <TouchableOpacity style={styles.linkRow} onPress={onRejoin}>
            <Text style={styles.link}>换单位或换老师</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity style={styles.linkRow} onPress={onManager}>
          <Text style={styles.link}>我是管理者</Text>
        </TouchableOpacity>
      </ScrollView>
      {off ? null : pending ? (
        <LanhuCTA title="刷新" onPress={reload} />
      ) : needCode ? (
        <LanhuCTA title="填写单位码" onPress={onRejoin} />
      ) : teacher ? (
        <LanhuCTA title="进入教师端" onPress={() => navigation.navigate('TeacherProfile', {org: true})} />
      ) : (
        <LanhuCTA title="去练琴" onPress={() => navigation.navigate('MainTabs', {screen: '练琴'})} />
      )}
    </View>
  );
}

function Manager({styles, colors, org: firstOrg, onLogout}) {
  const insets = useSafeAreaInsets();
  const [org, setOrg] = useState(firstOrg);
  const [list, setList] = useState(null);
  const [wallet, setWallet] = useState(null);
  const [open, setOpen] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(null); // {title, message, placeholder, value, run}
  const [adding, setAdding] = useState(false);
  const [newId, setNewId] = useState('');
  const [newName, setNewName] = useState('');

  const load = useCallback(async () => {
    const [t, w] = await Promise.all([fetchOrgTeachers(), fetchOrgWallet()]);
    if (t && t.ok) {
      setList(t.teachers || []);
      if (t.org) setOrg(t.org);
      setError('');
    } else {
      setError((t && t.message) || '网络不太好，下拉重试。');
    }
    if (w && w.ok !== false) setWallet(w);
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const act = async (run, title) => {
    if (busy) return false;
    setBusy(true);
    try {
      const r = await run();
      if (!r || !r.ok) {
        fail(title || '没有成功', r);
        return false;
      }
      await load();
      return true;
    } finally {
      setBusy(false);
    }
  };

  const askSplit = t => {
    const now = t ? t.share : org.teacherShare;
    setAsk({
      title: t ? `${t.name} 的比例` : '全单位的分法',
      message: `平台固定 30%，剩下 ${POOL}% 由单位和老师分。填老师拿多少（0–${POOL}），其余归单位。`,
      placeholder: `0–${POOL}`,
      value: String(now == null ? '' : now),
      run: async v => {
        const n = Number(String(v).trim());
        if (String(v).trim() === '' || !Number.isInteger(n) || n < 0 || n > POOL) {
          Alert.alert('请检查', `老师的比例要在 0 到 ${POOL} 之间。`);
          return;
        }
        setAsk(null);
        await act(() => setOrgSplit(n, t && t.id));
      },
    });
  };

  const askCashout = () =>
    setAsk({
      title: '申请提现',
      message: `单位现有 ${(wallet && wallet.balance) || 0} 光币，100 光币起提。`,
      placeholder: '光币数量',
      value: '',
      run: async v => {
        const n = parseInt(v, 10) || 0;
        if (n < 100) {
          Alert.alert('数量太少', '至少 100 光币才能申请。');
          return;
        }
        setAsk(null);
        if (await act(() => orgCashout(n), '无法提现')) Alert.alert('已提交', '平台审核后线下打款。');
      },
    });

  const confirmRemove = t =>
    Alert.alert('移出单位', `确定把「${t.name}」移出单位吗？他的教师端会马上停用，学生资料不会删除。`, [
      {text: '取消', style: 'cancel'},
      {text: '移出', style: 'destructive', onPress: () => act(() => removeOrgTeacher(t.id))},
    ]);

  const submitAdd = async () => {
    if (newId.trim().length < 8) {
      Alert.alert('请检查', '请粘贴老师的完整 ID（在老师手机「我的」页面复制）。');
      return;
    }
    if (!newName.trim()) {
      Alert.alert('请填写', '请填写老师姓名。');
      return;
    }
    if (await act(() => addOrgTeacher(newId.trim(), newName.trim()), '添加失败')) {
      setAdding(false);
      setNewId('');
      setNewName('');
      Alert.alert('已添加', `请老师在「单位端 › 教师」里填单位码 ${org.code}，就能进入。`);
    }
  };

  const Btn = ({text, onPress, danger}) => (
    <TouchableOpacity style={styles.smallBtn} onPress={onPress} disabled={busy} activeOpacity={0.8}>
      <Text style={[styles.smallBtnText, danger && styles.danger]}>{text}</Text>
    </TouchableOpacity>
  );

  const share = Number(org.teacherShare) || 0;
  return (
    <View style={styles.flex}>
      <ScrollView
        contentContainerStyle={[styles.scroll, {paddingBottom: insets.bottom + px(24)}]}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={false} onRefresh={load} tintColor={colors.primary} />}>
        <View style={styles.card}>
          <View style={styles.between}>
            <View>
              <Text style={styles.muted}>单位码（发给老师和学生）</Text>
              <Text style={styles.big} selectable>
                {org.code}
              </Text>
            </View>
            <View style={styles.right}>
              <Text style={styles.muted}>单位光币</Text>
              <Text style={styles.big}>{wallet ? Number(wallet.balance) || 0 : '—'}</Text>
            </View>
          </View>
          <View style={styles.btnRow}>
            <Btn text="申请提现" onPress={askCashout} />
          </View>
        </View>

        <View style={styles.card}>
          <View style={styles.between}>
            <Text style={styles.cardTitle}>光币分法</Text>
            <Btn text="修改" onPress={() => askSplit(null)} />
          </View>
          <View style={styles.bar}>
            <View style={[styles.barTeacher, {flex: share}]} />
            <View style={[styles.barOrg, {flex: POOL - share}]} />
            <View style={[styles.barPlat, {flex: 100 - POOL}]} />
          </View>
          <Text style={styles.muted}>
            老师 {share}% · 单位 {POOL - share}% · 平台 30%
          </Text>
          <Text style={styles.muted}>老师只看得到单位和老师之间怎么分。</Text>
        </View>

        <View style={[styles.between, styles.sectionHead]}>
          <Text style={styles.cardTitle}>老师{list ? `（${list.length}）` : ''}</Text>
          <Btn text={adding ? '收起' : '添加老师'} onPress={() => setAdding(!adding)} />
        </View>
        {adding ? (
          <View style={styles.card}>
            <TextInput
              style={styles.input}
              value={newId}
              onChangeText={setNewId}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="老师的完整 ID"
              placeholderTextColor="#979797"
            />
            <TextInput
              style={styles.input}
              value={newName}
              onChangeText={setNewName}
              maxLength={20}
              placeholder="老师姓名"
              placeholderTextColor="#979797"
            />
            <View style={styles.btnRow}>
              <Btn text="确认添加" onPress={submitAdd} />
            </View>
          </View>
        ) : null}
        {error ? <Text style={styles.warn}>{error}</Text> : null}
        {!list && !error ? <ActivityIndicator color={colors.primary} style={styles.spin} /> : null}
        {list && !list.length ? (
          <Text style={styles.note}>还没有老师。把单位码发给老师，或点「添加老师」。</Text>
        ) : null}
        {(list || []).map(t => {
          const waiting = t.status === 'pending' || t.newPhone;
          const on = open === t.id;
          return (
            <View key={t.id} style={styles.card}>
              <TouchableOpacity
                activeOpacity={0.8}
                disabled={t.status === 'pending'}
                onPress={() => setOpen(on ? 0 : t.id)}>
                <View style={styles.between}>
                  <Text style={styles.cardTitle}>{t.name}</Text>
                  <Text style={styles.muted}>ID…{t.shortId}</Text>
                </View>
                {t.status === 'pending' ? null : (
                  <>
                    <Text style={styles.muted}>
                      {t.studentCount} 名学生 · 本周共练 {practiceText(t.weekMinutes)}
                    </Text>
                    <Text style={styles.muted}>
                      老师 {t.share}% · 单位 {POOL - t.share}%{t.ownShare ? '（单独设置）' : ''} · 老师已得{' '}
                      {t.earned} 光币
                    </Text>
                    <Text style={styles.link}>{on ? '收起' : '看学生练琴时长'}</Text>
                  </>
                )}
              </TouchableOpacity>
              {waiting ? (
                <>
                  <Text style={styles.warn}>
                    {t.status === 'pending' ? '申请加入单位' : '想在一台新手机上登录，确认是本人再同意'}
                  </Text>
                  <View style={styles.btnRow}>
                    <Btn text="同意" onPress={() => act(() => confirmOrgTeacher(t.id, true))} />
                    <Btn text="拒绝" danger onPress={() => act(() => confirmOrgTeacher(t.id, false))} />
                  </View>
                </>
              ) : null}
              {t.status === 'active' && !t.entered ? (
                <Text style={styles.warn}>还没进来过，请老师填单位码 {org.code}。</Text>
              ) : null}
              {on ? (
                <View style={styles.students}>
                  {(t.students || []).length ? (
                    t.students.map((s, i) => (
                      <View key={i} style={styles.student}>
                        <Text style={styles.stuName} numberOfLines={1}>
                          {s.nickname || '未填姓名'}
                        </Text>
                        <Text style={styles.muted}>
                          本周 {practiceText(s.week_minutes)} · 本月 {practiceText(s.month_minutes)} · 累计{' '}
                          {practiceText(s.total_minutes)}
                        </Text>
                      </View>
                    ))
                  ) : (
                    <Text style={styles.muted}>还没有学生。</Text>
                  )}
                  <View style={styles.btnRow}>
                    <Btn text="单独设比例" onPress={() => askSplit(t)} />
                    {t.ownShare ? (
                      <Btn text="恢复统一分法" onPress={() => act(() => setOrgSplit(null, t.id))} />
                    ) : null}
                    <Btn text="移出" danger onPress={() => confirmRemove(t)} />
                  </View>
                </View>
              ) : null}
            </View>
          );
        })}
        <TouchableOpacity
          style={styles.linkRow}
          onPress={() =>
            Alert.alert('退出管理', '下次进入需要重新输入单位口令。', [
              {text: '取消', style: 'cancel'},
              {text: '退出', onPress: onLogout},
            ])
          }>
          <Text style={styles.link}>退出管理</Text>
        </TouchableOpacity>
      </ScrollView>
      <TextPromptModal
        visible={!!ask}
        title={ask ? ask.title : ''}
        message={ask ? ask.message : ''}
        placeholder={ask ? ask.placeholder : ''}
        initialValue={ask ? ask.value : ''}
        confirmLabel="确定"
        onCancel={() => setAsk(null)}
        onSubmit={v => ask && ask.run(v)}
      />
    </View>
  );
}

const makeStyles = (colors, dark) => {
  const text = dark ? '#FFFFFF' : '#261216';
  const accent = dark ? '#B595FF' : '#FF355F';
  const field = dark ? '#131444' : '#FAFAFA';
  return StyleSheet.create({
    root: {flex: 1, backgroundColor: dark ? '#020014' : '#FAFAFA'},
    flex: {flex: 1},
    center: {flex: 1, alignItems: 'center', justifyContent: 'center', padding: px(30)},
    scroll: {paddingHorizontal: px(15), paddingBottom: px(24)},
    lead: {marginTop: px(20), fontSize: px(14), lineHeight: px(20), color: text},
    card: {
      marginTop: px(15),
      padding: px(15),
      borderRadius: px(10),
      backgroundColor: dark ? '#040428' : '#FFFFFF',
    },
    cardTitle: {fontSize: px(15), lineHeight: px(21), fontWeight: '600', color: text},
    muted: {marginTop: px(4), fontSize: px(12), lineHeight: px(18), color: '#979797'},
    note: {marginTop: px(12), fontSize: px(12), lineHeight: px(18), color: '#979797'},
    warn: {marginTop: px(8), fontSize: px(13), lineHeight: px(19), color: '#F7A400'},
    rule: {marginTop: px(8), fontSize: px(14), lineHeight: px(20), fontWeight: '600', color: accent},
    big: {fontSize: px(22), lineHeight: px(30), fontWeight: '700', color: text},
    between: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
    right: {alignItems: 'flex-end'},
    sectionHead: {marginTop: px(20)},
    btnRow: {flexDirection: 'row', flexWrap: 'wrap', gap: px(8), marginTop: px(10)},
    smallBtn: {
      minHeight: px(34),
      paddingHorizontal: px(14),
      borderRadius: px(17),
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: dark ? '#131444' : '#FFF0F3',
    },
    smallBtnText: {fontSize: px(13), fontWeight: '600', color: accent},
    danger: {color: '#E5484D'},
    bar: {
      flexDirection: 'row',
      height: px(10),
      borderRadius: px(5),
      overflow: 'hidden',
      marginTop: px(10),
      marginBottom: px(4),
    },
    barTeacher: {backgroundColor: accent},
    barOrg: {backgroundColor: '#F7A400'},
    barPlat: {backgroundColor: dark ? '#3A3868' : '#DDDDDD'},
    input: {
      marginTop: px(10),
      height: px(44),
      borderRadius: px(10),
      paddingHorizontal: px(12),
      paddingVertical: 0,
      fontSize: px(14),
      color: text,
      backgroundColor: field,
    },
    chips: {flexDirection: 'row', flexWrap: 'wrap', gap: px(8), marginTop: px(10)},
    chip: {
      minHeight: px(36),
      paddingHorizontal: px(16),
      borderRadius: px(18),
      justifyContent: 'center',
      backgroundColor: field,
      borderWidth: 1,
      borderColor: 'transparent',
    },
    chipOn: {borderColor: accent},
    chipText: {fontSize: px(14), color: text},
    chipTextOn: {color: accent, fontWeight: '600'},
    linkRow: {alignItems: 'center', paddingVertical: px(14)},
    link: {marginTop: px(4), fontSize: px(13), lineHeight: px(19), color: accent},
    students: {marginTop: px(8)},
    student: {
      paddingVertical: px(8),
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: dark ? '#2A2860' : '#EEEEEE',
    },
    stuName: {fontSize: px(14), lineHeight: px(20), fontWeight: '500', color: text},
    spin: {marginTop: px(20)},
  });
};
