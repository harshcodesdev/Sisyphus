const select = document.getElementById('origin');
document.getElementById('id').textContent = chrome.runtime.id;
chrome.storage.local.get('appOrigin').then(({ appOrigin }) => {
  if ([...select.options].some((option) => option.value === appOrigin)) select.value = appOrigin;
});
document.getElementById('save').onclick = async () => {
  await chrome.storage.local.set({ appOrigin: select.value });
  await chrome.storage.session.remove('session');
  document.getElementById('status').textContent = 'Saved. Reconnect from the extension on your next job page.';
};
