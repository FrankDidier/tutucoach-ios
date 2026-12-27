import {
  SafeAreaView as EdgeSafeArea,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  StatusBar,
  Image,
  ActivityIndicator,
  TextInput,
  Modal,
  Pressable,
  Alert,
  useWindowDimensions,
  Dimensions,
} from 'react-native';
import {useTheme} from '../theme/ThemeContext';
import ScreenHeader from '../components/ScreenHeader';
import SectionMarks from '../components/SectionMarks';
import {
  SectionNoteList,
  SectionNoteSheet,
  NOTE_MAX,
} from '../components/SectionNotes';
import {cnNum, readingSections} from '../utils/sections';
import {getDeviceId} from '../services/device';
import {pickFromGallery, captureFromCamera} from '../services/imagePicker';
import {pickPdf} from '../services/documentPicker';
import {
  fetchScore,
  saveScore,
  suggestScore,
  boxesFromDividers,
  uploadScore,
  recognizeScoreTerms,
  recognizeTermAt,
  deleteScore,
  setJianpuKey,
  JIANPU_KEYS,
} from '../services/score';
import {fetchPieceLessonTips} from '../services/companionChat';
import UploadMethodSheet from '../components/UploadMethodSheet';
import {Images} from '../assets/images';

const px = n => Math.round((n * Dimensions.get('window').width) / 375);

const SCORE_IMG_OPTS = {
  // 相册 ph:// 不带 base64 时 FormData 会挂死；压到 1600 + base64 保证立刻能传。
  // 顺序预览仍优先用 file://（pendingPreviewUri），不靠大图 dataUri。
  maxWidth: 1600,
  quality: 0.92,
  base64: true,
};

function scoreImageUri(page, retry) {
  const u = page?.url;
  if (!u) return '';
  let out = String(u);
  if (!(out.startsWith('http') || out.startsWith('data:'))) {
    out = `https://tutujiaolian.com${out}`;
  }
  // 地址本身带文件时间，重进不要再改地址，否则加载中的图会被拆掉，只剩米色底和术语条。
  // 只有这一页真的加载失败，才加一次重试参数。
  if (out.startsWith('http') && !/[?&]w=/.test(out)) {
    out += (out.includes('?') ? '&' : '?') + 'w=1080';
  }
  const n = Number(retry) || 0;
  if (n > 0 && out.startsWith('http')) {
    out += (out.includes('?') ? '&' : '?') + `_e=${n}`;
  }
  return out;
}

function pendingPreviewUri(file) {
  if (!file) return '';
  const u = String(file.uri || '');
  // 顺序页预览：优先可读的本地路径。大图 dataUri 塞进 Image 会整块发白（客户端反馈的「页序异常」）。
  if (
    u.startsWith('file://') ||
    u.startsWith('content://') ||
    u.startsWith('http://') ||
    u.startsWith('https://')
  ) {
    return u;
  }
  if (file.previewUri) return file.previewUri;
  const d = file.dataUri || '';
  // 仅小图用 dataUri 预览；上传用的高清 base64 太大，RN Image 会空白
  if (d && d.length > 0 && d.length < 350000) return d;
  return '';
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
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

function TapOnly({onPress, style, children}) {
  // 点一下才响应；手指一动就把事件还给滚动，线和框不会跟着跑，也能下拉。
  const start = useRef({x: 0, y: 0});
  return (
    <View
      style={style}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => false}
      onResponderTerminationRequest={() => true}
      onResponderGrant={e => {
        start.current = {x: e.nativeEvent.pageX, y: e.nativeEvent.pageY};
      }}
      onResponderRelease={e => {
        const dx = e.nativeEvent.pageX - start.current.x;
        const dy = e.nativeEvent.pageY - start.current.y;
        if (Math.hypot(dx, dy) < 12) onPress(e);
      }}>
      {children}
    </View>
  );
}

function SimpleDivider({divider, pageW, pageH, onDelete}) {
  const y0 = divider.y0 != null ? Number(divider.y0) : 0.04;
  const y1 = divider.y1 != null ? Number(divider.y1) : 0.96;
  const top = Math.max(0, y0 * pageH);
  const height = Math.max(28, (y1 - y0) * pageH);
  const left = (Number(divider.x) || 0.5) * pageW - 12;

  return (
    <TapOnly
      onPress={() => onDelete(divider.id)}
      style={[styles.dividerHitV, {left, top, height, width: 24}]}>
      <View style={styles.dividerLineV} />
    </TapOnly>
  );
}

// 1.5.124 及更早存过横向分段线（只有 y），新版一律用竖线，旧数据直接丢掉。
function normDividers(arr) {
  return (Array.isArray(arr) ? arr : [])
    .filter(d => d && d.x != null)
    .map(d => ({...d, orientation: 'v'}));
}

export default function ScoreEditorScreen({navigation, route}) {
  const {colors, mode} = useTheme();
  const dark = mode === 'dark';
  const ui = useMemo(() => makeStyles(colors, dark), [colors, dark]);
  const insets = useSafeAreaInsets();
  const {width: winW} = useWindowDimensions();
  const pageW = winW - 60;
  // 只在某一页加载失败时 +1，最多两次。不要在退出重进或转屏时改图片地址。
  const [imgRetry, setImgRetry] = useState({});

  const {
    studentId = '',
    studentName = '',
    pieceName = '',
    lines = [],
  } = route?.params || {};
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [manifest, setManifest] = useState(null);
  const [terms, setTerms] = useState([]);
  const [termOverlays, setTermOverlays] = useState([]);
  const [dividers, setDividers] = useState([]);
  const marks = useMemo(
    () => readingSections(manifest?.annotations || []),
    [manifest],
  );
  const [naturalSizes, setNaturalSizes] = useState({});
  const [pendingFiles, setPendingFiles] = useState(null);
  const [termOpen, setTermOpen] = useState(false);
  const [termIdx, setTermIdx] = useState(-1);
  const [termKey, setTermKey] = useState('');
  const [termValue, setTermValue] = useState('');
  // 点谱面时做什么：'note' 点一段写重点 / 'divider' 加分段线 / 'term' 认术语
  const [tapMode, setTapMode] = useState('divider');
  const [editSec, setEditSec] = useState(null);
  const [lessonTips, setLessonTips] = useState([]);
  const modeChosen = useRef(false);
  // 认不出来时，让老师照着 OCR 读到的字补一个
  const [askTerm, setAskTerm] = useState(null);
  const [askText, setAskText] = useState('');
  // 全屏放大看谱（眼神不好也能点准术语）
  const [zoomPage, setZoomPage] = useState(null);
  const [zoomScale, setZoomScale] = useState(1);
  const [uploadSheet, setUploadSheet] = useState(false);
  // 蓝湖：缩略图选中哪一页，下面就编辑哪一页
  const [curIdx, setCurIdx] = useState(0);

  const load = async () => {
    if (route?.params?.preview) {
      setManifest({
        pages: [{index: 0, name: 'preview', url: '', width: 800, height: 1400}],
        annotations: [
          {
            id: 'preview_box',
            page: 0,
            x: 0.06,
            y: 0.22,
            w: 0.7,
            h: 0.28,
            label: '',
          },
        ],
      });
      setTerms([]);
      setTermOverlays([]);
      setDividers([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const r = await fetchScore(
        studentId,
        pieceName,
        getDeviceId(),
        'teacher',
      );
      const m = r?.manifest || null;
      setManifest(m);
      setTerms(Array.isArray(m?.term_translations) ? m.term_translations : []);
      setTermOverlays(Array.isArray(m?.term_overlays) ? m.term_overlays : []);
      setDividers(normDividers(m?.dividers));
      setNaturalSizes({});
      // 已经分好段的谱，进来先是「写重点」：点哪一段就写哪一段，不会一点就多出一条线。
      if (!modeChosen.current && readingSections(m?.annotations || []).length) {
        setTapMode('note');
      }
    } catch (e) {
      setManifest(null);
      setTerms([]);
      setTermOverlays([]);
      setDividers([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studentId, pieceName]);

  const retryPage = key => {
    setImgRetry(prev => {
      const n = prev[key] || 0;
      if (n >= 4) return prev;
      return {...prev, [key]: n + 1};
    });
  };

  const doUpload = async (picker, {forceReplace = false} = {}) => {
    const picked = await picker();
    if (!picked || picked.cancelled) return;
    if (picked.error) {
      Alert.alert('上传失败', '未能读取文件，请重试。');
      return;
    }
    const files = picked.files?.length
      ? picked.files
      : picked.uri
      ? [picked]
      : [];
    if (!files.length) {
      Alert.alert('上传失败', '未能读取文件，请重试。');
      return;
    }
    // 多页相册：先预览顺序（第1/2/3页），可上移下移再确认上传
    if (files.length > 1) {
      setPendingFiles({files, forceReplace});
      return;
    }
    await uploadFileList(files, forceReplace);
  };

  const applyTermsResult = r => {
    if (!r?.ok) return false;
    if (Array.isArray(r.term_translations)) setTerms(r.term_translations);
    if (Array.isArray(r.term_overlays)) setTermOverlays(r.term_overlays);
    if (r.manifest) {
      setManifest(prev => ({
        ...(prev || {}),
        ...r.manifest,
        terms_pending: false,
      }));
    } else if (r.term_overlays || r.term_translations) {
      setManifest(prev =>
        prev
          ? {
              ...prev,
              term_overlays: r.term_overlays || prev.term_overlays,
              term_translations: r.term_translations || prev.term_translations,
              terms_pending: false,
            }
          : prev,
      );
    }
    return true;
  };

  const uploadFileList = async (files, forceReplace = false) => {
    setBusy(true);
    let uploaded = 0;
    try {
      const hadPages = !forceReplace && !!manifest?.pages?.length;
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const useMode = i === 0 && !hadPages ? 'replace' : 'append';
        const r = await uploadScore(getDeviceId(), studentId, pieceName, file, {
          mode: useMode,
          uploader: 'teacher',
        });
        if (r?.ok && r?.manifest) {
          // 只出谱面；术语等老师点「翻译术语」
          setManifest(r.manifest);
          setTerms(r.manifest.term_translations || []);
          setTermOverlays(r.manifest.term_overlays || []);
          uploaded += 1;
          if (i === 0) setBusy(false);
        } else {
          Alert.alert('上传失败', `第 ${i + 1} 页未接受，请重试。`);
          break;
        }
      }
      if (uploaded > 0) {
        Alert.alert(
          '谱面已上传',
          '乐谱已经可以看了。需要术语中文时，再点「翻译术语」。',
        );
      }
    } catch (e) {
      const msg = String(e?.message || e || '');
      Alert.alert(
        '上传失败',
        msg.includes('timeout')
          ? '上传超时，请检查网络后重试；大谱可先清空再分批上传。'
          : '网络异常，请稍后重试。',
      );
    } finally {
      setBusy(false);
    }
  };

  const movePending = (idx, dir) => {
    setPendingFiles(prev => {
      if (!prev) return prev;
      const next = [...prev.files];
      const j = idx + dir;
      if (j < 0 || j >= next.length) return prev;
      const tmp = next[idx];
      next[idx] = next[j];
      next[j] = tmp;
      return {...prev, files: next};
    });
  };

  const clearAllScores = () => {
    if (!manifest?.pages?.length) {
      Alert.alert('提示', '当前没有乐谱可删。');
      return;
    }
    Alert.alert('删除全部乐谱', '将删除本曲目全部乐谱页与重点框，确认吗？', [
      {text: '取消', style: 'cancel'},
      {
        text: '清空',
        style: 'destructive',
        onPress: async () => {
          // 先清空本地，删除不挡整页（OCR 后台再也不会锁死删除）
          const prev = manifest;
          setManifest(null);
          setTerms([]);
          setTermOverlays([]);
          try {
            const r = await deleteScore(
              getDeviceId(),
              studentId,
              pieceName,
              null,
            );
            if (r?.ok) {
              Alert.alert('已清空', '可以重新拍照或从相册上传。');
            } else {
              setManifest(prev);
              setTerms(prev?.term_translations || []);
              setTermOverlays(prev?.term_overlays || []);
              Alert.alert('删除失败', '请稍后重试。');
            }
          } catch (e) {
            setManifest(prev);
            setTerms(prev?.term_translations || []);
            setTermOverlays(prev?.term_overlays || []);
            Alert.alert('删除失败', '网络异常，请稍后重试。');
          }
        },
      },
    ]);
  };

  const deletePage = pageIndex => {
    Alert.alert('删除本页', `确认删除第 ${pageIndex + 1} 页？`, [
      {text: '取消', style: 'cancel'},
      {
        text: '删除',
        style: 'destructive',
        onPress: async () => {
          const prev = manifest;
          const pages = (manifest?.pages || []).filter(
            (_, i) => i !== pageIndex,
          );
          if (!pages.length) {
            setManifest(null);
            setTerms([]);
            setTermOverlays([]);
          } else {
            setManifest({...manifest, pages, page_count: pages.length});
          }
          try {
            const r = await deleteScore(
              getDeviceId(),
              studentId,
              pieceName,
              pageIndex,
            );
            if (r?.ok) {
              if (r.manifest) {
                setManifest(r.manifest);
                setTerms(r.manifest.term_translations || []);
                setTermOverlays(r.manifest.term_overlays || []);
              } else {
                setManifest(null);
                setTerms([]);
                setTermOverlays([]);
              }
            } else {
              setManifest(prev);
              Alert.alert('删除失败', '请稍后重试。');
            }
          } catch (e) {
            setManifest(prev);
            Alert.alert('删除失败', '网络异常，请稍后重试。');
          }
        },
      },
    ]);
  };

  const doCameraSequential = () => {
    const shoot = async hasPagesAlready => {
      const file = await captureFromCamera(SCORE_IMG_OPTS);
      if (!file || file.cancelled) return;
      if (file.error || !(file.uri || file.base64 || file.dataUri)) {
        Alert.alert('上传失败', '未能读取照片。');
        return;
      }
      setBusy(true);
      try {
        const r = await uploadScore(getDeviceId(), studentId, pieceName, file, {
          mode: hasPagesAlready ? 'append' : 'replace',
          uploader: 'teacher',
        });
        if (r?.ok && r?.manifest) {
          setManifest(r.manifest);
          setTerms(r.manifest.term_translations || []);
          setTermOverlays(r.manifest.term_overlays || []);
          Alert.alert(
            '继续拍下一页？',
            '谱面已上传。术语请稍后点「翻译术语」。',
            [
              {text: '完成', style: 'cancel'},
              {text: '继续拍', onPress: () => shoot(true)},
            ],
          );
        } else {
          Alert.alert('上传失败', '服务端未接受该文件。');
        }
      } catch (e) {
        Alert.alert('上传失败', '网络异常，请稍后重试。');
      } finally {
        setBusy(false);
      }
    };
    shoot(!!manifest?.pages?.length);
  };

  const onSuggest = async () => {
    if (!manifest?.pages?.length) {
      Alert.alert('提示', '请先上传乐谱。');
      return;
    }
    setBusy(true);
    try {
      // 「AI 分段线」只刷新术语识别，不再自动撒线（老师点哪里加哪里）
      const r = await suggestScore(getDeviceId(), studentId, pieceName, lines);
      if (r?.ok) {
        if (Array.isArray(r.term_translations)) {
          setTerms(r.term_translations);
        }
        if (Array.isArray(r.term_overlays)) {
          setTermOverlays(r.term_overlays);
        }
        Alert.alert(
          '术语已刷新',
          '请直接点谱面加「段尾」竖线（点线可删除）。加好后点「按分段线生成重点框」。',
        );
      } else {
        Alert.alert('生成失败', '请稍后再试，或直接点谱面加分段线。');
      }
    } catch (e) {
      Alert.alert('生成失败', '网络异常，请稍后重试。');
    } finally {
      setBusy(false);
    }
  };

  const onBoxesFromDividers = async () => {
    if (!manifest?.pages?.length) {
      Alert.alert('提示', '请先上传乐谱。');
      return;
    }
    if (!dividers.length) {
      Alert.alert('提示', '请先点谱面加分段线，再生成重点框。');
      return;
    }
    setBusy(true);
    try {
      const r = await boxesFromDividers(
        getDeviceId(),
        studentId,
        pieceName,
        dividers,
        lines,
        manifest?.annotations || [],
      );
      if (r?.ok) {
        setManifest(prev => ({
          ...(prev || {}),
          annotations: Array.isArray(r.annotations) ? r.annotations : [],
        }));
        if (Array.isArray(r.dividers)) {
          setDividers(normDividers(r.dividers));
        }
        modeChosen.current = true;
        setTapMode('note');
        Alert.alert(
          '已分好段',
          '划了几条段尾线就是几段，按顺序叫第一段、第二段……已经写过的重点按段号留着。\n现在点谱上某一段，就能写这一段的重点。',
        );
      } else if (r?.error === 'not_found') {
        Alert.alert('生成失败', '没找到这首曲子的乐谱，请退出重进后再试。');
      } else {
        Alert.alert('生成失败', '请稍后重试。');
      }
    } catch (e) {
      Alert.alert('生成失败', '网络异常，请稍后重试。');
    } finally {
      setBusy(false);
    }
  };

  const removeDivider = id => {
    Alert.alert(
      '删除这条分段线？',
      '点「删除」移除；想换位置请删掉后重新点谱面。',
      [
        {text: '取消', style: 'cancel'},
        {
          text: '删除',
          style: 'destructive',
          onPress: () => setDividers(prev => prev.filter(d => d.id !== id)),
        },
      ],
    );
  };

  const addDividerAt = (pageIdx, geom) => {
    setDividers(prev => [
      ...prev,
      {
        id: `d_${Date.now()}_${Math.round(Math.random() * 999)}`,
        page: pageIdx,
        orientation: 'v',
        label: '段尾',
        ...geom,
      },
    ]);
  };

  // 这一点落在哪一段上（框外一点点也算，手指粗）。
  const sectionAt = (pageIdx, x, y) => {
    const pad = 0.012;
    return (
      marks.find(sec =>
        (sec.rects || []).some(
          r =>
            (r.page || 0) === pageIdx &&
            x >= (r.x || 0) - pad &&
            x <= (r.x || 0) + (r.w || 0) + pad &&
            y >= (r.y || 0) - pad &&
            y <= (r.y || 0) + (r.h || 0) + pad,
        ),
      ) || null
    );
  };

  const onPageTap = (pageIdx, pageH, evt, frameW = pageW) => {
    const ne = evt?.nativeEvent || {};
    const locationX = ne.locationX;
    const locationY = ne.locationY;
    if (!(locationX >= 0) || !(locationY >= 0) || !pageH) return;
    const x = clamp(locationX / Math.max(1, frameW), 0.02, 0.98);
    const y = clamp(locationY / Math.max(1, pageH), 0.02, 0.98);
    if (tapMode === 'term') {
      recognizeAtTap(pageIdx, x, y);
      return;
    }
    if (tapMode === 'note') {
      const sec = sectionAt(pageIdx, x, y);
      if (sec) {
        openSection(sec);
      } else {
        Alert.alert(
          '这里还没有分段',
          marks.length
            ? '点有颜色的地方写那一段的重点。要在这里加分段线，先点上面的「加分段线」。'
            : '先点上面的「加分段线」，在每段结尾点一下，再点「按分段线生成重点框」。',
        );
      }
      return;
    }
    // 分段线 = 前一段的终点。点哪里就立一条短竖线，不满意删了重点。
    const half = 0.045;
    addDividerAt(pageIdx, {
      x: clamp(x, 0.03, 0.97),
      y0: clamp(y - half, 0.01, 0.94),
      y1: clamp(y + half, 0.06, 0.99),
    });
  };

  // 点一下谱上没认出来的术语 → 当场识别，并记进术语库（下次同样的词不用再点）
  const recognizeAtTap = async (pageIdx, x, y, typed = '') => {
    if (route?.params?.preview) {
      Alert.alert('预览模式', '预览页不连服务器，装到手机上就能点术语识别了。');
      return;
    }
    setBusy(true);
    try {
      const r = await recognizeTermAt(
        getDeviceId(),
        studentId,
        pieceName,
        pageIdx,
        x,
        y,
        {term: typed},
      );
      if (r?.ok) {
        if (Array.isArray(r.term_overlays)) setTermOverlays(r.term_overlays);
        if (Array.isArray(r.term_translations)) setTerms(r.term_translations);
        if (r.needs_confirm) {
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
                    replaceId: r.overlay?.id || '',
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
        setAskTerm({page: pageIdx, x, y, ocr: r.ocr || ''});
      } else {
        Alert.alert('识别失败', '请稍后重试，或换个位置点在术语正中间。');
      }
    } catch (e) {
      Alert.alert('识别失败', '网络异常，请稍后重试。');
    } finally {
      setBusy(false);
    }
  };

  // 老师确认/改正后再学一遍，这次才写进术语库
  const confirmTerm = async (pageIdx, x, y, term, replaceId = '') => {
    if (!term) return;
    setBusy(true);
    try {
      const r = await recognizeTermAt(
        getDeviceId(),
        studentId,
        pieceName,
        pageIdx,
        x,
        y,
        {term, replaceId},
      );
      if (r?.ok) {
        if (Array.isArray(r.term_overlays)) setTermOverlays(r.term_overlays);
        if (Array.isArray(r.term_translations)) setTerms(r.term_translations);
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

  const addDivider = pageIdx =>
    addDividerAt(pageIdx, {x: 0.5, y0: 0.1, y1: 0.2});

  const onRecognizeTerms = async () => {
    if (!manifest?.pages?.length) {
      Alert.alert('提示', '请先上传乐谱。');
      return;
    }
    setBusy(true);
    try {
      const r = await recognizeScoreTerms(getDeviceId(), studentId, pieceName);
      if (r?.ok) {
        applyTermsResult(r);
        const n = (r.term_overlays || r.term_translations || []).length;
        Alert.alert(
          '翻译完成',
          n
            ? `已标出 ${n} 处术语。不对的蓝条可点开改；偶有漏标可长按补。`
            : '这次没认出术语。可换更清晰的照片再点「翻译术语」；偶有漏标可长按补。',
        );
      } else {
        Alert.alert('翻译失败', '请稍后重试，或手动添加术语。');
      }
    } catch (e) {
      const msg = String(e?.message || e || '');
      Alert.alert(
        '翻译失败',
        msg.includes('timeout')
          ? '翻译超时了。可再点一次「翻译术语」；页数特别多时可分批上传后再译。'
          : '网络异常，请稍后重试。',
      );
    } finally {
      setBusy(false);
    }
  };

  // 点「第N段」或在「写重点」模式下点这一段：写这一段给学生的重点。段落本身只有编号，不写标题。
  // 全屏看谱时先关掉全屏，再弹出来：两个弹层叠在一起 iOS 会弹不出来。
  const openSection = sec => {
    const show = async s => {
      setLessonTips([]);
      setEditSec(s);
      try {
        const tips = await fetchPieceLessonTips(
          getDeviceId(),
          studentId,
          pieceName,
        );
        setLessonTips(tips || []);
      } catch (e) {
        setLessonTips([]);
      }
    };
    if (zoomPage) {
      setZoomPage(null);
      setTimeout(() => show(sec), 450);
      return;
    }
    show(sec);
  };

  const saveSectionNote = text => {
    const sec = editSec;
    setEditSec(null);
    if (!sec) return;
    const headId = (sec.head || {}).id;
    const ids = new Set((sec.rects || []).map(r => r.id));
    const nextAnn = (manifest?.annotations || []).map(b => {
      if (!ids.has(b.id)) return b;
      return {
        ...b,
        note: b.id === headId ? String(text || '').slice(0, NOTE_MAX) : '',
      };
    });
    setManifest(prev => ({...(prev || {}), annotations: nextAnn}));
    // 写完就存，学生端马上能看到；不用再记着点「保存确认」。
    saveAll(false, {quiet: true, annotations: nextAnn});
  };

  const deleteSection = () => {
    const sec = editSec;
    if (!sec) return;
    const ids = new Set((sec.rects || [sec.head]).map(r => r.id));
    Alert.alert(
      `删除第${cnNum(sec.n)}段？`,
      '这一段的颜色和写的重点都会去掉。要重新分段，删掉段尾线再点「生成重点框」。',
      [
        {text: '取消', style: 'cancel'},
        {
          text: '删除',
          style: 'destructive',
          onPress: () => {
            setEditSec(null);
            setManifest(prev => ({
              ...(prev || {}),
              annotations: (prev?.annotations || []).filter(
                b => !ids.has(b.id),
              ),
            }));
          },
        },
      ],
    );
  };

  /** 一键清空所有分段重点文字（保留分段框/颜色）。 */
  const resetAllSectionNotes = () => {
    const n = (marks || []).filter(s => String(s.note || '').trim()).length;
    if (!n) {
      Alert.alert('提示', '当前没有分段重点可清空。');
      return;
    }
    Alert.alert(
      '重置分段重点？',
      `清空全部 ${n} 段已写的重点文字？分段框和颜色还在，可重新填写。`,
      [
        {text: '取消', style: 'cancel'},
        {
          text: '重置',
          style: 'destructive',
          onPress: () => {
            const nextAnn = (manifest?.annotations || []).map(b => ({
              ...b,
              note: '',
            }));
            setManifest(prev => ({...(prev || {}), annotations: nextAnn}));
            saveAll(false, {quiet: true, annotations: nextAnn});
          },
        },
      ],
    );
  };

  const addBox = pageIdx => {
    const next = {
      id: `box_${Date.now()}`,
      page: pageIdx,
      x: 0.08,
      y: 0.16,
      w: 0.84,
      h: 0.1,
      label: '',
      note: '',
      status: 'confirmed',
      kind: 'phrase',
    };
    setManifest(prev => ({
      ...(prev || {}),
      annotations: [...(prev?.annotations || []), next],
    }));
  };

  const saveAll = async (approvePending = false, opts = {}) => {
    const quiet = !!opts.quiet;
    if (!manifest?.pages?.length) {
      if (!quiet) Alert.alert('提示', '请先上传乐谱。');
      return;
    }
    if (route?.params?.preview) return;
    if (!quiet) setBusy(true);
    try {
      const annotations = (opts.annotations || manifest.annotations || []).map(
        b => ({
          ...b,
          label: String(b.label || '')
            .trim()
            .slice(0, 18),
          note: String(b.note || '')
            .trim()
            .slice(0, NOTE_MAX),
          status: 'confirmed',
        }),
      );
      const r = await saveScore(
        getDeviceId(),
        studentId,
        pieceName,
        annotations,
        terms,
        {
          approvePending,
          termOverlays,
          dividers,
        },
      );
      if (r?.ok) {
        setManifest(r.manifest || {...manifest, annotations});
        if (Array.isArray(r.manifest?.dividers)) {
          setDividers(normDividers(r.manifest.dividers));
        }
        // 另一位老师刚改过的术语也一起换上。
        if (Array.isArray(r.manifest?.term_translations)) setTerms(r.manifest.term_translations);
        if (Array.isArray(r.manifest?.term_overlays)) setTermOverlays(r.manifest.term_overlays);
        if (quiet) return;
        Alert.alert(
          approvePending ? '已通过并发布' : '已保存',
          approvePending
            ? '学生上传的乐谱页已对学生可见。'
            : '学生端进入该曲目后即可查看乐谱和重点框。',
        );
      } else {
        Alert.alert(
          '保存失败',
          quiet ? '重点没存上，请点「保存确认」再试一次。' : '请稍后重试。',
        );
      }
    } catch (e) {
      Alert.alert('保存失败', '网络异常，请稍后重试。');
    } finally {
      if (!quiet) setBusy(false);
    }
  };

  const openTerm = (item, idx) => {
    setTermIdx(idx);
    setTermKey(item?.term || '');
    setTermValue(item?.translation || '');
    setTermOpen(true);
  };

  const saveTerm = () => {
    const term = termKey.trim();
    const translation = termValue.trim();
    if (!term || !translation) {
      Alert.alert('提示', '请填写术语和翻译。');
      return;
    }
    setTerms(prev => {
      const next = [...prev];
      const item = {term, translation};
      if (termIdx >= 0) next[termIdx] = item;
      else next.push(item);
      return next;
    });
    setTermOpen(false);
  };

  const pages = manifest?.pages || [];
  const curPage = pages.find(p => p.index === curIdx) || pages[0] || null;
  const hasPending = !!(
    manifest?.has_pending_review ||
    (manifest?.pages || []).some(p => p.pending_review)
  );

  return (
    <EdgeSafeArea edges={['left', 'right']} style={ui.container}>
      <StatusBar barStyle={colors.statusBarStyle} backgroundColor={colors.bg} />
      <ScreenHeader
        title="乐谱上传及重点框"
        onBack={() => navigation.goBack()}
      />
      <ScrollView contentContainerStyle={ui.scroll}>
        {/* 蓝湖 曲目卡 345×70：图标 44 (15,13)；曲名 16/600 (69,15)；学生 12 (69,40) */}
        <View style={ui.headCard}>
          <Image
            source={dark ? Images.seHeadDark : Images.seHeadLight}
            style={ui.headIcon}
          />
          <View style={{flex: 1}}>
            <Text style={ui.headTitle} numberOfLines={1}>
              {pieceName || '未命名曲目'}
            </Text>
            <Text style={ui.headSub} numberOfLines={1}>
              学生：{studentName || studentId.slice(-6)}
            </Text>
          </View>
        </View>

        {/* 蓝湖 上传乐谱卡：标题 14/400 (15,10)；页缩略 100×125 r10 间距 10 (15,37)；添加乐谱 315×44 r8 */}
        <View style={ui.uploadCard}>
          <Text style={ui.cardTitle}>上传乐谱</Text>
          {pages.length ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={ui.thumbRow}>
              {pages.map(page => {
                const key = page.name || String(page.index);
                const on = page.index === curPage?.index;
                const tag = page.pending_review
                  ? '·待审'
                  : page.uploaded_by === 'student'
                  ? '·学生补传'
                  : '';
                return (
                  <TouchableOpacity
                    key={`thumb-${key}`}
                    activeOpacity={0.85}
                    onPress={() => setCurIdx(page.index)}
                    style={[ui.thumb, on && ui.thumbOn]}>
                    <View style={ui.thumbImgBox}>
                      {page.url ? (
                        <Image
                          source={{
                            uri: scoreImageUri(page, imgRetry[key] || 0),
                            cache: 'force-cache',
                          }}
                          style={ui.thumbImg}
                          resizeMode="cover"
                        />
                      ) : null}
                    </View>
                    <Text style={ui.thumbLabel} numberOfLines={1}>
                      第{page.index + 1}页{tag}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          ) : null}
          <TouchableOpacity
            style={ui.addBtn}
            activeOpacity={0.85}
            onPress={() => setUploadSheet(true)}>
            <Image
              source={dark ? Images.seAddDark : Images.seAddLight}
              style={ui.addIcon}
            />
            <Text style={ui.addText}>添加乐谱</Text>
          </TouchableOpacity>
          {hasPending ? (
            <>
              <Text style={ui.pending}>
                学生有待审乐谱页，确认后点「通过并发布」。
              </Text>
              <TouchableOpacity
                style={ui.approveBtn}
                onPress={() => saveAll(true)}>
                <Text style={ui.approveText}>通过并发布学生上传</Text>
              </TouchableOpacity>
            </>
          ) : null}
        </View>

        {pages.length && !manifest?.staff_score ? (
          <View style={ui.keyCard}>
            <Text style={ui.cardTitle}>简谱调号</Text>
            <Text style={ui.keyHint}>
              谱上写几调就几调
              {manifest?.jianpu_key
                ? `（当前 1=${manifest.jianpu_key}${
                    manifest?.tonic_locked ? ' · 已锁定' : ''
                  }）`
                : '；认不出时可自己点选，更准'}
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
                        const r = await setJianpuKey(
                          getDeviceId(),
                          studentId,
                          pieceName,
                          k,
                        );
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
          </View>
        ) : null}

        {/* 蓝湖 智能操作（全局）：165×44 r8 ×2，图标 18 */}
        <Text style={ui.groupTitle}>智能操作（全局）</Text>
        <View style={ui.smartRow}>
          <TouchableOpacity
            style={ui.smartBtn}
            activeOpacity={0.85}
            onPress={onRecognizeTerms}>
            <Image
              source={dark ? Images.seTermsDark : Images.seTermsLight}
              style={ui.smartIcon}
            />
            <Text style={ui.smartText}>一键识别术语</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={ui.smartBtn}
            activeOpacity={0.85}
            onPress={onBoxesFromDividers}>
            <Image
              source={dark ? Images.seSplitDark : Images.seSplitLight}
              style={ui.smartIcon}
            />
            <Text style={ui.smartText}>按分段线生成重点框</Text>
          </TouchableOpacity>
        </View>

        {loading || busy ? (
          <View style={{marginTop: 24, alignItems: 'center'}}>
            <ActivityIndicator color={colors.primary} />
            <Text style={[ui.sub, {marginTop: 8}]}>
              {busy ? '处理中，请稍候…' : '加载中…'}
            </Text>
          </View>
        ) : null}

        {/* 蓝湖 当前页卡：第N页 14/400；点谱面模式 95×36 r8 间距 15；提示 11 lh20；谱面 315 宽 r10；页工具 h28 r4 */}
        {curPage
          ? [curPage].map(page => {
              const key = page.name || String(page.index);
              const pageH = pageFrameHeight(pageW, page, naturalSizes[key]);
              const pageDivs = (dividers || []).filter(
                d => (d.page || 0) === page.index,
              );
              const pageTerms = (termOverlays || []).filter(
                t => (t.page || 0) === page.index,
              );
              return (
                <View key={key} style={ui.pageCard}>
                  <Text style={ui.pageTitle}>第{cnNum(page.index + 1)}页</Text>
                  <View style={ui.modeRow}>
                    {[
                      ['note', '写重点'],
                      ['divider', '加分段线'],
                      ['term', '认术语'],
                    ].map(([m, label]) => (
                      <TouchableOpacity
                        key={m}
                        style={[ui.modeBtn, tapMode === m && ui.modeBtnOn]}
                        onPress={() => {
                          modeChosen.current = true;
                          setTapMode(m);
                        }}>
                        <Text
                          style={[ui.modeText, tapMode === m && ui.modeTextOn]}>
                          {label}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                  <Text style={ui.modeHint}>
                    {tapMode === 'term'
                      ? '哪个术语没认出来，就用手指点在那串字上。认出来会直接标在谱上，并记进术语库。'
                      : tapMode === 'note'
                      ? '点谱上有颜色的一段，就能写这一段的重点。学生点「第几段」就能看到，陪练也会照着念。'
                      : '在一段的结尾点一下就是一条段尾线。点线可以删掉。分好以后点「按分段线生成重点框」。'}
                  </Text>
                  <View
                    style={{
                      width: pageW,
                      height: pageH,
                      backgroundColor: '#F4EFE6',
                      borderRadius: 12,
                      overflow: 'hidden',
                    }}>
                    {page.url ? (
                      <Image
                        key={`img-${key}-${imgRetry[key] || 0}`}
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
                        }}
                        resizeMode="contain"
                        onError={() => retryPage(key)}
                        onLoad={e => {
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
                    ) : null}
                    <TapOnly
                      onPress={e => onPageTap(page.index, pageH, e)}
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
                      onOpen={openSection}
                    />
                    {pageDivs.map(d => (
                      <SimpleDivider
                        key={d.id}
                        divider={d}
                        pageW={pageW}
                        pageH={pageH}
                        onDelete={removeDivider}
                      />
                    ))}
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
                        <TapOnly
                          key={ov.id || `${ov.term}_${ov.x}_${ov.y}`}
                          onPress={() => {
                            // 标错了就点它改；改过的会记进术语库
                            setAskText(ov.term || '');
                            setAskTerm({
                              page: page.index,
                              x: (ov.x || 0) + (ov.w || 0.08) / 2,
                              y: (ov.y || 0) + (ov.h || 0.02) / 2,
                              ocr: ov.term || '',
                              replaceId: ov.id || '',
                            });
                          }}
                          style={[
                            styles.termOv,
                            {
                              left: (ov.x || 0) * pageW,
                              top: (ov.y || 0) * pageH,
                              width: Math.max(minW, (ov.w || 0.1) * pageW),
                              height: Math.max(18, (ov.h || 0.022) * pageH),
                              zIndex: 12,
                            },
                          ]}>
                          <Text
                            style={[styles.termOvText, {fontSize}]}
                            numberOfLines={1}
                            adjustsFontSizeToFit
                            minimumFontScale={0.75}
                            allowFontScaling={false}>
                            {label}
                          </Text>
                        </TapOnly>
                      );
                    })}
                  </View>
                  <View style={ui.toolRow}>
                    <TouchableOpacity
                      style={[ui.toolBtn, {width: px(60)}]}
                      onPress={() => {
                        setZoomScale(1);
                        setZoomPage(page);
                      }}>
                      <Image
                        source={dark ? Images.seFullDark : Images.seFullLight}
                        style={ui.toolIcon}
                      />
                      <Text style={ui.toolText}>全屏</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[ui.toolBtn, ui.toolDanger]}
                      onPress={() => deletePage(page.index)}>
                      <Image
                        source={dark ? Images.seDelDark : Images.seDelLight}
                        style={ui.toolIcon}
                      />
                      <Text style={[ui.toolText, {color: '#FF355F'}]}>
                        删除本页
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={ui.toolBtn}
                      onPress={() => addDivider(page.index)}>
                      <Image
                        source={dark ? Images.seAdd2Dark : Images.seAdd2Light}
                        style={ui.toolIcon}
                      />
                      <Text style={ui.toolText}>加分段线</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={ui.toolBtn}
                      onPress={() => addBox(page.index)}>
                      <Image
                        source={Images.seBox}
                        style={[ui.toolIcon, ui.tintAccent]}
                      />
                      <Text style={ui.toolText}>手动加框</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })
          : null}

        {marks.length ? (
          <SectionNoteList
            sections={marks}
            editable
            onPick={openSection}
            onReset={resetAllSectionNotes}
          />
        ) : null}

        {/* 蓝湖 音乐术语翻译卡：标题 14/400；添加术语 80×24 r4；序号 24 r6 + 译文 14/500 + 原文 */}
        {pages.length ? (
          <View style={ui.termCard}>
            <View style={ui.termHead}>
              <Text style={ui.cardTitle}>音乐术语翻译</Text>
              <TouchableOpacity
                style={ui.termAdd}
                onPress={() => openTerm(null, -1)}>
                <Image
                  source={Images.seAddterm}
                  style={[ui.termAddIcon, ui.tintAccent]}
                />
                <Text style={ui.termAddText}>添加术语</Text>
              </TouchableOpacity>
            </View>
            {terms.length ? (
              terms.map((term, idx) => (
                <TouchableOpacity
                  key={`${term.term}_${idx}`}
                  style={ui.termRow}
                  onPress={() => openTerm(term, idx)}>
                  <View style={ui.termNo}>
                    <Text style={ui.termNoText}>{idx + 1}</Text>
                  </View>
                  <Text style={ui.termLine}>
                    {term.translation}
                    {'  '}
                    {term.term}
                  </Text>
                </TouchableOpacity>
              ))
            ) : (
              <Text style={ui.modeHint}>
                还没有术语。上传谱面后点「一键识别术语」；偶有漏标可在「认术语」里点谱面补。
              </Text>
            )}
          </View>
        ) : null}
      </ScrollView>

      {/* 蓝湖底栏：删除全部乐谱 / 保存确认 165×44 r22 */}
      <View style={[ui.bottomBar, {paddingBottom: px(8) + insets.bottom}]}>
        <TouchableOpacity
          style={ui.bottomGhost}
          onPress={clearAllScores}
          activeOpacity={0.85}>
          <Text style={ui.bottomGhostText}>删除全部乐谱</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={ui.bottomMain}
          onPress={() => saveAll(false)}
          activeOpacity={0.85}>
          <Text style={ui.bottomMainText}>保存确认</Text>
        </TouchableOpacity>
      </View>

      <Modal
        visible={termOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setTermOpen(false)}>
        <View style={ui.modalMask}>
          <View style={ui.modalCard}>
            <Text style={ui.section}>编辑术语翻译</Text>
            <TextInput
              style={ui.input}
              value={termKey}
              onChangeText={setTermKey}
              placeholder="术语"
              placeholderTextColor={colors.textSecondary}
            />
            <TextInput
              style={[ui.input, ui.noteInput]}
              value={termValue}
              onChangeText={setTermValue}
              placeholder="中文解释"
              placeholderTextColor={colors.textSecondary}
              multiline
            />
            <View style={ui.row}>
              {termIdx >= 0 ? (
                <TouchableOpacity
                  style={[ui.btn, ui.btnDanger]}
                  onPress={() => {
                    setTerms(prev => prev.filter((_, i) => i !== termIdx));
                    setTermOpen(false);
                  }}>
                  <Text style={ui.btnText}>删除</Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  style={[ui.btn, ui.btnGhost]}
                  onPress={() => setTermOpen(false)}>
                  <Text style={ui.btnGhostText}>取消</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity style={ui.btn} onPress={saveTerm}>
                <Text style={ui.btnText}>确定</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={!!askTerm}
        transparent
        animationType="fade"
        onRequestClose={() => setAskTerm(null)}>
        <View style={ui.modalMask}>
          <View style={ui.modalCard}>
            <Text style={ui.section}>这串是什么术语？</Text>
            <Text style={ui.help}>
              {askTerm?.ocr
                ? `谱上读到的是「${askTerm.ocr}」。填对的拼写（如 dimin.），以后每首曲子都能自动认出来。`
                : '填这串术语的拼写（如 dimin.），以后每首曲子都能自动认出来。'}
            </Text>
            <TextInput
              style={[ui.input, {marginTop: 10}]}
              value={askText}
              onChangeText={setAskText}
              autoCapitalize="none"
              placeholder="术语原文，例如 dimin."
              placeholderTextColor={colors.textSecondary}
            />
            <View style={ui.row}>
              <TouchableOpacity
                style={[ui.btn, ui.btnGhost]}
                onPress={() => setAskTerm(null)}>
                <Text style={ui.btnGhostText}>取消</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={ui.btn}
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
                <Text style={ui.btnText}>记进术语库</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={!!pendingFiles}
        transparent
        animationType="fade"
        onRequestClose={() => setPendingFiles(null)}>
        <View style={ui.modalMask}>
          <View style={[ui.modalCard, {maxHeight: '80%'}]}>
            <Text style={ui.section}>确认乐谱页序</Text>
            <Text style={ui.help}>
              按第 1、2、3… 页顺序上传。点「上移/下移」调整。
            </Text>
            <ScrollView style={{maxHeight: 360}}>
              {(pendingFiles?.files || []).map((f, idx) => (
                <View
                  key={`${f.uri || f.dataUri || idx}_${idx}`}
                  style={styles.orderRow}>
                  <Text style={styles.orderBadge}>{idx + 1}</Text>
                  {pendingPreviewUri(f) ? (
                    <Image
                      source={{uri: pendingPreviewUri(f)}}
                      style={styles.orderThumb}
                      resizeMode="cover"
                      onError={() => {
                        // file:// 失效或超大图解码失败时，换成占位，避免整块发白
                        setPendingFiles(prev => {
                          if (!prev) return prev;
                          const files = prev.files.map((x, i) =>
                            i === idx
                              ? {...x, uri: '', previewUri: '', dataUri: ''}
                              : x,
                          );
                          return {...prev, files};
                        });
                      }}
                    />
                  ) : (
                    <View style={[styles.orderThumb, styles.orderThumbEmpty]}>
                      <Text style={styles.orderThumbHint}>{idx + 1}</Text>
                    </View>
                  )}
                  <View style={{flex: 1}}>
                    <Text style={ui.sub} numberOfLines={1}>
                      第 {idx + 1} 页
                    </Text>
                    <View style={{flexDirection: 'row', gap: 10, marginTop: 6}}>
                      <TouchableOpacity onPress={() => movePending(idx, -1)}>
                        <Text style={ui.pageAction}>上移</Text>
                      </TouchableOpacity>
                      <TouchableOpacity onPress={() => movePending(idx, 1)}>
                        <Text style={ui.pageAction}>下移</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                </View>
              ))}
            </ScrollView>
            <View style={ui.row}>
              <TouchableOpacity
                style={[ui.btn, ui.btnGhost]}
                onPress={() => setPendingFiles(null)}>
                <Text style={ui.btnGhostText}>取消</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={ui.btn}
                onPress={async () => {
                  const pack = pendingFiles;
                  setPendingFiles(null);
                  if (pack?.files?.length) {
                    await uploadFileList(pack.files, !!pack.forceReplace);
                  }
                }}>
                <Text style={ui.btnText}>按此顺序上传</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={!!zoomPage}
        animationType="fade"
        presentationStyle="fullScreen"
        onRequestClose={() => setZoomPage(null)}>
        <SafeAreaView style={styles.zoomMask}>
          <View style={styles.zoomTop}>
            <Text style={styles.zoomTitle}>
              第 {(zoomPage?.index || 0) + 1} 页
            </Text>
            <TouchableOpacity onPress={() => setZoomPage(null)} hitSlop={12}>
              <Text style={styles.zoomClose}>关闭</Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.zoomHint}>
            {tapMode === 'term'
              ? '放大后可以拖动查看 · 点谱面认术语'
              : tapMode === 'note'
              ? '放大后可以拖动查看 · 点有颜色的一段写重点'
              : '放大后可以拖动查看 · 点谱面加分段线'}
          </Text>
          {zoomPage
            ? (() => {
                const win = Dimensions.get('window');
                const zw = Math.max(320, win.width);
                const baseH = pageFrameHeight(
                  zw,
                  zoomPage,
                  naturalSizes[zoomPage.name || String(zoomPage.index)],
                );
                const zh = Math.max(baseH, win.height * 0.55);
                const scale = zoomScale;
                const pageTerms = (termOverlays || []).filter(
                  t => (t.page || 0) === zoomPage.index,
                );
                const pageDivs = (dividers || []).filter(
                  d => (d.page || 0) === zoomPage.index,
                );
                const zoomKey = zoomPage.name || String(zoomPage.index);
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
                        overflow: 'hidden',
                      }}>
                      {imgUri ? (
                        <Image
                          key={`zoom-${zoomKey}-${imgRetry[zoomKey] || 0}`}
                          source={{uri: imgUri, cache: 'force-cache'}}
                          style={{
                            position: 'absolute',
                            left: 0,
                            top: 0,
                            width: zw * scale,
                            height: zh * scale,
                          }}
                          resizeMode="contain"
                          onError={() => retryPage(zoomKey)}
                        />
                      ) : (
                        <View
                          style={{
                            flex: 1,
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}>
                          <Text style={{color: '#666'}}>乐谱加载中…</Text>
                        </View>
                      )}
                      <Pressable
                        onPress={e => {
                          const lx = e?.nativeEvent?.locationX;
                          const ly = e?.nativeEvent?.locationY;
                          if (!(lx >= 0) || !(ly >= 0)) return;
                          onPageTap(
                            zoomPage.index,
                            zh,
                            {
                              nativeEvent: {
                                locationX: lx / scale,
                                locationY: ly / scale,
                              },
                            },
                            zw,
                          );
                        }}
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
                        onOpen={openSection}
                      />
                      {pageDivs.map(d => (
                        <SimpleDivider
                          key={d.id}
                          divider={d}
                          pageW={zw * scale}
                          pageH={zh * scale}
                          onDelete={removeDivider}
                        />
                      ))}
                      {pageTerms.map(ov => {
                        const label = String(
                          ov.short || ov.translation || ov.term || '',
                        );
                        const fontSize = Math.max(
                          11,
                          Math.min(16, (ov.h || 0.025) * zh * scale * 0.85),
                        );
                        const minW = Math.max(
                          40,
                          label.length * (fontSize * 0.95) + 10,
                        );
                        return (
                          <TapOnly
                            key={ov.id || `${ov.term}_${ov.x}_${ov.y}`}
                            onPress={() => {
                              setAskText(ov.term || '');
                              setAskTerm({
                                page: zoomPage.index,
                                x: (ov.x || 0) + (ov.w || 0.08) / 2,
                                y: (ov.y || 0) + (ov.h || 0.02) / 2,
                                ocr: ov.term || '',
                                replaceId: ov.id || '',
                              });
                            }}
                            style={[
                              styles.termOv,
                              {
                                left: (ov.x || 0) * zw * scale,
                                top: (ov.y || 0) * zh * scale,
                                width: Math.max(
                                  minW,
                                  (ov.w || 0.1) * zw * scale,
                                ),
                                height: Math.max(
                                  20,
                                  (ov.h || 0.022) * zh * scale,
                                ),
                                zIndex: 12,
                              },
                            ]}>
                            <Text
                              style={[styles.termOvText, {fontSize}]}
                              numberOfLines={1}>
                              {label}
                            </Text>
                          </TapOnly>
                        );
                      })}
                    </View>
                  </ScrollView>
                );
              })()
            : null}
          <View style={styles.zoomTools}>
            <TouchableOpacity
              onPress={() =>
                setZoomScale(s => Math.max(1, +(s - 0.35).toFixed(2)))
              }>
              <Text style={styles.zoomTool}>缩小</Text>
            </TouchableOpacity>
            <Text style={styles.zoomTool}>{Math.round(zoomScale * 100)}%</Text>
            <TouchableOpacity
              onPress={() =>
                setZoomScale(s => Math.min(3.2, +(s + 0.35).toFixed(2)))
              }>
              <Text style={styles.zoomTool}>放大</Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </Modal>
      <SectionNoteSheet
        allSections={marks}
        section={editSec}
        editable
        lessonTips={lessonTips}
        onClose={() => {
          setEditSec(null);
          setLessonTips([]);
        }}
        onSave={saveSectionNote}
        onDelete={deleteSection}
      />
      <UploadMethodSheet
        visible={uploadSheet}
        onClose={() => setUploadSheet(false)}
        onCamera={doCameraSequential}
        onGallery={() =>
          doUpload(() =>
            pickFromGallery({...SCORE_IMG_OPTS, selectionLimit: 0}),
          )
        }
        onPdf={() => doUpload(pickPdf)}
      />
    </EdgeSafeArea>
  );
}

const styles = StyleSheet.create({
  box: {
    position: 'absolute',
    borderWidth: 1.5,
    borderColor: 'rgba(232, 156, 48, 0.88)',
    backgroundColor: 'rgba(255, 196, 77, 0.14)',
    borderRadius: 10,
  },
  boxCont: {
    borderColor: 'rgba(232, 156, 48, 0.88)',
    backgroundColor: 'rgba(255, 196, 77, 0.14)',
  },
  boxLabelPill: {
    alignSelf: 'flex-start',
    marginTop: 4,
    marginLeft: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(255, 248, 230, 0.92)',
  },
  boxLabel: {fontSize: 11, fontWeight: '700', color: '#6B4A12'},
  handle: {
    position: 'absolute',
    right: 2,
    bottom: 2,
    width: 14,
    height: 14,
    borderRadius: 2,
    backgroundColor: '#FFB300',
  },
  zoomMask: {
    flex: 1,
    backgroundColor: '#1A1A1A',
  },
  zoomTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: 8,
    paddingBottom: 6,
  },
  zoomTitle: {color: '#fff', fontSize: 15, fontWeight: '700'},
  zoomClose: {color: '#fff', fontSize: 15, fontWeight: '700'},
  zoomTools: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 28,
    paddingBottom: 18,
    paddingTop: 10,
    backgroundColor: '#1A1A1A',
  },
  zoomTool: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  zoomHint: {
    color: 'rgba(255,255,255,0.72)',
    fontSize: 12,
    textAlign: 'center',
    paddingBottom: 8,
  },
  dividerHit: {
    position: 'absolute',
    left: 0,
    height: 28,
    justifyContent: 'center',
    zIndex: 20,
  },
  dividerLine: {
    height: 3,
    backgroundColor: '#FF7A2F',
    borderRadius: 2,
    marginHorizontal: 4,
  },
  dividerLabel: {
    position: 'absolute',
    right: 8,
    top: 4,
    fontSize: 10,
    fontWeight: '700',
    color: '#FF7A2F',
    backgroundColor: 'rgba(255,255,255,0.85)',
    paddingHorizontal: 4,
    borderRadius: 4,
  },
  dividerHitV: {
    position: 'absolute',
    width: 30,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 20,
  },
  dividerLineV: {
    width: 3,
    flex: 1,
    alignSelf: 'center',
    backgroundColor: '#FF7A2F',
    borderRadius: 2,
  },
  orderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 12,
  },
  orderBadge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#7B61FF',
    color: '#fff',
    textAlign: 'center',
    lineHeight: 28,
    fontWeight: '800',
    fontSize: 14,
  },
  orderThumb: {
    width: 56,
    height: 72,
    borderRadius: 8,
    backgroundColor: '#F4EFE6',
  },
  orderThumbEmpty: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#D0C8B8',
  },
  orderThumbHint: {fontSize: 11, color: '#8A7E6A'},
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
});

const makeStyles = (colors, dark) => {
  const ink = dark ? '#FFFFFF' : '#261216';
  const sub = dark ? '#A1A1B4' : '#A6A6A6';
  const accent = dark ? '#B595FF' : '#FF355F';
  const accentBg = dark ? 'rgba(181,149,255,0.2)' : '#FFEAEF';
  const card = dark ? '#040428' : '#FFFFFF';
  return StyleSheet.create({
    container: {flex: 1, backgroundColor: dark ? '#020014' : '#FAFAFA'},
    scroll: {paddingHorizontal: 15, paddingTop: px(10), paddingBottom: px(20)},
    sub: {fontSize: 12.5, color: colors.textSecondary, marginTop: 4},
    help: {
      fontSize: 12.5,
      lineHeight: 19,
      color: colors.textSecondary,
      marginTop: 8,
    },
    pending: {
      marginTop: px(10),
      fontSize: px(12),
      lineHeight: px(18),
      color: sub,
    },
    approveBtn: {
      marginTop: px(8),
      height: px(40),
      borderRadius: px(8),
      backgroundColor: dark ? '#7F47FE' : '#FF355F',
      alignItems: 'center',
      justifyContent: 'center',
    },
    approveText: {fontSize: px(14), color: '#FFFFFF', fontWeight: '500'},
    headCard: {
      height: px(70),
      borderRadius: px(10),
      backgroundColor: card,
      flexDirection: 'row',
      alignItems: 'center',
      paddingLeft: px(15),
      paddingRight: px(15),
    },
    headIcon: {width: px(44), height: px(44), marginRight: px(10)},
    headTitle: {
      fontSize: px(16),
      lineHeight: px(22),
      fontWeight: '600',
      color: ink,
    },
    headSub: {
      fontSize: px(12),
      lineHeight: px(17),
      marginTop: px(3),
      color: sub,
    },
    uploadCard: {
      marginTop: px(15),
      borderRadius: px(10),
      backgroundColor: card,
      paddingHorizontal: px(15),
      paddingTop: px(10),
      paddingBottom: px(19),
    },
    keyCard: {
      marginTop: px(12),
      borderRadius: px(10),
      backgroundColor: card,
      paddingHorizontal: px(15),
      paddingTop: px(12),
      paddingBottom: px(14),
    },
    keyHint: {
      marginTop: 4,
      fontSize: 12,
      lineHeight: 17,
      color: sub,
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
      borderColor: dark ? 'rgba(181,149,255,0.3)' : '#E5E5E5',
      backgroundColor: dark ? '#131444' : '#F7F7F8',
    },
    keyChipOn: {
      borderColor: accent,
      backgroundColor: accentBg,
    },
    keyChipText: {fontSize: 13, fontWeight: '600', color: ink},
    keyChipTextOn: {color: accent},
    cardTitle: {fontSize: px(14), lineHeight: px(17), color: ink},
    thumbRow: {marginTop: px(20)},
    thumb: {
      width: px(100),
      height: px(125),
      borderRadius: px(10),
      marginRight: px(10),
      borderWidth: 1,
      borderColor: dark ? 'rgba(181,149,255,0.3)' : '#E5E5E5',
      backgroundColor: dark ? '#131444' : '#FFFFFF',
      padding: px(4),
      alignItems: 'center',
    },
    thumbOn: {borderColor: accent},
    thumbImgBox: {
      width: px(90),
      height: px(90),
      borderRadius: px(8),
      overflow: 'hidden',
      backgroundColor: '#F4EFE6',
    },
    thumbImg: {width: px(90), height: px(90)},
    thumbLabel: {
      marginTop: px(6),
      fontSize: px(12),
      lineHeight: px(17),
      fontWeight: '600',
      color: dark ? '#FFFFFF' : '#3D3D3D',
    },
    addBtn: {
      marginTop: px(15),
      height: px(44),
      borderRadius: px(8),
      borderWidth: 0.5,
      borderStyle: 'dashed',
      borderColor: accent,
      backgroundColor: dark ? 'rgba(181,149,255,0.2)' : 'rgba(255,53,95,0.1)',
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
    },
    addIcon: {width: px(16), height: px(16), marginRight: px(10)},
    addText: {
      fontSize: px(14),
      lineHeight: px(20),
      fontWeight: '500',
      color: accent,
    },
    groupTitle: {
      marginTop: px(15),
      fontSize: px(14),
      lineHeight: px(17),
      color: ink,
    },
    smartRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginTop: px(10),
    },
    smartBtn: {
      width: px(165),
      height: px(44),
      borderRadius: px(8),
      backgroundColor: dark ? '#7F47FE' : '#FF355F',
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
    },
    smartIcon: {width: px(18), height: px(18), marginRight: px(6)},
    smartText: {fontSize: px(13), lineHeight: px(17), color: '#FFFFFF'},
    pageCard: {
      marginTop: px(15),
      borderRadius: px(10),
      backgroundColor: card,
      paddingHorizontal: px(15),
      paddingTop: px(10),
      paddingBottom: px(14),
    },
    pageTitle: {
      fontSize: px(14),
      lineHeight: px(17),
      color: ink,
      marginLeft: -px(3),
    },
    modeRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginTop: px(10),
    },
    modeBtn: {
      width: px(95),
      height: px(36),
      borderRadius: px(8),
      backgroundColor: accentBg,
      alignItems: 'center',
      justifyContent: 'center',
    },
    modeBtnOn: {backgroundColor: dark ? '#7F47FE' : '#FF355F'},
    modeText: {
      fontSize: px(13),
      lineHeight: px(24),
      fontWeight: '500',
      color: accent,
    },
    modeTextOn: {color: '#FFFFFF'},
    modeHint: {
      marginTop: px(10),
      marginBottom: px(10),
      fontSize: px(11),
      lineHeight: px(20),
      color: sub,
    },
    toolRow: {flexDirection: 'row', marginTop: px(10)},
    toolBtn: {
      width: px(80),
      height: px(28),
      borderRadius: px(4),
      marginRight: px(5),
      backgroundColor: accentBg,
      flexDirection: 'row',
      alignItems: 'center',
      paddingLeft: px(8),
    },
    toolDanger: {backgroundColor: dark ? 'rgba(255,53,95,0.2)' : '#FFEAEF'},
    toolIcon: {width: px(16), height: px(16), marginRight: px(5)},
    tintAccent: {tintColor: accent},
    toolText: {fontSize: px(12), lineHeight: px(20), color: accent},
    termCard: {
      marginTop: px(15),
      borderRadius: px(10),
      backgroundColor: card,
      paddingHorizontal: px(15),
      paddingTop: px(10),
      paddingBottom: px(11),
    },
    termHead: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      marginBottom: px(11),
    },
    termAdd: {
      height: px(24),
      borderRadius: px(4),
      paddingHorizontal: px(7),
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: dark ? 'rgba(181,149,255,0.2)' : 'rgba(255,53,95,0.1)',
    },
    termAddIcon: {width: px(16), height: px(16), marginRight: px(2)},
    termAddText: {
      fontSize: px(12),
      lineHeight: px(17),
      fontWeight: '500',
      color: accent,
    },
    termRow: {flexDirection: 'row', alignItems: 'center', marginBottom: px(10)},
    termNo: {
      width: px(24),
      height: px(24),
      borderRadius: px(6),
      backgroundColor: accentBg,
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: px(10),
    },
    termNoText: {
      fontSize: px(12),
      lineHeight: px(17),
      fontWeight: '500',
      color: accent,
    },
    termLine: {
      flex: 1,
      fontSize: px(14),
      lineHeight: px(20),
      fontWeight: '500',
      color: dark ? '#FFFFFF' : '#3D3D3D',
    },
    bottomBar: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingHorizontal: 15,
      paddingTop: px(8),
      backgroundColor: card,
    },
    bottomGhost: {
      width: px(165),
      height: px(44),
      borderRadius: px(22),
      backgroundColor: dark ? 'rgba(255,53,95,0.2)' : 'rgba(255,53,95,0.1)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    bottomGhostText: {
      fontSize: px(15),
      lineHeight: px(24),
      fontWeight: '500',
      color: '#FF355F',
    },
    bottomMain: {
      width: px(165),
      height: px(44),
      borderRadius: px(22),
      backgroundColor: dark ? '#7F47FE' : '#FF355F',
      alignItems: 'center',
      justifyContent: 'center',
    },
    bottomMainText: {
      fontSize: px(15),
      lineHeight: px(24),
      fontWeight: '500',
      color: '#FFF5F7',
    },
    row: {flexDirection: 'row', gap: 10, marginTop: 12},
    btn: {
      flex: 1,
      height: 44,
      borderRadius: 22,
      backgroundColor: colors.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    btnGhost: {
      backgroundColor: colors.bg,
      borderWidth: 1,
      borderColor: colors.cardBorder,
    },
    btnDanger: {backgroundColor: '#D14343'},
    btnText: {color: '#fff', fontSize: 14, fontWeight: '700'},
    btnGhostText: {color: colors.textPrimary, fontSize: 14, fontWeight: '700'},
    pageAction: {fontSize: 13, fontWeight: '700', color: colors.accent},
    section: {
      fontSize: 15,
      fontWeight: '800',
      color: colors.textPrimary,
      marginBottom: 10,
    },
    modalMask: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.35)',
      justifyContent: 'center',
      padding: 20,
    },
    modalCard: {backgroundColor: colors.card, borderRadius: 16, padding: 16},
    input: {
      backgroundColor: colors.bg,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      color: colors.textPrimary,
      marginBottom: 10,
    },
    noteInput: {minHeight: 88, textAlignVertical: 'top'},
  });
};
