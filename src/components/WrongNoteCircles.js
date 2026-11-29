import React from 'react';
import {View, Text, StyleSheet} from 'react-native';

/** 在段落框上按音序粗略圈出错音（没有符头坐标时的可用方案）。 */
export default function WrongNoteCircles({sections, page, pageW, pageH, marks}) {
  const out = [];
  (marks || []).forEach((m, i) => {
    const secN = Number(m.section_index) + 1;
    const sec = (sections || []).find(s => s.n === secN);
    if (!sec) return;
    const rects = (sec.rects || [sec.end || sec.head]).filter(
      r => (r.page || 0) === page,
    );
    if (!rects.length) return;
    const box = rects[0] || sec.head;
    if (!box) return;
    const len = 12;
    const t = Math.min(0.92, Math.max(0.08, (Number(m.score_index) + 0.5) / len));
    const left = Math.max(0, (box.x || 0) * pageW);
    const top = Math.max(0, (box.y || 0) * pageH);
    const width = Math.max(40, (box.w || 0.5) * pageW);
    const height = Math.max(28, (box.h || 0.1) * pageH);
    const size = Math.max(28, Math.min(height, width / 6));
    const cx = left + width * t - size / 2;
    const cy = top + height / 2 - size / 2;
    out.push(
      <View
        key={`wrong-${i}-${m.score_index}`}
        pointerEvents="none"
        style={[
          styles.circle,
          {
            left: Math.max(0, Math.min(pageW - size, cx)),
            top: Math.max(0, Math.min(pageH - size, cy)),
            width: size,
            height: size,
            borderRadius: size / 2,
          },
        ]}>
        <Text style={styles.txt} allowFontScaling={false}>
          {m.expected || '!'}
        </Text>
      </View>,
    );
  });
  return out;
}

const styles = StyleSheet.create({
  circle: {
    position: 'absolute',
    backgroundColor: 'rgba(255,53,95,0.88)',
    borderWidth: 2,
    borderColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 16,
  },
  txt: {color: '#fff', fontSize: 11, fontWeight: '800'},
});
