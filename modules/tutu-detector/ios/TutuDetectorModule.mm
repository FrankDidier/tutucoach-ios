#import "TutuDetectorModule.h"
#import "TutuDetectorEngine.h"
#import <AVFoundation/AVFoundation.h>
#import <UIKit/UIKit.h>
#import <CommonCrypto/CommonCrypto.h>

// 兔兔教练 手型检测原生模块（iOS）。
// 薄封装：把 JS 调用转发到共享引擎 TutuDetectorEngine。
@interface TutuDetectorModule ()
// 关键：合成器必须被「强引用持有」。若用局部变量，话还没说出口对象就被释放 → 没声音。
// （react-native-tts 在 release/真机上经常说不出话，所以我们自己用原生 AVSpeechSynthesizer 兜底。）
@property(nonatomic, strong) AVSpeechSynthesizer *synth;
@property(nonatomic, strong) AVSpeechSynthesisVoice *zhVoice;
// 声音复刻（老师本人音色）：从后端拉 WAV，用 AVAudioPlayer 播放。强引用持有，否则播一半被释放。
@property(nonatomic, strong) AVAudioPlayer *clonePlayer;
// 播报序号：新的一句会自增；在途的克隆下载播放前会校验序号，丢弃过期请求（避免叠音/拖尾）。
@property(nonatomic, assign) NSInteger speakSeq;
// 提前退出：禁止在途下载/回退合成再开口。下一句 ttsSpeak* 会清掉。
@property(nonatomic, assign) BOOL ttsHalted;
// 角色声音要先从网上拉下来再播。这段时间麦里还没有声音，但马上就有，不能开麦。
@property(nonatomic, assign) NSTimeInterval fetchUntil;
// 期望的「不锁屏」状态。iOS 在 App 退到后台再回前台时会把 idleTimerDisabled 复位为 NO，
// 于是「检测/陪练开着但一段时间后又锁屏」。这里记住期望值，并在回到前台时重新置上。
@property(nonatomic, assign) BOOL wantKeepAwake;
// 周期性「重新置上不锁屏」的定时器。相机会话、音频会话、TTS、系统权限弹窗等都可能
// 在我们设置后把 idleTimerDisabled 悄悄复位为 NO，于是「检测/陪练开着仍会锁屏」。
// 这里每隔几秒兜底重置一次，彻底杜绝锁屏（退出页面时停掉）。
@property(nonatomic, strong) NSTimer *keepAwakeTimer;
@end

@implementation TutuDetectorModule

RCT_EXPORT_MODULE(TutuDetector);

// 语音合成必须在主线程初始化/调用。
+ (BOOL)requiresMainQueueSetup { return YES; }

// 设置角度阈值（默认 20，与安卓一致）。
RCT_EXPORT_METHOD(setAngleThreshold:(double)threshold) {
  [TutuDetectorEngine shared].angleThreshold = (float)threshold;
}

// 古筝模式不判勾指。
RCT_EXPORT_METHOD(setIgnoreHooked:(BOOL)on) {
  [[TutuDetectorEngine shared] setIgnoreHooked:on];
}

// 重新激活音频会话。每次「兔兔说话」前由 JS 调用一次：
// 系统相机/相册选择器、来电、其它 App 等都可能在不触发「App 回到前台」的情况下
// 把我们在 AppDelegate 激活的 Playback 会话改掉或停掉，导致 TTS 没声音。
// 这里幂等地把分类重设为 Playback(+MixWithOthers) 并重新激活，保证随时能出声。
RCT_EXPORT_METHOD(reactivateAudioSession) {
  AVAudioSession *session = [AVAudioSession sharedInstance];
  NSError *err = nil;
  [session setCategory:AVAudioSessionCategoryPlayback
                  mode:AVAudioSessionModeDefault
               options:AVAudioSessionCategoryOptionMixWithOthers
                 error:&err];
  [session setActive:YES error:&err];
}

// 防止自动锁屏：进入「检测 / AI 陪练」模式时置 YES，退出时置 NO。
// 平常在 App 里仍会正常按系统设置锁屏（离开这些页面会还原）。
// 上课录音关屏省电：亮度降到几乎全黑，但 App 仍在前台、麦克风继续听。
// 点一下屏幕再恢复亮度。不要真正锁屏——锁屏后 iOS 会挂起语音识别。
RCT_EXPORT_METHOD(setScreenDim:(BOOL)on) {
  dispatch_async(dispatch_get_main_queue(), ^{
    static CGFloat savedBrightness = -1;
    UIScreen *screen = [UIScreen mainScreen];
    if (on) {
      if (savedBrightness < 0) {
        savedBrightness = screen.brightness;
      }
      screen.brightness = 0.01;
    } else if (savedBrightness >= 0) {
      screen.brightness = savedBrightness;
      savedBrightness = -1;
    }
  });
}

RCT_EXPORT_METHOD(setKeepAwake:(BOOL)on) {
  self.wantKeepAwake = on;
  dispatch_async(dispatch_get_main_queue(), ^{
    [UIApplication sharedApplication].idleTimerDisabled = on;
    // 停掉旧定时器（幂等）。
    [self.keepAwakeTimer invalidate];
    self.keepAwakeTimer = nil;
    if (on) {
      // 只注册一次；回前台时若仍处于「检测/陪练」则重新禁用锁屏。
      [[NSNotificationCenter defaultCenter] removeObserver:self
                                                      name:UIApplicationDidBecomeActiveNotification
                                                    object:nil];
      [[NSNotificationCenter defaultCenter] addObserver:self
                                               selector:@selector(reassertKeepAwake)
                                                   name:UIApplicationDidBecomeActiveNotification
                                                 object:nil];
      // 兜底：每 5 秒重新置上一次，防止相机/音频/权限弹窗把它复位后锁屏。
      self.keepAwakeTimer = [NSTimer scheduledTimerWithTimeInterval:5.0
                                                             target:self
                                                           selector:@selector(reassertKeepAwake)
                                                           userInfo:nil
                                                            repeats:YES];
    } else {
      [[NSNotificationCenter defaultCenter] removeObserver:self
                                                      name:UIApplicationDidBecomeActiveNotification
                                                    object:nil];
    }
  });
}

- (void)reassertKeepAwake {
  if (self.wantKeepAwake) {
    dispatch_async(dispatch_get_main_queue(), ^{
      if (self.wantKeepAwake && ![UIApplication sharedApplication].idleTimerDisabled) {
        [UIApplication sharedApplication].idleTimerDisabled = YES;
      }
    });
  }
}

#pragma mark - 原生语音播报（AVSpeechSynthesizer）

// 自己用原生合成器播报中文，取代 react-native-tts（后者在 release/真机上常常没声音）。
// rate：语速倍率（1.0 = 正常）；pitch：音高（1.0 = 正常）。
RCT_EXPORT_METHOD(ttsSpeak:(NSString *)text rate:(double)rate pitch:(double)pitch) {
  if (text.length == 0) return;
  self.ttsHalted = NO;
  self.speakSeq += 1;
  dispatch_async(dispatch_get_main_queue(), ^{
    [self speakWithSynth:text rate:rate pitch:pitch];
  });
}

// 用系统合成器播一句（主线程调用）。声音复刻失败时也回退到这里，保证「总有声音」。
- (void)speakWithSynth:(NSString *)text rate:(double)rate pitch:(double)pitch {
  if (text.length == 0 || self.ttsHalted) return;
  // 懒加载并强引用持有合成器。关键：usesApplicationAudioSession = NO，
  // 让合成器「自己管理音频会话」——这是 AVSpeechSynthesizer 在真机上「调了 speak
  // 却不出声、连 didStart 都不触发」的标准修复（App 自己激活的会话会和它打架）。
  if (self.synth == nil) {
    self.synth = [[AVSpeechSynthesizer alloc] init];
    self.synth.usesApplicationAudioSession = NO;
  }
  if (self.zhVoice == nil) {
    self.zhVoice = [AVSpeechSynthesisVoice voiceWithLanguage:@"zh-CN"];
    if (self.zhVoice == nil) {
      self.zhVoice = [AVSpeechSynthesisVoice voiceWithLanguage:@"zh-Hans-CN"];
    }
  }
  // 打断上一句 + 停掉克隆播放，避免叠音。
  if (self.synth.isSpeaking) {
    [self.synth stopSpeakingAtBoundary:AVSpeechBoundaryImmediate];
  }
  if (self.clonePlayer.isPlaying) {
    [self.clonePlayer stop];
  }
  AVSpeechUtterance *u = [[AVSpeechUtterance alloc] initWithString:text];
  if (self.zhVoice) u.voice = self.zhVoice;
  // 默认语速约 0.5；按倍率缩放并夹在合理区间，避免太快听不清。
  float base = AVSpeechUtteranceDefaultSpeechRate;
  float r = base * (float)(rate <= 0 ? 1.0 : rate);
  u.rate = MAX(AVSpeechUtteranceMinimumSpeechRate, MIN(AVSpeechUtteranceMaximumSpeechRate, r));
  u.pitchMultiplier = (float)(pitch <= 0 ? 1.0 : MAX(0.5, MIN(2.0, pitch)));
  self.fetchUntil = 0;
  [self.synth speakUtterance:u];
}

// 角色还在拉声音、正在播，或系统合成器还在念，都算在说话。陪练据此等说完再开麦。
RCT_EXPORT_METHOD(ttsBusy:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  dispatch_async(dispatch_get_main_queue(), ^{
    BOOL fetching = [NSDate date].timeIntervalSince1970 < self.fetchUntil;
    BOOL playing = self.clonePlayer.isPlaying || self.synth.isSpeaking;
    resolve(@(fetching || playing));
  });
}

// 声音复刻播报：voiceId>0 时从后端拉老师本人音色 WAV 播放（带本地缓存）；
// voiceId<=0 或拉取失败时，回退到系统合成器，确保始终有声音。
RCT_EXPORT_METHOD(ttsSpeakCloned:(NSString *)text
                  voiceId:(double)voiceId
                  rate:(double)rate
                  pitch:(double)pitch
                  baseUrl:(NSString *)baseUrl) {
  if (text.length == 0) return;
  self.ttsHalted = NO;
  self.speakSeq += 1;
  NSInteger seq = self.speakSeq;
  self.fetchUntil = [NSDate date].timeIntervalSince1970 + 12.0;
  int vid = (int)voiceId;
  if (vid <= 0 || baseUrl.length == 0) {
    dispatch_async(dispatch_get_main_queue(), ^{
      [self speakWithSynth:text rate:rate pitch:pitch];
    });
    return;
  }

  // 本地缓存路径：sha1(voiceId:text).wav，命中即秒播。
  NSString *cacheKey = [self sha1ForString:[NSString stringWithFormat:@"%d:%@", vid, text]];
  NSString *cacheDir = [NSTemporaryDirectory() stringByAppendingPathComponent:@"tutu_tts"];
  [[NSFileManager defaultManager] createDirectoryAtPath:cacheDir
                            withIntermediateDirectories:YES attributes:nil error:nil];
  NSString *cachePath = [cacheDir stringByAppendingPathComponent:
                         [cacheKey stringByAppendingString:@".wav"]];

  __weak TutuDetectorModule *weakSelf = self;
  void (^playFile)(NSString *) = ^(NSString *path) {
    dispatch_async(dispatch_get_main_queue(), ^{
      TutuDetectorModule *s = weakSelf;
      if (s == nil || s.ttsHalted || seq != s.speakSeq) return;
      [s playClonedFile:path];
    });
  };
  void (^fallback)(void) = ^{
    dispatch_async(dispatch_get_main_queue(), ^{
      TutuDetectorModule *s = weakSelf;
      if (s == nil || s.ttsHalted || seq != s.speakSeq) return;
      [s speakWithSynth:text rate:rate pitch:pitch];
    });
  };

  if ([[NSFileManager defaultManager] fileExistsAtPath:cachePath]) {
    playFile(cachePath);
    return;
  }

  // 拉取：GET {baseUrl}/api/coach/tts?voice_id=..&text=..
  NSCharacterSet *allowed = [NSCharacterSet URLQueryAllowedCharacterSet];
  NSString *encText = [text stringByAddingPercentEncodingWithAllowedCharacters:allowed];
  NSString *urlStr = [NSString stringWithFormat:@"%@/api/coach/tts?voice_id=%d&text=%@",
                      baseUrl, vid, encText];
  NSURL *url = [NSURL URLWithString:urlStr];
  if (url == nil) { fallback(); return; }
  NSURLSessionDataTask *task = [[NSURLSession sharedSession]
      dataTaskWithURL:url
    completionHandler:^(NSData *data, NSURLResponse *resp, NSError *error) {
      NSInteger code = [resp isKindOfClass:[NSHTTPURLResponse class]]
                           ? ((NSHTTPURLResponse *)resp).statusCode : 0;
      if (error != nil || code != 200 || data.length < 64) {
        fallback();
        return;
      }
      [data writeToFile:cachePath atomically:YES];
      playFile(cachePath);
    }];
  [task resume];
}

// 新版（MiniMax）：按「角色 coachId」合成。后端解析该角色音色（本人克隆优先，
// 否则按风格用预置音色兜底），支持中/英/日/韩。拉取
//   GET {baseUrl}/api/coach/tts?coachId=..&lang=..&text=..
// 返回 mp3，用 AVAudioPlayer 播放（带本地缓存）；失败回退系统合成器。
RCT_EXPORT_METHOD(ttsSpeakCoach:(NSString *)text
                  coachId:(NSString *)coachId
                  rate:(double)rate
                  pitch:(double)pitch
                  baseUrl:(NSString *)baseUrl
                  lang:(NSString *)lang
                  speed:(double)speed) {
  if (text.length == 0) return;
  self.ttsHalted = NO;
  // 陪练着急时说快一点、担心时慢一点。服务端只认 0.8~1.3。
  double pace = (speed > 0.5 && speed < 2.0) ? speed : 1.0;
  if (fabs(pace - 1.0) > 0.01) rate = rate * pace;
  self.speakSeq += 1;
  NSInteger seq = self.speakSeq;
  self.fetchUntil = [NSDate date].timeIntervalSince1970 + 12.0;
  if (coachId.length == 0 || baseUrl.length == 0) {
    dispatch_async(dispatch_get_main_queue(), ^{
      [self speakWithSynth:text rate:rate pitch:pitch];
    });
    return;
  }
  NSString *lg = (lang.length ? lang : @"auto");
  NSString *paceTag = fabs(pace - 1.0) > 0.01 ? [NSString stringWithFormat:@":s%.2f", pace] : @"";
  NSString *cacheKey = [self sha1ForString:
      [NSString stringWithFormat:@"mm:%@:%@:%@%@", coachId, lg, text, paceTag]];
  NSString *cacheDir = [NSTemporaryDirectory() stringByAppendingPathComponent:@"tutu_tts"];
  [[NSFileManager defaultManager] createDirectoryAtPath:cacheDir
                            withIntermediateDirectories:YES attributes:nil error:nil];
  NSString *cachePath = [cacheDir stringByAppendingPathComponent:
                         [cacheKey stringByAppendingString:@".mp3"]];

  __weak TutuDetectorModule *weakSelf = self;
  void (^playFile)(NSString *) = ^(NSString *path) {
    dispatch_async(dispatch_get_main_queue(), ^{
      TutuDetectorModule *s = weakSelf;
      if (s == nil || s.ttsHalted || seq != s.speakSeq) return;
      [s playClonedFile:path];
    });
  };
  void (^fallback)(void) = ^{
    dispatch_async(dispatch_get_main_queue(), ^{
      TutuDetectorModule *s = weakSelf;
      if (s == nil || s.ttsHalted || seq != s.speakSeq) return;
      [s speakWithSynth:text rate:rate pitch:pitch];
    });
  };
  if ([[NSFileManager defaultManager] fileExistsAtPath:cachePath]) {
    playFile(cachePath);
    return;
  }
  NSCharacterSet *allowed = [NSCharacterSet URLQueryAllowedCharacterSet];
  NSString *encText = [text stringByAddingPercentEncodingWithAllowedCharacters:allowed];
  NSString *encCoach = [coachId stringByAddingPercentEncodingWithAllowedCharacters:allowed];
  NSString *encLang = [lg stringByAddingPercentEncodingWithAllowedCharacters:allowed];
  NSString *urlStr = [NSString stringWithFormat:
      @"%@/api/coach/tts?coachId=%@&lang=%@&text=%@", baseUrl, encCoach, encLang, encText];
  if (paceTag.length) urlStr = [urlStr stringByAppendingFormat:@"&speed=%.2f", pace];
  NSURL *url = [NSURL URLWithString:urlStr];
  if (url == nil) { fallback(); return; }
  // 切回来的第一句经常没拉到角色声音，就掉进系统音色。先再要一次，两次都不成才用系统声音。
  __block void (^fetch)(NSInteger);
  fetch = ^(NSInteger attempt) {
    NSURLSessionDataTask *task = [[NSURLSession sharedSession]
        dataTaskWithURL:url
      completionHandler:^(NSData *data, NSURLResponse *resp, NSError *error) {
        NSInteger code = [resp isKindOfClass:[NSHTTPURLResponse class]]
                             ? ((NSHTTPURLResponse *)resp).statusCode : 0;
        if (error != nil || code != 200 || data.length < 64) {
          if (attempt < 2) {
            fetch(attempt + 1);
            return;
          }
          fallback();
          return;
        }
        [data writeToFile:cachePath atomically:YES];
        playFile(cachePath);
      }];
    [task resume];
  };
  fetch(1);
}

- (void)playClonedFile:(NSString *)path {
  if (self.ttsHalted) return;
  if (self.synth.isSpeaking) {
    [self.synth stopSpeakingAtBoundary:AVSpeechBoundaryImmediate];
  }
  if (self.clonePlayer) {
    [self.clonePlayer stop];
    self.clonePlayer = nil;
  }
  NSError *err = nil;
  AVAudioPlayer *p = [[AVAudioPlayer alloc] initWithContentsOfURL:[NSURL fileURLWithPath:path]
                                                            error:&err];
  self.fetchUntil = 0;
  if (p == nil || self.ttsHalted) return;
  self.clonePlayer = p;
  [p prepareToPlay];
  if (self.ttsHalted) {
    [p stop];
    self.clonePlayer = nil;
    return;
  }
  [p play];
}

- (NSString *)sha1ForString:(NSString *)s {
  NSData *data = [s dataUsingEncoding:NSUTF8StringEncoding];
  uint8_t digest[CC_SHA1_DIGEST_LENGTH];
  CC_SHA1(data.bytes, (CC_LONG)data.length, digest);
  NSMutableString *out = [NSMutableString stringWithCapacity:CC_SHA1_DIGEST_LENGTH * 2];
  for (int i = 0; i < CC_SHA1_DIGEST_LENGTH; i++) [out appendFormat:@"%02x", digest[i]];
  return out;
}

RCT_EXPORT_METHOD(ttsStop) {
  self.ttsHalted = YES;
  self.speakSeq += 1;  // 让在途的克隆下载播放被丢弃
  self.fetchUntil = 0;
  dispatch_async(dispatch_get_main_queue(), ^{
    if (self.synth.isSpeaking) {
      [self.synth stopSpeakingAtBoundary:AVSpeechBoundaryImmediate];
    }
    if (self.clonePlayer) {
      [self.clonePlayer stop];
      self.clonePlayer = nil;
    }
  });
}

// 预热合成器：建立音频通道，避免「第一句没声音、后面才有声」的冷启动问题。
RCT_EXPORT_METHOD(ttsPrewarm) {
  dispatch_async(dispatch_get_main_queue(), ^{
    if (self.synth == nil) {
      self.synth = [[AVSpeechSynthesizer alloc] init];
      self.synth.usesApplicationAudioSession = NO;
    }
    if (self.zhVoice == nil) {
      self.zhVoice = [AVSpeechSynthesisVoice voiceWithLanguage:@"zh-CN"];
      if (self.zhVoice == nil) {
        self.zhVoice = [AVSpeechSynthesisVoice voiceWithLanguage:@"zh-Hans-CN"];
      }
    }
    AVSpeechUtterance *u = [[AVSpeechUtterance alloc] initWithString:@" "];
    if (self.zhVoice) u.voice = self.zhVoice;
    u.volume = 0.0f;  // 静默预热
    [self.synth speakUtterance:u];
  });
}

#pragma mark - 相机权限状态查询

// 返回相机授权状态，供 JS 端在「灰屏」时引导用户去设置开启权限。
RCT_EXPORT_METHOD(cameraAuthStatus:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  AVAuthorizationStatus st = [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeVideo];
  NSString *s = @"notDetermined";
  if (st == AVAuthorizationStatusAuthorized) s = @"authorized";
  else if (st == AVAuthorizationStatusDenied) s = @"denied";
  else if (st == AVAuthorizationStatusRestricted) s = @"restricted";
  resolve(s);
}

// 仅检测一张图片的 21 关键点（验证 MediaPipe 跑通）。
RCT_EXPORT_METHOD(analyzeImagePath:(NSString *)path
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  NSError *error = nil;
  NSDictionary *res = [[TutuDetectorEngine shared] analyzeImagePath:path error:&error];
  if (res == nil) {
    reject(@"detect_failed", error.localizedDescription ?: @"检测失败", error);
    return;
  }
  resolve(res);
}

// 用一张图片设置左右手模板（对应安卓 processTemplateResult）。
RCT_EXPORT_METHOD(setTemplateFromImage:(NSString *)path
                  resolver:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  NSError *error = nil;
  NSDictionary *res = [[TutuDetectorEngine shared] setTemplateFromImagePath:path error:&error];
  if (res == nil) {
    reject(@"template_failed", error.localizedDescription ?: @"模板检测失败", error);
    return;
  }
  resolve(res);
}

RCT_EXPORT_METHOD(hasTemplate:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  TutuDetectorEngine *e = [TutuDetectorEngine shared];
  resolve(@{@"hasLeft": @([e hasLeftTemplate]), @"hasRight": @([e hasRightTemplate])});
}

RCT_EXPORT_METHOD(clearTemplates) {
  [[TutuDetectorEngine shared] clearTemplates];
}

// 把当前实时画面定格为模版（手保持正确姿势时调用）。
RCT_EXPORT_METHOD(captureTemplateFromLive:(RCTPromiseResolveBlock)resolve
                  rejecter:(RCTPromiseRejectBlock)reject) {
  resolve([[TutuDetectorEngine shared] captureTemplateFromLastFrame]);
}

@end
