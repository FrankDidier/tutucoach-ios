import React from 'react';
import {View, Text, StyleSheet} from 'react-native';

const WORD = {fast: '快了', slow: '慢了', uneven: '不匀'};

/** 速度、节奏不对的地方：橙色框 + 一个小字。和红色错音分开，一眼看出是音错还是拍子错。 */
export default function TempoBoxes({page, pageW, pageH, spots}) {
  return (spots || [])
    .filter(s => Number(s.page) === page)
    .map((s, i) => (
      <View
        key={`tempo-${page}-${i}-${s.x}-${s.y}`}
        pointerEvents="none"
        style={[
          styles.box,
          {
            left: s.x * pageW - 3,
            top: s.y * pageH - 3,
            width: (s.x1 - s.x) * pageW + 6,
            height: (s.y1 - s.y) * pageH + 6,
          },
        ]}>
        <Text style={styles.tag}>
          {WORD[s.dir] || '拍子'}
          {s.bpm > 0 ? ` ${s.bpm}` : ''}
        </Text>
      </View>
    ));
}

const styles = StyleSheet.create({
  box: {
    position: 'absolute',
    borderWidth: 2,
    borderColor: '#F08A00',
    backgroundColor: 'rgba(240,138,0,0.10)',
    borderRadius: 6,
    zIndex: 15,
  },
  tag: {
    position: 'absolute',
    left: -2,
    top: -15,
    paddingHorizontal: 4,
    fontSize: 10,
    lineHeight: 14,
    fontWeight: '700',
    color: '#FFFFFF',
    backgroundColor: '#F08A00',
    borderRadius: 4,
    overflow: 'hidden',
  },
});
