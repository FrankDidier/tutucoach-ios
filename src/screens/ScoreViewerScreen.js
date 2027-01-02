import {SafeAreaView as EdgeSafeArea} from 'react-native-safe-area-context';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  StatusBar,
  Image,
  ActivityIndicator,
  TouchableOpacity,
  Alert,
  useWindowDimensions,
  Modal,
  Dimensions,
  Pressable,
  TextInput,
} from 'react-native';
import {useTheme} from '../theme/ThemeContext';
import ScreenHeader from '../components/ScreenHeader';
import {
  fetchScore,
  uploadScore,
  deleteScore,
  recognizeTermAt,
  recognizeScoreTerms,
  setJianpuKey,
  JIANPU_KEYS,
} from '../services/score';
import {getDeviceId} from '../services/device';
import {pickFromGallery, captureFromCamera} from '../services/imagePicker';
import {peekCompanionTarot} from '../services/companionTarot';
import SectionMarks from '../components/SectionMarks';
import WrongNoteCircles from '../components/WrongNoteCircles';
import TempoBoxes from '../components/TempoBoxes';
import {SectionNoteList, SectionNoteSheet} from '../components/SectionNotes';
import {cnNum, readingSections} from '../utils/sections';
import {Images} from '../assets/images';
import UploadMethodSheet from '../components/UploadMethodSheet';
import {
  loadTempoSpots,
  loadWrongMarks,
  clearWrongMarks,
} from '../services/wrongNoteMarks';

const px = n => Math.round((n * Dimensions.get('window').width) / 375);

const SCORE_IMG_OPTS = {maxWidth: 1600, quality: 0.92, base64: true};

function scoreImageUri(page, retry) {
  const u = page?.url;
  if (!u) return '';
  let out = String(u);
  if (!(out.startsWith('http') || out.startsWith('data:'))) {
    out = `https://tutujiaolian.com${out}`;
  }
  const n = Number(retry) || 0;
  if (out.startsWith('http') && !/[?&]w=/.test(out)) {
    out += (out.includes('?') ? '&' : '?') + 'w=1080';
  }
  if (n > 0 && out.startsWith('http')) {
    out += (out.includes('?') ? '&' : '?') + `_e=${n}`;
  }
  return out;
}

function pageFrameHeight(pageW, page, natural) {
  const nw = natural?.w || 0;
  const nh = natural?.h || 0;
  if (nw > 0 && nh > 0) {
    return Math.max(160, pageW * (nh / nw));
  }
  const w = Number(page?.width) || 0;
  const h = Number(page?.height) || 0;
  if (w > 0 && h > 0) {
    const ratio = h / w;
    if (ratio >= 0.35 && ratio <= 3.5) {
      return Math.max(160, pageW * ratio);
    }
  }
  return pageW * 1.35;
}

export default function ScoreViewerScreen({navigation, route}) {
  const {colors, mode} = useTheme();
  const dark = mode === 'dark';
  const ui = useMemo(() => makeStyles(colors, dark), [colors, dark]);
  const [uploadSheet, setUploadSheet] = useState(false);
  const {width: winW} = useWindowDimensions();
  const pageW = winW - 60;
  const [imgRetry, setImgRetry] = useState({});
  const [imgFailed, setImgFailed] = useState({});
  const {studentId = '', pieceName = ''} = route?.params || {};
  const sid = studentId || getDeviceId();
  const [loading, setLoading] = useState(true);
  const [tarot, setTarot] = useState(peekCompanionTarot());
  const [busy, setBusy] = useState(false);
  const [askTerm, setAskTerm] = useState(null);
  const [askText, setAskText] = useState('');
  const [manifest, setManifest] = useState(null);
  const [naturalSizes, setNaturalSizes] = useState({});
  const [zoomPage, setZoomPage] = useState(null);
  const [zoomScale, setZoomScale] = useState(1);
  const marks = useMemo(
    () =>
      readingSections(
        manifest?.confirmed_annotations || manifest?.annotations || [],
      ),
    [manifest],
  );
  // 点「第几段」看老师给这一段写的重点；点重点列表跳到谱上那一段，并闪一下。
  const [openSec, setOpenSec] = useState(null);
  const [focusN, setFocusN] = useState(0);
  const [wrongMarks, setWrongMarks] = useState([]);
  const [tempoSpots, setTempoSpots] = useState([]);
  const [notesStatus, setNotesStatus] = useState('');
  const scrollRef = useRef(null);
  const pageTops = useRef({});
  const focusTimer = useRef(null);
  const showSection = sec => setOpenSec(sec);
  // 点谱上有颜色的地方（不只是「第几段」小标签）就看这一段的重点；框外一点点也算，手指粗。
  const tapPage = (pageIdx, frameW, frameH, evt) => {
    const lx = evt?.nativeEvent?.locationX;
    const ly = evt?.nativeEvent?.locationY;
    if (!(lx >= 0) || !(ly >= 0) || !frameW || !frameH) return;
    const x = lx / frameW;
    const y = ly / frameH;
    const pad = 0.012;
    const sec = marks.find(s =>
      (s.rects || []).some(
        r =>
          (r.page || 0) === pageIdx &&
          x >= (r.x || 0) - pad &&
          x <= (r.x || 0) + (r.w || 0) + pad &&
          y >= (r.y || 0) - pad &&
          y <= (r.y || 0) + (r.h || 0) + pad,
      ),
    );
    if (sec) showSection(sec);
  };
  const scrollToSpot = (pageIdx, y) => {
    const pg = (manifest?.pages || []).find(p => p.index === pageIdx);
    const key = pg ? pg.name || String(pg.index) : '';
    const top = pageTops.current[pageIdx];
    if (!pg || top == null || !scrollRef.current) return false;
    const pageH = pageFrameHeight(pageW, pg, naturalSizes[key]);
    scrollRef.current.scrollTo({
      y: Math.max(0, top + (y || 0) * pageH - 90),
      animated: true,
    });
    return true;
  };
  const locate = sec => {
    setOpenSec(null);
    if (!sec) return;
    const head = sec.head || (sec.rects || [])[0] || {};
    scrollToSpot(head.page || 0, head.y || 0);
    setFocusN(sec.n);
    if (focusTimer.current) clearTimeout(focusTimer.current);
    focusTimer.current = setTimeout(() => setFocusN(0), 2200);
  };
  useEffect(
    () => () => focusTimer.current && clearTimeout(focusTimer.current),
    [],
  );
  // 认真听完一遍：陪练把谱打开，翻到第一个红点。谱图异步撑开，等版面好了再滚。
  const {focusPage, focusY, focusAt} = route?.params || {};
  const focusDone = useRef(0);
  useEffect(() => {
    if (!(focusPage >= 0) || !manifest || focusDone.current === focusAt) return;
    const t = setTimeout(() => {
      if (scrollToSpot(focusPage, focusY)) focusDone.current = focusAt;
    }, 500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusPage, focusY, focusAt, manifest, naturalSizes]);

  // 学生也能像老师一样：点蓝条改错词，长按谱面空白处认没标出来的术语并记进术语库。
  const recognizeAtTap = async (pageIdx, x, y, typed = '', replaceId = '') => {
    setBusy(true);
    try {
      const r = await recognizeTermAt('', sid, pieceName, pageIdx, x, y, {
        term: typed,
        replaceId,
      });
      if (r?.ok) {
        setManifest(prev => {
          if (!prev) return prev;
          const next = {...prev};
          if (Array.isArray(r.term_overlays))
            next.term_overlays = r.term_overlays;
          if (Array.isArray(r.term_translations))
            next.term_translations = r.term_translations;
          return next;
        });
        if (r.needs_confirm && !typed) {
          Alert.alert(
            '认出来了，对吗？',
            `${r.term}：${r.translation}\n不对的话点「我来改」，改过的会记进术语库。`,
            [
              {
                text: '就是它',
                onPress: () => confirmTerm(pageIdx, x, y, r.term),
              },
              {
                text: '我来改',
                onPress: () => {
                  setAskText(r.term || '');
                  setAskTerm({
                    page: pageIdx,
                    x,
                    y,
                    ocr: r.ocr || '',
                    replaceId: '',
                  });
                },
              },
            ],
          );
        } else {
          Alert.alert(
            '已识别',
            `${r.term}：${r.translation}\n已记进术语库，以后别的曲子也认得。`,
          );
        }
      } else if (r?.error === 'not_recognized') {
        setAskText('');
        setAskTerm({page: pageIdx, x, y, ocr: r.ocr || '', replaceId: ''});
      } else {
        Alert.alert('识别失败', '请稍后重试，或换个位置点在术语正中间。');
      }
    } catch (e) {
      Alert.alert('识别失败', '网络异常，请稍后重试。');
    } finally {
      setBusy(false);
    }
  };

  const confirmTerm = async (pageIdx, x, y, term, replaceId = '') => {
    if (!term) return;
    setBusy(true);
    try {
      const r = await recognizeTermAt('', sid, pieceName, pageIdx, x, y, {
        term,
        replaceId,
      });
      if (r?.ok) {
        setManifest(prev => {
          if (!prev) return prev;
          const next = {...prev};
          if (Array.isArray(r.term_overlays))
            next.term_overlays = r.term_overlays;
          if (Array.isArray(r.term_translations))
            next.term_translations = r.term_translations;
          return next;
        });
        Alert.alert(
          '已记住',
          `${r.term}：${r.translation}\n以后别的曲子出现这个词会自动认出来。`,
        );
      } else {
        Alert.alert('保存失败', '请稍后重试。');
      }
    } catch (e) {
      Alert.alert('保存失败', '网络异常，请稍后重试。');
    } finally {
      setBusy(false);
    }
  };

  const askFixOverlay = ov => {
    const cx = (ov.x || 0) + (ov.w || 0) / 2;
    const cy = (ov.y || 0) + (ov.h || 0) / 2;
    Alert.alert(
      '改成正确的术语',
      '改过的会记进术语库，以后别的曲子也按这个来。',
      [
        {
          text: '重新识别',
          onPress: () => recognizeAtTap(ov.page || 0, cx, cy, '', ''),
        },
        {
          text: '我来改',
          onPress: () => {
            setAskText(ov.term || '');
            setAskTerm({
              page: ov.page || 0,
              x: cx,
              y: cy,
              ocr: '',
              replaceId: ov.id || '',
            });
          },
        },
        {text: '取消', style: 'cancel'},
      ],
    );
  };

  const onPageLongPress = (pageIdx, frameW, frameH, evt) => {
    const lx = evt?.nativeEvent?.locationX;
    const ly = evt?.nativeEvent?.locationY;
    if (!(lx >= 0) || !(ly >= 0) || !frameW || !frameH) return;
    recognizeAtTap(pageIdx, lx / frameW, ly / frameH, '', '');
  };

  const load = async () => {
    setLoading(true);
    try {
      const r = await fetchScore(sid, pieceName, '', 'student');
      setManifest(r?.manifest || null);
      setNaturalSizes({});
      setNotesStatus(r?.notes_status || '');
      setWrongMarks(await loadWrongMarks(sid, pieceName));
      setTempoSpots(await loadTempoSpots(sid, pieceName));
    } catch (e) {
      setManifest(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pieceName, studentId]);

  // 上传后术语在后台认。谱先显示，认完再把蓝条补上，慢网不用一直停在「翻译中」。
  useEffect(() => {
    if (!manifest?.terms_pending && notesStatus !== 'reading') return undefined;
    let stopped = false;
    let tries = 0;
    const timer = setInterval(async () => {
      tries += 1;
      if (stopped || tries > 20) {
        clearInterval(timer);
        return;
      }
      try {
        const r = await fetchScore(sid, pieceName, '', 'student');
        if (stopped || !r?.manifest) return;
        if (r.notes_status) setNotesStatus(r.notes_status);
        if (!r.manifest.terms_pending) setManifest(r.manifest);
        if (!r.manifest.terms_pending && r.notes_status !== 'reading') {
          clearInterval(timer);
        }
      } catch (_) {}
    }, 4000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [manifest?.terms_pending, notesStatus, sid, pieceName]);

  useEffect(() => {
    const unsub = navigation.addListener('focus', () => {
      setTarot(peekCompanionTarot());
      loadWrongMarks(sid, pieceName).then(setWrongMarks);
      loadTempoSpots(sid, pieceName).then(setTempoSpots);
    });
    return unsub;
  }, [navigation, sid, pieceName]);

  // 开着谱边看边练：陪练刚听出的错音要马上在谱上变红。
  useEffect(() => {
    let last = '';
    let lastTempo = '';
    const timer = setInterval(() => {
      loadWrongMarks(sid, pieceName).then(list => {
        const key = JSON.stringify(list);
        if (key !== last) {
          last = key;
          setWrongMarks(list);
        }
      });
      loadTempoSpots(sid, pieceName).then(list => {
        const key = JSON.stringify(list);
        if (key !== lastTempo) {
          lastTempo = key;
          setTempoSpots(list);
        }
      });
    }, 2000);
    return () => clearInterval(timer);
  }, [sid, pieceName]);

  const retryPage = key => {
    setImgRetry(prev => {
      const n = prev[key] || 0;
      if (n >= 4) {
        setImgFailed(was => (was[key] ? was : {...was, [key]: true}));
        return prev;
      }
      return {...prev, [key]: n + 1};
    });
  };
  const reloadPage = key => {
    setImgFailed(was => {
      if (!was[key]) return was;
      const next = {...was};
      delete next[key];
      return next;
    });
    setImgRetry(prev => ({...prev, [key]: (prev[key] || 0) + 1}));
  };

  const onStudentUpload = () => setUploadSheet(true);

  const doStudentPdf = async () => {
    const {pickPdf} = require('../services/documentPicker');
    const file = await pickPdf();
    if (!file || file.cancelled) return;
    if (file.error || !file.uri) {
      Alert.alert(
        '上传失败',
        file.error === 'no_module'
          ? '当前版本暂不支持选 PDF，请更新 App。'
          : '未能读取 PDF。',
      );
      return;
    }
    setBusy(true);
    try {
      const r = await uploadScore('', sid, pieceName, file, {
        mode: 'append',
        uploader: 'student',
      });
      if (r?.ok) {
        await load();
        Alert.alert(
          '谱面已上传',
          'PDF 已加进乐谱。需要中文术语时再点「翻译术语」。',
        );
      } else {
        Alert.alert('上传失败', '请稍后重试。');
      }
    } catch (e) {
      Alert.alert('上传失败', '网络异常，请稍后重试。');
    } finally {
      setBusy(false);
    }
  };

  const onTranslateTerms = async () => {
    if (!manifest?.pages?.length) {
      Alert.alert('提示', '请先上传乐谱。');
      return;
    }
    setBusy(true);
    try {
      const r = await recognizeScoreTerms(getDeviceId() || '', sid, pieceName);
      if (r?.ok) {
        await load();
        const n = (r.term_overlays || r.term_translations || []).length;
        Alert.alert(
          '翻译完成',
          n
            ? `已标出 ${n} 处术语。蓝条可点开修改。`
            : '这次没认出术语。可换更清晰的照片再点「翻译术语」；偶有漏标可长按补。',
        );
      } else {
        Alert.alert('翻译失败', '请稍后重试。');
      }
    } catch (e) {
      const msg = String(e?.message || e || '');
      Alert.alert(
        '翻译失败',
        msg.includes('timeout')
          ? '翻译超时了，页数多时可先少传几页再试。'
          : '网络异常，请稍后重试。',
      );
    } finally {
      setBusy(false);
    }
  };

  const doStudentCamera = async hasPagesAlready => {
    const file = await captureFromCamera(SCORE_IMG_OPTS);
    if (!file || file.cancelled) return;
    if (file.error || !(file.uri || file.base64 || file.dataUri)) {
      Alert.alert(
        '上传失败',
        file.error === 'permission'
          ? '请在设置中允许相机/相册权限。'
          : '未能读取照片。',
      );
      return;
    }
    setBusy(true);
    try {
      const r = await uploadScore('', sid, pieceName, file, {
        mode: 'append',
        uploader: 'student',
      });
      if (r?.ok) {
        await load();
        Alert.alert(
          '继续拍下一页？',
          '谱面已上传。术语请稍后点「翻译术语」。',
          [
            {text: '完成', style: 'cancel'},
            {text: '继续拍', onPress: () => doStudentCamera(true)},
          ],
        );
      } else {
        Alert.alert('上传失败', '请稍后重试。');
      }
    } catch (e) {
      Alert.alert('上传失败', '网络异常，请稍后重试。');
    } finally {
      setBusy(false);
    }
  };

  const doStudentUpload = async picker => {
    const picked = await picker();
    if (!picked || picked.cancelled) return;
    if (picked.error) {
      Alert.alert(
        '上传失败',
        picked.error === 'permission'
          ? '请在设置中允许相机/相册权限。'
          : '未能读取照片。',
      );
      return;
    }
    const files = picked.files?.length
      ? picked.files
      : picked.uri || picked.base64 || picked.dataUri
      ? [picked]
      : [];
    if (!files.length) {
      Alert.alert('上传失败', '未能读取照片。');
      return;
    }
    setBusy(true);
    let uploaded = 0;
    try {
      for (let i = 0; i < files.length; i++) {
        const r = await uploadScore('', sid, pieceName, files[i], {
          mode: 'append',
          uploader: 'student',
        });
        if (!r?.ok) {
          Alert.alert('上传失败', `第 ${i + 1} 页失败，请稍后重试。`);
          return;
        }
        uploaded += 1;
        if (i === 0) {
          setBusy(false);
          await load();
        }
      }
      Alert.alert(
        '谱面已上传',
        `${uploaded} 页已加进乐谱。需要中文术语时再点「翻译术语」。`,
      );
      await load();
    } catch (e) {
      Alert.alert('上传失败', '网络异常，请稍后重试。');
    } finally {
      setBusy(false);
    }
  };

  const deletePage = pageIndex => {
    Alert.alert('删除本页', `确认删除第 ${pageIndex + 1} 页？`, [
      {text: '取消', style: 'cancel'},
      {
        text: '删除',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            const r = await deleteScore('', sid, pieceName, pageIndex);
            if (r?.ok) {
              setManifest(r.manifest || null);
            } else {
              Alert.alert('删除失败', '请稍后重试。');
            }
          } catch (e) {
            Alert.alert('删除失败', '网络异常，请稍后重试。');
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  };

  const deleteAll = () => {
    if (!manifest?.pages?.length) {
      Alert.alert('提示', '当前没有乐谱可删。');
      return;
    }
    Alert.alert('删除全部乐谱', '将删除本曲目全部乐谱页，确认吗？', [
      {text: '取消', style: 'cancel'},
      {
        text: '全部删除',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            const r = await deleteScore('', sid, pieceName, null);
            if (r?.ok) {
              setManifest(null);
              setNaturalSizes({});
            } else {
              Alert.alert('删除失败', '请稍后重试。');
            }
          } catch (e) {
            Alert.alert('删除失败', '网络异常，请稍后重试。');
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  };

  return (
    <EdgeSafeArea edges={['bottom', 'left', 'right']} style={ui.container}>
      <StatusBar barStyle={colors.statusBarStyle} backgroundColor={colors.bg} />
      <ScreenHeader title="乐谱重点" onBack={() => navigation.goBack()} />
      <ScrollView ref={scrollRef} contentContainerStyle={ui.scroll}>
        {/* 蓝湖 曲目卡 345×80 r10：图标 44 (17,18)；曲名 16/600 (71,20)；统计 12 (72,45) */}
        <View style={ui.headCard}>
          <Image
            source={dark ? Images.svHeadDark : Images.svHeadLight}
            style={ui.headIcon}
          />
          <View style={{flex: 1}}>
            <Text style={ui.headTitle} numberOfLines={1}>
              {pieceName || '当前曲目'}
            </Text>
            <Text style={ui.headSub}>
              已上传 {(manifest?.pages || []).length} 页 · 已标注{' '}
              {marks.filter(m => m.note).length} 条重点
            </Text>
          </View>
        </View>
        {/* 蓝湖 上传乐谱卡 345×95：标题 14/400 (15,10)；按钮 315×44 r8 (15,37) */}
        <View style={ui.uploadCard}>
          <Text style={ui.uploadTitle}>上传乐谱</Text>
          <TouchableOpacity
            style={ui.uploadBtn}
            onPress={onStudentUpload}
            disabled={busy}
            activeOpacity={0.85}>
            <Image
              source={dark ? Images.seAddDark : Images.seAddLight}
              style={ui.uploadIcon}
            />
            <Text style={ui.uploadText}>{busy ? '处理中…' : '上传乐谱'}</Text>
          </TouchableOpacity>
        </View>
        {/* 蓝湖 165×44 r8 ×2，间距 15 */}
        <View style={ui.actRow}>
          <TouchableOpacity
            style={ui.actPrimary}
            onPress={onTranslateTerms}
            disabled={busy}
            activeOpacity={0.85}>
            <Text style={ui.actPrimaryText}>
              {busy ? '翻译中…' : '翻译术语'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={ui.actDanger}
            onPress={deleteAll}
            disabled={busy}
            activeOpacity={0.85}>
            <Text style={ui.actDangerText}>删除全部乐谱</Text>
          </TouchableOpacity>
        </View>
        <TouchableOpacity
          style={ui.clearWrongBtn}
          onPress={async () => {
            await clearWrongMarks(sid, pieceName);
            setWrongMarks([]);
            setTempoSpots([]);
            Alert.alert('已清除', '谱上的红色错音和橙色节奏框已清除');
          }}
          activeOpacity={0.85}>
          <Text style={ui.clearWrongText}>清除错音和节奏标记</Text>
        </TouchableOpacity>
        {(manifest?.pages || []).length && (notesStatus === 'reading' || notesStatus === 'failed') ? (
          <Text style={ui.keyHint}>
            {notesStatus === 'reading'
              ? '正在认谱上的音，认完以后「认真听」才能标错音。一般几分钟，可以先练。'
              : '这份谱的音没认出来，「认真听」标不了错音。请换一张更清楚、拍正的照片。'}
          </Text>
        ) : null}
        {(manifest?.pages || []).length && !manifest?.staff_score ? (
          <View style={ui.keyCard}>
            <Text style={ui.keyTitle}>简谱调号</Text>
            <Text style={ui.keyHint}>
              谱上写几调就几调
              {manifest?.jianpu_key
                ? `（当前 1=${manifest.jianpu_key}${
                    manifest?.tonic_locked ? ' · 已锁定' : ''
                  }）`
                : '；认不出时可自己点选'}
            </Text>
            <View style={ui.keyRow}>
              {JIANPU_KEYS.map(k => {
                const on = String(manifest?.jianpu_key || '') === k;
                return (
                  <TouchableOpacity
                    key={k}
                    style={[ui.keyChip, on && ui.keyChipOn]}
                    disabled={busy}
                    activeOpacity={0.85}
                    onPress={async () => {
                      setBusy(true);
                      try {
                        const r = await setJianpuKey('', sid, pieceName, k);
                        if (r?.ok && r.manifest) {
                          setManifest(r.manifest);
                        } else if (r?.ok) {
                          setManifest(prev =>
                            prev
                              ? {
                                  ...prev,
                                  jianpu_key: r.jianpu_key || k,
                                  tonic: r.tonic,
                                  tonic_locked: true,
                                  notation: 'jianpu',
                                }
                              : prev,
                          );
                        } else if (r?.error === 'staff_score') {
                          Alert.alert('五线谱', r.message || '五线谱的调号按谱上的升降号自动认。');
                          setManifest(prev => (prev ? {...prev, staff_score: true} : prev));
                        } else {
                          Alert.alert('设置失败', '请稍后重试');
                        }
                      } catch (e) {
                        Alert.alert('设置失败', '网络异常，请稍后重试');
                      } finally {
                        setBusy(false);
                      }
                    }}>
                    <Text style={[ui.keyChipText, on && ui.keyChipTextOn]}>
                      1={k}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            {manifest?.tonic_locked ? (
              <TouchableOpacity
                disabled={busy}
                onPress={async () => {
                  setBusy(true);
                  try {
                    const r = await setJianpuKey('', sid, pieceName, '', {
                      clear: true,
                    });
                    if (r?.ok && r.manifest) setManifest(r.manifest);
                  } catch (e) {
                    /* ignore */
                  } finally {
                    setBusy(false);
                  }
                }}>
                <Text style={ui.keyClear}>改回按谱面自动读调</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}
        {loading ? (
          <ActivityIndicator color={colors.primary} style={{marginTop: 24}} />
        ) : null}
        {!loading && !manifest?.pages?.length ? (
          <Text style={ui.empty}>
            这首曲目还没有乐谱。先上传谱面，再点「翻译术语」。
          </Text>
        ) : null}
        {marks.length ? (
          <SectionNoteList sections={marks} onPick={locate} />
        ) : null}
        {(manifest?.pages || []).map(page => {
          const key = page.name || String(page.index);
          const pageH = pageFrameHeight(pageW, page, naturalSizes[key]);
          const pageTerms = (manifest.term_overlays || []).filter(
            t => (t.page || 0) === page.index,
          );
          return (
            <View
              key={key}
              style={ui.pageCard}
              onLayout={e => {
                // 卡片顶部 + 页头一行，就是谱面图的顶部
                pageTops.current[page.index] = e.nativeEvent.layout.y + px(38);
              }}>
              <View style={ui.pageHead}>
                <Text style={ui.pageTitle}>第{cnNum(page.index + 1)}页</Text>
                <View style={{flexDirection: 'row', gap: 14}}>
                  <TouchableOpacity
                    onPress={() => {
                      setZoomScale(1);
                      setZoomPage(page);
                    }}>
                    <Text
                      style={[
                        ui.deleteLink,
                        {color: dark ? '#B595FF' : '#FF355F'},
                      ]}>
                      全屏放大
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => deletePage(page.index)}>
                    <Text style={ui.deleteLink}>删除本页</Text>
                  </TouchableOpacity>
                </View>
              </View>
              <View
                style={{
                  width: pageW,
                  height: pageH,
                  backgroundColor: '#F4EFE6',
                  borderRadius: 12,
                  overflow: 'hidden',
                }}>
                <Image
                  key={`vimg-${key}-${imgRetry[key] || 0}`}
                  source={{
                    uri: scoreImageUri(page, imgRetry[key] || 0),
                    cache: 'force-cache',
                  }}
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: 0,
                    width: pageW,
                    height: pageH,
                    borderRadius: 12,
                  }}
                  resizeMode="contain"
                  onError={() => retryPage(key)}
                  onLoad={e => {
                    if (imgFailed[key]) {
                      setImgFailed(was => {
                        if (!was[key]) return was;
                        const next = {...was};
                        delete next[key];
                        return next;
                      });
                    }
                    const src = e?.nativeEvent?.source || {};
                    const w = Number(src.width) || 0;
                    const h = Number(src.height) || 0;
                    if (w > 0 && h > 0) {
                      setNaturalSizes(prev =>
                        prev[key]?.w === w && prev[key]?.h === h
                          ? prev
                          : {...prev, [key]: {w, h}},
                      );
                    }
                  }}
                />
                {imgFailed[key] ? (
                  <Pressable
                    onPress={() => reloadPage(key)}
                    style={{
                      position: 'absolute',
                      left: 0,
                      top: 0,
                      right: 0,
                      bottom: 0,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: '#F4EFE6',
                    }}>
                    <Text style={{color: '#5C4A3A', fontSize: 15}}>
                      谱面没加载出来，点这里重试
                    </Text>
                  </Pressable>
                ) : null}
                {tarot &&
                tarot.piece === pieceName &&
                (tarot.page || 0) === page.index ? (
                  <View
                    pointerEvents="none"
                    style={{
                      position: 'absolute',
                      left: 8,
                      top: Math.max(8, (tarot.y || 0) * pageH),
                      maxWidth: pageW * 0.72,
                      backgroundColor: 'rgba(28, 18, 48, 0.88)',
                      borderRadius: 10,
                      paddingHorizontal: 8,
                      paddingVertical: 6,
                      zIndex: 20,
                    }}>
                    {tarot.image ? (
                      <Image
                        source={{
                          uri: tarot.image.startsWith('http')
                            ? tarot.image
                            : `https://tutujiaolian.com${tarot.image}`,
                        }}
                        style={{
                          width: 72,
                          height: 120,
                          borderRadius: 6,
                          marginBottom: 4,
                        }}
                        resizeMode="cover"
                      />
                    ) : null}
                    <Text
                      style={{
                        color: '#F3D48A',
                        fontSize: 12,
                        fontWeight: '700',
                      }}>
                      {tarot.name}
                    </Text>
                    <Text style={{color: '#FFFFFF', fontSize: 12}}>
                      {tarot.line}
                    </Text>
                  </View>
                ) : null}
                <Pressable
                  onPress={e =>
                    marks.length ? tapPage(page.index, pageW, pageH, e) : null
                  }
                  onLongPress={e =>
                    onPageLongPress(page.index, pageW, pageH, e)
                  }
                  delayLongPress={420}
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: 0,
                    width: pageW,
                    height: pageH,
                  }}
                />
                <SectionMarks
                  sections={marks}
                  page={page.index}
                  pageW={pageW}
                  pageH={pageH}
                  onOpen={showSection}
                  focusN={focusN}
                />
                <WrongNoteCircles
                  page={page.index}
                  pageW={pageW}
                  pageH={pageH}
                  marks={wrongMarks}
                />
                <TempoBoxes page={page.index} pageW={pageW} pageH={pageH} spots={tempoSpots} />
                {pageTerms.map(ov => {
                  const label = String(
                    ov.short || ov.translation || ov.term || '',
                  );
                  const fontSize = Math.max(
                    10,
                    Math.min(14, (ov.h || 0.025) * pageH * 0.85),
                  );
                  const minW = Math.max(
                    36,
                    label.length * (fontSize * 0.95) + 10,
                  );
                  return (
                    <Pressable
                      key={ov.id || `${ov.term}_${ov.x}_${ov.y}`}
                      onPress={() => askFixOverlay(ov)}
                      style={[
                        ui.termOv,
                        {
                          left: (ov.x || 0) * pageW,
                          top: (ov.y || 0) * pageH,
                          width: Math.max(minW, (ov.w || 0.1) * pageW),
                          height: Math.max(18, (ov.h || 0.022) * pageH),
                          zIndex: 12,
                        },
                      ]}>
                      <Text
                        style={[ui.termOvText, {fontSize}]}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.75}
                        allowFontScaling={false}>
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          );
        })}
        {(manifest?.term_translations || []).length ? (
          <View style={ui.termCard}>
            <Text style={ui.termTitle}>音乐术语（已标在谱面）</Text>
            <Text style={ui.hint}>
              蓝色小条覆盖在原文位置；点蓝条可改错词，偶有漏标可长按补。下方为完整列表。
            </Text>
            {(manifest.term_translations || []).map((term, idx) => (
              <Text key={`${term.term}_${idx}`} style={ui.termLine}>
                {term.term}：{term.translation}
              </Text>
            ))}
          </View>
        ) : null}
      </ScrollView>

      <Modal
        visible={!!zoomPage}
        animationType="fade"
        presentationStyle="fullScreen"
        onRequestClose={() => setZoomPage(null)}>
        <SafeAreaView style={{flex: 1, backgroundColor: '#1A1A1A'}}>
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              paddingHorizontal: 14,
              paddingTop: 8,
              paddingBottom: 6,
            }}>
            <Text style={{color: '#fff', fontSize: 15, fontWeight: '700'}}>
              第 {(zoomPage?.index || 0) + 1} 页
            </Text>
            <TouchableOpacity onPress={() => setZoomPage(null)}>
              <Text style={{color: '#fff', fontSize: 15, fontWeight: '700'}}>
                关闭
              </Text>
            </TouchableOpacity>
          </View>
          <Text
            style={{
              color: 'rgba(255,255,255,0.72)',
              fontSize: 12,
              textAlign: 'center',
              paddingBottom: 8,
            }}>
            放大后可以上下左右拖动查看
          </Text>
          {zoomPage
            ? (() => {
                const win = Dimensions.get('window');
                const zw = Math.max(320, win.width);
                const key = zoomPage.name || String(zoomPage.index);
                const baseH = pageFrameHeight(zw, zoomPage, naturalSizes[key]);
                const zh = Math.max(baseH, win.height * 0.55);
                const scale = zoomScale;
                const pageTerms = (manifest?.term_overlays || []).filter(
                  t => (t.page || 0) === zoomPage.index,
                );
                const zoomKey = key;
                const imgUri = scoreImageUri(zoomPage, imgRetry[zoomKey] || 0);
                return (
                  <ScrollView
                    style={{flex: 1, backgroundColor: '#F4EFE6'}}
                    contentContainerStyle={{
                      width: zw * scale,
                      height: zh * scale,
                    }}
                    bounces
                    directionalLockEnabled={false}
                    showsVerticalScrollIndicator
                    showsHorizontalScrollIndicator>
                    <View
                      style={{
                        width: zw * scale,
                        height: zh * scale,
                        backgroundColor: '#F4EFE6',
                      }}>
                      {imgUri ? (
                        <Image
                          key={`vzoom-${zoomKey}-${imgRetry[zoomKey] || 0}`}
                          source={{uri: imgUri, cache: 'force-cache'}}
                          style={{width: zw * scale, height: zh * scale}}
                          resizeMode="contain"
                          onError={() => retryPage(zoomKey)}
                        />
                      ) : null}
                      <Pressable
                        onPress={e =>
                          marks.length
                            ? tapPage(zoomPage.index, zw * scale, zh * scale, e)
                            : null
                        }
                        onLongPress={e =>
                          onPageLongPress(
                            zoomPage.index,
                            zw * scale,
                            zh * scale,
                            e,
                          )
                        }
                        delayLongPress={420}
                        style={{
                          position: 'absolute',
                          left: 0,
                          top: 0,
                          width: zw * scale,
                          height: zh * scale,
                        }}
                      />
                      <SectionMarks
                        sections={marks}
                        page={zoomPage.index}
                        pageW={zw * scale}
                        pageH={zh * scale}
                        onOpen={showSection}
                      />
                      <View
                        pointerEvents="none"
                        style={{
                          position: 'absolute',
                          left: 0,
                          top: ((zh - baseH) * scale) / 2,
                          width: zw * scale,
                          height: baseH * scale,
                        }}>
                        <WrongNoteCircles
                          page={zoomPage.index}
                          pageW={zw * scale}
                          pageH={baseH * scale}
                          marks={wrongMarks}
                        />
                        <TempoBoxes
                          page={zoomPage.index}
                          pageW={zw * scale}
                          pageH={baseH * scale}
                          spots={tempoSpots}
                        />
                      </View>
                      {pageTerms.map(ov => {
                        const label = String(
                          ov.short || ov.translation || ov.term || '',
                        );
                        return (
                          <Pressable
                            key={ov.id || `${ov.term}_${ov.x}_${ov.y}`}
                            onPress={() => askFixOverlay(ov)}
                            style={[
                              ui.termOv,
                              {
                                left: (ov.x || 0) * zw * scale,
                                top: (ov.y || 0) * zh * scale,
                                width: Math.max(40, (ov.w || 0.1) * zw * scale),
                                height: Math.max(
                                  20,
                                  (ov.h || 0.022) * zh * scale,
                                ),
                              },
                            ]}>
                            <Text style={ui.termOvText} numberOfLines={1}>
                              {label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </ScrollView>
                );
              })()
            : null}
          {zoomPage && openSec ? (
            <SectionNoteSheet
              allSections={marks}
              section={openSec}
              onClose={() => setOpenSec(null)}
            />
          ) : null}
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'center',
              gap: 28,
              paddingBottom: 18,
              paddingTop: 10,
            }}>
            <TouchableOpacity
              onPress={() =>
                setZoomScale(s => Math.max(1, +(s - 0.35).toFixed(2)))
              }>
              <Text style={{color: '#fff', fontWeight: '700', fontSize: 16}}>
                缩小
              </Text>
            </TouchableOpacity>
            <Text style={{color: '#fff', fontWeight: '700', fontSize: 16}}>
              {Math.round(zoomScale * 100)}%
            </Text>
            <TouchableOpacity
              onPress={() =>
                setZoomScale(s => Math.min(3.2, +(s + 0.35).toFixed(2)))
              }>
              <Text style={{color: '#fff', fontWeight: '700', fontSize: 16}}>
                放大
              </Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </Modal>
      <Modal
        visible={!!askTerm}
        transparent
        animationType="fade"
        onRequestClose={() => setAskTerm(null)}>
        <View style={ui.modalMask}>
          <View style={ui.modalCard}>
            <Text style={ui.modalTitle}>这串是什么术语？</Text>
            <Text style={ui.hint}>
              {askTerm?.ocr
                ? `谱上读到的是「${askTerm.ocr}」。填对的拼写（如 dimin.），以后每首曲子都能自动认出来。`
                : '填这串术语的拼写（如 dimin.），以后每首曲子都能自动认出来。'}
            </Text>
            <TextInput
              style={ui.input}
              value={askText}
              onChangeText={setAskText}
              autoCapitalize="none"
              placeholder="术语原文，例如 dimin."
              placeholderTextColor={colors.textSecondary}
            />
            <View style={ui.modalRow}>
              <TouchableOpacity
                style={[ui.modalBtn, ui.modalBtnGhost]}
                onPress={() => setAskTerm(null)}>
                <Text style={ui.modalBtnGhostText}>取消</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={ui.modalBtn}
                onPress={() => {
                  const pack = askTerm;
                  const txt = askText.trim();
                  setAskTerm(null);
                  if (pack && txt) {
                    confirmTerm(
                      pack.page,
                      pack.x,
                      pack.y,
                      txt,
                      pack.replaceId || '',
                    );
                  }
                }}>
                <Text style={ui.modalBtnText}>记进术语库</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      {!zoomPage && openSec ? (
        <SectionNoteSheet
          allSections={marks}
          section={openSec}
          onClose={() => setOpenSec(null)}
          onLocate={() => locate(openSec)}
        />
      ) : null}
      <UploadMethodSheet
        visible={uploadSheet}
        onClose={() => setUploadSheet(false)}
        onCamera={() => doStudentCamera(false)}
        onGallery={() =>
          doStudentUpload(() =>
            pickFromGallery({...SCORE_IMG_OPTS, selectionLimit: 0}),
          )
        }
        onPdf={() => doStudentPdf()}
      />
    </EdgeSafeArea>
  );
}

const makeStyles = (colors, dark) =>
  StyleSheet.create({
    container: {flex: 1, backgroundColor: dark ? '#020014' : '#FAFAFA'},
    scroll: {paddingHorizontal: 15, paddingTop: px(10), paddingBottom: 28},
    hint: {
      fontSize: 12.5,
      lineHeight: 18,
      color: colors.textSecondary,
      marginBottom: 10,
    },
    headCard: {
      height: px(80),
      borderRadius: px(10),
      backgroundColor: dark ? '#040428' : '#FFFFFF',
      flexDirection: 'row',
      alignItems: 'center',
      paddingLeft: px(17),
      paddingRight: px(15),
    },
    headIcon: {width: px(44), height: px(44), marginRight: px(10)},
    headTitle: {
      fontSize: px(16),
      lineHeight: px(22),
      fontWeight: '600',
      color: dark ? '#FFFFFF' : '#261216',
    },
    headSub: {
      fontSize: px(12),
      lineHeight: px(17),
      marginTop: px(3),
      color: dark ? '#A1A1B4' : '#A6A6A6',
    },
    uploadCard: {
      marginTop: px(15),
      borderRadius: px(10),
      backgroundColor: dark ? '#040428' : '#FFFFFF',
      paddingHorizontal: px(15),
      paddingTop: px(10),
      paddingBottom: px(14),
    },
    uploadTitle: {
      fontSize: px(14),
      lineHeight: px(17),
      color: dark ? '#FFFFFF' : '#261216',
    },
    uploadBtn: {
      marginTop: px(10),
      height: px(44),
      borderRadius: px(8),
      borderWidth: 0.5,
      borderStyle: 'dashed',
      borderColor: dark ? '#B595FF' : '#FF355F',
      backgroundColor: dark ? 'rgba(181,149,255,0.2)' : 'rgba(255,53,95,0.1)',
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
    },
    uploadIcon: {width: px(16), height: px(16), marginRight: px(10)},
    clearWrongBtn: {
      marginTop: px(10),
      height: px(40),
      borderRadius: px(8),
      borderWidth: 1,
      borderColor: colors.primary,
      borderStyle: 'dashed',
      alignItems: 'center',
      justifyContent: 'center',
    },
    clearWrongText: {
      color: colors.primary,
      fontSize: 13,
      fontWeight: '600',
    },
    keyCard: {
      marginTop: px(12),
      backgroundColor: dark ? 'rgba(255,255,255,0.06)' : '#FFFFFF',
      borderRadius: px(10),
      paddingHorizontal: px(15),
      paddingTop: px(12),
      paddingBottom: px(12),
    },
    keyTitle: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.textPrimary || colors.text,
    },
    keyHint: {
      marginTop: 4,
      fontSize: 12,
      color: colors.textSecondary || colors.subText || '#888',
      lineHeight: 17,
    },
    keyRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      marginTop: 10,
      gap: 8,
    },
    keyChip: {
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: dark ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.12)',
      backgroundColor: dark ? 'rgba(255,255,255,0.04)' : '#F7F7F8',
    },
    keyChipOn: {
      borderColor: dark ? '#7F47FE' : '#FF355F',
      backgroundColor: dark ? 'rgba(127,71,254,0.18)' : 'rgba(255,53,95,0.1)',
    },
    keyChipText: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.textPrimary || colors.text,
    },
    keyChipTextOn: {color: dark ? '#B595FF' : '#FF355F'},
    keyClear: {
      marginTop: 10,
      fontSize: 12,
      color: dark ? '#B595FF' : '#FF355F',
      fontWeight: '600',
    },
    uploadText: {
      fontSize: px(14),
      lineHeight: px(20),
      fontWeight: '500',
      color: dark ? '#B595FF' : '#FF355F',
    },
    actRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginTop: px(15),
      marginBottom: px(15),
    },
    actPrimary: {
      width: px(165),
      height: px(44),
      borderRadius: px(8),
      backgroundColor: dark ? '#7F47FE' : '#FF355F',
      alignItems: 'center',
      justifyContent: 'center',
    },
    actPrimaryText: {fontSize: px(13), lineHeight: px(17), color: '#FFFFFF'},
    actDanger: {
      width: px(165),
      height: px(44),
      borderRadius: px(8),
      backgroundColor: 'rgba(255,53,95,0.1)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    actDangerText: {fontSize: px(13), lineHeight: px(17), color: '#FF355F'},
    empty: {
      fontSize: 14,
      color: colors.textSecondary,
      marginTop: 18,
      lineHeight: 22,
    },
    pageCard: {
      marginBottom: px(15),
      borderRadius: px(10),
      backgroundColor: dark ? '#040428' : '#FFFFFF',
      paddingHorizontal: px(15),
      paddingTop: px(10),
      paddingBottom: px(15),
    },
    pageHead: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: px(10),
    },
    pageTitle: {
      fontSize: px(14),
      lineHeight: px(17),
      color: dark ? '#FFFFFF' : '#261216',
    },
    deleteLink: {fontSize: 13, fontWeight: '700', color: '#FF355F'},
    box: {
      position: 'absolute',
      borderWidth: 1.5,
      borderColor: 'rgba(232, 156, 48, 0.85)',
      backgroundColor: 'rgba(255, 196, 77, 0.12)',
      borderRadius: 10,
    },
    boxLabel: {
      alignSelf: 'flex-start',
      marginTop: 4,
      marginLeft: 4,
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 6,
      overflow: 'hidden',
      backgroundColor: 'rgba(255, 248, 230, 0.92)',
      fontSize: 11,
      fontWeight: '700',
      color: '#6B4A12',
    },
    termOv: {
      position: 'absolute',
      backgroundColor: 'rgba(64, 156, 255, 0.88)',
      borderWidth: 1,
      borderColor: 'rgba(30, 110, 210, 0.95)',
      borderRadius: 4,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 3,
      overflow: 'hidden',
    },
    termOvText: {
      fontWeight: '700',
      color: '#FFFFFF',
      textShadowColor: 'rgba(0,0,0,0.25)',
      textShadowOffset: {width: 0, height: 0.5},
      textShadowRadius: 1,
    },
    termCard: {
      backgroundColor: colors.card,
      borderRadius: 16,
      padding: 16,
      marginTop: 6,
    },
    termTitle: {
      fontSize: 15,
      fontWeight: '800',
      color: colors.textPrimary,
      marginBottom: 6,
    },
    termLine: {
      fontSize: 13.5,
      lineHeight: 20,
      color: colors.textPrimary,
      marginBottom: 8,
    },
    modalMask: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.45)',
      justifyContent: 'center',
      padding: 24,
    },
    modalCard: {
      backgroundColor: colors.card,
      borderRadius: 16,
      padding: 18,
    },
    modalTitle: {
      fontSize: 16,
      fontWeight: '800',
      color: colors.textPrimary,
      marginBottom: 8,
    },
    input: {
      marginTop: 10,
      borderWidth: 1,
      borderColor: colors.border || '#DDD',
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      color: colors.textPrimary,
      fontSize: 15,
    },
    modalRow: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      gap: 10,
      marginTop: 16,
    },
    modalBtn: {
      backgroundColor: colors.primary,
      borderRadius: 10,
      paddingHorizontal: 16,
      paddingVertical: 10,
    },
    modalBtnText: {color: '#fff', fontWeight: '700'},
    modalBtnGhost: {backgroundColor: 'transparent'},
    modalBtnGhostText: {color: colors.textSecondary, fontWeight: '600'},
  });
