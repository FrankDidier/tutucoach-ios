import React from 'react';
import {View, StyleSheet} from 'react-native';

/** 听出来的错音：把谱上那个符头盖成红色。没有确切位置的不画。 */
export default function WrongNoteCircles({page, pageW, pageH, marks}) {
  return (marks || [])
    .filter(m => Number(m.page) === page)
    .map((m, i) => {
      // rw/rh 是符头半宽/半高。比符头大一点，盖住原来的黑色符头；太小在手机上看不见。
      const w = Math.max(10, Number(m.rw) * 2 * pageW * 1.2);
      const h = Math.max(8, Number(m.rh) * 2 * pageH * 1.2);
      const cx = Number(m.x) * pageW;
      const cy = Number(m.y) * pageH;
      return (
        <View
          key={`wrong-${page}-${i}-${m.x}-${m.y}`}
          pointerEvents="none"
          style={[
            styles.head,
            {
              left: cx - w / 2,
              top: cy - h / 2,
              width: w,
              height: h,
              borderRadius: h / 2,
              transform: [{rotate: '-20deg'}],
            },
          ]}
        />
      );
    });
}

const styles = StyleSheet.create({
  head: {
    position: 'absolute',
    backgroundColor: '#E8132B',
    zIndex: 16,
  },
});
