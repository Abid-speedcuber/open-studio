const { contextBridge, ipcRenderer } = require('electron');
const writeSamples = [];
const invoke = (action, ...args) =>
  ipcRenderer.invoke('studio:native', action, ...args);
contextBridge.exposeInMainWorld(
  'studioDesktop',
  Object.freeze({
    onRequestLeave: (callback) => {
      const handler = () => callback();
      ipcRenderer.on('studio:request-leave', handler);
      return () => ipcRenderer.removeListener('studio:request-leave', handler);
    },
    obsStatus: () => invoke('obsStatus'),
    setObsEnabled: (enabled, room) => invoke('setObsEnabled', enabled, room),
    rotateObsLinks: (room) => invoke('rotateObsLinks', room),
    getPreferences: () => invoke('getPreferences'),
    savePreferences: (value) => invoke('savePreferences', value),
    toolStatus: () => invoke('toolStatus'),
    setupNgrok: (update) => invoke('setupNgrok', update),
    importNgrok: () => invoke('importNgrok'),
    cancelToolSetup: () => invoke('cancelToolSetup'),
    chooseTool: (tool) => invoke('chooseTool', tool),
    useBundledFfmpeg: () => invoke('useBundledFfmpeg'),
    openToolPage: (page) => invoke('openToolPage', page),
    setNgrokToken: (token) => invoke('setNgrokToken', token),
    compile: (id) => invoke('compile', id),
    cancelCompile: () => invoke('cancelCompile'),
    recordEvent: (event) => invoke('recordEvent', event),
    info: () =>
      invoke('info').then((info) => ({
        ...info,
        rendererSandboxed: process.sandboxed === true,
        writeSamples: [...writeSamples],
      })),
    chooseDestination: () => invoke('chooseDestination'),
    startHost: (settings) => invoke('startHost', settings),
    stopHost: () => invoke('stopHost'),
    probeEndpoint: (url, room) => invoke('probeEndpoint', url, room),
    beginRecording: (title, participants) =>
      invoke('beginRecording', title, participants),
    writeSegment: (segment) => {
      const started = performance.now();
      return invoke('writeSegment', segment).then((result) => {
        writeSamples.push({
          bytes: segment.bytes.byteLength,
          roundTripMs: performance.now() - started,
        });
        if (writeSamples.length > 32) writeSamples.shift();
        return result;
      });
    },
    receiveRecording: (peer, token, request) =>
      invoke('receiveRecording', peer, token, request),
    failRecording: (message) => invoke('failRecording', message),
    finishRecording: (failure) => invoke('finishRecording', failure),
    recover: () => invoke('recover'),
    openFolder: () => invoke('openFolder'),
  }),
);
