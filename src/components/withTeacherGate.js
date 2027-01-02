import React, {useEffect, useState} from 'react';
import {View} from 'react-native';
import {ensureTeacherUnlocked} from '../services/teacherAuth';

// 教师端里的页面：直接打开（调试路由、别人递过来的链接）也要先过口令。
// 学生自己的上课录音不走这里。
export default function withTeacherGate(Screen) {
  function Gated(props) {
    const [ok, setOk] = useState(false);
    useEffect(() => {
      let alive = true;
      ensureTeacherUnlocked().then(passed => {
        if (!alive) return;
        if (passed) {
          setOk(true);
          return;
        }
        const nav = props.navigation;
        if (nav && nav.canGoBack && nav.canGoBack()) nav.goBack();
        else if (nav) nav.reset({index: 0, routes: [{name: 'MainTabs'}]});
      });
      return () => {
        alive = false;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    if (!ok) return <View style={{flex: 1, backgroundColor: '#111'}} />;
    return <Screen {...props} />;
  }
  Gated.displayName = `withTeacherGate(${Screen.displayName || Screen.name || 'Screen'})`;
  return Gated;
}
