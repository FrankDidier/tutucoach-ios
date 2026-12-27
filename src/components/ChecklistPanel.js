// 陪练页的勾选清单：每一段是老师给这一段写的重点。勾一条，TA 接一句并说下一步。
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import {useTheme} from '../theme/ThemeContext';

export default function ChecklistPanel({doc, failed, onRetry, onToggle, onReset, onClose}) {
  const {colors} = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const {height} = useWindowDimensions();
  const groups = (doc && doc.groups) || [];
  const current = doc ? doc.current : 0;
  const [tab, setTab] = useState(current);
  const tabs = useRef(null);
  const tabX = useRef({});

  // 陪练走到下一段，清单也跟到那一段。
  useEffect(() => {
    setTab(current);
    const x = tabX.current[current];
    if (tabs.current && x != null) tabs.current.scrollTo({x: Math.max(0, x - 60), animated: true});
  }, [current, groups.length]);

  const g = groups[Math.min(tab, groups.length - 1)];
  const askReset = () =>
    Alert.alert('重新勾一遍？', `「${g.title}」已经勾上的会全部清掉。`, [
      {text: '取消', style: 'cancel'},
      {text: '重新勾', style: 'destructive', onPress: () => onReset(g.section)},
    ]);

  return (
    <View style={styles.panel}>
      <View style={styles.head}>
        <Text style={styles.title}>练好一条，勾一条</Text>
        {g && g.done ? (
          <TouchableOpacity onPress={askReset} hitSlop={HIT}>
            <Text style={styles.reset}>重新勾</Text>
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity onPress={onClose} hitSlop={HIT} accessibilityLabel="收起清单">
          <Text style={styles.close}>收起</Text>
        </TouchableOpacity>
      </View>
      {!g ? (
        <View style={styles.wait}>
          {failed ? (
            <TouchableOpacity onPress={onRetry}>
              <Text style={styles.retry}>清单没加载出来，点这里重试</Text>
            </TouchableOpacity>
          ) : (
            <ActivityIndicator color="#FFE3A1" />
          )}
        </View>
      ) : (
        <>
          {groups.length > 1 ? (
            <ScrollView
              ref={tabs}
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.tabs}
              keyboardShouldPersistTaps="handled">
              {groups.map((it, i) => {
                const on = it === g;
                const full = it.done >= it.total;
                return (
                  <TouchableOpacity
                    key={it.section}
                    activeOpacity={0.8}
                    onLayout={e => {
                      tabX.current[i] = e.nativeEvent.layout.x;
                    }}
                    accessibilityRole="tab"
                    accessibilityState={{selected: on}}
                    style={[styles.tab, on && styles.tabOn]}
                    onPress={() => setTab(i)}>
                    <Text style={[styles.tabText, on && styles.tabTextOn]}>
                      {it.title} {full ? '✓' : `${it.done}/${it.total}`}
                    </Text>
                    {i === current ? <View style={styles.dot} /> : null}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          ) : null}
          <View style={styles.track}>
            <View style={[styles.fill, {width: `${Math.round((g.done / Math.max(1, g.total)) * 100)}%`}]} />
          </View>
          <ScrollView
            style={{maxHeight: Math.round(height * 0.26)}}
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled">
            {g.items.map(it => (
              <TouchableOpacity
                key={it.id}
                style={styles.row}
                activeOpacity={0.7}
                onPress={() => onToggle(it)}
                accessibilityRole="checkbox"
                accessibilityLabel={it.text}
                accessibilityState={{checked: it.done}}>
                <View style={[styles.box, it.done && styles.boxOn]}>
                  {it.done ? <Text style={styles.mark}>✓</Text> : null}
                </View>
                <Text style={[styles.label, it.done && styles.labelOn]}>{it.text}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </>
      )}
    </View>
  );
}

const HIT = {top: 10, bottom: 10, left: 8, right: 8};

const makeStyles = colors =>
  StyleSheet.create({
    panel: {
      marginHorizontal: 12,
      marginTop: 8,
      marginBottom: 4,
      padding: 12,
      borderRadius: 14,
      backgroundColor: 'rgba(11,6,24,0.78)',
      borderWidth: 1,
      borderColor: 'rgba(255,255,255,0.12)',
    },
    head: {flexDirection: 'row', alignItems: 'center', marginBottom: 8},
    title: {flex: 1, color: '#FFE3A1', fontSize: 13, fontWeight: '700'},
    reset: {color: 'rgba(255,255,255,0.65)', fontSize: 12, marginRight: 14},
    close: {color: '#fff', fontSize: 12, fontWeight: '600'},
    wait: {height: 84, alignItems: 'center', justifyContent: 'center'},
    retry: {color: '#FFE3A1', fontSize: 13},
    tabs: {flexGrow: 0, marginBottom: 10},
    tab: {
      height: 28,
      paddingHorizontal: 12,
      borderRadius: 14,
      marginRight: 8,
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: 'rgba(255,255,255,0.12)',
    },
    tabOn: {backgroundColor: colors.primary},
    tabText: {color: 'rgba(255,255,255,0.75)', fontSize: 12, fontWeight: '600'},
    tabTextOn: {color: '#fff'},
    dot: {width: 6, height: 6, borderRadius: 3, marginLeft: 6, backgroundColor: '#FFE3A1'},
    track: {height: 3, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.14)', marginBottom: 4},
    fill: {height: 3, borderRadius: 2, backgroundColor: '#FFE3A1'},
    row: {flexDirection: 'row', alignItems: 'center', minHeight: 40, paddingVertical: 6},
    box: {
      width: 22,
      height: 22,
      borderRadius: 6,
      borderWidth: 1.5,
      borderColor: 'rgba(255,255,255,0.55)',
      marginRight: 10,
      alignItems: 'center',
      justifyContent: 'center',
    },
    boxOn: {backgroundColor: colors.primary, borderColor: colors.primary},
    mark: {color: '#fff', fontSize: 14, fontWeight: '800'},
    label: {flex: 1, color: '#fff', fontSize: 14, lineHeight: 20},
    labelOn: {textDecorationLine: 'line-through', color: 'rgba(255,255,255,0.55)'},
  });
