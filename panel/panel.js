const status = document.querySelector('#status');
const start = document.querySelector('#start-capture');
const stop = document.querySelector('#stop-capture');
const mode = document.querySelector('#capture-mode');
const progress = document.querySelector('#capture-progress');

function capturing(active) {
  start.disabled = active;
  stop.disabled = !active;
  mode.disabled = active;
  progress.hidden = !active;
}

start.addEventListener('click', async () => {
  capturing(true);
  status.textContent = 'Capture started';
  const response = await chrome.runtime.sendMessage({ type: 'START_CAPTURE', mode: mode.value });
  capturing(false);
  status.textContent = response?.ok ? `Capture complete: ${response.result.capture.stopReason || 'complete'}` : `Capture failed: ${response?.error || 'unknown error'}`;
});

stop.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'STOP_CAPTURE' });
  capturing(false);
  status.textContent = 'Capture cancelled';
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type !== 'CAPTURE_PROGRESS') return;
  const capture = message.capture;
  progress.max = capture.mode === 'pagination' ? capture.caps.maxPages : capture.caps.maxRows;
  progress.value = capture.progress;
  status.textContent = `Capture ${capture.progress} ${capture.mode === 'pagination' ? 'pages' : 'rows'}`;
});

console.log('panel ready');
