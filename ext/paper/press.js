// Chrome's offscreen document: one newspaper run, by the runner, the layout and the picture look (lib/paper) that Firefox runs in
// its background. The background starts it, passes on Stop and asks how it stands; it closes this page once the run has ended.
import { createRunner } from '../lib/paper/run.mjs';
import { createLayout } from '../lib/paper/layout.mjs';
import { standIns } from '../lib/paper/press.mjs';

const { browser: remote, checker, papers, report, ended } = standIns(browser);
const runner = createRunner({ browser: remote, checker, papers, createLayout, report, rereadUndrawn: true });

// only the background is heard: our pages' own messages to it arrive here too, and are not ours to answer
browser.runtime.onMessage.addListener((m, sender) => {
  if (m?.type !== 'bf-press' || sender.url !== browser.runtime.getURL('bg.js')) return undefined;
  if (m.what === 'stop') return Promise.resolve(runner.stop());
  if (m.what === 'state') return runner.state();
  return runner.start(m).then((started) => {
    if (started) runner.idle().then(ended).catch((e) => console.warn('barefeed: the printing page was not closed', e));
    return started;
  });
});
