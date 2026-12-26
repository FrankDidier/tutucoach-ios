/** @format */
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
import {fitStory, isStory} from '../src/services/companionSession';

const sentences = (n, len) => Array.from({length: n}, () => '兔'.repeat(len - 1) + '。').join('');

test('only the promised story counts as a story', () => {
  expect(isStory({intent: 'review', instruction: '讲一个有趣的小故事'})).toBe(true);
  expect(isStory({intent: 'review', instruction: '说说这一遍'})).toBe(false);
  expect(isStory({intent: 'chat', instruction: '讲一个小故事'})).toBe(false);
});

test('a twelve-sentence story keeps its ending', () => {
  const t = sentences(12, 25);
  expect(fitStory(t)).toBe(t);
});

test('an overlong story stops at a whole sentence', () => {
  const t = fitStory(sentences(20, 30));
  expect(t.length).toBeLessThanOrEqual(400);
  expect(t.endsWith('。')).toBe(true);
});
