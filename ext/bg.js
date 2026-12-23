// barefeed preview, background. Click (or Alt+Shift+B) injects dist/barefeed.js into the tab and the script does the rest.
// Both injections run straight from the click and stay on the clicked tab: activeTab only covers that tab, and a run that
// wanders off it fails with "Missing activeTab permission". A second click closes the layer (the script toggles itself).
// No network, no storage, no cookies here.
browser.action.onClicked.addListener(async (tab) => {
  try {
    // the click time goes in first so the script can report how long the injection took
    await browser.scripting.executeScript({ target: { tabId: tab.id }, func: (t) => { globalThis.__bfT0 = t; }, args: [Date.now()] });
    await browser.scripting.executeScript({ target: { tabId: tab.id }, files: ['dist/barefeed.js'] });
  } catch (e) {
    // pages the browser does not let extensions touch (about:, addons.mozilla.org, view-source:)
    browser.action.setBadgeText({ text: 'N/A', tabId: tab.id });
    browser.action.setBadgeBackgroundColor({ color: '#b00020', tabId: tab.id });
    browser.action.setTitle({ title: 'barefeed cannot run on this page: ' + String(e && e.message || e).slice(0, 150), tabId: tab.id });
  }
});
