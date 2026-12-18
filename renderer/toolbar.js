export function bindToolbar({ reset, electronAPI, devices, recording, ota, dialogs, showNotification }) {
document.getElementById('btn-ota').addEventListener('click', async () => {
  ota.show();
});

// other topbar buttons (unchanged behaviour)
document.getElementById('btn-disconnect').addEventListener('click', async () => {
  // Show disconnect modal with device list
  if (devices.getConnections().length === 0) {
    showNotification('没有已连接的设备', 'warning');
    return;
  }
  devices.showDisconnectModal();
});

document.getElementById('btn-record').addEventListener('click', () => {
  if (!recording.isRecording()) {
    // Start recording
    if(ota.busy())return showNotification('请等待固件升级完成','warning');
    recording.showSetup(devices);
  } else {
    // Stop recording and save
    recording.stopRecording();
  }
});

document.getElementById('btn-zero').onclick=()=>reset.request(false);
document.getElementById('btn-inertial').onclick=()=>reset.request(true);
}
