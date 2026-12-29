// The version in the foot or head of our own pages: from the manifest, never typed twice.
for (const e of document.querySelectorAll('.version')) e.textContent = `v${browser.runtime.getManifest().version.replace(/\.0$/, '')}`;
