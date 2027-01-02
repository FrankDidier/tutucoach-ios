import React, {useEffect, useState} from 'react';
import {View, Image, Platform} from 'react-native';
import {NavigationContainer, createNavigationContainerRef} from '@react-navigation/native';
import {createNativeStackNavigator} from '@react-navigation/native-stack';
import {createBottomTabNavigator} from '@react-navigation/bottom-tabs';

import WelcomeScreen from './src/screens/WelcomeScreen';
import PracticeScreen from './src/screens/PracticeScreen';
import ProfileScreen from './src/screens/ProfileScreen';
import TeacherProfileScreen from './src/screens/TeacherProfileScreen';
import OrgScreen from './src/screens/OrgScreen';
import TeacherScreen from './src/screens/TeacherScreen';
import SettingsScreen from './src/screens/SettingsScreen';
import SubscriptionScreen from './src/screens/SubscriptionScreen';
import DetectionScreen from './src/screens/DetectionScreen';
import ClassManageScreen from './src/screens/ClassManageScreen';
import AISelectScreen from './src/screens/AISelectScreen';
import AISettingsScreen from './src/screens/AISettingsScreen';
import AIListScreen from './src/screens/AIListScreen';
import GuideScreen from './src/screens/GuideScreen';
import CheckinStatsScreen from './src/screens/CheckinStatsScreen';
import StudentEntryScreen from './src/screens/StudentEntryScreen';
import CompanionScreen from './src/screens/CompanionScreen';
import StudentReminderScreen from './src/screens/StudentReminderScreen';
import LessonPlanScreen from './src/screens/LessonPlanScreen';
import LessonCaptureScreen from './src/screens/LessonCaptureScreen';
import LessonHistoryScreen from './src/screens/LessonHistoryScreen';
import LegalScreen from './src/screens/LegalScreen';
import ScoreEditorScreen from './src/screens/ScoreEditorScreen';
import ScoreViewerScreen from './src/screens/ScoreViewerScreen';
import RechargeScreen from './src/screens/RechargeScreen';
import RechargeSuccessScreen from './src/screens/RechargeSuccessScreen';
import LedgerHistoryScreen from './src/screens/LedgerHistoryScreen';
import WithdrawScreen from './src/screens/WithdrawScreen';
import MyGuangbiScreen from './src/screens/MyGuangbiScreen';
import WithdrawHistoryScreen from './src/screens/WithdrawHistoryScreen';
import IncomeDetailScreen from './src/screens/IncomeDetailScreen';
import LessonDetailScreen from './src/screens/LessonDetailScreen';

import {Images} from './src/assets/images';
import {getItem, setItem} from './src/services/storage';
import {initDeviceId, getDeviceId} from './src/services/device';
import {loadInstrument} from './src/services/instrument';
import {startStoreListener} from './src/services/appStore';
import {askAiConsent, getAiConsent} from './src/services/aiConsent';
import {privacyAgreed} from './src/services/privacyConsent';
import {registerAndroidTeacherPrompt} from './src/services/teacherAuth';
import AiConsentHost from './src/components/AiConsentHost';
import PrivacyHost from './src/components/PrivacyHost';
import TeacherPassModal from './src/components/TeacherPassModal';
import withAiConsent from './src/components/withAiConsent';
import withTeacherGate from './src/components/withTeacherGate';

const CompanionGated = withAiConsent(CompanionScreen);
const DetectionGated = withAiConsent(DetectionScreen);
const AISettingsGated = withAiConsent(AISettingsScreen);
const LessonPlanGated = withAiConsent(LessonPlanScreen);
const LessonCaptureGated = withAiConsent(LessonCaptureScreen);
const ScoreEditorGated = withAiConsent(ScoreEditorScreen);
const ClassManageGated = withTeacherGate(ClassManageScreen);
const AIListGated = withTeacherGate(AIListScreen);
const AISettingsTeacher = withTeacherGate(AISettingsGated);
const StudentReminderGated = withTeacherGate(StudentReminderScreen);
const LessonPlanTeacher = withTeacherGate(LessonPlanGated);
const StudentEntryGated = withTeacherGate(StudentEntryScreen);
const MyGuangbiGated = withTeacherGate(MyGuangbiScreen);
const WithdrawGated = withTeacherGate(WithdrawScreen);
const WithdrawHistoryGated = withTeacherGate(WithdrawHistoryScreen);
const IncomeDetailGated = withTeacherGate(IncomeDetailScreen);
const TeacherGated = withTeacherGate(TeacherScreen);

const navigationRef = createNavigationContainerRef<any>();
import {
  getSelectedCoachId,
  getCachedCoachAvatarUri,
  getCachedCoachAvatarThumb,
  previewAvatarUrl,
  rememberCoachAvatarThumb,
  rememberCompanionPhoto,
} from './src/services/coachPrefs';
import {registerAccount} from './src/services/account';
import {registerWeChat} from './src/services/wechat';
import {ThemeProvider, useTheme} from './src/theme/ThemeContext';
import {SafeAreaProvider} from 'react-native-safe-area-context';

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator();

const TAB_ICONS: Record<string, any> = {
  首页: Images.tabHome,
  练琴: Images.tabPractice,
  我的: Images.tabProfile,
};

function TabIcon({label, color}: {label: string; focused: boolean; color: string}) {
  return (
    <View style={{alignItems: 'center', justifyContent: 'center', width: 28, height: 28}}>
      <Image
        source={TAB_ICONS[label]}
        style={{width: 24, height: 24, tintColor: color}}
        resizeMode="contain"
      />
    </View>
  );
}

function MainTabs({route}: {route?: {params?: {screen?: string}}}) {
  const {colors} = useTheme();
  const startTab = route?.params?.screen;
  return (
    <Tab.Navigator
      initialRouteName={
        startTab === '练琴' || startTab === '我的' || startTab === '首页'
          ? startTab
          : '首页'
      }
      screenOptions={({route: r}) => ({
        headerShown: false,
        tabBarIcon: ({focused, color}) => (
          <TabIcon label={r.name} focused={focused} color={color} />
        ),
        tabBarActiveTintColor: colors.tabActive,
        tabBarInactiveTintColor: colors.tabInactive,
        tabBarStyle: {
          height: Platform.OS === 'ios' ? 85 : 60,
          paddingBottom: Platform.OS === 'ios' ? 28 : 8,
          paddingTop: 6,
          backgroundColor: colors.tabBarBg,
          borderTopWidth: 0.5,
          borderTopColor: colors.tabBarBorder || colors.divider,
          elevation: 8,
          shadowColor: '#000',
          shadowOpacity: colors.mode === 'dark' ? 0.3 : 0.06,
          shadowRadius: 8,
          shadowOffset: {width: 0, height: -2},
        },
        tabBarLabelStyle: {fontSize: 10, fontWeight: '400'},
      })}>
      <Tab.Screen name="首页" component={WelcomeScreen} />
      <Tab.Screen name="练琴" component={PracticeScreen} />
      <Tab.Screen name="我的" component={ProfileScreen} />
    </Tab.Navigator>
  );
}

function AppInner(): React.JSX.Element {
  const {colors} = useTheme();
  // 首次启动显示引导页（对应安卓 GuideActivity 为 LAUNCHER）。
  const [initialRoute, setInitialRoute] = useState<string | null>(null);
  // Lanhu audit: AsyncStorage verify_boot_route → stack/tab name for cold start.
  const [bootParams, setBootParams] = useState<Record<string, unknown> | undefined>();
  const [teacherPass, setTeacherPass] = useState<{
    onCancel: () => void;
    onSubmit: (token: string) => void;
  } | null>(null);

  useEffect(() => {
    registerAndroidTeacherPrompt(handlers => setTeacherPass(handlers));
    return () => registerAndroidTeacherPrompt(null);
  }, []);

  useEffect(() => {
    (async () => {
      loadInstrument().catch(() => {});
      // 应用商店：未同意《隐私政策》前不初始化设备号、不静默注册。
      const privacyOk = await privacyAgreed();
      if (privacyOk) {
        await initDeviceId();
        try {
          const coachId = await getSelectedCoachId();
          const avatar = await getCachedCoachAvatarUri(coachId);
          const thumb = avatar ? await getCachedCoachAvatarThumb(coachId) : null;
          rememberCompanionPhoto(coachId, avatar, thumb);
          if (avatar && String(avatar).startsWith('http')) {
            const preview = previewAvatarUrl(String(avatar));
            if (preview) Image.prefetch(preview).catch(() => {});
            Image.prefetch(String(avatar)).catch(() => {});
            if (!thumb) rememberCoachAvatarThumb(coachId, String(avatar));
          }
        } catch (e) {}
        registerAccount(getDeviceId(), 'student').catch(() => {});
      }
      // 注册微信（已集成原生模块且配好 Universal Link 后生效；未集成时安全跳过）。
      registerWeChat();
      // App Store 订阅：续费等不经过购买按钮的交易也要收下并开通会员。
      startStoreListener();
      // Lanhu emulator audit: seed via AsyncStorage keys set before launch
      // (audit_skip_guide=1, audit_theme=dark|light, verify_boot_route).
      const auditSkip = await getItem('audit_skip_guide');
      const auditTheme = await getItem('audit_theme');
      if (auditTheme === 'light' || auditTheme === 'dark') {
        await setItem('theme_mode', auditTheme);
      }
      if (auditSkip === '1') {
        await setItem('guide_shown', '1');
      }
      const boot = (await getItem('verify_boot_route')) || '';
      // one-shot: clear so next natural launch is unaffected
      if (boot) {
        await setItem('verify_boot_route', '');
      }
      const shown = await getItem('guide_shown');
      const tabNames = ['首页', '练琴', '我的'];
      if (boot === 'Detection' || boot === 'DetectionPremium') {
        setBootParams({premium: boot === 'DetectionPremium'});
        setInitialRoute('Detection');
      } else if (boot === 'ScoreEditor' || boot === 'ScoreEditorPreview') {
        // Must run before the generic route list — ScoreEditor needs boot params.
        const raw = (await getItem('verify_boot_params')) || '';
        let params: Record<string, unknown> = {};
        if (raw) {
          try {
            params = JSON.parse(raw);
          } catch (e) {
            params = {};
          }
        }
        if (boot === 'ScoreEditorPreview' && !params.preview) {
          params = {
            preview: true,
            studentId: 'preview',
            studentName: '预览',
            pieceName: '预览曲',
          };
        }
        if (raw) {
          await setItem('verify_boot_params', '');
        }
        setBootParams(params);
        setInitialRoute('ScoreEditor');
      } else if (boot === 'ScoreViewer' || boot === 'LessonDetail') {
        const raw = (await getItem('verify_boot_params')) || '';
        let params: Record<string, unknown> = {};
        if (raw) {
          try {
            params = JSON.parse(raw);
          } catch (e) {
            params = {};
          }
          await setItem('verify_boot_params', '');
        }
        setBootParams(params);
        setInitialRoute(boot);
      } else if (
        boot &&
        [
          'TeacherProfile',
          'AIList',
          'AISettings',
          'AISelect',
          'Subscription',
          'ClassManage',
          'Companion',
          'LessonPlan',
          'LessonCapture',
          'LessonHistory',
          'LessonDetail',
          'Detection',
          'MainTabs',
          'StudentReminder',
          'StudentEntry',
          'ScoreViewer',
          'Recharge',
          'RechargeSuccess',
          'LedgerHistory',
          'Withdraw',
          'MyGuangbi',
          'WithdrawHistory',
          'IncomeDetail',
          'Org',
        ].includes(boot)
      ) {
        setInitialRoute(boot);
      } else if (tabNames.includes(boot)) {
        setBootParams({screen: boot});
        setInitialRoute('MainTabs');
      } else {
        setInitialRoute(shown === '1' ? 'MainTabs' : 'Guide');
      }
    })();
  }, []);

  if (!initialRoute) {
    return <View style={{flex: 1, backgroundColor: colors.bg}} />;
  }

  // 第一次打开就先讲清楚 AI 功能会把哪些数据发给谁；不同意的话进 AI 功能时会再问。
  const onNavReady = () => {
    getAiConsent().then(v => {
      if (!v) setTimeout(() => askAiConsent(), 900);
    });
  };

  return (
    <NavigationContainer ref={navigationRef} onReady={onNavReady}>
      <Stack.Navigator
        initialRouteName={initialRoute}
        screenOptions={{headerShown: false}}>
        <Stack.Screen name="Guide" component={GuideScreen} />
        <Stack.Screen
          name="MainTabs"
          component={MainTabs}
          initialParams={
            initialRoute === 'MainTabs' ? bootParams : undefined
          }
        />
        <Stack.Screen name="Teacher" component={TeacherGated} />
        <Stack.Screen name="TeacherProfile" component={TeacherProfileScreen} />
        <Stack.Screen name="Org" component={OrgScreen} />
        <Stack.Screen name="Settings" component={SettingsScreen} />
        <Stack.Screen name="Subscription" component={SubscriptionScreen} />
        <Stack.Screen
          name="Detection"
          component={DetectionGated}
          initialParams={
            initialRoute === 'Detection' ? bootParams : undefined
          }
        />
        <Stack.Screen
          name="Companion"
          component={CompanionGated}
          options={{
            // 进陪练立刻盖住上一页，避免粉兔水印/练琴页透出约 1s
            animation: 'fade',
            animationDuration: 150,
            contentStyle: {backgroundColor: '#222'},
          }}
        />
        <Stack.Screen name="ClassManage" component={ClassManageGated} />
        <Stack.Screen name="AISelect" component={AISelectScreen} />
        <Stack.Screen name="AIList" component={AIListGated} />
        <Stack.Screen name="AISettings" component={AISettingsTeacher} />
        <Stack.Screen name="StudentReminder" component={StudentReminderGated} />
        <Stack.Screen name="LessonPlan" component={LessonPlanTeacher} />
        <Stack.Screen name="LessonCapture" component={LessonCaptureGated} />
        <Stack.Screen name="LessonHistory" component={LessonHistoryScreen} />
        <Stack.Screen
          name="LessonDetail"
          component={LessonDetailScreen}
          initialParams={initialRoute === 'LessonDetail' ? bootParams : undefined}
        />
        <Stack.Screen name="Recharge" component={RechargeScreen} />
        <Stack.Screen name="RechargeSuccess" component={RechargeSuccessScreen} />
        <Stack.Screen name="LedgerHistory" component={LedgerHistoryScreen} />
        <Stack.Screen name="Withdraw" component={WithdrawGated} />
        <Stack.Screen name="MyGuangbi" component={MyGuangbiGated} />
        <Stack.Screen name="WithdrawHistory" component={WithdrawHistoryGated} />
        <Stack.Screen name="IncomeDetail" component={IncomeDetailGated} />
        <Stack.Screen name="Legal" component={LegalScreen} />
        <Stack.Screen name="CheckinStats" component={CheckinStatsScreen} />
        <Stack.Screen name="StudentEntry" component={StudentEntryGated} />
        <Stack.Screen
          name="ScoreEditor"
          component={ScoreEditorGated}
          initialParams={initialRoute === 'ScoreEditor' ? bootParams : undefined}
        />
        <Stack.Screen
          name="ScoreViewer"
          component={ScoreViewerScreen}
          initialParams={initialRoute === 'ScoreViewer' ? bootParams : undefined}
        />
      </Stack.Navigator>
      <PrivacyHost navigationRef={navigationRef} />
      <AiConsentHost navigationRef={navigationRef} />
      <TeacherPassModal
        visible={!!teacherPass}
        onCancel={() => {
          teacherPass?.onCancel?.();
          setTeacherPass(null);
        }}
        onSubmit={token => {
          const submit = teacherPass?.onSubmit;
          setTeacherPass(null);
          submit?.(token);
        }}
      />
    </NavigationContainer>
  );
}

function App(): React.JSX.Element {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AppInner />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

export default App;
