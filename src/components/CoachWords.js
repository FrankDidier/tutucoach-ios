// 分身设置里的「知识库」和「读谱反应」。默认收起，免得把人设、价格挤到很下面。
import React, {useEffect, useMemo, useState} from 'react';
import {Dimensions, StyleSheet, Text, TextInput, TouchableOpacity, View} from 'react-native';
import {getJson} from '../services/api';
import {useTheme} from '../theme/ThemeContext';

const px = n => Math.round((n * Dimensions.get('window').width) / 375);

let cached = null;
async function loadCues() {
  if (cached) return cached;
  try {
    const r = await getJson('/api/coach/cues');
    if (r && r.ok && Array.isArray(r.cues)) cached = r;
  } catch (e) {}
  return cached;
}

export function KnowledgeCard({value, onChange}) {
  const {colors, mode} = useTheme();
  const styles = useMemo(() => makeStyles(colors, mode === 'dark'), [colors, mode]);
  const n = String(value || '').split('\n').filter(x => x.trim()).length;
  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <Text style={styles.title}>知识库</Text>
        <Text style={styles.count}>{n} / 40 条</Text>
      </View>
      <Text style={styles.hint}>
        一行写一条。AI 念完老师的重点后，会挑一条相关的，用这个分身的口气补一句；弹到谱上有术语或强弱的地方，也会随机说一条。
      </Text>
      <TextInput
        style={styles.multi}
        value={value}
        onChangeText={onChange}
        multiline
        placeholder={'例如：\n肖邦的左手像指挥，右手才可以自由\n弱奏不是没力气，是更专心'}
        placeholderTextColor="#A6A6A6"
      />
    </View>
  );
}

export function ReactionsCard({value, onChange}) {
  const {colors, mode} = useTheme();
  const styles = useMemo(() => makeStyles(colors, mode === 'dark'), [colors, mode]);
  const [open, setOpen] = useState(false);
  const [doc, setDoc] = useState(cached);
  const [failed, setFailed] = useState(false);
  const v = value || {};
  const on = v.on !== false;
  const mine = Object.keys(v).filter(k => k !== 'on' && String(v[k] || '').trim()).length;

  useEffect(() => {
    if (!open || doc) return undefined;
    let alive = true;
    loadCues().then(r => {
      if (!alive) return;
      setDoc(r);
      setFailed(!r);
    });
    return () => {
      alive = false;
    };
  }, [open, doc]);

  const put = (k, t) => onChange({...v, [k]: t});
  const row = (k, label, hint) => (
    <View key={k} style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        style={styles.input}
        value={v[k] || ''}
        onChangeText={t => put(k, t)}
        maxLength={120}
        multiline
        placeholder={hint}
        placeholderTextColor="#979797"
      />
    </View>
  );

  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <Text style={styles.title}>读谱反应</Text>
        <TouchableOpacity
          accessibilityRole="switch"
          accessibilityState={{checked: on}}
          accessibilityLabel="读谱反应"
          hitSlop={10}
          onPress={() => onChange({...v, on: !on})}>
          <Text style={[styles.link, !on && styles.off]}>{on ? '已开启' : '已关闭'}</Text>
        </TouchableOpacity>
      </View>
      <Text style={styles.hint}>
        弹到谱上的强弱、术语、密集音，AI 会说一句。可以改成你自己的话，不填就用灰字那句；作曲家不填就不说。
      </Text>
      {on ? (
        <TouchableOpacity hitSlop={8} onPress={() => setOpen(!open)} style={styles.toggle}>
          <Text style={styles.link}>{open ? '收起' : mine ? `修改（已写 ${mine} 条）` : '设置每种情况说什么'}</Text>
        </TouchableOpacity>
      ) : null}
      {on && open && !doc ? (
        <Text style={styles.hint}>{failed ? '没有加载出来，收起再打开试一次。' : '加载中…'}</Text>
      ) : null}
      {on && open && doc ? (
        <>
          {doc.cues.map(c => row(c.id, c.label, c.say))}
          <Text style={[styles.title, styles.sub]}>作曲家</Text>
          {(doc.composers || []).map(c => row(`composer:${c}`, c, `弹${c}的作品时说什么`))}
        </>
      ) : null}
    </View>
  );
}

const makeStyles = (colors, dark) => {
  const field = dark ? '#131444' : '#FAFAFA';
  const accent = dark ? '#B595FF' : '#FF355F';
  return StyleSheet.create({
    card: {
      marginTop: px(15),
      paddingHorizontal: px(15),
      paddingVertical: px(14),
      borderRadius: px(10),
      backgroundColor: dark ? '#040428' : '#FFFFFF',
    },
    head: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
    title: {fontSize: px(14), lineHeight: px(20), fontWeight: '500', color: dark ? '#FFFFFF' : '#261216'},
    sub: {marginTop: px(16)},
    count: {fontSize: px(12), color: '#979797'},
    hint: {marginTop: px(5), fontSize: px(12), lineHeight: px(17), color: '#979797'},
    multi: {
      marginTop: px(10),
      height: px(130),
      borderRadius: px(10),
      backgroundColor: field,
      paddingHorizontal: px(10),
      paddingTop: px(11),
      paddingBottom: px(8),
      fontSize: px(14),
      lineHeight: px(20),
      color: colors.textPrimary,
      textAlignVertical: 'top',
    },
    toggle: {marginTop: px(8)},
    link: {fontSize: px(13), lineHeight: px(19), fontWeight: '600', color: accent},
    off: {color: '#979797'},
    row: {marginTop: px(12)},
    label: {fontSize: px(12), lineHeight: px(17), color: colors.textPrimary},
    input: {
      marginTop: px(5),
      minHeight: px(40),
      borderRadius: px(10),
      backgroundColor: field,
      paddingHorizontal: px(10),
      paddingTop: px(9),
      paddingBottom: px(9),
      fontSize: px(13),
      lineHeight: px(18),
      color: colors.textPrimary,
    },
  });
};
