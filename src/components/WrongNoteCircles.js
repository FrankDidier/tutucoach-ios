import React from 'react';
import {View, Text, StyleSheet} from 'react-native';

/** 在段落框上按音序粗略圈出错音；没有分段框时退回整页横向落点，避免「永远圈不出来」。 */
export default function WrongNoteCircles({sections, page, pageW, pageH, marks}) {
  const out = [];
  (marks || []).forEach((m, i) => {
    const secN = Number(m.section_index) + 1;
    const sec = (sections || []).find(s => s.n === secN);
    const rects = sec
      ? (sec.rects || [sec.end || sec.head]).filter(r => (r.page || 0) === page)
      : [];
    let box = rects[0] || (sec && sec.head) || null;
    // 没有分段框：仍在当前页画圈，否则老师永远看不到「圈在谱子上」。
    if (!box || (box.page != null && box.page !== page)) {
      box = {page, x: 0.08, y: 0.18, w: 0.84, h: 0.12};
    }
    const len = Math.max(4, Number(m.section_len) || 12);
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
