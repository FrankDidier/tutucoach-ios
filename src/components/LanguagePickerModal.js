// 选择陪伴语言：底部弹窗，能搜，两列。
import React, {useEffect, useMemo, useState} from 'react';
import {Dimensions, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View} from 'react-native';
import LanhuSheet from './LanhuSheet';
import {useTheme} from '../theme/ThemeContext';
import {searchLanguages} from '../services/languages';

const {width: SCREEN_W, height: SCREEN_H} = Dimensions.get('window');
const px = n => Math.round((n * SCREEN_W) / 375);

export default function LanguagePickerModal({visible, value, onClose, onSelect}) {
  const {mode} = useTheme();
  const dark = mode === 'dark';
  const styles = useMemo(() => makeStyles(dark), [dark]);
  const [q, setQ] = useState('');
  useEffect(() => {
    if (visible) setQ('');
  }, [visible]);
  const list = searchLanguages(q);
  return (
    <LanhuSheet
      visible={visible}
      onClose={onClose}
      title="选择陪伴语言"
      subtitle="选好后，TA 全程用这种语言跟学生说话"
      headGap={14}>
      <TextInput
        style={styles.search}
        value={q}
        onChangeText={setQ}
        placeholder="搜索，如：俄语 / Русский"
        placeholderTextColor={dark ? '#A1A1B4' : '#A6A6A6'}
        autoCorrect={false}
        autoCapitalize="none"
      />
      <ScrollView
        style={styles.list}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>
        <View style={styles.grid}>
          {list.map(l => {
            const on = l.code === value;
            return (
              <TouchableOpacity
                key={l.code}
                activeOpacity={0.85}
                accessibilityRole="button"
                accessibilityState={{selected: on}}
                style={[styles.cell, on && styles.cellOn]}
                onPress={() => {
                  onSelect(l.code);
                  onClose();
                }}>
                <Text style={[styles.name, on && styles.nameOn]}>{l.name}</Text>
                <Text style={styles.native} numberOfLines={1}>
                  {l.native}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
        {list.length ? null : <Text style={styles.empty}>没有找到这种语言</Text>}
      </ScrollView>
    </LanhuSheet>
  );
}

const makeStyles = dark =>
  StyleSheet.create({
    search: {
      height: px(40),
      borderRadius: px(10),
      paddingHorizontal: px(12),
      paddingVertical: 0,
      marginBottom: px(12),
      fontSize: px(14),
      color: dark ? '#FFFFFF' : '#261216',
      backgroundColor: dark ? '#131444' : '#FAFAFA',
    },
    list: {height: Math.min(px(340), SCREEN_H * 0.42)},
    grid: {flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between'},
    cell: {
      width: px(160),
      height: px(52),
      borderRadius: px(8),
      marginBottom: px(10),
      paddingHorizontal: px(12),
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: 'transparent',
      backgroundColor: dark ? '#131444' : '#FAFAFA',
    },
    cellOn: {
      borderColor: dark ? '#B595FF' : '#FF355F',
      backgroundColor: dark ? 'rgba(127,71,254,0.22)' : '#FFF5F7',
    },
    name: {fontSize: px(14), lineHeight: px(20), fontWeight: '600', color: dark ? '#FFFFFF' : '#261216'},
    nameOn: {color: dark ? '#B595FF' : '#FF355F'},
    native: {fontSize: px(11), lineHeight: px(16), color: dark ? '#A1A1B4' : '#A6A6A6'},
    empty: {textAlign: 'center', paddingVertical: px(30), fontSize: px(13), color: '#979797'},
  });
