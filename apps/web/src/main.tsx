import {
  guestBackupGB,
  configureGuestBackupGB,
  DEFAULT_GUEST_BACKUP_GB,
  guestBackupLimitBytes,
} from '../../../packages/recording/src/backup-settings';
import { useMediaState } from './mediaState';
import { GuestTransfer } from './GuestTransfer';
import { ObsMode } from './ObsMode';
import { ObsView } from './ObsView';
import { useConfirmation } from './confirm';
import { notifyTone, resumeListening } from './listening';
import {
  defaultVideo,
  videoConstraints,
} from '../../../packages/recording/src/quality';
import { createRoot } from 'react-dom/client';
import { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  Settings2,
  Users,
  Copy,
  Check,
  LogOut,
  FolderOpen,
  Pause,
  Play,
  Square,
  Circle,
  CircleSlash2,
  LoaderCircle,
  Bookmark,
  MonitorUp,
  MonitorPlay,
  X,
  Link,
  LockKeyhole,
  Unlock,
  UserPlus,
  UserX,
  HardDrive,
  Radio,
  ArrowUpRight,
  MoreHorizontal,
  Bell,
  Headphones,
  HeadphoneOff,
} from 'lucide-react';
import { product, signalingUrl, communityHosting, loadRuntime } from './config';
import { readInvitation, Session, type View, type RoomAccess } from './session';
import {
  defaultPreferences,
  type Preferences,
} from '../../../packages/platform/src/preferences';
import type { CompileStatus } from '../../../packages/platform/src/index';
import type { IncomingRecorder } from '../../../packages/recording/src/incoming';
import { Tile, IconButton, ConfirmLeave } from './ui';
import {
  downloadPendingPackages,
  canSharePreparedBackup,
  sharePreparedBackup,
  pendingPackageSummary,
} from '../../../packages/recording/src/upload';
import { Settings } from './Settings';
import type {
  MicrophoneEngine,
  VoiceStatus,
} from '../../../packages/audio/src/engine';
import './style.css';
const emptyView: View = {
  self: '',
  peers: [],
  status: 'Preflight',
  locked: false,
  error: '',
};
const clock = (ms: number) =>
  new Date(Math.max(0, ms)).toISOString().slice(11, 19);
function App() {
  const { ask, confirmation } = useConfirmation();
  const [backups, setBackups] = useState({ count: 0, bytes: 0 });
  const [backupExporting, setBackupExporting] = useState(false);
  const [backupShareable, setBackupShareable] = useState(false);
  const desktop = window.studioDesktop;
  const [preferences, setPreferences] = useState<Preferences>(() => ({
    ...structuredClone(defaultPreferences),
    guestBackupGB: guestBackupGB(),
  }));
  const [fallbackName] = useState(
    () => 'guest_' + crypto.randomUUID().replaceAll('-', '').slice(0, 6),
  );
  const [appVersion, setAppVersion] = useState('');
  const [hydrated, setHydrated] = useState(!desktop);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [obsOpen, setObsOpen] = useState(false);
  const [destination, setDestination] = useState('');
  const [availableBytes, setAvailableBytes] = useState(0);
  const [stream, setStream] = useState<MediaStream>();
  const [rawAudio, setRawAudio] = useState<MediaStream>();
  const streamRef = useRef<MediaStream | undefined>(undefined);
  const captureVersion = useRef(0);
  const microphoneRef = useRef<MicrophoneEngine | undefined>(undefined);
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus>();
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [entering, setEntering] = useState(false);
  const [participantsOpen, setParticipantsOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [leaveBusy, setLeaveBusy] = useState(false);
  const [leaveError, setLeaveError] = useState('');
  const [deafened, setDeafened] = useState(false);
  const [reminderCooling, setReminderCooling] = useState(false);
  const [talking, setTalking] = useState(false);
  const knownPeers = useRef(new Map<string, string>());
  const trackAlerts = useRef(new Set<string>());
  const pttHeld = useRef(false);
  const [initialInvite] = useState(() => {
    try {
      return { access: readInvitation(), error: '' };
    } catch (e) {
      return { access: undefined, error: String(e) };
    }
  });
  const [invitation, setInvitation] = useState(initialInvite.access);
  const [joinMode, setJoinMode] = useState(false);
  const [joinLink, setJoinLink] = useState('');
  const [session, setSession] = useState<Session>();
  const sessionRef = useRef<Session | undefined>(undefined);
  const guestProgress = useRef({ sent: 0, total: 0 });
  const [view, setView] = useState<View>(emptyView);
  const [muted, setMuted] = useState(false);
  const effectiveMuted = muted || (!!preferences.pushToTalk && !talking);
  const [cameraOff, setCameraOff] = useState(false);
  const media = useMediaState(stream);
  const microphoneAvailable = media.hasAudio && !voiceStatus?.inputEnded;
  const microphoneOff =
    !media.audio || effectiveMuted || !!voiceStatus?.inputEnded;
  const videoOff = !media.video || cameraOff;
  const [copied, setCopied] = useState(false);
  const [inviteText, setInviteText] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [volumes, setVolumes] = useState<Record<string, number>>({});
  const [network, setNetwork] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const recordRef = useRef<IncomingRecorder | undefined>(undefined);
  const [lastTake, setLastTake] = useState('');
  const autoCompiled = useRef(new Set<string>());
  const [takeDirectory, setTakeDirectory] = useState('');
  const [recordStatus, setRecordStatus] = useState({
    state: 'Not recording',
    bytes: 0,
    segments: 0,
    error: undefined as string | undefined,
  });
  const [compilation, setCompilation] = useState<CompileStatus>({
    state: 'idle',
    completed: 0,
    total: 0,
    message: '',
  });
  const [sharing, setSharing] = useState<MediaStream>();
  const sharingRef = useRef<MediaStream | undefined>(undefined);
  const [notice, setNotice] = useState('');
  const exportGuestBackup = useCallback(async (automatic = false) => {
    setBackupExporting(true);
    try {
      const found = await downloadPendingPackages({ automatic });
      if (found) setNotice('Backup ZIP ready. Check Downloads.');
      else if (!automatic)
        setNotice('No pending recording packages on this device.');
      return found;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError')
        return false;
      setError(
        'Could not export backup ZIP. Packages remain on this device. ' +
          String(error),
      );
      return false;
    } finally {
      setBackupExporting(false);
      setBackupShareable(canSharePreparedBackup());
    }
  }, []);
  function shareGuestBackup() {
    void sharePreparedBackup().catch((error) => {
      if (!(error instanceof DOMException && error.name === 'AbortError'))
        setError(String(error));
    });
  }
  useEffect(() => {
    configureGuestBackupGB(
      preferences.guestBackupGB ?? DEFAULT_GUEST_BACKUP_GB,
    );
  }, [preferences.guestBackupGB]);
  useEffect(() => {
    if (!view.backupReady) return;
    const timer = setTimeout(() => void exportGuestBackup(true), 0);
    return () => clearTimeout(timer);
  }, [view.backupReady, exportGuestBackup]);
  const compile = useCallback(
    async (id: string) => {
      if (!desktop) return;
      if (
        recordRef.current &&
        ['recording', 'paused'].includes(recordRef.current.state) &&
        !(await ask(
          'Compile while recording?',
          'Export uses CPU and disk bandwidth and may affect the live call. An active take export is a snapshot and may be incomplete. Original packages are kept.',
        ))
      )
        return;
      setError('');
      setCompilation({
        state: 'running',
        completed: 0,
        total: 0,
        message: 'Verifying packages',
      });
      try {
        const status = await desktop.compile(id);
        setCompilation(status);
        setNotice(
          'Tracks compiled. Open the recording folder to find the export.',
        );
      } catch (e) {
        setError(String(e));
        try {
          const status = await desktop.toolStatus();
          setCompilation(status.compilation);
        } catch {
          setCompilation({
            state: 'error',
            completed: 0,
            total: 0,
            message: String(e),
          });
        }
      }
    },
    [desktop, ask],
  );
  useEffect(() => {
    if (!desktop) return;
    void Promise.all([desktop.getPreferences(), desktop.info()])
      .then(([prefs, info]) => {
        setPreferences(prefs);
        setAppVersion(info.version);
        setDestination(info.destination);
        setAvailableBytes(info.availableBytes);
        setHydrated(true);
      })
      .catch((e) => {
        setError(String(e));
        setHydrated(true);
      });
  }, [desktop]);
  useEffect(() => {
    if (!desktop || !hydrated) return;
    const timer = setTimeout(() => {
      void desktop
        .savePreferences(preferences)
        .then((result) => {
          if (!result.secretsSaved)
            setNotice(
              'Preferences saved. Secrets are kept only for this run because the OS keyring is unavailable.',
            );
        })
        .catch((e) => setError(String(e)));
    }, 500);
    return () => clearTimeout(timer);
  }, [desktop, hydrated, preferences]);
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: light)');
    const apply = () =>
      (document.documentElement.dataset.theme =
        preferences.theme === 'system'
          ? media.matches
            ? 'light'
            : 'dark'
          : preferences.theme);
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [preferences.theme]);
  useEffect(() => {
    const microphone = microphoneRef.current;
    if (microphone)
      void microphone
        .configure(preferences.voice, {
          echoCancellation: preferences.echoCancellation,
          autoGainControl: preferences.autoGainControl,
        })
        .catch((e) => setError(String(e)));
  }, [
    stream,
    preferences.voice,
    preferences.echoCancellation,
    preferences.autoGainControl,
  ]);
  useEffect(() => {
    session?.setRecordingAudio(
      preferences.recordingAudio === 'processed'
        ? undefined
        : rawAudio?.getAudioTracks()[0],
    );
    session?.setVideoQuality(preferences.video || defaultVideo);
  }, [session, preferences.recordingAudio, rawAudio, preferences.video]);
  useEffect(() => {
    const camera = stream?.getVideoTracks()[0];
    if (camera)
      void camera
        .applyConstraints(videoConstraints(preferences.video || defaultVideo))
        .catch((e) => setError(String(e)));
  }, [stream, preferences.video, view.recording?.active]);
  useEffect(
    () => () => {
      sessionRef.current?.close();
      void microphoneRef.current?.close();
      streamRef.current?.getTracks().forEach((t) => t.stop());
    },
    [],
  );
  useEffect(() => {
    // A guest/peer connection error must never finalize the host's armed take.
    if (view.recording?.interrupted && recordRef.current?.state === 'armed')
      void recordRef.current
        .stop(view.recording.stopReason)
        .catch((error) => setError(String(error)));
  }, [view.recording?.interrupted, view.recording?.stopReason]);
  const taking = [
    'Starting',
    'Recording local tracks',
    'Finalizing',
    'Paused',
    'Recording error',
    'Saving failed; retry',
  ].includes(recordStatus.state);
  useEffect(() => {
    const recorder = recordRef.current;
    if (!recorder) return;
    if (view.recording?.active) {
      if (view.recording.paused)
        void recorder.pause().catch((e) => setError(String(e)));
      else if (recorder.state === 'paused')
        void recorder.resume().catch((e) => setError(String(e)));
      else recorder.start();
    } else if (['recording', 'paused', 'error'].includes(recorder.state))
      void recorder
        .stop(
          view.recording?.interrupted
            ? view.recording.stopReason || 'Recording interrupted'
            : undefined,
        )
        .then(() => {
          if (view.recording?.stopReason)
            setNotice('Recording stopped: ' + view.recording.stopReason);
          if (
            preferences.autoCompile !== 'never' &&
            lastTake &&
            !autoCompiled.current.has(lastTake)
          ) {
            autoCompiled.current.add(lastTake);
            void compile(lastTake);
          }
        })
        .catch((e) => setError(String(e)));
  }, [
    view.recording?.active,
    view.recording?.paused,
    view.recording?.stopReason,
    view.recording?.interrupted,
    preferences.autoCompile,
    lastTake,
    compile,
  ]);
  useEffect(() => {
    if (!view.recording?.active) return;
    const timer = setInterval(
      () => setElapsed(recordRef.current?.timeMs() || 0),
      200,
    );
    return () => clearInterval(timer);
  }, [view.recording?.active]);
  useEffect(() => {
    if (compilation.state !== 'running' || !desktop) return;
    const timer = setInterval(
      () =>
        void desktop
          .toolStatus()
          .then((s) => setCompilation(s.compilation))
          .catch(() => {}),
      500,
    );
    return () => clearInterval(timer);
  }, [compilation.state, desktop]);
  useEffect(() => {
    if (!desktop || !session || preferences.host.connectionMode !== 'ngrok')
      return;
    let disposed = false;
    const timer = setInterval(() => {
      void desktop
        .toolStatus()
        .then((status) => {
          if (!disposed && status.tunnel.state === 'error')
            setError(status.tunnel.error);
        })
        .catch((e) => {
          if (!disposed) setError(String(e));
        });
    }, 3000);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [desktop, session, preferences.host.connectionMode]);
  useEffect(() => {
    const current = new Set<string>();
    if (session?.access.role === 'host')
      for (const peer of view.peers) {
        const type = peer.participant.exclusionRequested
          ? 'request'
          : peer.participant.recordingIssue
            ? 'issue'
            : peer.participant.recordingStalled
              ? 'stalled'
              : '';
        if (!type) continue;
        const key = peer.participant.id + ':' + type;
        current.add(key);
        if (!trackAlerts.current.has(key)) {
          setNotice(
            peer.participant.name +
              (type === 'request'
                ? ' requests recording exclusion'
                : type === 'stalled'
                  ? ' has no new recording packages arriving'
                  : ' has an interrupted recording track'),
          );
          notifyTone(preferences.notificationVolume ?? 0.35);
        }
      }
    trackAlerts.current = current;
  }, [view.peers, session, preferences.notificationVolume]);
  function setMicrophoneMuted(value: boolean) {
    microphoneRef.current?.setEnabled(!value);
    streamRef.current?.getAudioTracks().forEach((track) => {
      track.enabled = !value;
    });
    setMuted(value);
  }
  useEffect(() => {
    microphoneRef.current?.setEnabled(!effectiveMuted);
    streamRef.current?.getAudioTracks().forEach((track) => {
      track.enabled = !effectiveMuted;
    });
  }, [effectiveMuted, stream]);
  useEffect(() => {
    if (!reminderCooling) return;
    const timer = setTimeout(() => setReminderCooling(false), 10000);
    return () => clearTimeout(timer);
  }, [reminderCooling]);
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.type === 'keyup' && event.code === 'Space' && pttHeld.current) {
        pttHeld.current = false;
        setTalking(false);
        microphoneRef.current?.setEnabled(false);
        return;
      }
      if (
        !session ||
        document.querySelector('dialog[open]') ||
        (event.target instanceof HTMLElement &&
          (event.target.isContentEditable ||
            /INPUT|TEXTAREA|SELECT/.test(event.target.tagName)))
      )
        return;
      if (
        event.code === 'Space' &&
        preferences.pushToTalk &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        event.preventDefault();
        if (event.type === 'keydown' && !event.repeat) {
          pttHeld.current = true;
          setTalking(true);
          setMicrophoneMuted(false);
        } else if (event.type === 'keyup') {
          pttHeld.current = false;
          setTalking(false);
          microphoneRef.current?.setEnabled(false);
        }
        return;
      }
      if (
        event.type === 'keydown' &&
        !event.repeat &&
        event.altKey &&
        event.shiftKey
      ) {
        if (event.code === 'KeyM') {
          event.preventDefault();
          setMicrophoneMuted(!muted);
        }
        if (event.code === 'KeyD') {
          event.preventDefault();
          resumeListening();
          setDeafened((value) => !value);
        }
      }
    };
    const release = () => {
      if (pttHeld.current) {
        pttHeld.current = false;
        setTalking(false);
        microphoneRef.current?.setEnabled(false);
      }
    };
    window.addEventListener('keydown', handler);
    window.addEventListener('keyup', handler);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('keydown', handler);
      window.removeEventListener('keyup', handler);
      window.removeEventListener('blur', release);
    };
  }, [session, preferences.pushToTalk, muted]);
  useEffect(() => {
    if (!session) return;
    for (const peer of view.peers) {
      if (
        !knownPeers.current.has(peer.participant.id) &&
        session.access.role === 'host'
      ) {
        notifyTone(preferences.notificationVolume ?? 0.35);
        setNotice(
          `${peer.participant.name} ${peer.participant.admitted ? 'joined the studio' : 'is waiting to join'}`,
        );
      }
      knownPeers.current.set(peer.participant.id, peer.participant.name);
      if (knownPeers.current.size > 128)
        knownPeers.current.delete(knownPeers.current.keys().next().value!);
    }
  }, [view.peers, session, preferences.notificationVolume]);
  useEffect(() => {
    if (view.consentReminder) {
      notifyTone(preferences.notificationVolume ?? 0.35);
    }
  }, [view.consentReminder, preferences.notificationVolume]);
  useEffect(() => {
    const prevent = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    if (session || backups.count)
      window.addEventListener('beforeunload', prevent);
    return () => window.removeEventListener('beforeunload', prevent);
  }, [session, backups.count]);
  useEffect(() => {
    if (desktop && !invitation) return;
    let cancelled = false;
    const refresh = () =>
      void pendingPackageSummary()
        .then((value) => {
          if (!cancelled) setBackups(value);
        })
        .catch(() => {});
    refresh();
    const timer = setInterval(refresh, 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [desktop, invitation]);
  useEffect(
    () =>
      desktop?.onRequestLeave(() => {
        if (!session) {
          void desktop
            .stopHost()
            .then(() => window.close())
            .catch((e) => setError(String(e)));
          return;
        }
        setLeaveError('');
        setLeaveOpen(true);
      }),
    [desktop, session],
  );
  function ownRecordingStream() {
    const stream = streamRef.current;
    const raw = microphoneRef.current?.inputTrack;
    const video =
      sharingRef.current
        ?.getVideoTracks()
        .find((track) => track.readyState === 'live') ||
      stream?.getVideoTracks().find((track) => track.readyState === 'live');
    return new MediaStream([
      ...(preferences.recordingAudio === 'processed'
        ? stream?.getAudioTracks() || []
        : raw
          ? [raw]
          : stream?.getAudioTracks() || []),
      ...(video ? [video] : []),
    ]);
  }
  async function resumeCapture() {
    if (session?.access.role === 'host' && recordRef.current)
      await recordRef.current.endCaptureChange([
        { participantId: view.self, stream: ownRecordingStream() },
      ]);
    else await session?.endCaptureChange();
  }
  async function allowCaptureChange(label: string) {
    if (!view.recording?.active) return true;
    if (
      !(await ask(
        label,
        'Only your track may briefly pause while devices change. The host’s take and everyone else’s recording keep running.',
        'Change capture',
      ))
    )
      return false;
    return true;
  }
  async function beginCaptureChange() {
    if (!view.recording?.active) return;
    if (session?.access.role === 'host')
      await recordRef.current?.beginCaptureChange();
    else await session?.beginCaptureChange();
  }
  async function preview(
    kind: 'audio' | 'video' | 'both' = preferences.audioOnly ? 'audio' : 'both',
  ) {
    if (!(await allowCaptureChange('Change capture devices?'))) return;
    const version = ++captureVersion.current;
    setBusy(true);
    setError('');
    let input: MediaStream | undefined,
      microphone: MicrophoneEngine | undefined,
      captureContext: AudioContext | undefined;
    const wantAudio = kind !== 'video',
      wantVideo = kind !== 'audio';
    try {
      if (!navigator.mediaDevices?.getUserMedia)
        throw new Error('Trusted HTTPS is required to enable devices.');
      if (wantAudio) {
        captureContext = new AudioContext({
          sampleRate: 48000,
          latencyHint: 'interactive',
        });
        await captureContext.resume();
      }
      input = await navigator.mediaDevices.getUserMedia({
        audio: wantAudio
          ? {
              ...(preferences.microphoneId
                ? { deviceId: { ideal: preferences.microphoneId } }
                : {}),
              echoCancellation: preferences.echoCancellation,
              noiseSuppression:
                preferences.voice.enabled &&
                preferences.voice.denoise === 'browser',
              autoGainControl: preferences.autoGainControl,
              sampleRate: { ideal: 48000 },
              channelCount: { ideal: 1 },
            }
          : false,
        video: wantVideo
          ? {
              ...(preferences.cameraId
                ? { deviceId: { ideal: preferences.cameraId } }
                : {}),
              ...videoConstraints(preferences.video || defaultVideo),
            }
          : false,
      });
      if (version !== captureVersion.current)
        throw new Error('Capture request cancelled');
      if (wantAudio) {
        const { MicrophoneEngine } =
          await import('../../../packages/audio/src/engine');
        microphone = new MicrophoneEngine(
          input.getAudioTracks()[0],
          (status) => {
            setVoiceStatus(status);
            if (status.inputEnded) {
              setMuted(true);
              if (sessionRef.current?.access.role === 'guest')
                sessionRef.current.send({
                  v: 1,
                  type: 'consent',
                  allow: false,
                  cause: 'capture-error',
                });
              else if (
                recordRef.current &&
                ['armed', 'recording', 'paused'].includes(
                  recordRef.current.state,
                )
              )
                recordRef.current.captureFailed(
                  new Error(
                    'Host microphone disconnected; other tracks continue',
                  ),
                );
            }
          },
          captureContext,
        );
        await microphone.initialize(preferences.voice, {
          echoCancellation: preferences.echoCancellation,
          autoGainControl: preferences.autoGainControl,
        });
      }
      if (version !== captureVersion.current)
        throw new Error('Capture request cancelled');
      await beginCaptureChange();
      const previousTracks = streamRef.current?.getTracks() || [];
      const added = [
        ...(microphone?.stream.getAudioTracks() || []),
        ...input.getVideoTracks(),
      ];
      for (const track of added) await sessionRef.current?.replaceTrack(track);
      if (wantAudio) {
        await microphoneRef.current?.close();
        microphoneRef.current = microphone;
        setRawAudio(new MediaStream(input.getAudioTracks()));
        if (preferences.recordingAudio !== 'processed')
          sessionRef.current?.setRecordingAudio(input.getAudioTracks()[0]);
        setMuted(false);
      }
      previousTracks
        .filter((t) => added.some((next) => next.kind === t.kind))
        .forEach((t) => t.stop());
      const next = new MediaStream([
        ...previousTracks.filter(
          (t) => !added.some((next) => next.kind === t.kind),
        ),
        ...added,
      ]);
      streamRef.current = next;
      setStream(next);
      if (wantVideo) setCameraOff(false);
      setDevices(await navigator.mediaDevices.enumerateDevices());
      return true;
    } catch (e) {
      await microphone?.close();
      if (!microphone && captureContext) await captureContext.close();
      input?.getTracks().forEach((t) => t.stop());
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      await resumeCapture().catch((error) => setError(String(error)));
      setBusy(false);
    }
  }
  async function chooseFolder() {
    if (
      view.recording?.active &&
      !(await ask(
        'Choose a new recording folder?',
        'The current take will keep saving in its original folder. New takes use your newly selected folder; existing packages will not be moved.',
        'Choose folder',
      ))
    )
      return false;
    try {
      const info = await desktop!.chooseDestination();
      if (info) {
        setDestination(info.destination);
        setAvailableBytes(info.availableBytes);
        return true;
      }
    } catch (e) {
      setError(String(e));
    }
    return false;
  }
  async function joinGuest(kind: 'audio' | 'video' | 'both' | 'none') {
    if (busy || entering) return;
    setEntering(true);
    resumeListening();
    try {
      await microphoneRef.current?.close();
      microphoneRef.current = undefined;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = undefined;
      setStream(undefined);
      setRawAudio(undefined);
      setVoiceStatus(undefined);
      const enabled = kind === 'none' ? true : await preview(kind);
      await enter();
      if (!enabled)
        setNotice('Devices unavailable. You can enable them after joining.');
    } catch (error) {
      setError(String(error));
    } finally {
      setBusy(false);
      setEntering(false);
    }
  }
  async function enter() {
    resumeListening();
    const local = streamRef.current || new MediaStream();
    const name = preferences.name.trim() || fallbackName;
    if (!stream) {
      streamRef.current = local;
      setStream(local);
    }
    setPreferences((current) => ({ ...current, name }));
    setBusy(true);
    setEntering(true);
    setError('');
    try {
      let access: RoomAccess;
      if (invitation) {
        void navigator.storage?.persist?.().catch(() => false);
        access = invitation;
      } else if (desktop) {
        if (!destination && !(await chooseFolder())) return;
        access = await desktop.startHost(preferences.host);
        setNetwork(
          access.guestUrl?.startsWith('https:')
            ? 'HTTPS endpoint configured'
            : 'Local computer only',
        );
      } else {
        if (!communityHosting)
          throw new Error(
            'Use the desktop app to host, or open a guest invitation.',
          );
        const response = await fetch(new URL('/rooms', signalingUrl), {
          method: 'POST',
        });
        if (!response.ok)
          throw new Error(
            'Studio service unavailable (' + response.status + ')',
          );
        const data = await response.json();
        access = {
          id: data.id,
          token: data.hostToken,
          guestToken: data.guestToken,
          role: 'host',
        };
      }
      let ended = false;
      const next: Session = new Session(access, local, name, (nextView) => {
        if (sessionRef.current !== next) return;
        if (access.role === 'guest') {
          guestProgress.current = {
            sent: nextView.packagesSent || 0,
            total: nextView.packagesTotal || 0,
          };
          if (nextView.ended && !ended) {
            ended = true;
            captureVersion.current++;
            const microphone = microphoneRef.current;
            microphoneRef.current = undefined;
            void microphone?.close().catch(() => {});
            streamRef.current?.getTracks().forEach((track) => track.stop());
            sharingRef.current?.getTracks().forEach((track) => track.stop());
            streamRef.current = undefined;
            sharingRef.current = undefined;
            setStream(undefined);
            setRawAudio(undefined);
            setSharing(undefined);
            setVoiceStatus(undefined);
            setMuted(true);
            setCameraOff(true);
            setTalking(false);
            pttHeld.current = false;
            setParticipantsOpen(false);
            setSettingsOpen(false);
            setLeaveOpen(false);
          }
        }
        setView(nextView);
      });
      sessionRef.current = next;
      setSession(next);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
      setEntering(false);
    }
  }
  async function switchDevice(kind: 'audio' | 'video', id: string) {
    if (!(await allowCaptureChange('Change capture devices?'))) return;
    if (!stream) {
      await preview(kind);
      return;
    }
    const version = ++captureVersion.current;
    let next: MediaStream | undefined;
    try {
      next = await navigator.mediaDevices.getUserMedia(
        kind === 'audio'
          ? {
              audio: {
                ...(id ? { deviceId: { exact: id } } : {}),
                echoCancellation: preferences.echoCancellation,
                noiseSuppression:
                  preferences.voice.enabled &&
                  preferences.voice.denoise === 'browser',
                autoGainControl: preferences.autoGainControl,
                sampleRate: { ideal: 48000 },
                channelCount: { ideal: 1 },
              },
              video: false,
            }
          : {
              audio: false,
              video: {
                ...videoConstraints(preferences.video || defaultVideo),
                ...(id ? { deviceId: { exact: id } } : {}),
              },
            },
      );
      if (version !== captureVersion.current)
        throw new Error('Capture request cancelled');
      await beginCaptureChange();
      const track = next.getTracks()[0];
      track.enabled = kind === 'audio' ? !muted : !cameraOff;
      if (kind === 'audio' && microphoneRef.current) {
        const microphone = microphoneRef.current;
        await microphone.replaceInput(track);
        await microphone.configure(preferences.voice, {
          echoCancellation: preferences.echoCancellation,
          autoGainControl: preferences.autoGainControl,
        });
        setRawAudio(new MediaStream([track]));
        if (preferences.recordingAudio !== 'processed')
          sessionRef.current?.setRecordingAudio(track);
        setDevices(await navigator.mediaDevices.enumerateDevices());
        setPreferences((current) => ({ ...current, microphoneId: id }));
        return;
      }
      const old =
        kind === 'audio' ? stream.getAudioTracks() : stream.getVideoTracks();
      await session?.replaceTrack(track);
      old.forEach((t) => t.stop());
      const updated = new MediaStream([
        ...stream.getTracks().filter((t) => t.kind !== kind),
        track,
      ]);
      streamRef.current = updated;
      setStream(updated);
      setPreferences((current) => ({
        ...current,
        [kind === 'audio' ? 'microphoneId' : 'cameraId']: id,
      }));
    } catch (e) {
      next?.getTracks().forEach((t) => t.stop());
      setError(String(e));
    } finally {
      await resumeCapture().catch((error) => setError(String(error)));
    }
  }
  async function copyInvite() {
    if (!session) return;
    setCopied(false);
    const url = new URL(session.access.guestUrl || location.href);
    url.hash = new URLSearchParams({
      room: session.access.id,
      invite: session.access.guestToken!,
      signal:
        session.access.guestUrl || session.access.endpoint || signalingUrl,
    }).toString();
    setInviteText(url.href);
    setInviteOpen(true);
    try {
      await navigator.clipboard.writeText(url.href);
      setCopied(true);
    } catch {
      setNotice('Copy the invitation below.');
    }
  }
  async function startRecording() {
    if (!desktop || !session || !stream) return;

    setBusy(true);
    setError('');
    try {
      const peers = view.peers.filter(
        (p) =>
          p.participant.admitted &&
          p.participant.connected !== false &&
          p.participant.consent &&
          !p.participant.recordingExempt &&
          !p.participant.recordingIssue,
      );
      const { IncomingRecorder } =
        await import('../../../packages/recording/src/incoming');
      const take = await desktop.beginRecording(
        preferences.title || 'Untitled session',
        [
          { id: view.self, name: preferences.name },
          ...peers.map((p) => ({
            id: p.participant.id,
            name: p.participant.name,
          })),
        ],
      );
      setLastTake(take.id);
      setTakeDirectory(take.directory);
      const own = new MediaStream([
        ...(preferences.recordingAudio === 'processed'
          ? stream.getAudioTracks()
          : rawAudio?.getAudioTracks() || stream.getAudioTracks()),
        ...(sharing ? sharing.getVideoTracks() : stream.getVideoTracks()),
      ]);
      recordRef.current = new IncomingRecorder(
        desktop,
        take.id,
        [{ participantId: view.self, stream: own }],
        (s) => {
          setRecordStatus({ ...s, error: s.error });
          if (s.error) setError(s.error);
        },
        (e) => {
          setError(e.message);
        },
        preferences.video || defaultVideo,
      );
      setRecordStatus({
        state: 'Starting',
        bytes: 0,
        segments: 0,
        error: undefined,
      });
      setElapsed(0);
      session.send({ v: 1, type: 'recording', active: true });
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function leave(skipGuestDrain = false) {
    if (leaveBusy) return;
    captureVersion.current++;
    setMicrophoneMuted(true);
    streamRef.current
      ?.getVideoTracks()
      .forEach((track) => (track.enabled = false));
    session?.silenceCapture();
    setLeaveBusy(true);
    setLeaveError('');
    setError('');
    try {
      if (
        recordRef.current &&
        ['armed', 'recording', 'paused', 'error', 'finalizing'].includes(
          recordRef.current.state,
        )
      ) {
        session?.send({ v: 1, type: 'recording', active: false });
        await recordRef.current.stop();
        if (
          desktop &&
          preferences.autoCompile !== 'never' &&
          lastTake &&
          !autoCompiled.current.has(lastTake)
        ) {
          autoCompiled.current.add(lastTake);
          void compile(lastTake);
        }
      }
      if (session?.access.role === 'guest')
        await session.prepareLeave(skipGuestDrain || !!view.uploadUnavailable);
      if (session?.access.role === 'host' && desktop) await desktop.stopHost();
      session?.close();
      sessionRef.current = undefined;
      await microphoneRef.current?.close();
      microphoneRef.current = undefined;
      setVoiceStatus(undefined);
      setRawAudio(undefined);
      stream?.getTracks().forEach((t) => t.stop());
      sharing?.getTracks().forEach((t) => t.stop());
      sharingRef.current = undefined;
      streamRef.current = undefined;
      setStream(undefined);
      setSharing(undefined);
      setSession(undefined);
      setTalking(false);
      pttHeld.current = false;
      setLeaveOpen(false);
      knownPeers.current.clear();
      setView(emptyView);
      recordRef.current = undefined;
      setInviteOpen(false);
      if (desktop) setInvitation(undefined);
    } catch (e) {
      setError(String(e));
      setLeaveError(String(e));
      if (session?.access.role === 'guest') void exportGuestBackup(true);
    } finally {
      setLeaveBusy(false);
    }
  }
  async function screenShare() {
    if (!session || !stream) return;
    if (!(await allowCaptureChange('Change screen sharing?'))) return;
    try {
      if (sharingRef.current) {
        await beginCaptureChange();
        sharingRef.current.getTracks().forEach((track) => track.stop());
        sharingRef.current = undefined;
        setSharing(undefined);
        const camera = streamRef.current
          ?.getVideoTracks()
          .find((track) => track.readyState === 'live');
        if (camera) await session.replaceTrack(camera);
        return;
      }
      const screen = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      await beginCaptureChange();
      const track = screen.getVideoTracks()[0];
      track.onended = () => {
        void (async () => {
          if (session.access.role === 'host')
            await recordRef.current?.beginCaptureChange();
          else await session.beginCaptureChange();
          sharingRef.current = undefined;
          setSharing(undefined);
          const camera = streamRef.current
            ?.getVideoTracks()
            .find((track) => track.readyState === 'live');
          if (camera) await session.replaceTrack(camera);
          await resumeCapture();
        })().catch((error) => setError(String(error)));
      };
      await session.replaceTrack(track);
      sharingRef.current = screen;
      setSharing(screen);
    } catch (error) {
      setError(String(error));
    } finally {
      await resumeCapture().catch((error) => setError(String(error)));
    }
  }
  async function probe() {
    try {
      const result = await desktop!.probeEndpoint(
        session!.access.guestUrl || session!.access.endpoint!,
        session!.access.id,
      );
      setNetwork(result.message);
      setNotice(
        result.httpReachable && result.webSocketReachable
          ? 'HTTP and WebSocket checks succeeded. External reachability remains unverified.'
          : result.message,
      );
    } catch (e) {
      setError(String(e));
    }
  }
  function useInvitation() {
    try {
      const url = new URL(joinLink);
      const params = new URLSearchParams(url.hash.slice(1));
      const id = params.get('room'),
        token = params.get('invite'),
        endpoint = new URL(params.get('signal') || url.origin);
      if (
        (endpoint.protocol !== 'https:' &&
          !(
            endpoint.protocol === 'http:' &&
            ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)
          )) ||
        endpoint.username ||
        endpoint.password ||
        endpoint.pathname !== '/' ||
        !id ||
        !token ||
        !/^[a-f0-9-]{36}$/.test(id) ||
        !/^[a-f0-9]{64}$/.test(token)
      )
        throw new Error('Invalid studio invitation');
      setInvitation({ id, token, role: 'guest', endpoint: endpoint.origin });
      setJoinMode(false);
    } catch (e) {
      setError(String(e));
    }
  }
  const nativeHost = desktop && session?.access.role === 'host';
  const active = !!view.recording?.active;
  const paused = !!view.recording?.paused;
  const admitted = view.peers.filter((p) => p.participant.admitted);
  const ready = view.status === 'In studio';
  const previewStream = useMemo(
    () =>
      sharing
        ? new MediaStream([
            ...(stream?.getAudioTracks() || []),
            ...sharing.getVideoTracks(),
          ])
        : stream,
    [sharing, stream],
  );
  const guest = session?.access.role === 'guest';
  const guestEnded = guest && !!view.ended;
  const guestTransfer =
    (guest && (active || (view.packagesTotal || 0) > 0 || backups.count > 0)) ||
    (!session && invitation && backups.count > 0) ? (
      <GuestTransfer
        sent={guest ? view.packagesSent || 0 : guestProgress.current.sent}
        total={guest ? view.packagesTotal || 0 : guestProgress.current.total}
        recording={guest && active}
        recoverable={!session || !!view.uploadUnavailable || !!view.ended}
        pending={backups.count}
        exporting={backupExporting}
        shareable={backupShareable}
        message={view.recordingUpload}
        onDownload={() => void exportGuestBackup()}
        onShare={shareGuestBackup}
        onRetry={
          guest && view.recordingIssue && !guestEnded
            ? () => session?.send({ v: 1, type: 'recording-source-ready' })
            : undefined
        }
      />
    ) : null;
  if (invitation && !session)
    return (
      <main className="guest-entry">
        <div className="guest-entry-card" aria-busy={entering}>
          <label className="guest-entry-name">
            Join as
            <input
              aria-label="Join as"
              maxLength={60}
              value={preferences.name}
              placeholder={fallbackName}
              onChange={(e) =>
                setPreferences((p) => ({ ...p, name: e.target.value }))
              }
              disabled={entering}
              autoComplete="nickname"
            />
            <small>You can change your name later.</small>
          </label>
          <div className="guest-entry-actions">
            <button
              className="primary"
              disabled={!hydrated || busy || entering}
              onClick={() => void joinGuest('both')}
            >
              <ArrowUpRight size={20} /> Join studio
            </button>
            <button
              className="join-link"
              disabled={!hydrated || busy || entering}
              onClick={() => void joinGuest('audio')}
            >
              Join without video
            </button>
            <button
              className="join-link"
              disabled={!hydrated || busy || entering}
              onClick={() => void joinGuest('video')}
            >
              Join without mic
            </button>
            <button
              className="join-link"
              disabled={!hydrated || busy || entering}
              onClick={() => void joinGuest('none')}
            >
              Join without mic and video
            </button>
          </div>
          <p>
            By choosing a join option, you agree that the host may record and
            livestream your audio and video during this studio session. You can
            ask the host to exclude you from recording, or leave at any time.
          </p>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
        </div>
        {guestTransfer}
      </main>
    );
  return (
    <main
      className={`studio-app ${session?.access.role === 'guest' ? 'guest-meeting' : ''} ${invitation && !session ? 'guest-prejoin' : ''} ${participantsOpen ? 'participants-open' : ''}`}
    >
      {confirmation}
      {backups.count > 0 && !guest && !invitation && (
        <div className="compile-strip" role="status">
          {backups.count} recording packages pending on this device ·{' '}
          {(backups.bytes / 1e9).toFixed(2)} GB of{' '}
          {(guestBackupLimitBytes() / 1e9).toFixed(2)} GB usable backup space.
          <button
            disabled={backupExporting}
            onClick={() => void exportGuestBackup()}
          >
            {backupExporting ? 'Preparing ZIP…' : 'Download backup ZIP'}
          </button>
          {backupShareable && (
            <button onClick={shareGuestBackup}>Share exported ZIP</button>
          )}
        </div>
      )}
      <header className="app-header">
        <a
          className="brand"
          href={session ? undefined : import.meta.env.BASE_URL}
        >
          <span className="brand-mark">
            <Radio size={20} />
          </span>
          {product.name}
        </a>
        <div className="header-center">
          {session ? (
            <>
              <span className={`live-dot ${active && !paused ? 'red' : ''}`} />
              <span>{preferences.title || 'Studio'}</span>
              {active && (
                <span
                  className={`recording-chip ${paused ? 'paused' : ''}`}
                  role="status"
                >
                  {paused ? 'PAUSED' : 'RECORDING · RETAINED BY HOST'}
                  {nativeHost && <b>{clock(elapsed)}</b>}
                </span>
              )}
            </>
          ) : null}
        </div>
        <div className="header-actions">
          {session?.access.role === 'guest' && !guestEnded && (
            <IconButton
              label="Participants"
              aria-expanded={participantsOpen}
              className={participantsOpen ? 'selected' : ''}
              onClick={() => setParticipantsOpen(!participantsOpen)}
            >
              <Users size={20} />
            </IconButton>
          )}
          {session?.access.role === 'host' && (
            <button className="invite-button" onClick={() => void copyInvite()}>
              <UserPlus size={16} /> Invite
            </button>
          )}
          {guest && view.obsActive && !guestEnded && (
            <span
              className="guest-live-indicator"
              role="status"
              aria-label="OBS output is enabled"
              title="The host may record or livestream this session through OBS"
            >
              <MonitorPlay size={18} />
              <span className="live-dot red" />
            </span>
          )}
          {nativeHost && (
            <IconButton
              label="OBS director"
              className={view.obsActive ? 'obs-active' : ''}
              onClick={() => setObsOpen(true)}
            >
              <MonitorPlay size={19} />
              {view.obsActive && (
                <span
                  className="obs-active-dot"
                  role="status"
                  aria-label="OBS output active"
                />
              )}
            </IconButton>
          )}
          <IconButton label="Settings" onClick={() => setSettingsOpen(true)}>
            <Settings2 size={19} />
          </IconButton>
        </div>
      </header>
      {(error || (!guestEnded && view.error) || initialInvite.error) && (
        <div className="alert-bar" role="alert">
          <span>{error || view.error || initialInvite.error}</span>
          <IconButton label="Dismiss error" onClick={() => setError('')}>
            <X size={16} />
          </IconButton>
        </div>
      )}
      {(voiceStatus?.warning || voiceStatus?.suspended) && (
        <div className="alert-bar" role="alert">
          {voiceStatus.suspended
            ? 'Microphone audio is suspended. Resume audio before continuing.'
            : voiceStatus.warning}
          {voiceStatus.suspended && (
            <button
              className="secondary"
              onClick={() =>
                void microphoneRef.current?.context
                  .resume()
                  .catch((e) => setError(String(e)))
              }
            >
              Resume audio
            </button>
          )}
        </div>
      )}
      {notice && (
        <div className="toast" role="status">
          {notice}
          <IconButton label="Dismiss notice" onClick={() => setNotice('')}>
            <X size={14} />
          </IconButton>
        </div>
      )}
      {compilation.state === 'running' && (
        <div
          className={`toast compilation-toast ${notice ? 'above-notice' : ''}`}
          role="status"
        >
          <span>Compiling</span>
          <span
            className="compile-progress"
            role="progressbar"
            aria-label="Compilation progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round((compilation.progress || 0) * 100)}
            title={compilation.message}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle className="progress-track" cx="12" cy="12" r="9" />
              <circle
                className="progress-fill"
                cx="12"
                cy="12"
                r="9"
                pathLength="100"
                strokeDasharray={`${(compilation.progress || 0) * 100} 100`}
              />
            </svg>
          </span>
          <IconButton
            label="Cancel compilation"
            onClick={() => void desktop?.cancelCompile()}
          >
            <X size={14} />
          </IconButton>
        </div>
      )}
      <div className={`workspace ${!session ? 'lobby' : ''}`}>
        <section className="stage">
          {!guestEnded && (
            <div className="stage-heading">
              <div>
                <h1>{session ? 'Studio' : 'Preview'}</h1>
              </div>
              <span className="status-pill">
                <span
                  className={`live-dot ${view.status === 'In studio' ? 'green' : ''}`}
                />
                {view.status === 'Preflight' ? 'Preflight' : view.status}
              </span>
            </div>
          )}
          {guestEnded ? (
            <div className="guest-ended-card">
              <LogOut size={30} />
              <h1>{view.status}</h1>
              <p>
                {view.error || 'You are no longer connected to this studio.'}
              </p>
              {backups.count > 0 && (
                <p>
                  Your unsent recording packages are safe on this device.
                  Download the ZIP using the recovery button below.
                </p>
              )}
            </div>
          ) : (
            <div className="grid">
              <Tile
                stream={previewStream}
                name={preferences.name || fallbackName}
                local
                status={microphoneOff ? 'Microphone off' : 'Devices ready'}
              />
              {admitted
                .filter(() =>
                  ['In studio', 'Reconnecting'].includes(view.status),
                )
                .map((p) => (
                  <Tile
                    key={p.participant.id}
                    stream={p.stream}
                    name={p.participant.name}
                    status={
                      p.state === 'connected'
                        ? p.stats?.route === 'relayed'
                          ? 'Connected · TURN'
                          : 'Connected · direct'
                        : p.state
                    }
                    stats={p.stats}
                    volume={deafened ? 0 : (volumes[p.participant.id] ?? 1)}
                    onVolume={(value) =>
                      setVolumes({ ...volumes, [p.participant.id]: value })
                    }
                    speakerId={preferences.speakerId}
                  />
                ))}
            </div>
          )}
          {(stream || session) && !guestEnded && (
            <div className="control-dock">
              <div className="call-controls">
                {session && (
                  <IconButton
                    label={deafened ? 'Undeafen' : 'Deafen'}
                    aria-pressed={deafened}
                    onClick={() => {
                      resumeListening();
                      setDeafened(!deafened);
                    }}
                  >
                    {deafened ? (
                      <HeadphoneOff size={21} />
                    ) : (
                      <Headphones size={21} />
                    )}
                  </IconButton>
                )}
                <IconButton
                  label={
                    !microphoneAvailable
                      ? 'Enable microphone'
                      : microphoneOff
                        ? 'Unmute microphone'
                        : 'Mute microphone'
                  }
                  className={microphoneOff ? 'off' : ''}
                  aria-pressed={microphoneOff}
                  onClick={() => {
                    if (!microphoneAvailable) {
                      void preview('audio');
                      return;
                    }
                    setMicrophoneMuted(!microphoneOff);
                  }}
                >
                  {microphoneOff ? <MicOff size={21} /> : <Mic size={21} />}
                </IconButton>
                {(!preferences.audioOnly || session) && (
                  <IconButton
                    label={
                      !media.hasVideo
                        ? 'Enable camera'
                        : videoOff
                          ? 'Turn camera on'
                          : 'Turn camera off'
                    }
                    className={videoOff ? 'off' : ''}
                    aria-pressed={videoOff}
                    onClick={() => {
                      if (!media.hasVideo) {
                        void preview('video');
                        return;
                      }
                      stream
                        ?.getVideoTracks()
                        .forEach((t) => (t.enabled = videoOff));
                      session?.setRecordingVideoEnabled(videoOff);
                      recordRef.current?.setVideoEnabled(videoOff);
                      setCameraOff(!videoOff);
                    }}
                  >
                    {videoOff ? <VideoOff size={21} /> : <Video size={21} />}
                  </IconButton>
                )}
                {guest && (
                  <IconButton
                    label={
                      view.selfExempt
                        ? 'Recording exclusion approved'
                        : view.exclusionRequested
                          ? 'Exclusion requested'
                          : 'Request recording exclusion'
                    }
                    className={view.selfExempt ? 'selected' : ''}
                    aria-pressed={!!view.selfExempt}
                    disabled={!!view.selfExempt || !!view.exclusionRequested}
                    onClick={() =>
                      session.send({
                        v: 1,
                        type: 'request-recording-exclusion',
                      })
                    }
                  >
                    <CircleSlash2 size={21} />
                  </IconButton>
                )}
                {!guest && (
                  <IconButton
                    label="Device settings"
                    onClick={() => setSettingsOpen(true)}
                  >
                    <Settings2 size={20} />
                  </IconButton>
                )}
                {session &&
                  typeof navigator.mediaDevices?.getDisplayMedia ===
                    'function' && (
                    <IconButton
                      label={sharing ? 'Stop screen sharing' : 'Share screen'}
                      disabled={busy}
                      className={sharing ? 'selected' : ''}
                      onClick={() => void screenShare()}
                    >
                      <MonitorUp size={20} />
                    </IconButton>
                  )}
              </div>
              {session && (
                <IconButton
                  label="Leave studio"
                  className="leave"
                  onClick={() => {
                    setLeaveError('');
                    setLeaveOpen(true);
                  }}
                >
                  <LogOut size={20} />
                </IconButton>
              )}
            </div>
          )}
          {nativeHost && (
            <div className="recording-deck">
              <div className="recording-summary">
                <span
                  className={`record-light ${active ? (paused ? 'paused' : 'on') : ''}`}
                />
                <div>
                  <strong>
                    {active
                      ? paused
                        ? 'Recording paused'
                        : 'Recording in progress'
                      : [
                            'Saved to the host folder',
                            'Saved with track warnings',
                          ].includes(recordStatus.state)
                        ? recordStatus.state === 'Saved with track warnings'
                          ? 'Take saved · track warnings'
                          : 'Take saved'
                        : recordStatus.state ===
                            'Recording incomplete; recover persisted segments'
                          ? 'Take incomplete · saved packages preserved'
                          : recordStatus.state === 'Saving failed; retry'
                            ? 'Saving failed · retry available'
                            : recordStatus.state === 'Finalizing'
                              ? 'Finalizing packages'
                              : 'Ready to record'}
                  </strong>
                  <small>
                    {active
                      ? `${clock(elapsed)} · ${(recordStatus.bytes / 1024 ** 2).toFixed(1)} MiB saved`
                      : recordStatus.segments
                        ? `${recordStatus.segments} packages · ${(recordStatus.bytes / 1024 ** 2).toFixed(1)} MiB saved`
                        : ready
                          ? 'Everyone is ready'
                          : 'Waiting for connected guests and consent'}
                  </small>
                </div>
              </div>
              <div className="recording-buttons">
                {recordStatus.state === 'Saving failed; retry' && (
                  <button
                    onClick={() =>
                      void recordRef.current
                        ?.stop()
                        .catch((error) => setError(String(error)))
                    }
                  >
                    Retry saving take
                  </button>
                )}
                <IconButton
                  label="Start recording"
                  className="record-button"
                  disabled={
                    busy ||
                    active ||
                    !ready ||
                    recordStatus.state === 'Finalizing' ||
                    recordStatus.state === 'Saving failed; retry'
                  }
                  onClick={() => void startRecording()}
                >
                  <Circle size={23} fill="currentColor" />
                </IconButton>
                <IconButton
                  label={paused ? 'Resume recording' : 'Pause recording'}
                  disabled={!active}
                  onClick={() =>
                    session.send({
                      v: 1,
                      type: 'recording',
                      active: true,
                      paused: !paused,
                    })
                  }
                >
                  {paused ? <Play size={20} /> : <Pause size={20} />}
                </IconButton>
                <IconButton
                  label="Stop recording"
                  disabled={!active}
                  onClick={() =>
                    session.send({ v: 1, type: 'recording', active: false })
                  }
                >
                  <Square size={19} fill="currentColor" />
                </IconButton>
                <span className="control-divider" />
                <IconButton
                  label="Add marker"
                  disabled={!active}
                  onClick={() =>
                    void recordRef.current
                      ?.marker('Marker ' + clock(elapsed))
                      .then(() => setNotice('Marker added'))
                      .catch((e) => setError(String(e)))
                  }
                >
                  <Bookmark size={20} />
                </IconButton>
                {preferences.autoCompile === 'never' && lastTake && !active && (
                  <IconButton
                    label="Compile recordings"
                    disabled={compilation.state === 'running'}
                    onClick={() => void compile(lastTake)}
                  >
                    {compilation.state === 'running' ? (
                      <LoaderCircle className="spin" size={20} />
                    ) : (
                      <HardDrive size={20} />
                    )}
                  </IconButton>
                )}
              </div>
            </div>
          )}
        </section>
        {participantsOpen && session?.access.role === 'guest' && (
          <button
            className="participants-backdrop"
            aria-label="Close participants panel"
            onClick={() => setParticipantsOpen(false)}
          />
        )}
        <aside
          className="sidebar"
          aria-label={
            session?.access.role === 'guest'
              ? 'Participants panel'
              : 'Studio setup'
          }
        >
          {session?.access.role === 'guest' && (
            <div className="guest-panel-heading">
              <h2>People</h2>
              <IconButton
                label="Close participants"
                onClick={() => setParticipantsOpen(false)}
              >
                <X size={20} />
              </IconButton>
            </div>
          )}
          {!session ? (
            <>
              <h2>{invitation ? 'Join studio' : 'Studio setup'}</h2>
              {desktop && !invitation && (
                <div className="segmented">
                  <button
                    className={!joinMode ? 'selected' : ''}
                    onClick={() => setJoinMode(false)}
                  >
                    Host a studio
                  </button>
                  <button
                    className={joinMode ? 'selected' : ''}
                    onClick={() => setJoinMode(true)}
                  >
                    Join a studio
                  </button>
                </div>
              )}
              {joinMode ? (
                <>
                  <label>
                    Studio invitation URL
                    <input
                      type="url"
                      placeholder="Paste your invitation"
                      value={joinLink}
                      onChange={(e) => setJoinLink(e.target.value)}
                    />
                  </label>
                  <button className="primary" onClick={useInvitation}>
                    Use invitation
                  </button>
                </>
              ) : (
                <>
                  <label>
                    Display name
                    <input
                      disabled={!hydrated}
                      autoComplete="nickname"
                      maxLength={60}
                      placeholder={fallbackName}
                      value={preferences.name}
                      onChange={(e) =>
                        setPreferences({ ...preferences, name: e.target.value })
                      }
                    />
                  </label>
                  {desktop && !invitation && (
                    <label>
                      Session title
                      <input
                        maxLength={120}
                        value={preferences.title}
                        onChange={(e) =>
                          setPreferences({
                            ...preferences,
                            title: e.target.value,
                          })
                        }
                      />
                    </label>
                  )}
                  <label className="switch-row">
                    Audio only
                    <input
                      type="checkbox"
                      checked={preferences.audioOnly}
                      onChange={(e) =>
                        setPreferences({
                          ...preferences,
                          audioOnly: e.target.checked,
                        })
                      }
                    />
                  </label>
                  <button
                    className={`device-enable ${media.audio || media.video ? 'configured' : ''}`}
                    disabled={busy}
                    onClick={() => void preview()}
                  >
                    {stream ? <Check size={18} /> : <Video size={18} />}
                    <span>
                      {media.audio || media.video
                        ? 'Configure devices'
                        : 'Enable microphone & camera'}
                    </span>
                  </button>
                  {desktop && !invitation && (
                    <button
                      className="destination-row"
                      disabled={busy}
                      onClick={() => void chooseFolder()}
                    >
                      <FolderOpen size={18} />
                      <span>
                        {destination
                          ? destination.split(/[\\/]/).at(-1)
                          : 'Choose recording folder'}
                      </span>
                      <MoreHorizontal size={16} />
                    </button>
                  )}
                  <button
                    className="primary join-button"
                    disabled={
                      !hydrated ||
                      busy ||
                      (!invitation && !desktop && !communityHosting)
                    }
                    onClick={() => void enter()}
                  >
                    {entering ? (
                      <>
                        <LoaderCircle className="spin" size={18} /> Opening
                        studio…
                      </>
                    ) : (
                      <>
                        {invitation ? 'Join studio' : 'Create studio'}
                        <ArrowUpRight size={18} />
                      </>
                    )}
                  </button>
                  {!desktop && !communityHosting && !invitation && (
                    <p className="muted">
                      Open an invitation to join. Hosting requires the desktop
                      app.
                    </p>
                  )}
                  <button
                    className="link-button settings-link"
                    onClick={() => setSettingsOpen(true)}
                  >
                    <Settings2 size={15} /> Devices & studio settings
                  </button>
                </>
              )}
            </>
          ) : (
            <>
              <label>
                Display name
                <input
                  maxLength={60}
                  value={preferences.name}
                  placeholder={fallbackName}
                  onChange={(e) =>
                    setPreferences({ ...preferences, name: e.target.value })
                  }
                  onBlur={() => {
                    const name = preferences.name.trim() || fallbackName;
                    setPreferences({ ...preferences, name });
                    session.send({ v: 1, type: 'rename', name });
                  }}
                />
              </label>
              {session.access.role === 'host' && (
                <>
                  <label className="switch-row">
                    Auto-admit guests
                    <input
                      type="checkbox"
                      checked={!!view.autoAdmit}
                      onChange={(e) => {
                        const enabled = e.target.checked;
                        setPreferences({ ...preferences, autoAdmit: enabled });
                        session.send({ v: 1, type: 'auto-admit', enabled });
                      }}
                    />
                  </label>
                  {view.peers.some((peer) => !peer.participant.admitted) && (
                    <div className="waiting-badge" role="status">
                      {
                        view.peers.filter((peer) => !peer.participant.admitted)
                          .length
                      }{' '}
                      waiting to join
                    </div>
                  )}
                  {view.peers.some((peer) => !peer.participant.consent) && (
                    <button
                      disabled={reminderCooling}
                      onClick={() => {
                        session.send({ v: 1, type: 'remind-consent' });
                        setReminderCooling(true);
                      }}
                    >
                      <Bell size={15} /> Request recording consent
                    </button>
                  )}
                </>
              )}
              <div className="sidebar-heading">
                <h2>
                  <Users size={18} /> Participants{' '}
                  <span>{view.peers.length + 1}</span>
                </h2>
                {session.access.role === 'host' && (
                  <IconButton
                    label={view.locked ? 'Unlock room' : 'Lock room'}
                    aria-pressed={view.locked}
                    onClick={() =>
                      session.send({ v: 1, type: 'lock', locked: !view.locked })
                    }
                  >
                    {view.locked ? (
                      <LockKeyhole size={17} />
                    ) : (
                      <Unlock size={17} />
                    )}
                  </IconButton>
                )}
              </div>
              <div className="participant">
                <span className="avatar">
                  {preferences.name[0]?.toUpperCase()}
                </span>
                <div>
                  <strong>{preferences.name}</strong>
                  <small>
                    {session.access.role === 'host' ? 'Host · You' : 'You'}
                  </small>
                </div>
                <span className="participant-status">
                  {microphoneOff ? <MicOff size={14} /> : <Mic size={14} />}
                </span>
              </div>
              {view.peers.map((p) => (
                <div className="participant" key={p.participant.id}>
                  <span className="avatar">
                    {p.participant.name[0]?.toUpperCase()}
                  </span>
                  <div>
                    <strong>{p.participant.name}</strong>
                    <small>
                      {p.participant.exclusionRequested
                        ? 'Requests recording exclusion'
                        : p.participant.recordingIssue
                          ? 'Recording track interrupted'
                          : p.participant.recordingStalled
                            ? 'Recording uploads delayed'
                            : p.participant.recordingExempt
                              ? 'Recording excluded by host'
                              : !p.participant.admitted
                                ? 'Waiting for admission'
                                : p.participant.consent === false
                                  ? 'Consent needed'
                                  : p.state}
                    </small>
                  </div>
                  {session.access.role === 'host' && (
                    <div className="participant-actions">
                      {p.participant.exclusionRequested && (
                        <>
                          <button
                            aria-label={`Approve recording exclusion for ${p.participant.name}`}
                            onClick={() =>
                              session.send({
                                v: 1,
                                type: 'recording-exclusion',
                                peer: p.participant.id,
                                allow: true,
                              })
                            }
                          >
                            Approve exclusion
                          </button>
                          <IconButton
                            label={`Decline recording exclusion for ${p.participant.name}`}
                            onClick={() =>
                              session.send({
                                v: 1,
                                type: 'recording-exclusion',
                                peer: p.participant.id,
                                allow: false,
                              })
                            }
                          >
                            <X size={16} />
                          </IconButton>
                        </>
                      )}
                      {p.participant.recordingExempt && (
                        <button
                          onClick={() =>
                            session.send({
                              v: 1,
                              type: 'recording-exclusion',
                              peer: p.participant.id,
                              allow: false,
                            })
                          }
                        >
                          Require recording
                        </button>
                      )}

                      {!p.participant.admitted && (
                        <IconButton
                          label="Admit"
                          disabled={
                            active &&
                            !p.participant.consent &&
                            !p.participant.recordingExempt
                          }
                          onClick={() =>
                            session.send({
                              v: 1,
                              type: 'admit',
                              peer: p.participant.id,
                            })
                          }
                        >
                          <Check size={17} />
                        </IconButton>
                      )}
                      {!p.participant.consent && (
                        <IconButton
                          label={`Remind ${p.participant.name} about consent`}
                          onClick={() =>
                            session.send({
                              v: 1,
                              type: 'remind-consent',
                              peer: p.participant.id,
                            })
                          }
                        >
                          <Bell size={16} />
                        </IconButton>
                      )}
                      <IconButton
                        label={`Remove ${p.participant.name}`}
                        onClick={() =>
                          session.send({
                            v: 1,
                            type: 'remove',
                            peer: p.participant.id,
                          })
                        }
                      >
                        <UserX size={16} />
                      </IconButton>
                    </div>
                  )}
                </div>
              ))}
              {session.access.role === 'host' && (
                <button className="add-guest" onClick={() => void copyInvite()}>
                  <UserPlus size={17} /> Invite a guest
                </button>
              )}
              {inviteOpen && (
                <div className="invite-panel">
                  <div className="panel-title">
                    <strong>Guest invitation</strong>
                    <IconButton
                      label="Close invitation"
                      onClick={() => setInviteOpen(false)}
                    >
                      <X size={14} />
                    </IconButton>
                  </div>
                  <textarea
                    readOnly
                    aria-label="Guest invitation"
                    value={inviteText}
                    onFocus={(e) => e.target.select()}
                  />
                  <button onClick={() => void copyInvite()}>
                    {copied ? <Check size={15} /> : <Copy size={15} />}{' '}
                    {copied ? 'Copied' : 'Copy guest invitation'}
                  </button>
                </div>
              )}
              {view.activity?.length ? (
                <details className="session-activity">
                  <summary>Session activity</summary>
                  <ol>
                    {view.activity.slice(-15).map((event, i) => (
                      <li key={i}>{event}</li>
                    ))}
                  </ol>
                </details>
              ) : null}
              {nativeHost && (
                <div className="session-details">
                  <span className="eyebrow">SESSION</span>
                  <div>
                    <HardDrive size={15} />
                    <span>
                      {destination.split(/[\\/]/).at(-1) || 'Recording folder'}
                    </span>
                    <IconButton
                      label="Open recording folder"
                      onClick={() => void desktop.openFolder()}
                    >
                      <FolderOpen size={16} />
                    </IconButton>
                  </div>
                  <div>
                    <Link size={15} />
                    <span title={network}>
                      {session.access.guestUrl?.startsWith('https:')
                        ? 'HTTPS invitation'
                        : 'Local invitation'}
                    </span>
                    <IconButton
                      label="Check configured endpoint"
                      onClick={() => void probe()}
                    >
                      <Radio size={16} />
                    </IconButton>
                  </div>
                  <p className="compact-note">
                    Local source tracks · Host storage
                  </p>
                </div>
              )}
            </>
          )}
        </aside>
      </div>
      {guestTransfer}
      <footer className="app-footer">
        <span>
          {product.name}
          {appVersion ? ` ${appVersion}` : ''}
        </span>
      </footer>
      {session && leaveOpen && (
        <ConfirmLeave
          host={session.access.role === 'host'}
          recording={!!view.recording?.active}
          pending={view.pendingPackages || 0}
          offline={guest && !!view.uploadUnavailable}
          busy={leaveBusy}
          error={leaveError}
          onCancel={() => setLeaveOpen(false)}
          onConfirm={() => void leave()}
          onBackupLeave={
            session?.access.role === 'guest'
              ? () => {
                  void (async () => {
                    if (
                      !(await ask(
                        'Leave with pending uploads?',
                        'Some packages have not reached the host. A backup download will be requested before leaving. Keep the downloaded ZIP file and this browser’s site data; automatic old-upload resumption after rejoining is not available.',
                        'Download backup and leave',
                      ))
                    )
                      return;
                    try {
                      await downloadPendingPackages();
                      await leave(true);
                    } catch (error) {
                      setLeaveError(String(error));
                    }
                  })();
                }
              : undefined
          }
        />
      )}
      {nativeHost && session && (
        <ObsMode
          session={session}
          view={view}
          open={obsOpen}
          onClose={() => setObsOpen(false)}
          preferences={preferences}
          onChange={setPreferences}
          onInvite={() => {
            setObsOpen(false);
            void copyInvite();
          }}
        />
      )}
      <Settings
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        preferences={preferences}
        onChange={setPreferences}
        devices={devices}
        destination={destination}
        currentTakeDirectory={active ? takeDirectory : undefined}
        availableBytes={availableBytes}
        onChooseFolder={() => void chooseFolder()}
        locked={taking || active}
        rawAudio={rawAudio}
        processedAudio={stream}
        voiceStatus={voiceStatus}
        sessionActive={!!session}
        onDevice={(kind, id) => void switchDevice(kind, id)}
        sessionId={lastTake}
        onCompile={(id) => void compile(id)}
        compilation={compilation}
        onCancelCompile={() => void desktop?.cancelCompile()}
      />
    </main>
  );
}
void loadRuntime().then(() =>
  createRoot(document.getElementById('root')!).render(
    new URLSearchParams(location.hash.slice(1)).has('obs') ? (
      <ObsView />
    ) : (
      <App />
    ),
  ),
);
