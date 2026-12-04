const { app, BrowserWindow } = require('electron');
app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
app
  .whenReady()
  .then(async () => {
    const win = new BrowserWindow({
      show: false,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    await win.loadURL(
      'data:text/html,<title>Electron capability probe</title>',
    );
    const result = await win.webContents.executeJavaScript(
      `(async()=>{const out={electron:navigator.userAgent,rtc:typeof RTCPeerConnection,mediaRecorder:typeof MediaRecorder,audioWorklet:typeof AudioWorkletNode,webAssembly:typeof WebAssembly,webCodecs:typeof VideoEncoder};const a=new RTCPeerConnection({iceServers:[]}),b=new RTCPeerConnection({iceServers:[]});a.onicecandidate=e=>e.candidate&&b.addIceCandidate(e.candidate);b.onicecandidate=e=>e.candidate&&a.addIceCandidate(e.candidate);const channel=a.createDataChannel('spike');const received=new Promise(resolve=>b.ondatachannel=e=>e.channel.onmessage=m=>resolve(m.data));await a.setLocalDescription();await b.setRemoteDescription(a.localDescription);await b.setLocalDescription();await a.setRemoteDescription(b.localDescription);await new Promise(resolve=>channel.onopen=resolve);channel.send('native-rtc');out.dataChannel=await received;a.close();b.close();return out;})()`,
    );
    console.log(JSON.stringify(result));
    await win.close();
    app.quit();
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
setTimeout(() => app.exit(2), 15000).unref();
