import { prefs } from './core/prefs.js';
import { ready as assetCacheReady } from './core/assetCache.js';
import { lookupSession } from './core/lookupSession.js';

const PANELS = {
  charts: { title: 'Live Top Charts', subtitle: 'Explore the experiences drawing the most players right now.', load: () => import('./panels/charts.js') },
  trends: { title: 'Smart Trends', subtitle: 'Find breakout experiences through live momentum signals.', load: () => import('./panels/trends.js') },
  telemetry: { title: 'Server Telemetry', subtitle: 'See how players are spread across public servers.', load: () => import('./panels/telemetry.js') },
  pulse: { title: 'Community Pulse', subtitle: 'Track approval, favorite conversion, and recent updates.', load: () => import('./panels/pulse.js') },
  // standalone: owns its own data, so the region, sync and cache controls do not apply.
  lookup: { title: 'Experience Search', subtitle: 'Look up one experience and watch it for a while. Nothing is saved.', load: () => import('./panels/lookup.js'), standalone: true }
};
const $ = selector => document.querySelector(selector);
const root = $('#panel-root'), bootGate = $('#boot-gate'), transition = $('#transition-overlay');
let activePanel = null, activeKey = '', pollTimer = null, switching = false, hideTimer = null, syncRun = 0, queued = '';
const context = { prefs };

function setBootStatus(message, width) { $('#boot-status').textContent = message; $('#boot-progress').style.width = `${width}%`; }
function showTransition(key) {
  clearTimeout(hideTimer);
  transition.classList.remove('hidden'); transition.classList.add('flex');
  $('#transition-target').textContent = `Preparing ${PANELS[key].title}`;
  ['step-module','step-assets','step-stream'].forEach((id,i)=>{ const el=$(`#${id}`); el.className='loader-step'; if(i===0) el.classList.add('active'); });
}
function transitionStep(index, state) { const el = $(`#${['step-module','step-assets','step-stream'][index]}`); el.className = `loader-step ${state}`; }
function hideTransition() { transition.classList.add('hidden'); transition.classList.remove('flex'); }
function updateNav(key) { document.querySelectorAll('[data-panel]').forEach(button => { if(button.dataset.panel===key) button.setAttribute('aria-current','page'); else button.removeAttribute('aria-current'); }); }

async function navigate(key, { initial = false } = {}) {
  if (!PANELS[key]) return;
  if (switching) { queued = key; return; } // remember the latest click
  if (key === activeKey && activePanel) return;
  switching = true;
  if (!initial) showTransition(key);
  try {
    if (activePanel?.unmount) activePanel.unmount();
    activePanel = null; activeKey = ''; syncRun++;
    if (!initial) window.scrollTo(0, 0);
    $('#last-updated').textContent = 'Syncing…';
    const module = await PANELS[key].load();
    transitionStep(0, 'done'); transitionStep(1, 'active');
    // The modules use browser-cached icon blobs and only request assets for visible experiences.
    await new Promise(resolve => requestAnimationFrame(resolve));
    transitionStep(1, 'done'); transitionStep(2, 'active');
    root.replaceChildren();
    activePanel = await module.mount(root, context);
    activeKey = key; prefs.setPanel(key); updateNav(key);
    $('#panel-heading').textContent = PANELS[key].title;
    $('#panel-subtitle').textContent = PANELS[key].subtitle;
    transitionStep(2, 'done');
    const standalone = !!PANELS[key].standalone;
    for (const id of ['#region-select', '#force-sync', '#live-badge', '#last-updated']) $(id).hidden = standalone;
    $('#last-updated').textContent = activePanel.failed ? 'Sync issue' : `Synced ${new Date().toLocaleTimeString()}`;
  } catch (error) {
    root.innerHTML = `<div class="panel-card p-6"><h2 class="font-semibold text-rp-rose">Panel unavailable</h2><p class="mt-2 text-sm text-slate-400">${String(error.message || error).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}</p><button id="retry-panel" class="control mt-4 text-sm">Retry</button></div>`;
    $('#retry-panel')?.addEventListener('click', () => navigate(key));
  } finally {
    if (!initial) hideTimer = setTimeout(hideTransition, 180);
    switching = false;
    const next = queued; queued = '';
    if (next && next !== key) await navigate(next);
  }
}

async function boot() {
  lookupSession.start(); // restores or purges this tab's temporary data before any panel opens
  const firstVisit = !prefs.hasBooted();
  if (!firstVisit) bootGate.classList.add('hidden');
  try {
    setBootStatus('Verifying local preferences…', 25);
    prefs.readiness();
    setBootStatus('Opening static asset cache…', 50);
    await assetCacheReady();
    setBootStatus('Initializing analytics engine…', 75);
    // Importing the math module validates it without retaining historical snapshots.
    await import('./core/trendEngine.js');
    setBootStatus('Loading supported regions and workspace…', 90);
    // The lookup view is remembered only in the temporary session, never in saved preferences.
    const temp = lookupSession.get();
    const requested = temp.shown ? 'lookup' : prefs.get().panel;
    await navigate(requested, { initial: true });
    prefs.markBooted();
    setBootStatus('Workspace ready.', 100);
    if (firstVisit) { await new Promise(resolve => setTimeout(resolve, 350)); bootGate.classList.add('hidden'); }
    startPolling();
  } catch (error) {
    setBootStatus(`Initialization issue: ${error.message}. The workspace may still load with reduced caching.`, 100);
    // IndexedDB can be disabled by privacy settings; the app remains usable without its optional cache.
    const key = prefs.get().panel;
    await navigate(key, { initial: true });
    bootGate.classList.add('hidden'); startPolling();
  }
}

/** Refresh the active panel only. A newer sync or a panel switch owns the status text. */
async function sync(options, label = 'Synced') {
  if (!activePanel?.refresh) return;
  const run = ++syncRun;
  try {
    await activePanel.refresh(options);
    if (run === syncRun) $('#last-updated').textContent = `${label} ${new Date().toLocaleTimeString()}`;
  } catch (error) {
    if (run === syncRun) $('#last-updated').textContent = `Sync issue · ${error.message}`;
  }
}
function startPolling() {
  clearInterval(pollTimer);
  pollTimer = setInterval(() => { if (document.visibilityState === 'visible') sync(); }, 30_000);
}

$('#main-nav').addEventListener('click', event => {
  const button = event.target.closest('[data-panel]'); if (button) navigate(button.dataset.panel);
});
$('#open-lookup').addEventListener('click', () => navigate('lookup'));
$('a[href="#charts"]').addEventListener('click', event => { event.preventDefault(); navigate('charts'); });
$('#region-select').value = prefs.get().region;
$('#region-select').addEventListener('change', event => { prefs.setRegion(event.target.value); sync(); });
$('#force-sync').addEventListener('click', async () => {
  const button = $('#force-sync'); button.disabled = true; button.textContent = '…';
  await sync({ force: true }, 'Force synced');
  button.disabled = false; button.textContent = '↻';
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(); });
boot();
